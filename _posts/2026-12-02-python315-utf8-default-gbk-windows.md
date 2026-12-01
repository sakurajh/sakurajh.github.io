---
layout: post
title: "Python 3.15 默认 UTF-8 后，Windows 脚本读 GBK 文件的排查"
date: 2026-12-02 06:02:00 +0800
categories: 踩坑修复
tags: Python 3.15 UTF-8 PEP 686 Windows 编码
description: "Python 3.15 按 PEP 686 把 UTF-8 模式设为默认，Windows 上不写 encoding 的 open() 不再跟随 cp936。我的一组自动化脚本因此早上六点崩在 UnicodeDecodeError，而 CI "
---

十二月初我把本机 Python 从 3.13 换成了 3.15。动机很简单：3.15 在 10 月 9 日已经正式发布，新加的显式惰性导入和 frozendict 我迟早要用，早点在真实脚本上跑一遍比以后集中迁移省事。换完之后我跑了测试，全绿；又手动点了两次脚本，也都正常。于是我就没再管它。

结果第二天早上六点，定时任务照常启动，日志里却是一行 `UnicodeDecodeError: 'utf-8' codec can't decode byte 0xd6 in position 0`。同一份代码，前一天在 3.13 上跑得好好的，CI 里也一直是绿的，只在本机升级之后崩了。更别扭的是，它不是每次都崩——有的脚本正常，有的读完配置就挂，有的要处理到第三个文件才挂。

这篇就把这次排查完整记下来：错在哪一步、为什么 CI 没发现、以及最后怎么改才不是"把 UTF-8 关掉了事"。

## 一、先别怀疑代码：报错位置在"读文件"而不是"解析"

第一反应我以为是数据坏了。0xd6 这个字节单独看确实不是一个合法的 UTF-8 起始字节，我就去翻了那个被读的文件。它是一个从旧系统导出的 CSV，用记事本打开中文完全正常，用十六进制看，"中"字确实是 `D6 D0` 两个字节——这是 GBK 的编码，不是 UTF-8。

也就是说，数据没坏，是**解码方式**变了。我的脚本里那行读取是这样写的：

```python
with open(csv_path, "r", newline="") as f:
    rows = list(csv.reader(f))
```

没写 `encoding`。在 Python 3.13 的 Windows 上，这一行会按系统区域设置的编码去解码，中文系统就是 cp936，也就是 GBK 的超集；文件恰好是 GBK 导出的，所以能读通。到了 3.15，同样的代码默认按 UTF-8 解码，遇到 `D6 D0` 自然就抛异常了。

这一步想明白之后，剩下的问题就很清楚了：不是我的代码写错了，是"不写 encoding 时用什么编码"这个默认值变了。

## 二、根因：PEP 686 让 UTF-8 模式成为默认

Python 3.15 的"新变化"文档里，PEP 686 是列在发布重点里的：Python 现在使用 UTF-8 作为默认编码，不再依赖系统环境。原文还有一句很关键的限定——这项设置**只在没有给出 `encoding` 参数时**生效，最佳做法是始终显式提供编码。

以前的链路是这样的：

| 版本 | `open()` 不写 encoding 时的行为 | 中文 Windows 上的实际编码 |
|---|---|---|
| 3.13 及更早（未开 UTF-8 模式） | 跟随区域设置 | cp936（GBK 超集） |
| 3.15（UTF-8 模式默认开启） | 固定 UTF-8 | UTF-8 |

官方文档给的理由很朴素：UTF-8 已经是文本交换的事实标准，网页、源码、配置文件绝大多数都是 UTF-8，跟着系统区域走反而制造了大量跨平台乱码。这个方向本身没错，问题是它把很多"当年偷懒没写 encoding、碰巧能跑"的代码一次性暴露了出来，我的脚本就是其中之一。

顺带解释一下为什么这个改动影响面比想象中大：UTF-8 模式不是一个只作用于 `open()` 的开关，它是一个解释器级的行为，受它影响的文本 I/O 都会跟着变成 UTF-8。所以除了 `open()`，`pathlib.Path.read_text()` 不传 encoding、`subprocess` 用 `text=True` 时编码文本输出，都会一起变。我后面那张表会把踩到的几类都列出来。

## 三、定位工具：让解释器自己把漏写的 encoding 找出来

靠肉眼看几百个 `open()` 不现实。Python 3.10 起就有一个专门干这件事的开关 `-X warn_default_encoding`，它会对"使用了默认编码的文本 I/O"发 `EncodingWarning`。3.15 里我更应该用它，因为默认值变了，凡是没写 encoding 的地方现在都是风险点：

```bash
# 临时打开编码警告，跑一遍会读写文件的那条命令
python -X warn_default_encoding -W error::EncodingWarning -m mytool --check

# 也可以只用环境变量，不改命令行
set PYTHONWARNDEFAULTENCODING=1
```

加上 `-W error::EncodingWarning` 之后，警告直接变成异常，第一次踩到默认编码就停下，位置精确到行，比等到运行到一半再崩好排查得多。我删掉 `-X` 和 `-W` 两个参数逐个脚本跑，一份清单就出来了：三个读 CSV 的、两个读配置的、一个用 `subprocess` 抓老工具输出的。清单不长，但每一个都是定时任务里会真的走到的路径。

