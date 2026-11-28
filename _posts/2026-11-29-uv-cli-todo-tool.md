---
layout: post
title: "用 uv 搭一个命令行待办工具：pyproject、argparse 与全局安装"
date: 2026-11-29 06:04:00 +0800
categories: 项目
tags: uv Python argparse CLI pyproject
description: "从 pyproject.toml、argparse 子命令到原子写 JSON，用 uv 完成依赖、运行、测试、构建和全局安装，做一个只依赖标准库的 todo CLI。"
---

我每天有几件固定要盯的事：早上 6 点检查自动发布脚本有没有出问题、给 MD 模拟补一组对照、把 STM32 串口上位机里那个丢包的 bug 修掉。这些事平时散在便签、终端历史和脑子里，经常出现「我记得要改，但想不起来改到哪一步」。我想要一个足够小的工具：一条命令加任务，一条命令看今天还剩什么，数据落在一个 JSON 文件里，换台机器也能带着走。

要求写清楚之后，其实就三条：不依赖数据库、不依赖框架、能装成一个全局命令 `todo`。这种规模的工具正好适合用 uv 从头做一遍，顺便把「一个 Python 命令行项目从零到可安装」的完整链路走通。近期社区里关于 uv 的讨论很集中，它把虚拟环境、依赖锁定、运行、构建和工具安装收在一个二进制里，对这类小工具来说比我以前那套 pip + venv + setup.py 的组合省事得多。

## 为什么这次用 uv，而不是继续手搓 venv

我以前的做法是：`python -m venv .venv`、手动激活、`pip install`、再写一个 `setup.py` 或 `pyproject.toml`，最后用 pipx 装成命令。步骤本身不难，但每换一台机器就要重来一遍，而且「我本地能跑」和「装出来的命令能跑」是两套环境，出问题往往出在这两套环境的差异上。

uv 的思路是把这些步骤统一到 `pyproject.toml` 和锁文件上。`uv run` 会按项目配置自动准备解释器和环境，`uv sync` 严格按锁文件还原依赖，`uv build` 产出 wheel，`uv tool install` 把 wheel 装成独立命令。对我这种「工具要跟着我换机器」的场景，最值钱的是可复现：同样的 lock 文件，在任何机器上装的依赖树都一样。至于速度，它确实快，但我不打算在这里给具体倍数，因为那取决于机器和依赖，没有统一数字可写。

## 目录结构：src 布局 + 一个入口点

先建项目和目录。`uv init --package` 会生成 src 布局和一个空的打包配置，这比手写目录省事，也避免了「模块名和仓库名混淆」的老问题。

```text
todo-cli/
├── pyproject.toml
├── uv.lock
├── README.md
├── src/
│   └── todo_cli/
│       ├── __init__.py
│       ├── storage.py
│       └── cli.py
└── tests/
    └── test_cli.py
```

`pyproject.toml` 里我只保留必要字段。`[project.scripts]` 是关键：它告诉打包系统「安装后生成一个叫 todo 的可执行入口，调用 `todo_cli.cli:main`」。没有这一段，`uv tool install` 装完也不会出现命令。

```toml
[project]
name = "todo-cli"
version = "0.1.0"
description = "只依赖标准库的命令行待办工具"
requires-python = ">=3.11"
dependencies = []

[project.scripts]
todo = "todo_cli.cli:main"

[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"
```

`requires-python` 我写成 `>=3.11` 而不是绑最新版，原因是这个工具只用标准库，没必要为了显得新而提高门槛。uv 在解析时会自己准备符合条件的解释器，不需要我先在系统里装对版本。

## 存储层：为什么是原子写，而不是直接 open("w")

任务数据我放在 `~/.todo/tasks.json`，可以用环境变量 `TODO_HOME` 覆盖，方便测试和迁移。结构只有两个字段：自增的 `next_id` 和任务数组。

写文件这一步我没有用最直接的 `open(path, "w")`。原因是这个工具会在我按 Ctrl+C、或者终端被关掉的时候被中断，而 `open("w")` 会先把文件截断成 0 字节再写入，一旦中途失败，之前所有任务就没了。正确做法是先写临时文件、`fsync`、再 `os.replace` 覆盖——`os.replace` 在同一文件系统内是原子操作，要么旧文件完整，要么新文件完整，不会出现半个 JSON。

