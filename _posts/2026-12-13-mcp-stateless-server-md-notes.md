---
layout: post
title: "不装 SDK：用 FastAPI 写一个无状态 MCP Server 管理 Markdown 笔记"
date: 2026-12-13 06:04:00 +0800
categories: 项目
tags: MCP FastAPI Python Agent JSON-RPC
description: "MCP 2026-07-28 修订把「无状态、自包含请求」列为基础特性。我在自研笔记工具上加了一个约 120 行的 MCP Server，用 JSON-RPC 暴露三个 Markdown 工具，讲清握手、tools/call 返回结构、路径"
---

我电脑里有一个 `~/notes` 目录，半年的学习笔记、项目备忘、实验记录全是 Markdown。之前给自研的 md-workflow-manager 写过一个统计脚本，够用。最近想把笔记直接接进 Agent 里查，问题来了：每个客户端、每个桌面工具都在自己定义"读笔记"的接法，我每换一个就要重写一遍对接层，典型的 M×N 麻烦。

MCP 就是冲这个来的。更关键的是 2026-07-28 那次规范修订（行业内常直接叫 MCP 2.0），把"无状态、自包含的请求/响应"列成了基础特性；随后微软的 MCP C# SDK 2.0 在 2026 年 11 月默认启用无状态 Streamable HTTP（InfoQ 报道），Python 侧 FastMCP 4 也改基于 SDK v2，传输名从 streamable-http 变成了 http。也就是说，协议层面比以前窄了：一次 POST 带一个 JSON-RPC 消息，回一个 JSON 就行。

所以我干脆不装 SDK，用 FastAPI 手写了一个最小可运行的 MCP Server。整个项目四个文件，依赖只有 fastapi、uvicorn、httpx，出问题时抓包就能定位。

## 为什么敢手写协议层

SDK 当然省事，工具函数上挂个装饰器就能跑。但我这次的需求特别小：三个只读工具、单机部署、不涉及 OAuth 和推送。而无状态修订之后，MCP 的最小协议面就是 JSON-RPC 2.0 的四种方法：`initialize`、`notifications/initialized`、`tools/list`、`tools/call`。为了这四种方法拉一个完整 SDK，我觉得不划算。

另外手写有个附带好处：你能看清每个字段为什么存在。比如为什么通知要单独一个方法、为什么业务错误不走 JSON-RPC 的 `error` 字段——这些在后面接其他客户端时都会遇到。

其实我先照 SDK 的教程起过一个版本，装饰器一挂、`run()` 一调就跑起来了，但传输层和会话行为都藏在框架默认值后面：默认走什么模式、会话 ID 从哪来、通知怎么处理，我一时说不清。等到需要确认"到底有没有发会话 ID"时，我不得不去翻源码。对这么小的服务，翻源码的时间已经超过自己写一遍，于是我改成手写，顺便把每一步都钉死。

先看目录。真正干活的就 `server.py` 和 `mcp_tools.py`，`client.py` 是我用来验证的本地客户端：

```text
md-mcp-server/
├── server.py      # FastAPI 入口，协议层，约 40 行
├── mcp_tools.py   # 工具实现 + JSON Schema 声明
├── client.py      # 验证用客户端
└── notes/         # MD_ROOT 指向的笔记目录
```

| 文件 | 职责 | 是否需要改 |
|---|---|---|
| server.py | 解析 JSON-RPC、分发方法、包装返回 | 加新方法时改 |
| mcp_tools.py | 工具函数、参数 schema、注册表 | 加新工具时改 |
| client.py | 模拟 MCP 客户端走完整流程 | 仅自测用 |
| notes/ | 被搜索的数据 | 不用动 |

## 协议层：一个 POST 入口

MCP 的 Streamable HTTP 传输在无状态模式下很简单：客户端往一个 URL 发 POST，Body 是 JSON-RPC 消息，服务端直接回 `application/json`。下面就是完整的协议层，没有省略：