这里有个经验值得记：**别只盯 `open()`**。我第一次修完 `open()` 就以为完事了，结果那个调外部程序的脚本还是坏——因为它用 `text=True` 接子进程输出，子进程按中文控制台代码页吐 GBK 字节，父进程按 UTF-8 解码，报错位置在完全不相干的一行。

## 四、四类受损场景，一张表摊开

| 场景 | 3.14 之前（中文 Windows） | 3.15 默认 | 正确写法 |
|---|---|---|---|
| 读旧系统导出的 GBK CSV | 靠 cp936 碰巧成功 | `UnicodeDecodeError` | `encoding="gb18030"` 或先探测 |
| 写 CSV 给同事用 Excel 打开 | cp936 写出，Excel 正常 | UTF-8 无 BOM，中文变乱码 | `encoding="utf-8-sig"` |
| `subprocess(text=True)` 抓 GBK 控制台输出 | 按区域设置解码 | 按 UTF-8 解码失败 | 显式 `encoding="gb18030"` / `errors="replace"` |
| 读记事本"UTF-8 带 BOM"保存的 JSON | `utf-8` 解码后多一个 `\ufeff` | 同样多 `\ufeff`，`json` 报错 | `encoding="utf-8-sig"` |

前两类是这次真正改到的；后两类是我在排查时顺手确认的"既有坑"，只是 3.15 之后更容易被撞上。特别说一下 GBK 和 gb18030 的区别：gb18030 是 GBK 的超集，能解码 GBK 的全部字节，还能覆盖更多生僻字和少数民族文字。要做兜底，用 gb18030 比写 gbk 更稳，不会出现"大部分文件能读、个别生僻字报错"的情况。

## 五、修复：三条规则加一个小工具

我没有在一个个调用点零散地补 encoding，而是定三条规则，然后把跨编码的场景收敛到一个函数里：

1. **外部数据按来源编码读**。对方系统告诉我导出的是 GBK，就写 `gb18030`；不确定就探测，但探测只允许出现在边界处。
2. **程序内部交换统一 UTF-8**。自己的配置、缓存、日志一律 UTF-8，不给默认值留空间。
3. **给人和 Excel 的产物用 `utf-8-sig`**。带 BOM 的 UTF-8 是 Excel 在中文环境里唯一能稳定识别中文的写法，代价只是文件头多三个字节。

按这个思路，读取旧数据的地方收敛成：

```python
from pathlib import Path

def read_external_text(path: Path) -> str:
    """读取来源编码未知的中文文本：UTF-8 优先，GB 系兜底。"""
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "gb18030"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise UnicodeDecodeError("utf-8/gb18030", raw, 0, len(raw), "无法识别编码")

def write_csv_for_excel(path: Path, text: str) -> None:
    # Excel 认 BOM，不认裸 UTF-8
    path.write_text(text, encoding="utf-8-sig", newline="")
```

`read_bytes()` 再 `decode()` 的顺序很重要：先拿字节，再按候选编码试，失败就换下一个，最后才抛错。这样不会出现"读到一半才发现编码不对、文件句柄状态说不清"的问题。子进程那处则改成显式传 `encoding="gb18030", errors="replace"`——老工具的输出本来就不是给机器解析的，宁可把解码不了的字节替换掉，也不要让整个采集任务挂掉。

## 六、为什么不干脆把 UTF-8 模式关掉

文档确实给了退路：设 `PYTHONUTF8=0` 或命令行加 `-X utf8=0`，就能恢复旧行为。我在排查时也用过，但只用它来验证假设——关掉之后脚本立刻恢复正常，这就证明了根因。

不把它当修复方案，原因有三个。第一，关掉开关只是把问题藏回代码里，下次换机器、换系统区域、换 CI 镜像，同样的坑还会出现，而且更难查。第二，UTF-8 是方向，3.15 只是把默认值拨正，越往后越不可能指望"关掉就好"。第三，如果只是某一个模块暂时没法改，Python 3.10 起支持 `encoding="locale"` 这个特殊值，可以在单个调用点保留旧行为，颗粒度比全局关掉小得多，也不会影响子进程。

我的做法是：`PYTHONUTF8=0` 只留在排查脚本里，不进任何生产配置；真正修复靠上面三条规则。修完之后把 `-X warn_default_encoding` 留在本地测试脚本里，以后再加文件读写时，它会替我盯着。

## 小结

这次事故没有一行业务逻辑出错，全部来自一个"以前碰巧能跑"的默认值。我现在把升级 Python 小版本当成一次需要单独验证的变更：先跑一遍编码警告，再检查子进程和 CSV 导出这两类最容易漏的路径，最后才敢让定时任务接管。

值得记住的其实就一句话：**默认值不是承诺，显式才是**。`open()` 少写一个 `encoding`，当时省下的是五个字符，事后要还的是一个早上六点的告警和半天的排查。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

