---
layout: post
title: "STM32H7P 换不换：85 GOPS NPU 与 320KB TCM 的振动节点取舍"
date: 2026-12-05 11:47:00 +0800
categories: 硬件设计
tags: STM32H7P 边缘AI TCM CMSIS-NN 嵌入式
description: "ST 新出的 STM32H7P 带 85 GOPS NPU 和 HSP，价格与 H72x 相当。我的三轴振动节点正要换芯：先算清小 MLP 与原始波形卷积的算力、内存账，再决定 320KB TCM 怎么切、NPU 值不值，附 F407/H7"
---

上个月我把实验室那台小风机的振动监测从「串口发原始波形、上位机画频谱」改成了板端出结论：MPU6050 三轴采样，手工算 RMS、峭度、八个频带能量，喂一个小 MLP 判正常/异常。当时那篇选型文章算的是 F103、F407 和 N6 的账。

这个月节点扩到三台设备——风机、水泵、减速机，采样率提到 3.2 kHz，每 10 ms 出一帧。F407 立刻不够看了：每帧三路 2048 点 FFT，M7 的 DSP 被吃满，Modbus 应答开始排队。我原本的计划是换 H723，直到 12 月 3 日看到 ST 论坛放出 STM32H7P：首款同时集成硬件信号处理器（HSP）和 Neural-ART NPU 的 STM32，NPU 吞吐量 85 GOPS，而官方说单价与 STM32H72x/3x 相当。第一反应是「同价还多两个加速器，那就换」。但把模型和内存的账认真算了一遍，结论没那么直接：NPU 和 HSP 加速的是两件完全不同的事，我的流水线只吃得起其中一件。

## 一、85 GOPS 不是给我的小 MLP 准备的

先分清两个候选模型。A 是我现在跑的：24 维手工特征进 MLP（24→64→32→4）。B 是我想尝试的：三轴各 2048 点原始波形直接进一维卷积（3→16→32→32，核宽 9，接 32→4 的全连接）。

每次推理的乘加次数是能手算的。A 大约 3712 次；B 是 2048×(3×16×9 + 16×32×9 + 32×32×9) 加最后一层，约 2920 万次。差四个数量级。

再对照 Cortex-M7 的 DSP 能力。SMLAD 一条指令做两个乘加，双发射，520 MHz 的理论峰值在每秒 20 亿次乘加这个量级，实际还要打折。A 哪怕每秒推理 1000 次，也只占峰值的千分之几，NPU 接过去纯属杀鸡用牛刀；B 只要每秒推理 100 次，就是每秒 29 亿次乘加，已经越过了 M7 的理论峰值——这才轮到 NPU 出场。

还有一层常被忽略的开销：NPU 每次推理都要走描述符、搬运、同步这一套固定流程。3712 次乘加的工作量，还没把流水线喂热就结束了，固定开销占比远比计算本身大。所以「85 GOPS」对我的 MLP 没有任何意义，它的甜区是「同一段数据高频反复做大量乘加」。

另外别把 NPU 想成「把 tflite 丢进去就能跑」。算子是否被支持、量化是不是 per-channel、张量布局是否连续，都会决定这一层是落在 NPU 上还是悄悄回退到 CPU；一旦来回搬数据，比纯 CPU 还慢。我的做法是先用 M7 的 DSP 指令把基线跑稳、把精度对齐，再评估换模型结构去迁就 NPU 值不值。顺便说一句，Cortex-M7 只有 DSP 扩展，没有 Helium（那是 M55/M85 上的东西），所以 H7P 加 HSP 本质上是给 M7 补上向量运算这块短板。

ST 自己在发布文里的例子也印证这一点：电弧故障断路器的模型从 M7 迁到 NPU 后，一块光伏板能处理的推理次数从 212 次提升到近 5300 次。注意那是持续、高频的推理负载，不是「一次算一点点」。

## 二、用脚本把内存账算死，再谈选型

上板才发现装不下是最常见的翻车方式，所以我把预算做成脚本，改模型结构就能立即看到数字。