```python
import json
import os
import tempfile
from pathlib import Path

def data_file() -> Path:
    base = Path(os.environ.get("TODO_HOME", Path.home() / ".todo"))
    base.mkdir(parents=True, exist_ok=True)
    return base / "tasks.json"

def load() -> dict:
    path = data_file()
    if not path.exists():
        return {"next_id": 1, "tasks": []}
    return json.loads(path.read_text(encoding="utf-8"))

def save(db: dict) -> None:
    path = data_file()
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
```

`ensure_ascii=False` 是为了让文件里直接存中文，出问题时用编辑器打开就能看懂，不用先转义。`fsync` 多一次磁盘调用看起来浪费，但对「删了就找不回来」的数据文件来说，这个代价是值得的。

## 命令层：argparse 子命令 + 自增 ID

命令层用 `argparse` 的 subparsers 做 `add`、`list`、`done` 三个子命令，够用就不引第三方库。这里有两个设计点，都是我踩过坑之后才定下来的。

第一，任务用自增 ID 而不是列表下标。`list --tag openmv` 过滤之后，下标和真实位置就对不上了，`todo done 2` 很可能删错。自增 ID 一旦分配就不再变，过滤、排序都不影响它。

第二，`done` 找不到 ID 时直接 `sys.exit` 并打印原因，不静默成功。小工具的失败要吵一点，否则脚本里调用时根本不知道它没干活。

```python
import argparse
import sys
from datetime import date

from .storage import load, save

def cmd_add(db: dict, args) -> None:
    task = {"id": db["next_id"], "text": args.text, "tag": args.tag or "",
            "done": False, "created": date.today().isoformat()}
    db["next_id"] += 1
    db["tasks"].append(task)
    save(db)
    print(f"#{task['id']} 已加入")

def cmd_list(db: dict, args) -> None:
    rows = [t for t in db["tasks"] if args.all or not t["done"]]
    if args.tag:
        rows = [t for t in rows if t["tag"] == args.tag]
    if not rows:
        print("没有待办")
        return
    width = max(len(t["text"]) for t in rows)
    for t in rows:
        mark = "x" if t["done"] else " "
        print(f"[{mark}] #{t['id']:<3} {t['text']:<{width}} {t['tag']}")

def cmd_done(db: dict, args) -> None:
    hit = [t for t in db["tasks"] if t["id"] == args.id]
    if not hit:
        sys.exit(f"没有 id={args.id} 的任务")
    hit[0]["done"] = True
    save(db)
    print(f"#{args.id} 已完成")

def main(argv=None) -> None:
    parser = argparse.ArgumentParser(prog="todo", description="命令行待办")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_add = sub.add_parser("add", help="新增任务")
    p_add.add_argument("text")
    p_add.add_argument("--tag", default="")
    p_add.set_defaults(func=cmd_add)

    p_list = sub.add_parser("list", help="列出任务")
    p_list.add_argument("--all", action="store_true", help="包含已完成")
    p_list.add_argument("--tag")
    p_list.set_defaults(func=cmd_list)

    p_done = sub.add_parser("done", help="标记完成")
    p_done.add_argument("id", type=int)
    p_done.set_defaults(func=cmd_done)

    args = parser.parse_args(argv)
    args.func(load(), args)

if __name__ == "__main__":
    main()
```

## 从开发到全局命令：uv 的五条命令

项目写完后，日常只用下面这几条命令。注意我没有手动建过虚拟环境，也没有手动 pip 安装过任何东西。

```bash
uv init --package todo-cli
cd todo-cli
uv add --dev pytest          # 写入 dev 依赖组并更新 uv.lock
uv run todo add "给 OpenMV 补一条 I2C 超时重试" --tag openmv
uv run todo add "核对 history.json 今天的记录" --tag blog
uv run todo list
uv run pytest -q
uv build                     # 产出 dist/todo_cli-0.1.0-py3-none-any.whl
uv tool install --from dist/todo_cli-0.1.0-py3-none-any.whl todo-cli
todo list
```

