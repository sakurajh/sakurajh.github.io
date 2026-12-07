---
layout: post
title: "电池供电的振动节点怎么休眠：STM32 STOP2、Standby 与 RTC 唤醒取舍"
date: 2026-12-08 06:02:00 +0800
categories: 硬件设计
tags: STM32 低功耗 STOP2 RTC唤醒 嵌入式
description: "振动节点从 USB 供电改电池后，我按 STM32 低功耗模式重算了电流账：为什么最后选 STOP2 + RTC 唤醒而不是 Standby，LPUART 唤醒要配哪些时钟，以及 EXTI 挂起标志、调试器这些会让功耗翻倍的真坑。"
---

实验室那三台振动节点（风机、水泵、减速机）之前一直挂在 USB 口上，线缆沿着机柜绕了一大圈。十一月我打算把其中一台改成 18650 加一块小太阳能板，真正做成无线节点。改之前先按各模式的电流和占空比做了一张预算表，算完发现：如果沿用现在「ADC 连续采、主循环轮询」的写法，电池几天就会被吃光——不是因为采样费电，而是因为主循环空转的那段时间全都在 mA 级。

十二月初看到 ST 社区那篇 STM32U3B5/U3C5 的选型文，里面给的数很有参考价值：10 µA/MHz 的动态功耗、Stop3 低至 1.6 µA、Standby 0.45 µA。U3 是首款基于近阈值设计、带自适应电压调节（AVS）的 STM32，把低功耗这一档又往下压了一截。不过我手上是 U575 和 F407 的板子，换芯片之前，得先把「怎么睡、怎么醒」这套逻辑在自己板子上写对。这篇就讲这次改造里做的取舍。

## 一、先把电流账算成一道算术题

低功耗不是「打开某个开关」，而是一道平均电流题：

```
I_avg = (I_run × t_run + I_sleep × t_sleep) / (t_run + t_sleep)
```

节点每 10 分钟采 2 秒、算一帧特征、可能发一次 LoRa/4G，剩下约 598 秒都在等。看起来「睡」占绝对多数时间，但真正决定续航的是三项：运行电流、睡眠电流，以及**每次唤醒的固定开销次数**。很多人只盯着睡眠电流那一栏，忽略了第三项。

STM32 的低功耗档位从浅到深大致这样（电流给的是手册量级，不是我这块板子的实测值）：

| 模式 | 内核与时钟 | SRAM / 寄存器 | 可唤醒源 | 醒后时钟状态 | 手册电流量级 | 唤醒耗时量级 |
|---|---|---|---|---|---|---|
| Run | 全开 | 保持 | — | 正常 | 十几 mA | — |
| Sleep | 内核停、外设时钟在 | 保持 | 任意中断 | 原时钟 | 几 mA | µs 级 |
| Stop0/1/2 | 全停 | 保持（各档保留范围不同） | EXTI 任一线 | 退回 HSI16/MSI，PLL 关闭 | 几 µA | 几 µs 到几十 µs |
| Standby | VCORE 断电 | 仅备份域（RTC、备份寄存器） | WKUP 引脚、RTC | 等同复位 | 约 1 µA 甚至更低 | ms 级 |
| Shutdown | 连 BOR 都关 | 仅备份域 | 特定引脚 | 等同上电复位 | 亚 µA | ms 级 |

关键结论藏在第五、六列：Stop 之后 PLL 是关的，醒来必须重建时钟树；Standby 干脆按复位走，程序从头开始跑。这两件事决定了后面的代码结构，也决定了「更深的睡眠」不一定更快。

## 二、为什么最终落在 STOP2，而不是 Stop0

Stop0 和 Stop2 的差别不在唤醒源，而在保留什么、漏多少。以 U5 为例，STOP2 下 SRAM2 的内容保留，其余 SRAM 丢失，调节器切到更低功耗的档位。所以我把整帧采样缓冲、特征数组、IIR 滤波器的历史状态都显式放进 SRAM2 段：

```c
/* 这些东西必须活过 STOP2，否则醒来基线清零、滤波从头收敛 */
static int16_t  frame_buf[FRAME_LEN]  __attribute__((section(".sram2")));
static float    vib_baseline           __attribute__((section(".sram2")));
static uint32_t boot_count             __attribute__((section(".sram2")));
```

