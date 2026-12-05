---
layout: post
title: "用 watchdog 写一个目录增量备份小工具：防文章和博客仓库被误删"
date: 2026-12-06 06:02:00 +0800
categories: 项目
tags: Python watchdog 文件备份 自动化 pathlib
description: "上个月清理草稿时一条 rm 通配符多删了当天文章源文件，CSDN 上有正文、本地没了 front matter。于是我写了一个基于 watchdog 的目录监听备份工具：事件去抖、mtime+size 增量判断、原子写入、只增不删，并说清为"
---

上个月我在清理 `articles/` 里过期的草稿，手一滑把通配符写宽了：本来想删 `2026-11-2*.md` 里几个作废的，结果连当天刚写完、还没发布的那篇也一起干掉了。CSDN 草稿箱里还留着正文，但本地的 front matter、tags、slug 全没了，只能从博客站的历史页面把那段 front matter 手动抄回来。

那次之后我意识到，自动化脚本能替我发文章，却不能替我保存文章。git 只保护已经提交的东西，而我的发文流程恰恰是「先生成文件、再发布、最后才想起来提交」。中间这段时间里，`articles/` 和 `blog-repo/_posts/` 其实是裸奔的。于是这个周末我写了一个小工具：盯着这两个目录，一有变化就把变更增量同步到另一块盘，全程不删任何东西。

## 先把边界钉死：它不做什么

动手前我先列了一份「不做」清单，这部分比功能本身更重要：

- **不删除目标目录里多出来的文件。** 备份工具最危险的失败模式不是漏备份，而是把源目录的误删同步成目标目录的误删，等于把唯一的副本也删了。所以我只做「源有则同步、源无则记一笔孤儿日志」，删不删由人决定。
- **不接管 git。** `blog-repo/` 是 git 仓库，备份只复制工作区文件，不碰 `.git/`，避免把锁文件、临时对象复制成一堆坏副本。
- **不压缩、不打包。** 压缩包看着省事，但恢复时要先解开才知道里面是什么；一份一文件的平铺副本，恢复时直接拖回去就行。

这个边界决定了后面所有实现细节：增量判断只看「源文件是否比目标新」，同步动作只会新建和覆盖，绝不会出现删除调用。

## 目录结构与依赖

整个项目用 uv 管，只有一个第三方依赖 `watchdog`，其余都是标准库：

```
backup-watcher/
├── pyproject.toml
├── src/bw/
│   ├── __init__.py
│   ├── main.py        # 命令行入口
│   ├── watcher.py     # 监听 + 去抖
│   ├── planner.py     # 增量判断 + 原子复制
│   └── __main__.py
└── tests/test_planner.py
```

`pyproject.toml` 里只写必要的元数据：

```toml
[project]
name = "bw"
version = "0.1.0"
requires-python = ">=3.11"
dependencies = ["watchdog>=4.0"]

[project.scripts]
bw = "bw.main:main"
```

为什么用 `src/` 布局而不是把代码平铺在根目录？因为要写测试。`src/` 布局能保证测试导入的是安装后的包，而不是碰巧在当前目录里的同名文件——我之前在别的项目里踩过这个坑：本地测试通过，装到别处就 `ImportError`，就是因为根目录那个文件把真正的包盖住了。

## 监听：事件去抖比想象中重要

`watchdog` 的用法本身很简单，难的是处理编辑器保存文件时那一连串事件。VS Code 保存一个文件往往不是一次 `write`，而是「写临时文件 → 重命名覆盖 → 再改 mtime」，会连续触发 `created`、`moved`、`modified` 好几个事件。如果每个事件都触发一次全量扫描，一个文件保存就能让备份进程空转好几轮。

所以我给每个路径加了一个独立的去抖定时器：同一个文件在 1.5 秒内的事件只算一次，真正处理时再统一跑一轮扫描。