```python
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

import mcp_tools

PROTOCOL_VERSION = "2026-07-28"
app = FastAPI()


def ok(msg_id, result):
    return JSONResponse({"jsonrpc": "2.0", "id": msg_id, "result": result})


def err(msg_id, code, message):
    return JSONResponse({"jsonrpc": "2.0", "id": msg_id,
                         "error": {"code": code, "message": message}})


@app.post("/mcp")
async def mcp_endpoint(request: Request):
    body = await request.json()
    if "id" not in body:          # 通知不需要响应体
        return Response(status_code=202)
    msg_id, method, params = body["id"], body.get("method"), body.get("params") or {}

    if method == "initialize":
        return ok(msg_id, {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "md-notes", "version": "0.1.0"},
        })
    if method == "tools/list":
        return ok(msg_id, {"tools": mcp_tools.TOOLS})
    if method == "tools/call":
        try:
            text = mcp_tools.call(params.get("name", ""), params.get("arguments") or {})
            return ok(msg_id, {"content": [{"type": "text", "text": text}], "isError": False})
        except Exception as exc:
            return ok(msg_id, {"content": [{"type": "text", "text": f"{type(exc).__name__}: {exc}"}],
                               "isError": True})
    return err(msg_id, -32601, f"Method not found: {method}")
```

里面有三个决定值得说清楚：

**第一，没有 `id` 的消息按通知处理，回 202 空体。** 客户端在 `initialize` 之后会发一个 `notifications/initialized`，这属于通知而不是请求。我第一版客户端图省事，把 `initialize` 也当成通知发了——服务端照样回 202，客户端拿到状态码却去下标取 `["result"]`，直接 `TypeError: 'int' object is not subscriptable`。JSON-RPC 里"有没有 id"就是请求与通知的分水岭，这个错我记了很久。

**第二，工具的业务错误放进 `result`，用 `isError: true` 标记，而不是走协议级 `error`。** 因为"文件不存在""路径越界"是工具执行结果的一部分，Agent 应该把它当成可读的文本继续处理；只有"方法不存在"这种协议违规才用 `-32601`。区分这两层，Agent 才不会把可恢复的业务错误当连接故障。

**第三，`initialize` 必须回 `protocolVersion`。** 无状态下客户端每次连接都要重新协商版本和能力，服务端回一个明确版本号，客户端才知道能不能接着发 `tools/list`。

## 工具层：schema 与真实实现

工具层做三件事：声明参数、实现逻辑、注册分发。先看最关键的路径防护，这是我在自测时真的写错过的地方：

```python
ROOT = Path(os.environ.get("MD_ROOT", Path.home() / "notes")).resolve()


def _safe(rel: str) -> Path:
    p = (ROOT / rel).resolve()
    if p != ROOT and ROOT not in p.parents:
        raise ValueError(f"路径越界: {rel}")
    return p
```

第一版我直接 `ROOT / rel` 就用了，测试时让客户端传 `../secret`，它真的读到了笔记目录之外的文件。根因是 `Path` 的拼接不做任何边界检查，`..` 会被原样保留。修法是先 `resolve()` 成绝对路径，再判断它是否等于 ROOT 或位于 ROOT 之下。无条件加 `ROOT not in p.parents` 会误伤 `path="."`（此时 `p == ROOT`，ROOT 不在自己的 parents 里），所以两个条件都要写。

搜索工具本身很朴素，关键是返回格式便于回查：

```python
def search_docs(query: str, path: str = ".", limit: int = 20) -> str:
    base = _safe(path)
    hits: list[str] = []
    for f in sorted(base.rglob("*.md")):
        for i, line in enumerate(f.read_text(encoding="utf-8",
                                             errors="ignore").splitlines(), 1):
            if query.lower() in line.lower():
                hits.append(f"{f.relative_to(ROOT).as_posix()}:{i}: {line.strip()}")
                if len(hits) >= limit:
                    return "\n".join(hits)
    return "\n".join(hits) if hits else f"没找到 {query!r}"
```

我刻意让它返回 `文件:行号: 内容` 的纯文本，而不是结构化 JSON。原因有两个：MCP 的 `content` 是内容块数组，文本块兼容性最好，模型读起来也直接；`limit` 默认 20 是防止搜一个常见词时把整个目录刷进上下文，token 是要花钱的。

参数用 JSON Schema 声明，`tools/list` 原样返回：

```python
TOOLS = [
    {
        "name": "search_docs",
        "description": "在所有 Markdown 里做大小写不敏感的子串搜索，返回 文件:行号: 内容",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "要搜索的文字"},
                "path": {"type": "string", "description": "搜索起始子目录，默认 ."},
                "limit": {"type": "integer", "description": "最多返回多少条，默认 20"},
            },
            "required": ["query"],
        },
    },
    # list_docs、doc_stats 结构相同，略
]

_HANDLERS = {"list_docs": list_docs, "search_docs": search_docs, "doc_stats": doc_stats}


def call(name: str, arguments: dict) -> str:
    handler = _HANDLERS.get(name)
    if handler is None:
        raise KeyError(f"未知工具: {name}")
    return handler(**arguments)
```

