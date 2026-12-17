---
layout: post
title: "Skills over MCP 实战：给 MCP Server 加载 SKILL.md"
date: 2026-12-18 06:04:00 +0800
categories: 软件实战
tags: MCP Skills FastAPI Python Agent
description: "MCP 两周年更新：Skills over MCP 开启公测，Server 可附带 SKILL.md 按需加载。我给 FastAPI 手写的 MCP Server 补上 skills/list、skills/get 等端点，讲清实现与安全边"
---

12 月 13 日我给自己的 `~/notes` 笔记目录写了一个手写版 MCP Server：FastAPI 起一个 `POST /mcp` 端点，暴露 `list_docs`、`search_docs`、`doc_stats` 三个只读工具，好让 Claude 直接查我的学习笔记。跑了两周，工具本身没出过问题，麻烦出在"规矩"上。

我的笔记有一套自己的约定：按日期记的在 `daily/YYYY/MM-DD.md`，项目笔记放在 `projects/<name>/` 且要带 front matter，周报要从 `daily/` 里汇总，归档命名一律用连字符。这些流程以前我写在客户端提示词里，一换对话就得重讲一遍；目录结构一调整，提示词又成了过期文档。工具描述能说清"能做什么"，说不清"这类任务该按什么步骤做"。

11 月 24 日正好是 MCP 发布两周年，Anthropic 在官方公告里宣布 Skills over MCP 进入公开 Beta：MCP Server 可以把 Skills 和工具一起发布，Claude 只在需要时加载对应的 Skill，Server 升级 Skill 跟着升级。同一批更新里 Tasks 和 Elicitation 转为正式可用，File Uploads 即将推出。量子位 12 月 1 日的报道把接口名也列了出来：`skills/list`、`skills/get`、可选的 `resources/directory/read`，Skill 文件本身继续走 `resources/read` 读取。我看到这几个名字，当晚就给自己的 Server 补上了。

## 工具之外，Skill 补的是哪一块

先把我理解的四层原语摊开对比：

| 原语 | 回答的问题 | 何时进入上下文 | 我服务里的例子 |
|---|---|---|---|
| tools | 能做什么（动作与参数） | 每次 `tools/list` 常驻 | `search_docs` |
| resources | 能读什么材料 | 客户端按 URI 主动拉取 | `skill://note-triage/SKILL.md` |
| prompts | 现成的提示模板 | 用户手动选用 | 本次没用上 |
| skills（扩展） | 这类任务该怎么做 | Agent 命中任务时才加载 | 笔记分拣、周报汇总 |

为什么不把操作手册直接写进工具描述？因为工具描述是常驻的：每次 `tools/list` 它都会进上下文，写得越长，每次对话都在为它付 token；而且一个工具可能对应好几种任务，描述里塞不下彼此冲突的步骤。Skill 的加载方式正好相反——列表里只暴露 `name` 和 `description` 两个字段，Agent 判断"这次任务和它有关"之后，才去读 `SKILL.md` 正文。所以正文可以写得很细，写步骤、写反例、写模板，都不占平时的上下文。

另一个好处是版本同步。公测说明里写得很直接：Skill 随 Server 一起发布，用户不需要单独安装。我这边 `skills/` 目录就在笔记仓库里，Server 一重启，Agent 读到的永远是最新的那版规范。

需要提醒一句：目前它在 Claude 和 Claude Code 里是公测，Pro、Max、Ultra 默认开启，Team 需要管理员启用；上面四个方法名来自媒体报道，字段结构在 Beta 期间仍可能调整，真正接线时以官方扩展文档为准。下文里请求参数字段的命名，是我按 MCP 现有习惯定的。

## 目录怎么放：一个 Skill 就是一个文件夹

沿用 Agent Skills 的标准，一个 Skill 是一个目录，核心是 `SKILL.md`（YAML front matter 加正文），可以带 `scripts/`、`references/`、`assets/` 等附属材料。我在笔记仓库里加了两项：

```text
notes/
├── daily/
├── projects/
└── skills/
    ├── note-triage/
    │   ├── SKILL.md
    │   └── references/
    │       └── naming.md
    └── weekly-digest/
        ├── SKILL.md
        └── scripts/
            └── collect_daily.py
```

`note-triage/SKILL.md` 的内容是这样的：

```markdown
---
name: note-triage
description: 整理或归档学习笔记时使用：先列目录，再按关键词定位文件，最后给出移动建议，不直接改文件。
---

# 笔记分拣

1. 先调用 list_docs 看顶层目录，确认 daily/ 与 projects/ 是否存在。
2. 用 search_docs 搜关键词，limit 先给 10，不够再放大。
3. 判断归属：日期标题放 daily/YYYY/MM-DD.md；项目标题放 projects/<name>/，
   文件名全小写、用连字符。
4. 只输出建议清单（源路径 → 目标路径 → 理由），等我说可以再执行。
5. 命名细则见 references/naming.md，需要时再读。
```