为什么不是 Stop3？Stop3 漏电更低，但保留的 SRAM 更少、唤醒更慢。我的帧缓冲加特征数组刚好塞得进 SRAM2，再深一档就要把状态搬去备份寄存器，写回读出都是额外开销。节点每 10 分钟醒一次，这个占空比下 Stop2 的几微安已经够用，「为了再省 1 µA 去做状态搬运」不划算。

进 STOP2 之前有几件事必须做干净，少一件就会出现「睡了但没睡成」：

```c
static void node_prepare_sleep(void)
{
    lis3dh_set_odr(LIS3DH_POWER_DOWN);      /* 传感器不睡，它自己就漏电 */
    HAL_ADC_Stop_DMA(&hadc1);
    while (HAL_ADC_GetState(&hadc1) != HAL_ADC_STATE_READY) { }

    __HAL_GPIO_EXTI_CLEAR_IT(ACC_INT_PIN);  /* 不清挂起标志，醒来立刻又进中断 */
    __HAL_PWR_CLEAR_FLAG(PWR_FLAG_WU);
    HAL_RTCEx_DeactivateWakeUpTimer(&hrtc); /* 重设前先停，避免计数残留 */

    /* CK_SPRE = 1 Hz，600 次即 600 秒；16 位计数器最长约 18 小时 */
    HAL_RTCEx_SetWakeUpTimer_IT(&hrtc, 600, RTC_WAKEUPCLOCK_CK_SPRE_16BITS);
    HAL_SuspendTick();                      /* SysTick 在 STOP 下不走，先挂起 */
}

static void node_resume_from_stop(void)
{
    HAL_ResumeTick();
    SystemClock_Config();                   /* 醒来内核跑 HSI16，必须重锁 PLL */
    HAL_RTCEx_DeactivateWakeUpTimer(&hrtc);
    MX_LPUART1_UART_Init();                 /* LPUART 内核时钟刚被换过，重配 */
    lis3dh_set_odr(LIS3DH_ODR_100HZ);
}
```

`SystemClock_Config()` 这一行最容易被删掉。STOP 退出后内核默认跑 HSI16，外设时钟全被重置成复位值，ADC 的分频、UART 的波特率都会错，表现出来就是「醒来第一帧数据全是噪声」或者串口发乱码。F4 系列写法略有不同（`HAL_PWR_EnterSTOPMode(PWR_LOWPOWERREGULATOR_ON, PWR_STOPENTRY_WFI)`），但「醒来重建时钟」这一步是共通的。

## 三、Standby 更省，但代价是每次醒来都从零开始

Standby 的吸引力很直接：电流比 Stop 低一个档，RTC 定时唤醒同样可用。但它的语义是「VCORE 断电」，SRAM 全丢，唤醒走复位路径，`main()` 从第一行重新执行。

这带来一个隐性成本：滤波器和基线状态没了。我的振动判据是「相对本机基线的偏移」，如果每次唤醒都冷启动，前几帧只能重新建立基线，这段时间的误报率明显上升。要绕过它，就得把状态存到备份寄存器（数量有限，型号不同从十几个到几十个 32 位不等）或者备份 SRAM，醒来再恢复——这就是用代码复杂度换那一点电流。

我的取舍规则写成了下面这张对照表：

| 判断维度 | 选 STOP2 | 选 Standby |
|---|---|---|
| 唤醒周期 | 秒级到十分钟级 | 小时级、天级 |
| 需要保留的状态 | 滤波器历史、帧缓冲 | 只有几个计数器 |
| 可接受的唤醒延迟 | 几十 µs | ms 级（反正要重新初始化） |
| 代码复杂度 | 低，主循环续跑 | 高，要写「断电前保存、上电后恢复」 |
| 调试难度 | 低，断点还在 | 高，等于每次重启 |

Standby 的状态保存可以这样写，备份寄存器在 RTC 域，断电不掉：

```c
void node_save_stats(uint32_t peak, uint32_t count)
{
    HAL_RTCEx_BKUPWrite(&hrtc, RTC_BKP_DR1, peak);
    HAL_RTCEx_BKUPWrite(&hrtc, RTC_BKP_DR2, count);
}

/* 启动时先问一句：这次上电是冷启动，还是 Standby 醒来的？ */
if (__HAL_PWR_GET_FLAG(PWR_FLAG_SB)) {
    __HAL_PWR_CLEAR_FLAG(PWR_FLAG_SB);
    restore_stats_from_backup();
}
```

如果没有 `PWR_FLAG_SB` 判断，Standby 唤醒会被当成冷启动，备份寄存器里的数虽然还在，但代码根本不会去读它。