三个工具分工：`list_docs` 列目录，`search_docs` 全文搜，`doc_stats` 统计单文件的行数、标题数、字数以及有没有 front matter。这几个正好覆盖我日常查笔记的动作。

写 `description` 时我改了一版：最初写的是"搜索文档"四个字，模型在工具选择时经常调用 `list_docs` 去替代搜索。后来我把触发条件写进描述——"大小写不敏感的子串搜索，返回 文件:行号: 内容"——选错的情况基本消失。工具描述不是给人看的注释，是模型做选择的唯一依据，参数字段也同理，所以 schema 里每个 property 都补了 `description`。

响应格式上我还做了一个取舍：规范允许 Streamable HTTP 返回单个 JSON 或 SSE 流，我选了 JSON。因为三个工具都是短查询，一次返回几十行文本，没有渐进输出的必要；返回 `application/json` 让 `httpx` 直接 `.json()` 就能拿到结果，客户端代码少一半。等哪天做长文档摘要再补 SSE 分支，那时反而会感谢现在只维护了一条返回路径。

## 用客户端走一遍

验证用的客户端模拟了标准流程：`initialize` → 通知 `initialized` → `tools/list` → 两次 `tools/call`，其中一次故意传越界路径：

```python
def rpc(client, method, params=None, msg_id=None):
    payload = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        payload["params"] = params
    if msg_id is not None:
        payload["id"] = msg_id
    resp = client.post(URL, json=payload, headers={"Accept": "application/json"})
    if msg_id is None:
        return resp.status_code
    resp.raise_for_status()
    return resp.json()
```

启动方式是先跑服务端，再跑客户端：

```bash
MD_ROOT=~/notes uvicorn server:app --port 8000
python client.py
```

实测输出（原文照抄，只去掉行号）：

```text
initialize: {'name': 'md-notes', 'version': '0.1.0'}
initialized -> 202
tools: ['list_docs', 'search_docs', 'doc_stats']
search: sub/b.md:7: MySQL 索引
escape: True ValueError: 路径越界: ../secret
```

值得注意最后一行：越界请求没有让服务端崩，也没有返回协议错误，而是变成一个 `isError: true` 的文本结果。Agent 拿到后可以把这句话转述给我，而不是整条连接断掉。

## 无状态到底省掉了什么

我之前接触的 MCP 服务大多带会话：服务端发一个 `Mcp-Session-Id`，后续请求要带上，服务端还要保存每个会话的状态。新版规范把无状态列为可选的基础形态，两种做法对比一下：

| 维度 | 有会话模式 | 无状态模式（本篇） |
|---|---|---|
| 请求携带信息 | 只需方法名和参数 | 每个请求自描述，可重新协商能力 |
| 服务端存储 | 需要会话表、粘性路由 | 不存任何跨请求状态 |
| 部署方式 | 单实例或粘性负载均衡 | 任意实例、Serverless 均可 |
| 断线重连 | 会话过期即失败 | 重发请求即可 |
| 服务端主动推送 | 可以 | 需要 MRTR 等多轮往返扩展 |
| 代理调试 | 要关联多条消息 | 单个 POST 即可复现 |

对我的场景，无状态最大的价值是"以后搬到云上不用改"。这个服务现在是单机 uvicorn，但笔记查询迟早会变成在手机上通过公网访问；如果那时它还依赖会话表，就得额外做粘性会话或者共享存储。现在每条请求自带全部信息，扔进任何 HTTP 网关后面都能跑。

代价也要认：无状态下服务端不能主动推消息，客户端每发一次请求都要自己带上协商结果；如果以后要流式输出长搜索结果，还得补上 SSE 响应分支。我暂时不需要，就没加——最小项目就该只做当前需要的部分。

## 小结

这个项目的全部价值在 120 行左右：协议层 40 行管住 JSON-RPC 的请求/通知/错误分层，工具层 80 行管住三个 Markdown 操作和路径安全。真正花时间的是三个决定——通知回 202、业务错误用 `isError`、路径先 `resolve()` 再比 parents，每一个都是我自己先写错再修对的。

下一步如果要把搜索做快，我会在启动时建一次文件索引而不是每次 `rglob`；如果暴露到公网，则按规范补 OAuth 鉴权。但那是下一个项目的事了。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

