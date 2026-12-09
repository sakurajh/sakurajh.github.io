---
layout: post
title: "升级 Python 3.14 后多进程任务翻车：forkserver 默认值排查与修复"
date: 2026-12-09 09:13:00 +0800
categories: 踩坑修复
tags: Python 3.14 multiprocessing forkserver 多进程 踩坑
description: "超算把系统 Python 升到 3.14 后，我那个跑了一年的多进程批量转换脚本突然配置全空、甚至直接启动失败。这篇从三种怪症状出发，定位到 POSIX 默认启动方式从 fork 改成 forkserver，并给出 initializer "
---

我有个命令行小工具 md-workflow-manager，平时在超算的 Linux 节点上把一批 Markdown 批量转成 HTML、顺便生成目录索引。文件一多就慢，所以我用 `multiprocessing.Pool` 开了进程池并行跑，配置目录和日志对象都是模块加载时初始化好的全局变量。这套代码在 Python 3.12、3.13 上跑了快一年，一直很稳。上个月超算镜像把系统 Python 升到了 3.14，同一个脚本、同一份数据，先是日志里配置全是空的，后来个别批次干脆直接抛异常起不来。我一开始以为是数据变了，断点打了一下午才发现：跟数据没关系，是解释器的默认行为悄悄换了。

## 升级后出现的三种怪症状

升级后第一次运行，报错信息是这样的：

```text
KeyError: 'root'
```

`root` 是我在 `__main__` 里设进全局字典的配置项，父进程明明设过，子进程却说没有。第二次我换了个入口，改成在函数里创建 Pool，结果直接卡在启动阶段：

```text
RuntimeError: An attempt has been made to start a new process before
the current process has finished its bootstrapping phase.
```

第三种最阴，脚本不报错但结果不对：每个 worker 都重新跑了一遍"初始化"，把数据库连接、日志文件句柄重复建了好几份，偶尔还会因为句柄冲突报 `Resource temporarily unavailable`。

三个症状看着不像同一回事，但根子是同一个：**父进程在 import 之后建立的运行状态，子进程根本看不到**。

## 最小复现：为什么工人进程里的配置是空的

把问题剥到最小，就是一个再普通不过的写法：

```python
# build.py —— 升级前一直这么写
import multiprocessing as mp

CONFIG = {}            # 模块级全局配置

def init(path):
    CONFIG["root"] = path

def convert(name):
    # 依赖父进程初始化过的 CONFIG
    return f"{CONFIG['root']}/{name}"

if __name__ == "__main__":
    init("/data/docs")        # 父进程里设好全局状态
    with mp.Pool(4) as pool:
        print(pool.map(convert, ["a.md", "b.md"]))
```

在 3.13 及以前，`mp.Pool(4)` 在 Linux 上默认用 `fork`：子进程是父进程内存的完整拷贝，`CONFIG` 里已经有 `"/data/docs"`，所以 `convert` 一切正常。

到了 3.14，这段代码在子进程里会抛 `KeyError: 'root'`。原因很直接：子进程不是拷贝父进程，而是**重新导入一次 `__main__` 模块**。导入时 `CONFIG = {}` 重新初始化成空字典，而 `if __name__ == "__main__":` 这一块在子进程里 `__name__` 不等于 `"__main__"`，根本不会执行，`init()` 也就没被调用。父进程在导入之后做的所有事情，子进程一概不知道。

至于那个 `bootstrapping phase` 报错，是同一个机制的另一面：如果入口没有 `if __name__ == "__main__":` 保护，子进程导入 `__main__` 时会把顶层的 `Pool` 创建也执行一遍，于是子进程又在启动子进程，解释器为防止无限递归直接把这条链路拦下来。

## 根因：fork、forkserver、spawn 到底差在哪

`multiprocessing` 启动子进程有三种方式，它们的区别不是"快慢"，而是**子进程的初始现场从哪来**：

| 启动方式 | 主要默认平台 | 子进程怎么产生 | 父进程的全局状态 | 典型适用 |
|---|---|---|---|---|
| `fork` | Linux（3.13 及以前） | 复制父进程内存 | 直接继承 | 单线程、确需继承现场 |
| `forkserver` | Linux 等 POSIX（3.14 起） | 干净解释器，再导入 `__main__` | 不继承 | 通用并行、长期服务 |
| `spawn` | Windows；macOS | 全新解释器，再导入 `__main__` | 不继承 | 跨平台、多线程环境 |

Python 3.14 的官方说明写得很清楚：在除 macOS 以外的 POSIX 平台上，默认启动方式从 `fork` 改成了 `forkserver`。这不是针对我一个人的改动，而是因为 `fork` 在多线程进程里复制内存本身就容易死锁——3.12 起官方就开始对"多线程进程里调用 `fork`"发弃用警告了。

`forkserver` 的机制值得单独说一下，它既不像 `fork` 那样直接复制父进程，也不像 `spawn` 那样每次都从零起一个全新解释器。它会在第一次建 Pool 时先起一个干净的"服务器进程"，之后每个 worker 都由这个服务器 `fork` 出来。worker 产生的瞬间仍然要导入一次 `__main__` 来拿到你的函数定义，所以父进程导入后设置的全局状态依然不在；但因为它复用了服务器进程和已导入的标准库，启动开销比纯 `spawn` 小。换句话说，`forkserver` 是"启动效率"和"现场干净"之间的折中，代价就是**不再继承父进程的运行时状态**。Windows 一直是 `spawn`，macOS 从 3.8 起也是 `spawn`，所以这个坑主要砸在 Linux 上。