开发阶段用 `uv run todo ...`，它会自动按 `pyproject.toml` 同步环境，不用先激活。构建出的 wheel 再用 `uv tool install --from` 装成独立工具，装到类似 `~/.local/bin` 的目录里，和项目本身的虚拟环境彻底隔离——这一点很重要：全局命令不应该依赖某个项目的 `.venv` 是否还在。

如果只是想边改边用，`uv tool install --editable .` 更合适，改完代码命令立即生效；但我最终交付给自己用的是 wheel，因为那才是「换机器后一条命令能重装」的形态。

| 步骤 | 传统做法 | 这次用 uv |
|---|---|---|
| 建项目 | 手写 pyproject 和目录 | `uv init --package` |
| 建环境 | `python -m venv` 再激活 | 不需要，`uv run` 自动准备 |
| 装依赖 | `pip install` 到当前环境 | `uv add`，同时更新锁文件 |
| 运行 | 激活环境后执行模块 | `uv run todo list` |
| 构建 | 另装 build 再 `python -m build` | `uv build` |
| 装成全局命令 | pipx install | `uv tool install --from <wheel>` |

## 为什么存 JSON，而不是直接上 SQLite

任务数据只有几百条、只有我一个人用，这个规模上 SQLite 的能力全都用不到，反而多出建表、迁移和连接管理。JSON 的好处是它本身就是文本：出问题时我能直接打开看，能丢进任意目录做备份，甚至放进 Git 里看每天改了什么。它的缺点也很明确——每次保存都是全量重写，而且两个终端同时改会互相覆盖，后写的赢。我判断这个风险可以接受：我的用法是串行地点命令，不是多进程并发写。哪天真的要做多设备同步或者任务上万条，再换 SQLite 也不迟，存储层只有两个函数，替换成本很低。先按当前需求做最简单的东西，是我这些年写小工具最省心的原则。

## 测试与两个实际问题

测试我用 pytest 的 `tmp_path` 和 `monkeypatch` 把 `TODO_HOME` 指到临时目录，避免测试污染真实任务文件。这个工具的所有副作用都在文件系统上，所以「测试隔离」本质上就是隔离这个环境变量。

```python
from todo_cli.cli import main
from todo_cli.storage import load

def test_add_then_done(tmp_path, monkeypatch):
    monkeypatch.setenv("TODO_HOME", str(tmp_path))
    main(["add", "写周报"])
    assert load()["tasks"][0]["text"] == "写周报"

    main(["done", "1"])
    task = load()["tasks"][0]
    assert task["done"] is True
```

第一个实际问题是中文对齐。`str.ljust` 按字符数补空格，等宽终端里中文占两个字符宽度，所以标题短的中文任务列会参差不齐。我没有为此引入 `wcwidth` 依赖，而是接受了它——列表本来就是一目十行地扫，不是表格报表；真需要对齐时再升级，现在为它加依赖不划算。

第二个问题是 Windows 上的路径。`Path.home()` 在 Windows 上指向用户目录，`~/.todo` 会落在 `C:\Users\<用户名>\.todo`，和 Linux 上的习惯不一致，但好处是同一份代码两端都能跑，且文件就在家目录下一层，备份时顺手就能带上。uv 装出来的命令目录在 Windows 上通常是 `%USERPROFILE%\.local\bin`，第一次装完如果终端里找不到 `todo`，执行 `uv tool update-shell` 把该目录加进 PATH，再开一个新终端即可。

## 什么情况下我不这么做

这套流程适合「有多个模块、要分发给别人、要长期维护」的工具。如果只是一个 30 行的单文件脚本，比如每天跑一次的抓取或清理，我会直接用 PEP 723 的内联依赖头，配合 `uv run script.py` 运行，连项目都不用建：

```python
# /// script
# requires-python = ">=3.11"
# dependencies = ["httpx"]
# ///
import httpx

print(httpx.get("https://www.sakura.work.gd/", timeout=10).status_code)
```

这个脚本里声明了依赖，换台机器 `uv run` 也能自动装好运行所需的环境，而不用先建项目、再装依赖。判断标准很简单：这个脚本会不会被我第三次打开，会不会需要测试和分发。会，就走今天这套项目结构；不会，就用内联脚本头。工具链的价值不在于「什么都用它」，而在于每一步都有明确的、可回退的边界。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh
