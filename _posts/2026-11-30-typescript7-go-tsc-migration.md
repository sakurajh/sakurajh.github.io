---
layout: post
title: "TypeScript 7.0 换 Go 编译器后，我先在 6.0 清完默认值"
date: 2026-11-30 12:17:00 +0800
categories: 软件实战
tags: TypeScript 前端工程化 tsc Vite 编译工具链
description: "TypeScript 7.0 用 Go 重写编译器，官方称全量构建快 8 到 12 倍。但升级真正卡人的不是 Go，而是 6.0 翻转的默认值。按我的前端仓库实践拆成两步迁移，并给出与 6.0 并存的配置。"
---

十一月中旬，我把旅行日志前端 travel-journal 的 typescript 依赖从 5.x 一步升到了 7.0，想在 CI 上尝尝 Go 原生编译器的甜头。`npm install -D typescript` 装得很顺，本地 VS Code 的报错也来得很快：`Cannot find name 'process'`、测试文件里的 `describe` 全红、`dist` 目录里莫名多出一层 `src`、CI 里 eslint 直接起不来。更尴尬的是，Vue 单文件组件里的类型提示没有半点提速，还是老样子。

我原以为是 7.0 不稳定，翻完官方发布公告才明白：这些错不是 Go 编译器造成的，而是 TypeScript 6.0 那批默认值翻转，被 7.0 原样继承了下来。我把升级拆成两步走完之后，CI 才真正跑通。这篇就按我自己的排查顺序，把踩到的点和配置写清楚。

## 一、先看清 7.0 到底改了什么

TypeScript 7.0 于 2026 年 7 月 8 日发布，官方把它定位成“10 倍提速的原生移植版本”：编译器整体用 Go 重写，解析、类型检查、产物生成都能并行，官方给出的全量构建典型提速区间是 8 到 12 倍。官方还拿几个开源仓库做了对比，比如 VS Code 仓库从 125.7 秒降到 10.6 秒，Sentry 从 139.8 秒降到 15.7 秒。注意这是官方在特定机器上的数据，换台笔记本不会原样复现，但量级是可以信的。

装法没有变，还是 `npm install -D typescript`，拿到的还是 `tsc` 命令。编辑器侧则依赖新的 LSP 语言服务，VS Code 有单独的 TypeScript 7 扩展，装上后默认启用；Visual Studio 会按工作区自动切换。

真正容易让人误会的是兼容性表述。官方写得很明白：7.0 的目标是“与 6.0 的类型检查和命令行行为兼容”，同时它采用 6.0 的新默认值，并把 6.0 里标记废弃的选项全部变成硬错误。换句话说，一个在 5.x 时代一直能编译的老项目，从 5.x 直接跳到 7.0，会同时吃到两批变化：6.0 的默认值翻转，和 7.0 的强制移除。两批错混在一起，排查起来极难区分。

所以我后来给自己定了个规矩：**先在 6.0 上把所有默认值引起的报错清干净，再升 7.0**。6.0 跑在原来的 JS 编译器上，行为和 5.x 接近，风险可控；7.0 只负责提速，不负责替你还技术债。

## 二、我在 6.0 上撞到的三个报错

升级 6.0 之后，CI 报错集中在三类，每一类都能对应到一个默认值变化。

第一类是 `process`、`describe`、`jest` 这些全局名字找不到。原因是 `types` 选项的默认值从“自动加载 `node_modules/@types` 下所有包”变成了空数组。以前这只是图省事，副作用是全量加载拖慢检查；现在要什么写什么，检查范围反而更干净。官方也提到，仅合理设置 `types` 一项，就能让不少项目构建明显变快。

第二类是产物目录多套了一层。以前 `rootDir` 是从入口文件推断的，`include: ["./src"]` 时通常推断成 `src`；6.0 起默认就是 `tsconfig.json` 所在目录，也就是 `./`。结果同样是 `src/index.ts`，产物从 `dist/index.js` 变成了 `dist/src/index.js`。我在 CI 里用 `dist/index.js` 当入口，自然找不到文件。

第三类是 `baseUrl` 直接不被支持了。我的旧配置里用 `baseUrl: "."` 加上 `paths` 做 `@/` 别名，6.0 弃用它、7.0 移除它，`paths` 改成相对 `tsconfig.json` 书写。官方这么做的理由很实在：`baseUrl` 让非相对模块解析多出一个“根”，和 Node 的解析规则叠在一起容易产生歧义；去掉之后，路径来源只有一处。

| 配置项 | 旧行为 | 6.0/7.0 行为 | 我做的迁移 |
|---|---|---|---|
| `strict` | 默认 `false` | 默认 `true` | 老代码补类型或局部 `// @ts-expect-error` |
| `types` | 自动加载全部 `@types` | 默认 `[]` | 显式写 `["node", "jest"]` |
| `rootDir` | 从入口推断 | 默认 `tsconfig` 所在目录 | 显式写 `"./src"` |
| `baseUrl` | 支持 | 6.0 弃用、7.0 移除 | `paths` 改为相对项目根 |
| `moduleResolution` | `node` 可用 | `node/node10/classic` 移除 | 改 `bundler` 或 `nodenext` |
| `target: es5` | 支持 | 移除 | 不再向下兼容 ES5 |

这张表不是全部，官方公告里还列了 `downlevelIteration`、AMD/UMD 输出、`esModuleInterop: false` 等一批硬错误。共同点是：它们都不是 7.0 新发明的，而是 6.0 就打好了招呼，只是很多人（包括我）跳过了 6.0 这个过渡版本。

还有两个不起眼但很容易碰上的点。一是 import 断言里的 `assert` 关键字被移除了，要改成 `with`，跟 ECMAScript 的 import attributes 对齐；带 JSON 导入的前端项目基本都会中招。二是在有 `tsconfig.json` 的目录下直接 `tsc 某个文件.ts` 会被拒绝，必须加 `--ignoreConfig` 才按单文件处理，那些习惯用脚本逐个检查文件的仓库要留意。

改完之后的配置大概是这样，关键就是后面四项显式点名：

```json
{
  "compilerOptions": {
    "strict": true,
    "module": "esnext",
    "target": "esnext",
    "moduleResolution": "bundler",
    "types": ["node", "jest"],
    "rootDir": "./src",
    "outDir": "./dist",
    "paths": {
      "@/*": ["./src/*"]
    },
    "noUncheckedSideEffectImports": true
  },
  "include": ["./src"]
}
```

## 三、没有编译器 API，就让 6.0 和 7.0 并存

第二步升 7.0 时，我遇到一个绕不过去的问题：TypeScript 7.0 不附带编译器 API。以前 `typescript-eslint`、`ts-node`、`ts-jest` 这些工具都是 `import typescript`，直接调用编译器对象模型做类型分析；Go 版本没有这套 JS 对象，官方说新 API 要到 7.1 才提供。所以这些工具在 7.0 下要么报错，要么静默失效。

官方给的过渡方案是 npm 别名并存：把 `typescript` 这个包名指到 6.0 的兼容包 `@typescript/typescript6`，它提供 `tsc6` 可执行文件和 6.0 的 API；再用另一个别名把 7.0 装进来，让 `npx tsc` 走 7.0。

```json
{
  "devDependencies": {
    "typescript": "npm:@typescript/typescript6@^6.0.2",
    "@typescript/native": "npm:typescript@^7.0.2"
  }
}
```

这样 eslint、jest 拿到的还是 6.0 的 API，CI 里的类型检查则由 7.0 的 `tsc` 完成。我的 CI 脚本最后固定成下面这样，其中并行度和机器核数有关，后面单独说：

```bash
# 类型检查走 7.0，产出声明文件也交给它
npx tsc --noEmit --checkers 4

# 构建前做一次全量检查，失败就阻断
npx tsc --build --builders 2
```

还有一类项目要单独提醒：Vue、Svelte、Astro、MDX 以及 Angular 模板的类型检查，依赖 Volar 这类把 TypeScript 嵌进自己编译器的工具，它们同样需要 6.0 的 API。官方明确说这些工作流“暂时还用不上 7.0”，VS Code 里可以用命令面板的 “Disable TypeScript 7 Language Server” 切回 6.0 的语言服务。我的 travel-journal 是 Vue 单文件组件，所以现在的状态是：命令行用 7.0 做全量检查，编辑器继续用 6.0 的语言服务，等生态跟上再统一。

