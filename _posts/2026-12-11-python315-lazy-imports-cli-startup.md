---
layout: post
title: "Python 3.15 惰性导入实战：给 CLI 和定时脚本做启动瘦身"
date: 2026-12-11 06:04:00 +0800
categories: 软件实战
tags: Python Python 3.15 惰性导入 命令行工具 启动优化 PEP 810
description: "用 PEP 810 的 lazy import 给自研命令行工具做依赖分级：先用 -X importtime 找出启动大头，再把重依赖改成模块级惰性导入，同时避开全局开关、异常时点变化和旧版本兼容的坑。"
---

## 一次 `--help` 也要等好几秒

我有一批每天 6:00 跑的小工具：发布编排脚本、目录清理、还有自己写的 `mdtool`（整理 Markdown 和图片）。为了写起来省事，这些脚本的顶层直接 `import requests`、`import yaml`、`from PIL import Image`，有的还带了浏览器自动化库。真正干活时没问题，可只要敲一次 `mdtool --help`，或者定时任务里某个分支只做一次文件改名，也要把整套依赖从磁盘读到内存、编译、执行模块顶层代码。CI 里每个 job 还会重复付这笔钱。

以前对付这个问题的办法只有两个：把 import 挪进函数，或者用 `importlib` 动态加载。前者让文件顶部的依赖清单变得七零八落，新人接手时要满文件找 import；后者写起来像在跟类型检查器打架，报错也难看。Python 3.15 落地了 PEP 810，给了第三个选择：`lazy import`。这篇文章就是我把它挪到自己工具链上的过程，顺带说清楚哪些地方不能这么干。

## 先量再改：importtime 告诉你钱花在哪

在改代码之前，先确认猜得对不对。Python 自带 `-X importtime`，它会在每个模块导入完成时打印一行，最后的 `cumulative` 列表示这个模块连同它拖进来的子模块一共花了多久：

```bash
python -X importtime -m mdtool --help 2> importtime.log
```

我打开日志后第一个感觉是"冤枉"：那次运行只是打印帮助，耗时大头却是 `requests` 后面拖着的 `urllib3`、`certifi`、`charset_normalizer` 一整条链。具体多少毫秒跟机器和磁盘有关，我不在这里写死数字，但结论很清楚——`--help` 路径根本不需要它们。

顺带提一句，3.15 还新增了 `profiling.sampling` 模块，里面的 Tachyon 采样分析器可以按 PID attach 到正在运行的进程，用很低的采样开销看真实运行时热点，还能用 `--async-aware` 看 asyncio 任务的栈。这工具解决的是"跑起来之后慢"，而启动阶段这笔账，还是先用 `importtime` 量最直接。

## PEP 810 做了什么：import 变成一层代理

Python 3.15 于 2026 年 10 月 9 日发布，PEP 810 引入的 `lazy` 是一个**软关键字**：只有出现在 `import` 语句前时才被识别，所以老代码里叫 `lazy` 的变量不会突然变成语法错误。

它的语义是：模块顶层写下 `lazy import requests` 时，解释器不会立刻把 requests 读进来，而是先放一个轻量代理对象；等到代码第一次真正访问这个名字（比如调用 `requests.get`）时，才发生完整加载。这解决了我一直别扭的地方——依赖声明可以老老实实留在文件顶部，加载成本却只在你用得到的时候付。

有几个细节值得先记住，都是文档里明确写的：

- **只在模块作用域可用**。写在函数、类体或 `try/except/finally` 里会直接 `SyntaxError`。
- **异常时点变了**。模块不存在之类的错误不会在启动时抛，而是推迟到首次使用，traceback 会同时标出"访问处"和"原始 import 语句"，比手写延迟导入好排查得多。
- **星号导入和 future 导入不能懒**。`lazy from x import *` 和 `lazy from __future__ import ...` 都是语法错误，因为这两类导入本身就要在编译期或模块初始化时确定内容。
- **顶层立刻用到的名字等于没懒**。如果你在模块级就写 `DEFAULT_TIMEOUT = requests.utils.DEFAULT_TIMEOUT`，代理会在那一行被访问，加载照样发生。

## 改造一个多子命令工具

我的 `mdtool` 是典型的子命令结构，`fetch` 用 requests，`thumb` 用 Pillow，而 `--help`、`--version` 什么都不需要。改完是这样：

```python
# mdtool/__main__.py  （Python 3.15+）
import argparse
import sys

# 重依赖只在对应子命令真正执行时才加载
lazy import requests
lazy import yaml
lazy from PIL import Image


def cmd_fetch(args):
    resp = requests.get(args.url, timeout=10)
    resp.raise_for_status()
    print(len(resp.content))


def cmd_thumb(args):
    img = Image.open(args.path)
    img.thumbnail((320, 320))
    img.save(args.out)


def build_parser():
    p = argparse.ArgumentParser(prog="mdtool")
    sub = p.add_subparsers(dest="cmd", required=True)

    f = sub.add_parser("fetch", help="抓一个 URL 的字节数")
    f.add_argument("url")
    f.set_defaults(func=cmd_fetch)

    t = sub.add_parser("thumb", help="生成缩略图")
    t.add_argument("path")
    t.add_argument("out")
    t.set_defaults(func=cmd_thumb)
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    args.func(args)  # 走到这里才第一次碰到 requests / PIL


if __name__ == "__main__":
    main()
```

这里刻意**没有**把 `argparse` 也改懒，因为它每条代码路径都要用，懒了只是把成本从模块导入挪到解析参数，没有收益，反而多一层代理。分级的依据是子命令的依赖图：所有路径都用的保持立即导入；只有一个子命令用的才值得懒。