```python
# tools/budget.py —— 部署前先在这里算清楚，别等上板才 OOM
from dataclasses import dataclass

@dataclass
class Layer:
    kind: str        # "dense" 或 "conv1d"
    in_ch: int
    out_ch: int
    k: int = 1       # 卷积核宽度；dense 记 1

def weights_bytes(net):
    w = sum(l.in_ch * l.out_ch * l.k for l in net)   # INT8 权重，1 字节
    b = sum(l.out_ch for l in net) * 4               # INT32 偏置
    return w + b

def macs(net, seq_len):
    total = 0
    for l in net:
        if l.kind == "conv1d":
            total += seq_len * l.in_ch * l.out_ch * l.k  # same padding，长度不变
        else:
            total += l.in_ch * l.out_ch
    return total

def peak_activation_bytes(net, seq_len):
    return max(seq_len * l.out_ch for l in net)

mlp = [Layer("dense", 24, 64), Layer("dense", 64, 32), Layer("dense", 32, 4)]
cnn = [Layer("conv1d", 3, 16, 9), Layer("conv1d", 16, 32, 9),
       Layer("conv1d", 32, 32, 9), Layer("dense", 32, 4)]

tests = [("MLP-24 特征", mlp, 1, 1000), ("1D-CNN 2048 点波形", cnn, 2048, 100)]
for name, net, seq, rate in tests:
    w = weights_bytes(net)
    a = peak_activation_bytes(net, seq)
    m = macs(net, seq)
    print(f"{name}: 权重+偏置 {w/1024:.1f} KB, 激活峰值 {a/1024:.1f} KB, "
          f"每次 {m/1e4:.0f} 万乘加, {rate} Hz 时 {m*rate/1e8:.1f} 亿乘加/秒")
```

跑出来的结果如下：

| 模型 | 权重+偏置 | 激活峰值 | 每次推理乘加 | 推理频率与每秒乘加 |
|---|---|---|---|---|
| MLP-24 特征 | 4.0 KB | 0.1 KB | 3,712 | 1 kHz → 371 万 |
| 1D-CNN 2048 点波形 | 14.4 KB | 64.0 KB | 2,920 万 | 100 Hz → 29.2 亿 |

两个模型都远小于 H7P 的内存：320 KB 紧耦合 RAM 加上 320 KB 带 ECC 的 AXI SRAM。也就是说，内存不是这次选型的决策点，真正决定的是「每次推理值不值得开 NPU」和「FFT 谁来算」。

但内存也不能只看单份。CNN 的 64 KB 激活峰值一旦要做双缓冲（DMA 写下一帧、NPU 读上一帧），就是 128 KB，正好吃满整个 DTCM。这也是我后面把大块激活放 AXI、只把热数据留在 TCM 的原因——预算脚本算的是下限，双缓冲和碎片才是真正把内存撑爆的东西。

## 三、320 KB TCM 怎么切才是重点

ST 的原文写得很具体：H7P 有 320 KB 紧密耦合 RAM，其中 192 KB 用于存指令，保证实时代码的确定性执行；另有 320 KB AXI SRAM（带 ECC），以及最多 2 MB 的双区 Flash。

TCM 的价值不在容量，在「零等待、不被 DMA 抢总线」。所以我不会把一切都丢进 TCM，而是按访问模式分区：

```c
/* app/vib_node.h —— 只写“放哪”，不写怎么算 */
#define WINDOW_LEN 2048

/* DTCM 128 KB：每 10 ms 都要读写，不能让 DMA 抢带宽 */
static __attribute__((section(".dtcmram"), aligned(32)))
int16_t g_ring[3][WINDOW_LEN];        /* 12 KB 三轴原始环形缓冲 */

static __attribute__((section(".dtcmram"), aligned(32)))
q15_t g_fft_buf[2 * WINDOW_LEN];      /* 8 KB FFT 输入/输出 */

/* ITCM 192 KB：每帧必跑的特征提取，取指零等待 */
__attribute__((section(".itcmtext")))
void vib_extract(const int16_t *w, q15_t *feat);
```

链接脚本对应的分区是这样划的（地址沿用 H7 的 TCM 布局，按你手上的 H7P 启动文件核对）：

```ld
MEMORY {
    ITCM (rx)  : ORIGIN = 0x00000000, LENGTH = 192K
    DTCM (rwx) : ORIGIN = 0x20000000, LENGTH = 128K
    AXI  (rwx) : ORIGIN = 0x24000000, LENGTH = 320K   /* 带 ECC，给 DMA 用 */
}
SECTIONS {
    .itcmtext : { *(.itcmtext) } > ITCM AT> FLASH
    .dtcmram  : { *(.dtcmram)  } > DTCM AT> FLASH
}
```

`AT> FLASH` 那一段不能省：代码最终还是要烧进 Flash，启动时由拷贝循环搬进 TCM，只写 `> ITCM` 链接能过、上电就跑飞。这是我第一次给 H7 分 TCM 时踩过的坑。

分区理由也很实际：如果把 AD 数据环形缓冲放在 AXI SRAM，DMA 搬运时会和 CPU 抢同一段总线，抖动几微秒；在 10 ms 周期里看不出来，但一旦把控制环也搬到这颗片子上，几微秒的抖动就是实打实的 deadline 风险。热数据进 DTCM、热代码进 ITCM，剩下的日志和大块缓冲放 AXI，各取所需。