```python
import threading
from watchdog.events import FileSystemEventHandler

class DebouncedHandler(FileSystemEventHandler):
    IGNORE_SUFFIX = (".tmp", ".swp", ".crdownload", ".goutputstream", ".part")

    def __init__(self, on_change, delay=1.5):
        self.on_change = on_change
        self.delay = delay
        self._timers = {}
        self._lock = threading.Lock()

    def _schedule(self, path):
        if path.endswith(self.IGNORE_SUFFIX):
            return
        with self._lock:
            old = self._timers.pop(path, None)
            if old:
                old.cancel()
            t = threading.Timer(self.delay, self._fire, args=(path,))
            t.daemon = True
            self._timers[path] = t
            t.start()

    def _fire(self, path):
        with self._lock:
            self._timers.pop(path, None)
        self.on_change(path)

    def on_created(self, event):
        if not event.is_directory:
            self._schedule(event.src_path)

    def on_modified(self, event):
        if not event.is_directory:
            self._schedule(event.src_path)

    def on_moved(self, event):
        if not event.is_directory:
            self._schedule(event.dest_path)
```

两个细节值得单独说。第一，`timer.daemon = True` 必须加，否则程序退出时会被还在倒计时的线程拖住，按 Ctrl+C 要等好几秒。第二，`on_moved` 我取的是 `dest_path`——编辑器「先写临时文件再改名覆盖」时，真正需要备份的是改名后的目标文件，源临时文件往往已经被删了。

去抖延迟取 1.5 秒也是权衡过的：太短，编辑器那串事件还没结束就开始扫描，可能拷到半截文件；太长，我改完一篇文章要等好几秒才看到备份完成，体验上不放心。1.5 秒大致覆盖了 VS Code 保存一篇文章的完整事件序列，又不至于让反馈变得迟钝。如果哪天换成保存更频繁的编辑器，这个值在构造函数里改一下就行。

另外，网络盘和部分虚拟文件系统不支持 inotify/ReadDirectoryChangesW 的原生事件，这时候要用 `PollingObserver`，代价是定时轮询。这个工具的默认实现留了一个开关，后面讲命令行时再说。

## 增量判断：mtime+size 足够，哈希按需开

第一版我偷懒，每次事件都整目录复制，几十个 markdown 文件也还行。但博客站的 `_posts/` 里历史文章越来越多，每次全量复制既慢又磨损目标盘。第二版加了增量判断。

判断逻辑分两档：默认比较 `(size, mtime_ns)`，两个都相同就跳过；对特别重要的文件可以开 `--hash`，用 SHA-256 兜底。为什么默认不用哈希？因为哈希要把整个文件读一遍，对几十 KB 的 markdown 是浪费；而 `copy2` 会保留源文件的修改时间，所以复制完之后两边 `mtime_ns` 天然一致，下一轮能正确跳过，不会出现「每次都重拷」的问题。

```python
import hashlib
import os
import shutil
from pathlib import Path

def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def same_file(src: Path, dst: Path, use_hash: bool = False) -> bool:
    if not dst.exists():
        return False
    s, d = src.stat(), dst.stat()
    if s.st_size != d.st_size:
        return False
    if use_hash:
        return _sha256(src) == _sha256(dst)
    return s.st_mtime_ns == d.st_mtime_ns

def _atomic_copy(src: Path, dst: Path) -> None:
    part = dst.with_name(dst.name + ".part")
    shutil.copy2(src, part)   # 保留 mtime，下一轮可直接跳过
    os.replace(part, dst)     # 同一盘内是原子替换

def run_once(src_root: Path, dst_root: Path, use_hash: bool = False):
    copied = skipped = 0
    src_files = {
        p.relative_to(src_root)
        for p in src_root.rglob("*")
        if p.is_file() and ".git" not in p.parts
    }
    for rel in sorted(src_files):
        src, dst = src_root / rel, dst_root / rel
        if same_file(src, dst, use_hash):
            skipped += 1
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        _atomic_copy(src, dst)
        copied += 1
    orphans = [
        p.relative_to(dst_root)
        for p in dst_root.rglob("*")
        if p.is_file() and p.relative_to(dst_root) not in src_files
    ]
    return copied, skipped, orphans
```

`_atomic_copy` 里先写 `.part` 再 `os.replace`，是为了防止「备份到一半断电」留下半个文件。`os.replace` 在同一块盘内是原子操作，要么是旧文件、要么是新文件，不会出现写了一半的残缺副本——备份工具最怕的就是这种看起来存在、其实打不开的文件。跨盘时 `os.replace` 会退化成复制加删除，但目标目录本来就在同一块备份盘上，不受影响。

至于孤儿文件，只记日志不删除。真要我清理，我会先看日志确认，再用单独的 `bw prune --dry-run` 跑一遍。