## 哪些地方不能懒，或者不该懒

`lazy` 不是"越多越好"，我整理了一张表，基本都是踩过或差点踩到的：

| 写法或位置 | 能否 lazy | 原因 |
|---|---|---|
| 模块顶层的普通 import | 可以 | PEP 810 只允许模块作用域 |
| 函数、类体、`try` 块内 | 不行 | 直接抛 `SyntaxError` |
| `from m import *` | 不行 | 需要立刻确定导出了哪些名字 |
| `from __future__ import ...` | 不行 | 影响整个模块的编译行为 |
| 启动即用的核心依赖 | 不建议 | 只是把加载成本推迟到第一次调用，用户会觉得"第一下卡" |
| `try: import x / except ImportError` | 谨慎 | 异常被推迟，原来的容错分支包不住 |

最后一条最容易被忽略。我以前写过"有 Pillow 就用，没有就降级到纯文本缩略图"的逻辑，靠的是在 import 处捕获 `ImportError`。改成懒加载后，这个 `try` 根本捕获不到——异常发生在第一次调用 `Image.open` 的时候。这种代码要么保持立即导入，要么把降级逻辑改成在首次使用时显式探测，不能只改一个关键字就完事。

## 全局开关和过滤器：别一把梭

3.15 还提供了全局开关：命令行 `-X lazy_imports=all` 和环境变量 `PYTHON_LAZY_IMPORTS=all`，会把所有"符合条件"的模块级导入都变成惰性，包括第三方库。我在一个常驻服务上试过一次就撤了，原因有两个。

一是长跑进程的成本只是被挪走，不是消失：第一个请求要一次性还清所有延迟加载，响应时间尖峰反而更难看。二是有些库依赖"导入即注册"的副作用，比如插件自动注册、CLI 子命令挂载，懒了之后注册时机变得不确定，排查起来非常难受。

如果确实想要"自己的包懒、第三方立即"，用过滤器比全局开关安全。3.15 提供了 `sys.set_lazy_imports_filter`，它接收一个三参数可调用对象，返回 `True` 表示允许这个导入变懒：

```python
import sys

def own_pkg_only(importing, imported, fromlist):
    return imported is not None and imported.startswith("mdtool.")

sys.set_lazy_imports_filter(own_pkg_only)
sys.set_lazy_imports("all")
```

这样 `mdtool.*` 按需加载，`json`、`requests` 这类第三方依赖仍然立即导入，注册副作用和异常时点都和以前一致。代价是你得维护一个明确的命名约定，过滤器写错的后果是某些 import 静默地"没变懒"，还算好发现。

## 兼容还在跑 3.9 的机器

我的超算账号和一台发布机上 Python 还是老的，短期内升不了 3.15，但代码要共用一份。PEP 810 留了一个后门：模块里定义一个字符串列表 `__lazy_modules__`，3.15 会把列表里的模块对应的普通 import 按惰性处理，老版本则完全不认识这个名称、按原样立即导入：

```python
# 3.15 上按需加载；3.9 上就是普通的 import
__lazy_modules__ = ["requests", "yaml"]

import requests
import yaml
```

这意味着同一份源码在两边都能跑，行为差异只在加载时机，不在功能。代价是这份清单要跟 import 列表同步，删了 import 忘了删清单，3.15 上只是白写一行，不容易出事；反过来加了 import 忘了加清单，就只是没变快，也不会坏。

延迟导入还有一种隐蔽风险：某个冷门子命令半年没人跑，里面的包名拼错了，以前启动就炸，现在要等到真正执行才炸。我的办法是在 CI 里用 3.15 把所有子命令各 smoke 一遍，参数用最小的假数据，能在合并前把这类"延迟引爆"的问题拦住。

## 顺手用上同批的两个内置类型

3.15 一起进了两个内置类型，拿来做工具配置很顺：`frozendict` 和 `sentinel`。

```python
import json
from pathlib import Path

MISSING = sentinel("MISSING")          # 3.15 内置，不用自己造 object()
DEFAULTS = frozendict(timeout=10, retries=3)


def load_config(path, *, retries=MISSING):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    cfg = frozendict({**DEFAULTS, **data})
    if retries is MISSING:
        retries = cfg["retries"]
    return cfg, retries
```

`frozendict` 不可变，内容都可哈希时它自身也可哈希，可以直接当 `lru_cache` 的键；它**不是** `dict` 的子类，所以原来写 `isinstance(x, dict)` 的地方要改成 `collections.abc.Mapping` 才收得住。另外它只冻结第一层，嵌套的 list 还是可变的，别指望它替代深拷贝。

`sentinel` 解决的是默认值语义：`None` 本身是合法值，无法区分"没传参"和"传了 None"。哨兵对象为真值、只等于自己、拷贝返回自身，放在模块全局并按同名变量赋值时还能被 pickle 保持身份。配合 `int | MISSING` 这种写法，类型提示也能说清楚。

## 小结

这次改造的顺序是：先用 `python -X importtime` 量出启动成本，再按子命令的依赖图分级导入，重依赖在模块顶部用 `lazy`，核心依赖保持立即导入。全局开关 `-X lazy_imports=all` 在长跑服务里要慎用，实在要用就配合过滤器只懒自己的包；依赖"导入即注册"的第三方库，尽量不要碰。还要共用给老版本机器的代码，用 `__lazy_modules__` 兜底，并在 CI 里把每个子命令都冷启动跑一遍，延迟加载把异常时点推后了，只有真正执行才能发现问题。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