这里还要说清 TCM 和 cache 的区别，别把两件事混在一起。H7 的 AXI 区域走 L1 cache，命中很爽、未命中就要等；TCM 是直接旁路 cache 的，访问延迟固定、可预测，所以「确定性」来自旁路而不是速度。代价是 TCM 不能 cache 别处的数据，容量又小，才需要像上面这样精打细算地切。

## 四、真正该用的是 HSP，不是 NPU

HSP 在 STM32U3 上已经出现过，ST 说它在快速傅里叶变换以及矩阵、向量运算上有明显优化，实验室里用 H7P 的 HSP 跑数字电源的控制环、计量和信号处理，结果几乎与 Cortex-M85 加 M-Profile 向量扩展持平。

这正好是我这条流水线的形状：每 10 ms 三路 2048 点 FFT、八个频带的能量累加、少量矩阵乘，全是规则的小规模向量运算。它不是 NPU 的甜区，但是 HSP 的甜区。

所以重排后的分工是：定时器触发 ADC，DMA 把数据送进 DTCM 环形缓冲；HSP 做 FFT 和频带能量；M7 只做后处理、判决和 Modbus/CAN 通信，顺带把控制环也接过来。之前 F407 上「FFT 吃满 CPU、通信排队」的局面，靠 HSP 就能解开，根本不需要动神经网络。

用 HSP 也有前提：数据要按它偏好的布局连续摆放，q15 的定标要全链路统一，不能指望编译器自动向量化就把活干了。我先把 FFT 输入从 float 改成 q15、把三轴数据按块连续排好，才真正吃到红利；否则 HSP 大半时间在等数据，和 M7 软件跑没什么两样。

## 五、把四颗芯片摆在一起看

| 芯片 | 加速器 | 片上内存 | 对我这个节点意味着什么 |
|---|---|---|---|
| STM32F407（现役） | 无，168 MHz Cortex-M4F | 192 KB SRAM / 1 MB Flash，无 TCM | 手工特征够用，FFT 吃满 CPU |
| STM32H723（原计划） | 无 NPU、无 HSP | 常规 H7 内存布局 | FFT 还是压在 M7 上，只是余量更大 |
| STM32H7P | 85 GOPS Neural-ART（N6 的精简版）+ U3 同款 HSP，520 MHz M7 | 320 KB TCM（192 KB 给指令）+ 320 KB AXI（ECC）+ 2 MB 双区 Flash | 控制、FFT、中量 AI 混跑；无以太网/显示控制器/GPU |
| STM32N6 | 完整 Neural-ART NPU | 大容量 RAM、无片内 Flash | 纯视觉/纯 AI，板上还得挂外部存储 |

除了加速器，H7P 还有两点对我这种装在电柜里的节点是实打实的：它是 H7 系列最强的定时器组合，两个高分辨率定时器最多 24 个通道、三个电机控制定时器、四个 12 位 ADC 最多 44 个通道；以及首个裸焊盘 LQFP 封装，官方给的数据是 350 MHz、125 ℃、CPU 满载下可稳定工作 10 年。反过来也要看清它砍掉了什么：没有以太网、没有显示控制器、没有 GPU——要联网上云就得外挂 PHY，或者干脆换型号。

定位也要分清。ST 自己说，需要更高专用性的电机控制和数字电源，应该看同批发布的 STM32G5；H7P 的定位是在保持通用 Cortex-M7 的同时，把新应用里最关键的那部分能力带上。所以它不是「AI 专用片」，而是一颗补齐了信号处理和轻量推理的通用 H7。

## 小结

把账算完，我的结论是三条：

1. 继续用手工特征加小 MLP：不用为 NPU 换芯，F407 都够。但 FFT 已经压不住，H7P 的 HSP 是正当理由，NPU 空着也不亏——它和 H72x 同价。
2. 想上原始波形卷积、推理频率到百赫兹级：H7P 的 NPU 才从「闲置」变成「刚需」，每秒 29 亿次乘加不是 M7 能扛的。纯视觉、纯大模型推理就去 N6。
3. 需要以太网或屏幕：H7P 明确没有，别在这颗片子上做方案。

选型最怕的是被参数表牵着走。85 GOPS 很显眼，可对一个 3712 次乘加的模型来说，它和 0 没区别；真正让我决定换板子的，是每帧三路 FFT 这个朴素的需求。我最后订的是 H7P，理由不是那 85 GOPS，而是同价拿到了 HSP 和更大的 TCM——NPU 当赠品，哪天模型换成原始波形卷积，它自然就用得上了。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