这里有个我改过的细节：`description` 不是写给人看的简介，而是路由信号。Agent 看到的是所有 Skill 的 `name + description`，靠它决定要不要加载这个 Skill。我第一版写的是"笔记整理技能"，测试时让它找"上周学了什么"，它没触发；改成明确的触发条件（"整理或归档学习笔记时使用：先……最后……"）之后才稳定命中。这和 12 月 13 日那篇里改 `search_docs` 描述是同一个道理：描述是模型做选择的唯一依据。

## 给 FastAPI Server 加四个端点

回到 12 月 13 日的结构：`server.py` 负责解析 JSON-RPC 和分发，`mcp_tools.py` 放工具。这次新增一个 `skills.py`，并在 `initialize` 的能力声明里挂上扩展：

```python
if method == "initialize":
    return ok(msg_id, {
        "protocolVersion": PROTOCOL_VERSION,
        "capabilities": {
            "tools": {"listChanged": False},
            "extensions": {"skills": {}},
        },
        "serverInfo": {"name": "md-notes", "version": "0.2.0"},
    })
```

`skills.py` 做两件事：从磁盘发现技能目录并解析 front matter，以及把 `skill://` URI 安全地映射到文件路径。核心代码如下：

```python
import hashlib
import re
from pathlib import Path

SKILLS = Path(__file__).resolve().parent / "skills"
MAX_BYTES = 64 * 1024          # 单个文件上限
_FM = re.compile(r"^---\s*\n(.*?)\n---\s*\n", re.S)


def _parse_front_matter(text: str):
    m = _FM.match(text)
    if not m:
        raise ValueError("SKILL.md 缺少 front matter")
    meta = {}
    for line in m.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.strip()
    for key in ("name", "description"):
        if not meta.get(key):
            raise ValueError(f"SKILL.md 缺少字段: {key}")
    return meta


def _skill_dir(name: str) -> Path:
    if not re.fullmatch(r"[a-z0-9-]+", name):
        raise ValueError(f"非法 skill 名称: {name}")
    d = (SKILLS / name).resolve()
    if d != SKILLS and SKILLS not in d.parents:
        raise ValueError(f"路径越界: {name}")
    if not (d / "SKILL.md").is_file():
        raise FileNotFoundError(f"skill 不存在: {name}")
    return d


def list_skills() -> list[dict]:
    out = []
    for d in sorted(SKILLS.iterdir()):
        if d.is_dir():
            meta = _parse_front_matter((d / "SKILL.md").read_text(encoding="utf-8"))
            out.append({"name": meta["name"], "description": meta["description"],
                        "uri": f"skill://{d.name}/SKILL.md"})
    return out


def get_skill(name: str) -> dict:
    d = _skill_dir(name)
    meta = _parse_front_matter((d / "SKILL.md").read_text(encoding="utf-8"))
    files = [{"path": f.relative_to(d).as_posix(),
              "size": f.stat().st_size,
              "sha256": hashlib.sha256(f.read_bytes()).hexdigest()}
             for f in sorted(d.rglob("*")) if f.is_file()]
    return {"name": meta["name"], "description": meta["description"],
            "uri": f"skill://{d.name}/SKILL.md", "files": files}


def _uri_to_path(uri: str) -> Path:
    if not uri.startswith("skill://"):
        raise ValueError(f"不支持的 URI: {uri}")
    name, _, rel = uri[len("skill://"):].partition("/")
    d = _skill_dir(name)
    p = (d / rel).resolve() if rel else d
    if p != d and d not in p.parents:
        raise ValueError(f"路径越界: {uri}")
    return p


def read_resource(uri: str) -> dict:
    p = _uri_to_path(uri)
    if not p.is_file():
        raise FileNotFoundError(f"不是文件: {uri}")
    data = p.read_bytes()
    if len(data) > MAX_BYTES:
        raise ValueError(f"文件超过 {MAX_BYTES} 字节: {uri}")
    return {"contents": [{"uri": uri, "mimeType": "text/markdown",
                          "text": data.decode("utf-8")}]}


def read_dir(uri: str) -> dict:
    p = _uri_to_path(uri)
    if not p.is_dir():
        raise NotADirectoryError(f"不是目录: {uri}")
    return {"uri": uri,
            "entries": [{"name": f.name, "type": "dir" if f.is_dir() else "file"}
                        for f in sorted(p.iterdir())]}
```

然后在 `server.py` 的请求分发里加一个分支：

```python
def _dispatch_skills(msg_id, method, params):
    try:
        if method == "skills/list":
            return ok(msg_id, {"skills": skills.list_skills()})
        if method == "skills/get":
            return ok(msg_id, skills.get_skill(params.get("name", "")))
        if method == "resources/directory/read":
            return ok(msg_id, skills.read_dir(params.get("uri", "")))
        if method == "resources/read":
            return ok(msg_id, skills.read_resource(params.get("uri", "")))
    except (ValueError, OSError) as exc:
        return err(msg_id, -32602, f"{type(exc).__name__}: {exc}")
    return None
```