想确认自己当前环境用的是哪种，一行就够：

```python
import multiprocessing as mp
print(mp.get_start_method())   # 3.14 的 Linux 上会打印 forkserver
```

## 我是怎么把问题锁定到启动方式的

最开始我按数据问题排查，把输入换回升级前那批文件，照样报错，排除了数据。接着我怀疑是某个第三方库坏了，但脚本里根本没用第三方并发库，只有标准库 `multiprocessing`。

真正的转折是我在父进程和 worker 里各打印了一次 `CONFIG` 的 `id` 和内容：

```python
import multiprocessing as mp

CONFIG = {"root": "/data/docs"}

def probe(_):
    return id(CONFIG), dict(CONFIG)

if __name__ == "__main__":
    print("parent", id(CONFIG), CONFIG)
    print("start method:", mp.get_start_method())
    with mp.Pool(1) as pool:
        print("worker", *pool.map(probe, [None])[0])
```

在 3.13 的老环境里，两边的 `id` 和内容完全一致；在 3.14 的新环境里，`start method` 打印出 `forkserver`，worker 那边 `id` 变了、内容变成了空字典。同一份代码、同一份数据，唯一不同的就是解释器版本和它报告的启动方式——线索到这里就收敛了。回头看，如果一开始就先打印 `get_start_method()`，能省掉大半天。

## 修法一：main guard + initializer 把状态显式送进去

最干净的修法不是退回旧行为，而是承认"子进程是全新的"，把需要的东西显式传过去。`Pool` 的 `initializer` 和 `initargs` 就是干这个的：

```python
import multiprocessing as mp

CONFIG = {}

def _init_worker(root):
    # 每个 worker 启动时单独初始化自己的全局状态
    CONFIG["root"] = root

def convert(name):
    return f"{CONFIG['root']}/{name}"

if __name__ == "__main__":
    ctx = mp.get_context()   # 3.14 的 Linux 上就是 forkserver
    with ctx.Pool(
        4,
        initializer=_init_worker,
        initargs=("/data/docs",),
    ) as pool:
        print(pool.map(convert, ["a.md", "b.md"]))
```

关键在于：`initializer` 对**每一个** worker 都执行一次，所以 `CONFIG` 在每个子进程里都是各自独立、但内容正确的副本。这样一来"重复建连接"的问题也顺带解决了——每个 worker 只建自己那一份，而不是继承父进程已经建好的、却在线程模型下不该共享的那一份。

这套写法还有个隐含要求：传给 `initargs` 和任务函数的参数必须可被 pickle。配置路径、数字、字符串都没问题；但有些对象在 `fork` 时代"看着能用"，换成 `forkserver` 就原形毕露了：

```python
# 这些放到 initargs 或任务参数里，会直接抛 PicklingError / TypeError
with open("a.md") as fh:
    pool.apply_async(convert, (fh,))          # 文件句柄不可 pickle
pool.apply_async(convert, (lambda x: x,))     # lambda 不可 pickle
pool.map(convert, [some_local_function])      # 局部函数不可 pickle
```

如果你原来靠 `fork` 直接共享一个不可 pickle 的数据库连接对象，那就得改成在 worker 里按连接串重新建。这个改动看着麻烦，其实是好事：它把"哪些状态必须跨进程传递"这件事摆到了明面上，而不是藏在"反正 fork 会复制"的运气里。

## 修法二：确实要继承现场，就显式用 fork context

有些场景就是依赖"父子共享同一块内存现场"，比如父进程已经加载好一个很大的只读模型或大字典，再让子进程各读各的、完全不想再加载一遍。这时候可以显式指定 `fork`，把行为钉死，不再依赖版本默认值：

```python
import multiprocessing as mp

if __name__ == "__main__":
    ctx = mp.get_context("fork")   # 明确要复制父进程现场
    with ctx.Pool(4) as pool:
        print(pool.map(convert, ["a.md", "b.md"]))
```

但我不建议把它当默认答案。第一，`fork` 在多线程进程里不安全，父进程只要有别的线程在跑，子进程复制到的锁状态就可能是坏的，这也是 3.14 改默认值的初衷；第二，它不可移植，换到 Windows 或 macOS 就直接失效；第三，它把代码和"父进程恰好已经初始化好"这个隐含前提绑死，别人接手时很难看出这层依赖。

我的选择是：**能用 `initializer` 解决的就用 `initializer`，只有确实需要共享大块只读数据、且能保证父进程是单线程时，才显式 `fork`。**

## 一个自查清单

升级 Python 大版本后，我给自己留了这份检查表，专门排查多进程相关的隐性依赖：

- 入口是否有 `if __name__ == "__main__":` 保护？没有的话，`spawn`/`forkserver` 下必炸。
- worker 函数是否依赖了"父进程 import 后才赋值"的全局变量？依赖了就要改成 `initializer` 显式传。
- 传参、返回值、`initargs` 是否都能 pickle？
- 是否在父进程里建了连接、句柄、锁，然后指望子进程直接拿来用？改成每个 worker 自己建。
- 如果坚持用 `fork`，是否确认过父进程此时只有一个线程？

## 小结

这次排查最耗时的不是修，而是"没想到"。`fork` 在 Linux 上当了很多年的默认值，久到大家默认"子进程当然看得见父进程的变量"。Python 3.14 把默认换成 `forkserver`，本质是把这个容易出错的隐含假设拿掉了，逼你把状态显式传进去。症状看着五花八门——空配置、启动报错、连接重复建——其实都是同一句话：**子进程是一个新进程，不是父进程的分身。** 想清楚这一点，三种修法就都顺理成章了。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