## 三种备份方案的取舍

写之前我对比过几种现成方案，最后选自己写，原因都在这张表里：

| 方案 | 增量能力 | 误删防护 | 实现成本 | 适合场景 |
|---|---|---|---|---|
| robocopy /MIR 定时任务 | 有，按时间戳 | **无**，/MIR 会把删除同步过去 | 低 | 目标盘可随时重建的场景 |
| rsnapshot / 硬链接快照 | 有，按快照轮转 | 有，历史快照可回溯 | 中，需 Linux | 服务器整机备份 |
| 本工具（watchdog + 只增） | 有，mtime+size | 有，从不删除 | 低，一个周末 | 本机小目录、发布流程中间态 |

`robocopy /MIR` 的问题不在速度，而在语义：它把「镜像」当成目标，源删了它也跟着删。对博客仓库这种「发布前还没进 git」的目录，这恰恰是最危险的行为。rsnapshot 思路很好，但它是 Linux 生态的工具，我的机器是 Windows，为了几十个文件去折腾 WSL 挂载不值得。自己写的工具虽然简陋，但语义完全可控，出了问题看得懂源码。

## 跑起来与几个 Windows 细节

入口用 argparse 收三个参数，启动时先做一次全量扫描，再挂上监听：

```python
import argparse
import time
from pathlib import Path

from watchdog.observers import Observer
from watchdog.observers.polling import PollingObserver

from .planner import run_once
from .watcher import DebouncedHandler

def main(argv=None):
    ap = argparse.ArgumentParser(prog="bw")
    ap.add_argument("watch", nargs="?", default="watch")
    ap.add_argument("--src", type=Path, required=True)
    ap.add_argument("--dst", type=Path, required=True)
    ap.add_argument("--hash", action="store_true")
    ap.add_argument("--poll", action="store_true", help="网络盘用轮询")
    args = ap.parse_args(argv)

    def sync():
        copied, skipped, orphans = run_once(args.src, args.dst, args.hash)
        print(f"copied={copied} skipped={skipped} orphans={len(orphans)}")

    sync()
    observer = PollingObserver(timeout=2) if args.poll else Observer()
    observer.schedule(DebouncedHandler(sync), str(args.src), recursive=True)
    observer.start()
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        observer.stop()
        observer.join()
```

实际运行时大概是这样：

```bash
uv run bw watch --src "C:/Users/赵建华/.workbuddy/csdn-auto/articles" \
                --dst "E:/backup/csdn-auto/articles"
```

这里有两个和本机环境强相关的点。第一，路径里有中文用户名，`pathlib` 全程按 Unicode 处理，只要不用 `os.system` 拼字符串就没问题；但日志要显式指定编码，`logging.FileHandler(log, encoding="utf-8")` 不能省，否则在 GBK 默认编码下写日志会抛 `UnicodeEncodeError`。第二，备份盘在 E:，跨盘复制比同盘慢，所以我没开 `--hash`，靠 mtime 判断足够快。

日志我按天切，文件名里带日期，同步结果、孤儿文件、异常各占一行，方便周末翻一遍就知道「这周备份到底有没有在动」。这比盯着控制台输出靠谱：后台运行时控制台是看不见的，日志是唯一的证据。

至于开机自启，我的做法是先只在前台跑：写文章、发布的时候开着窗口，看到 `copied=1` 这种输出就安心。确实想常驻，再交给「任务计划程序」在登录时启动 `uv run bw watch`，不用 NSSM 包服务——为一个几十行的小工具装个服务管理器，收益和复杂度不成比例。

## 小结

这个工具一共不到两百行，但把「备份」这件事最容易搞错的三处都守住了：**只增不删**保证源目录的误操作不会传染到备份；**原子写入**保证备份里不会出现半个文件；**mtime+size 增量**保证它跑得足够轻，不会因为文件变多而每次都全量复制。

它解决不了所有问题——没有历史版本、没有异地容灾、也没有校验恢复演练。但对我这种「每天自动生成文章、发布前本地还是裸奔」的流程来说，它补上的正好是那段最脆弱的窗口期。下一步我打算给它加一个 `bw verify` 子命令，把源和目标逐文件比一遍哈希，每周跑一次，至少能确认「备份是能打开的」。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