`mcp_endpoint` 里在 `tools/list` 之前调用它，返回非 `None` 就直接返回。几个设计取舍值得写下来：

- **不用 PyYAML**：front matter 只有 `name`、`description` 几个平铺键值，按第一个冒号切一刀就够了，服务端依赖仍然只有 fastapi、uvicorn、httpx 三个。
- **路径校验照搬工具层的思路**：先正则限制名称字符集，再 `resolve()` 后检查是否在 `SKILLS` 目录之内。跨目录的 `..` 在 `resolve()` 时就被展开成绝对路径，第二步直接拦下。
- **`skills/get` 主动返回 sha256 和大小**：不是给服务端用的，是给客户端和我复核用的，下一节细说。

## 自己跑一遍：四个方法各测什么

客户端沿用 12 月 13 日那个 `rpc()` 函数，依次发四个请求：

```python
rpc(client, "skills/list", {}, 2)
rpc(client, "skills/get", {"name": "note-triage"}, 3)
rpc(client, "resources/read", {"uri": "skill://note-triage/SKILL.md"}, 4)
rpc(client, "resources/read",
    {"uri": "skill://note-triage/../../secret.txt"}, 5)
```

实测下来，前三个都按预期返回：`skills/list` 给出两个技能的 `name`、`description`、`uri`；`skills/get` 列出 `SKILL.md` 和 `references/naming.md` 及各自的 `size`、`sha256`；`resources/read` 返回 `contents` 数组，第一个元素的 `text` 就是 `SKILL.md` 原文。第四个越界请求没有把服务端起崩，而是返回 `-32602`，消息是 `ValueError: 路径越界: skill://note-triage/../../secret.txt`。

| 方法 | 参数 | 返回要点 | 测试关注点 |
|---|---|---|---|
| `skills/list` | 无 | `skills[]`：name、description、uri | 只暴露轻量元数据，不读正文 |
| `skills/get` | `name` | 元数据 + `files[]`（path、size、sha256） | 用于核对文件清单是否被改动 |
| `resources/directory/read` | `uri` | 目录下的条目列表与类型 | 可选接口，便于浏览附属文件 |
| `resources/read` | `uri` | `contents[]`（uri、mimeType、text） | 越界、缺失、超限都要报错 |

## Skill 是别人写的指令：安全边界放哪一层

有中文解析文章提醒了一件事：Skill 本质是"别人写给你的指令"，规范把它列为提示注入的风险面，客户端加载前要校验大小、SHA-256 和 front matter，文件变了要重新批准。我完全同意这个定位——以前批准一个 MCP Server，等于批准"它能调哪些接口"；现在它还能往 Agent 的上下文里塞工作流程，审 Server 就得像审依赖一样审它的 `SKILL.md`。

所以服务端这边我做了四条约束：

| 风险 | 对策 | 放在哪一层 |
|---|---|---|
| 读笔记目录外的文件 | 名称正则 + `resolve()` 后校验 parents | Server 的 `_uri_to_path` |
| Skill 被悄悄替换、加入恶意指令 | 每个文件列出 size 与 sha256 | Server 输出，客户端或人比对 |
| 超大文件撑爆上下文 | 单文件 64KB 上限，非 UTF-8 直接报错 | Server 的 `read_resource` |
| Skill 指挥 Agent 做危险动作 | 工作流只输出建议清单，删改由人确认 | `SKILL.md` 约定 + 工具权限 |

最后一条最重要：我的 `note-triage` 工作流刻意只让 Agent 输出"源路径 → 目标路径 → 理由"的清单，服务端也压根没有提供写文件的工具。Skill 的权限上限，就是 Server 工具集的上限，把这一点守住，即使 Skill 正文写得再激进，它也删不掉任何东西。`scripts/` 目录我只用来放给人看的脚本示例，Server 不提供执行入口，Agent 读得到内容，跑不起来。

## 小结：把"怎么做"从工具描述里搬出来

把三种放法放一起对比，选择就清楚了：

| 放哪 | 常驻上下文 | 更新方式 | 适合内容 |
|---|---|---|---|
| 工具 description | 每次 `tools/list` 都带上 | 改 Server 代码 | 一句话说清参数与触发条件 |
| 客户端提示词 | 每次对话都带上 | 每个客户端各改一遍 | 个人偏好、跨 Server 的通用规则 |
| SKILL.md | 只常驻 name + description，命中才读正文 | 跟 Server 一起发布 | 多步骤操作手册、命名规范、模板 |

这次总改动不到 100 行：新建 `skills.py`，`server.py` 加一个分发函数，`initialize` 里加一个字段。真正花时间的是想清楚三件事——`description` 要写成触发条件而不是简介、front matter 用最小解析器避免引入依赖、Skill 要按不可信输入来校验。Beta 期间字段命名还可能变，但 `skills/list` → `skills/get` → `resources/read` 这条发现路径值得先用起来。下一步我想试试 Tasks，把周报汇总这种要扫几十篇日子的慢活丢给服务端后台跑。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