## 四、并行度别照抄别人的参数

7.0 新增了三个控制并行的命令选项，这是我升上去之后觉得最值得调的地方。

`--checkers` 控制类型检查 worker 数量，默认 4。类型检查和解析不一样，文件之间有依赖，官方让每个 worker 持有一份独立视图，多做一点重复工作，换来结果的确定性；给到 8 个时官方表格里的提速还能再上一截，但内存也跟着涨。`--builders` 只在 `--build` 下生效，控制项目引用并行构建的数量，适合 monorepo，但和 `--checkers` 是乘数关系，两个 4 就是最多 16 个检查进程，小机器上很容易被内存拖垮。`--singleThreaded` 则直接关掉并行，适合调试或资源极紧张的 CI。

| 参数 | 作用 | 默认 | 什么时候调 |
|---|---|---|---|
| `--checkers N` | 类型检查 worker 数 | 4 | 大仓库多核可加大；小 CI 降到 1~2 |
| `--builders N` | 并行项目构建数 | 默认策略 | monorepo 项目多时显式给 2~4 |
| `--singleThreaded` | 全部单线程 | 关闭 | 复现顺序问题、极低配环境 |

官方还提到一个细节：极少数情况下改变 `--checkers` 数量会出现结果依赖顺序的差异，团队最好在各环境固定同一个数值。这一点我在 CI 上照做了，本地和流水线都用 `--checkers 4`，避免出现“本地过、CI 不过”的玄学问题。

顺带说下 `--watch`。7.0 的监听模式是重写的，底层把 Parcel 的 C++ 文件监听器移植成了 Go 版本。原因不难理解：Go 标准库没有跨平台的文件监听接口，纯轮询在 `node_modules` 体量大时开销太高，而 Parcel 的方案在 VS Code 里已经跑了多年。我改代码时最直观的感受是保存后重新检查的等待变短了，长驻的 watch 进程内存也不再一路往上涨。

## 五、哪些项目现在就该等一等

折腾完这一轮，我对“要不要升 7.0”的判断变得很具体：

| 项目情况 | 建议 | 原因 |
|---|---|---|
| 纯 TS 业务仓库，只用 tsc 做检查 | 可升 7.0 | 收益直接，风险主要在 6.0 默认值 |
| 重度依赖 ts-node / ts-jest | 暂缓，先留 6.x | 7.0 无编译器 API，等 7.1 |
| Vue / Svelte / Astro / MDX | 命令行可升，编辑器留 6.0 | 嵌入语言工具依赖 6.0 API |
| 大型 monorepo | 可升，配合 `--builders` | 项目引用并行收益明显 |
| 还在 `target: es5` 的老库 | 先改 target 再谈升级 | ES5 输出已移除，不是加个开关能解决 |

还有个类型层面的变化值得单独提：模板字面量类型在 7.0 里按 Unicode 码点切分，emoji 不会再被拆成代理对。以前用 `${infer Head}${infer Tail}` 做字符串首字符推断时，一个 emoji 会得到半个代理对；现在得到的是完整的字符。如果类型工具里对字符串长度做了 UTF-16 假设，升级后结果会变，这不是 bug，而是新行为更贴近 `for...of` 的直觉。

小结一下：TypeScript 7.0 的 Go 编译器确实快，官方数据也够硬，但它不是“装上新版本就完事”的升级。真正花时间的是 6.0 那批默认值和移除项。我的做法是先单独升 6.0、把 `types`、`rootDir`、`baseUrl` 这些逐项改完，再用 npm 别名让 7.0 只承担命令行检查，编辑器和依赖编译器 API 的工具继续留在 6.0。等 7.1 的 API 和 Volar 这类工具跟上，再把两边统一。这样每一步的失败都能定位，也不会因为一批报错混在一起而误判成“新版本不稳定”。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh
