---
layout: post
title: "JDK 27 紧凑对象头默认开启：一个 Java 对象到底占多少字节"
date: 2026-12-10 06:03:00 +0800
categories: 学习笔记
tags: Java JDK 27 JVM 内存布局 JOL
description: "从 BookShop 首页缓存把堆撑大的真实场景出发，用 JOL 拆开 Java 对象，讲清对象头、压缩类指针与 8 字节对齐，以及 JDK 27 默认开启紧凑对象头后到底省在哪里。"
---

上周给 BookShop 的首页加了一个热门商品缓存，结构很简单：`HashMap<Integer, Product>`，最多存一万条，压测时用 `-Xmx256m` 跑。结果堆的峰值比我按“字段加起来”的估算高了一大截，偶发 Full GC。我一开始怀疑缓存没有上限，查了代码发现限制是生效的，真正的问题是我从来没有算清楚：一个 Java 对象在堆上到底占多少字节。

正好 JDK 27 在 2026 年 9 月 15 日发布，其中 JEP 534 把紧凑对象头（Compact Object Headers）设成了 HotSpot 的默认布局。我借着升级的机会，用 JOL 把对象拆开看了一遍，也顺便把这个概念讲透。

## 一、一个对象不只是字段

在 HotSpot 里，`new Product()` 在堆上由三部分组成：**对象头 + 实例字段 + 对齐填充**。

对象头里最核心的是两块：

- **Mark Word**：存身份哈希码、GC 分代年龄、锁状态标志，`synchronized` 升级到偏向锁、轻量级锁时改的就是它；
- **类型指针（klass pointer）**：指向方法区里这个类对应的元数据，JVM 靠它做类型检查、虚方法分派、GC 扫描。

数组还会多一个 4 字节的 length 字段，因为数组长度是运行期才知道的，不能写死在类元数据里。

为什么不把这些信息放到对象外面的一张全局表里？因为 GC 在堆里移动对象、压缩空间时，必须能从对象本身立刻读到“我是哪个类、我多大、我的锁状态是什么”。外部映射表不但多占内存，还会让对象扫描多一次随机访问，得不偿失。

## 二、对象头从 96 位压到 64 位

在 64 位 JVM 上，开启压缩指针（堆小于约 32GB 时默认开启）后，传统对象头是 8 字节 Mark Word 加 4 字节压缩类指针，合计 96 位、12 字节。紧凑对象头把这两部分合并进 64 位：22 位类指针、31 位身份哈希、4 位给 Project Valhalla 预留，剩下 7 位放 GC 年龄和标志位。这些位宽是 JEP 534 里明确写出的。

为什么 22 位就够放类指针？因为压缩类指针本质是“类元数据地址除以 8”之后的偏移，22 位能覆盖约 400 万个类，而一个应用实际加载的类通常只有几千到几万个。JVM 堆里看着对象五花八门，多数是同一批类在反复实例化。

为什么敢把哈希压到 31 位？因为对象默认是没有身份哈希的，只有第一次调用 `System.identityHashCode()` 或默认 `hashCode()` 时才生成。31 位能表示约 21 亿个不同值，碰撞了 JVM 另有处理路径。这本质是一次交换：把平时用不到的位省出来，换更小的头部。

| JDK 版本 | 相关 JEP | 状态 | 怎么开启 |
|---|---|---|---|
| JDK 24 | JEP 450 | 实验特性 | `-XX:+UseCompactObjectHeaders` |
| JDK 25 | JEP 519 | 正式特性，默认关闭 | 手动加参数 |
| JDK 27 | JEP 534 | 默认开启 | 不用加参数；`-XX:-UseCompactObjectHeaders` 可临时关闭 |

需要提醒的是，JDK 27 不是 LTS，而且同一个版本里 JEP 523 让 G1 成了所有环境的默认 GC。升级前要分别验证 GC 行为和对象布局这两件事，不要混在一起排查。

## 三、对齐填充会把省下的字节“吃掉”一部分

HotSpot 要求对象起始地址 8 字节对齐，因此对象的总大小会向上取整到 8 的倍数。字段也不是按声明顺序摆放的，JVM 会重排：long、double 先放，然后 int、float，再 short、char，最后 byte、boolean，引用按 4 字节算。重排的目的是减少字段之间的空洞。