## 四、真正省电的不是睡得更深，是醒得更少

做完 STOP2 之后我又算了一遍账，发现睡眠电流已经不是大头，**唤醒次数**才是。每醒一次，哪怕只醒 20 ms，也是在十几 mA 的电流下跑，几十次误唤醒就能吃掉一整天的睡眠收益。

所以第二步是把 RTC 定时唤醒降级为「兜底」，主唤醒源换成加速度计的中断脚：只有真正有振动时才让 MCU 起来采样，平时连 RTC 都不需要那么勤。LIS3DH 这类片子可以配阈值和持续时间，输出锁存中断，MCU 读完再清：

| 唤醒源 | 适用场景 | 误唤醒风险 | 实现要点 |
|---|---|---|---|
| RTC 定时 | 定周期巡检、心跳上报 | 无 | 备份域供电，16 位计数最长约 18 小时 |
| 加速度计 INT | 有振动才采，平时深睡 | 中，阈值和持续时间要调 | 中断脚接 EXTI，配锁存，读完清标志 |
| LPUART 首字节 | 上位机临时下发参数 | 中，线路噪声会误触发 | 使能 UESM，保留 HSI16 作内核时钟 |
| 按键 / 干接点 | 人工维护、现场复位 | 高，必须去抖 | 外部上拉加 RC，或软件消抖 |

LPUART 这条要单独说：STOP 模式下几乎所有时钟都停了，LPUART 想靠起始位唤醒，就必须保留一个低速内核时钟（通常是 HSI16 或 LSE），并置位 UESM。HAL 里对应两个函数：

```c
void lpuart_enable_stop_wakeup(UART_HandleTypeDef *huart)
{
    __HAL_RCC_LPUART1_CLKAM_ENABLE();       /* 让 LPUART 在 Stop2 仍有时钟 */
    HAL_UARTEx_EnableStopMode(huart);       /* UESM：起始位即可唤醒 */
    HAL_UARTEx_EnableClockStopMode(huart);  /* 没数据时停内核时钟，少漏一点 */
}
```

即便如此，醒来后的第一个字节仍可能丢：从检测到起始位到 HSI16 稳定、UART 状态机就绪，中间有几十微秒的空窗。我的做法是在协议层加一个前导字节，或者干脆让上位机先发 0xFF 再发正文，接收端丢掉第一个字节。这比在硬件上死磕时序可靠得多。

## 五、三个把我坑到的细节

第一个是 EXTI 挂起标志。有次烧完程序，电流一直下不去，逻辑分析仪一看，MCU 每隔几微秒就醒一次。原因是上一轮采样的中断标志没清，`WFI` 一进去马上被同一个挂起中断叫出来。修法就是睡前统一 `__HAL_GPIO_EXTI_CLEAR_IT()`，并且确认 `PWR_FLAG_WU` 也清了。

第二个是调试器。只要 SWD 还连着、调试会话还开着，DBGMCU 里冻结低功耗的位就可能让部分时钟保持运行，量到的电流永远偏大。我第一次量的时候一度以为 STOP2 没生效，断开调试器、让板子独立跑之后数值才回到正常量级。另外普通万用表的 mA 档分辨不出微安，要么用 µA 档，要么串一个采样电阻用示波器看压降。

第三个是 HAL 的时基。STOP 期间 SysTick 停走，`HAL_GetTick()` 不会前进，醒来直接 `HAL_Delay(100)` 有可能卡死。必须先 `HAL_ResumeTick()` 再调用任何带超时的 HAL 函数；需要绝对时间的场合（比如给数据打时间戳），统一从 RTC 读，不要相信 tick。

## 小结

这次改造最后落成的结构是：加速度计中断做主唤醒、RTC 做兜底巡检、STOP2 保 SRAM2、醒来先重建时钟再碰外设。回头看，低功耗设计真正的顺序不是「先选最深的模式」，而是先算清平均电流的每一项，再决定哪一项值得优化：

1. 运行时间能不能压缩——突发采样、算完就睡，别让主循环空转；
2. 睡眠电流够不够低——按保留状态的需求在 Stop0/2/3 里选，不要盲目追深；
3. 唤醒次数能不能减少——中断驱动优先于定时轮询，阈值和锁存要调好；
4. 醒来后的初始化有没有偷懒——时钟、外设、时基三样都要重建。

U3 这类近阈值芯片把第三列的底数又压低了一档，但前两列和第四列的账，换什么芯片都得自己算。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