所以真实大小等于：头部 + 重排后的字段总和，再向上取整到 8 的倍数。按这个规则算几个常见对象：

| 对象 | 字段负载 | 传统头（12 字节） | 紧凑头（8 字节） | 是否变小 |
|---|---|---|---|---|
| `new Object()` | 0 | 12 → 16 | 8 → 8 | 是 |
| `Long`（8 字节值） | 8 | 20 → 24 | 16 → 16 | 是 |
| `HashMap.Node` | 16（hash + 3 个引用） | 28 → 32 | 24 → 24 | 是 |
| `Product`（long+int+引用+boolean） | 17 | 12 + 4 填充 + 17 → 40 | 8 + 17 → 32 | 是 |
| `Integer`（4 字节值） | 4 | 16 → 16 | 12 → 16 | 否 |
| `int[1]` | 4 | 20 → 24 | 16 → 16 | 是 |
| `int[4]` | 16 | 32 → 32 | 28 → 32 | 否 |

这张表能解释一个反直觉的现象：对象头少了 4 字节，但不是每个对象都会变瘦。`Integer` 和 `int[4]` 就完全没变：前者省完是 12 字节，仍要补到 16；后者省完是 28 字节，仍要补到 32。真正受益的是空对象、`Long`、`HashMap.Node`、短数组，以及 `Product` 这种“传统布局里 long 前面还要空 4 字节”的类型——紧凑头自身就是 8 字节对齐，那段填充直接消失了。所以在 `Product` 上省下的其实是 8 字节，其中 4 字节来自头部，4 字节来自消失的对齐空洞。

这也解释了 JEP 534 引用的 SPECjbb2015 数据为什么是堆占用约降 22%、GC 次数约降 15%（SAP 与 Amazon 的生产数据），而单个业务对象看过去却没怎么变。堆里数量最多的往往不是业务实体，而是 HashMap 节点、包装类、数组这类“头部占比很高”的结构。

## 四、用 JOL 亲自量一遍

JOL（Java Object Layout）是 OpenJDK 官方的对象布局工具。在 Maven 里加一个依赖：

```xml
<dependency>
  <groupId>org.openjdk.jol</groupId>
  <artifactId>jol-core</artifactId>
  <version>0.17</version>
</dependency>
```

写一个最小示例，把我缓存里的 `Product` 和几个对照组一起量：

```java
import org.openjdk.jol.info.ClassLayout;
import org.openjdk.jol.info.GraphLayout;
import org.openjdk.jol.vm.VM;

import java.util.HashMap;
import java.util.Map;

public class ObjectSizeDemo {

    static class Product {
        long price;       // 8 字节
        int id;           // 4 字节
        String name;      // 4 字节（压缩引用）
        boolean onSale;   // 1 字节
    }

    public static void main(String[] args) {
        System.out.println(VM.current().details());

        Product p = new Product();
        p.name = "机械键盘";

        // 看头部、字段顺序和对齐填充
        System.out.println(ClassLayout.parseInstance(p).toPrintable());

        // 对象图：会顺着引用把 String 及其内部 byte[] 一起算进去
        System.out.println("Product 对象图: " + GraphLayout.parseInstance(p).totalSize() + " B");
        System.out.println("new Object(): " + GraphLayout.parseInstance(new Object()).totalSize() + " B");
        System.out.println("Long(42): " + GraphLayout.parseInstance(42L).totalSize() + " B");
        System.out.println("int[1]: " + GraphLayout.parseInstance(new int[1]).totalSize() + " B");

        Map<Integer, Product> cache = new HashMap<>();
        cache.put(1001, p);
        System.out.println("HashMap(1 条): " + GraphLayout.parseInstance(cache).totalSize() + " B");
    }
}
```

运行方式和对比方法：

```bash
# JDK 27 默认参数，紧凑对象头已开启
java --add-opens java.base/java.lang=ALL-UNNAMED \
     -cp "target/classes;target/dependency/*" ObjectSizeDemo

# 关掉紧凑对象头再跑一遍，两次 totalSize 的差值就是头部省下的字节
java -XX:-UseCompactObjectHeaders --add-opens java.base/java.lang=ALL-UNNAMED \
     -cp "target/classes;target/dependency/*" ObjectSizeDemo

# 还在 JDK 25（LTS）的话，先手动打开做验证
java -XX:+UseCompactObjectHeaders --add-opens java.base/java.lang=ALL-UNNAMED \
     -cp "target/classes;target/dependency/*" ObjectSizeDemo
```

在 JDK 27 默认参数下，`ClassLayout` 里 `Product` 应该看到 8 字节头部、`price` 在偏移 8、`id` 在 16、`onSale` 在 20、`name` 在 24，实例大小 32 字节；换成 `-XX:-UseCompactObjectHeaders` 后头部回到 12 字节，`price` 前面多出 4 字节填充，实例大小变成 40 字节。两次 `totalSize` 的差值，就是对象头默认化带来的变化。

有两个实操细节。第一，从 JDK 16 起反射读字段偏移需要 `--add-opens java.base/java.lang=ALL-UNNAMED`，不加可能直接抛异常。第二，我用的 JOL 0.17 在紧凑头下打印的头部描述可能还是旧格式，所以判断大小我只信 `GraphLayout.totalSize()` 和“两种参数各跑一次取差值”，`ClassLayout` 主要用来看字段重排和填充。如果工具版本太老、读出来的头部明显不对，先升级 JOL 再对比，别拿错误输出下结论。

## 五、对缓存设计的实际影响

回到 BookShop 那个缓存。`HashMap` 的一条记录不是一个对象，而是：table 数组里的一格、一个 `Node`、一个 `Integer` 键、一个 `Product` 值，再加上 `Product.name` 指向的 `String` 和它的 `byte[]`。估算内存必须按对象图算，不能只按字段宽度算。

在紧凑对象头下，`Node` 从 32 字节降到 24 字节，一万条就是省下约 8 万字节，看起来不多；但真实业务里缓存经常是几十万条，而且每多一层包装就多一个头部。这也让我改掉了两个习惯：

- 不再随手用 `Integer` 当大量键，小整数虽然会命中 -128 到 127 的缓存，超出范围就是新对象；
- 判断缓存容量时先跑 JOL 看对象图，而不是拍脑袋乘字段宽度。

更需要记住的是：紧凑对象头省的是“头”，不是“数据”。字段该多大还是多大，真正有效的内存优化依然是减少对象数量、避免不必要的装箱、缩短对象生命周期。

上生产还要注意两件事。依赖对象头布局的工具要回归，比如用 Unsafe 直接算偏移的 agent、部分 JNI 代码和序列化库；另外 JDK 27 里 `-XX:UseCompressedClassPointers` 已经变成 obsolete，JVM 会始终压缩类指针，旧启动参数会收到忽略警告。稳妥的路径是先在 JDK 25 上用 `-XX:+UseCompactObjectHeaders` 跑一轮，确认监控和 agent 都正常，再考虑默认开启的 JDK 27。

## 六、三个容易混淆的点

第一个，紧凑对象头不是压缩指针。压缩指针（Compressed Oops）压的是“引用和类指针”的宽度，把 64 位地址压成 4 字节偏移，解决的是 64 位引用太占地方的问题；紧凑对象头压的是“头本身”的宽度，把 Mark Word 和类指针合并进 64 位。JDK 27 里这两者都默认开启，排查时别把它们当成一回事。区分方法看启动参数：紧凑头对应 `UseCompactObjectHeaders`，压缩指针对应 `UseCompressedOops`。

第二个，对象头变小不等于字段变紧凑。字段该占多少还是多少，重排、对齐、填充一条都没少，变的只是头部那 8 或 12 字节。如果想让字段本身也变紧凑，那是 Project Valhalla 的值对象要解决的事，JEP 534 的头部里专门留了 4 位给它，但值对象本身还没进入正式版。

第三个，官方给的平均收益不等于每个对象都受益。JEP 534 引用的数据是堆整体下降约两成，而不是“每个对象都小 25%”。我的 `Product` 省下 8 字节，`Integer` 一点没省，真正拉低平均线的是堆里数量庞大的 `HashMap.Node`、包装类和数组。估算自己应用能省多少，最好还是拿真实对象图跑一遍 JOL。

## 小结

一个 Java 对象的大小等于头部、字段和对齐填充之和；对象头从 96 位压到 64 位，不会让每个对象都瘦身，但它把大量“卡在对齐边界上”的小对象降了一档。理解了这一层，再看缓存占用和 GC 次数，就不会只盯着字段类型发呆了。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

