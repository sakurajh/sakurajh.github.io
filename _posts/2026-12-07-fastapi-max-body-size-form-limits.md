---
layout: post
title: "FastAPI 0.164 max_body_size：上传大小限制不用再写中间件"
date: 2026-12-07 14:13:00 +0800
categories: 软件实战
tags: FastAPI Python 文件上传 Web 后端 API 安全
description: "相册上传一直靠中间件读 Content-Length 拦体积，遇到分块传输就失效。FastAPI 0.164/0.165 新增 max_body_size 与 form_limits，我在应用、路由、接口三层设了限制，记录取值和边界。"
---

上个月我那个旅行日志站点出了一次小事故。它有一个相册接口，用户上传手机拍的照片，我在 FastAPI 里写了一个中间件：读 `Content-Length`，超过 10 MB 就直接返回 413。本地测试一直很乖，直到我用手机在弱网下传了一张全景图。手机的浏览器对这张图用了分块传输，请求头里根本没有 `Content-Length`，中间件拿到的值是 `None`，顺手放行。请求一路进到处理函数，`await request.body()` 把整段数据读进内存，进程的常驻内存肉眼可见地涨，最后被系统的 OOM killer 收走。

事后复盘，这件事不怪手机，怪我选错了拦截的位置。HTTP/1.1 允许客户端不声明长度、边算边发，一个只认 `Content-Length` 的检查天然是漏的。真正可靠的做法是在读取字节的过程中数数，超过阈值就停止读取。这件事在 ASGI 层做起来并不轻松：得包一层 `receive` 可调用对象，边转发消息边累加长度，还要保证中断时下游不会卡死。我一直拖着没写，直到升级 FastAPI 时看到 0.164.0 的发布说明——请求体大小限制被做进了框架本身。

## 一、手写中间件为什么靠不住

先把问题说透，否则容易误以为换了个 API 就万事大吉。

第一，`Content-Length` 是可选的。HTTP/1.1 的分块传输用 `Transfer-Encoding: chunked` 代替它，很多移动端上传、流式请求都会走这条路。只查 `Content-Length` 的中间件，对这类请求相当于没有。

第二，中间件一旦调用 `await request.body()`，灾难已经发生了。这个调用会把整个请求体缓冲进内存，你要在同一份内存里再判断大小，为时已晚。想边读边数，就不能用这个便捷接口，而要接管 `receive`，逐条消息计数。接管之后还有一堆细节：下游应用读完了没有、没读完就返回 413 时连接怎么收尾、异常路径下要不要把剩下的分块读掉。

第三，中间件在路由之前执行，它只能拿到一个全局阈值。而我的接口需求差别很大：普通 JSON 笔记 1 MB 够用，相册要 20 MB，单张照片 8 MB 就够。中间件里做不了这种按路由区分，除非把路由表抄一遍，那等于把框架的匹配逻辑又实现了一次，迟早对不上。

这三点叠加起来，结论很明确：这件事应该由框架在读取请求体时顺手做掉，而不是让每个项目自己写一遍半吊子的计数逻辑。

## 二、max_body_size：一句话设上限

0.164.0 引入的 `max_body_size` 是一个以字节为单位的参数，可以设在应用、路由器、以及单个路径操作上。

```python
from fastapi import APIRouter, FastAPI, UploadFile

app = FastAPI(max_body_size=1 * 1024 * 1024)

journal = APIRouter(prefix="/api/journal", max_body_size=20 * 1024 * 1024)


@journal.post("/entries")
def create_entry(entry: dict):
    return entry


@journal.post("/photos", max_body_size=8 * 1024 * 1024)
async def upload_photo(file: UploadFile):
    return {"filename": file.filename, "size": file.size}


app.include_router(journal)
```

这段代码对应三条规则：`/api/journal/entries` 走路由器的 20 MB；`/api/journal/photos` 自己声明了 8 MB，覆盖路由器；将来新加的接口如果没写，就继承路由器。加在 `include_router()` 上的值则是“被包含路由的默认值”，路由器自己声明了就用它自己的。

继承关系值得单独说一句。参数默认值是 `None`，含义是“向上继承”：路径操作没写就看路由器，路由器没写就看应用。如果整条链上都没设，请求体就是不限制的——框架不会替你猜一个安全值。这一点我挺认可：默认不限制保持了向后兼容，但意味着升级后必须主动去配。

超限时返回什么？文档写明是 HTTP 413 Content Too Large，但有一个前提：响应还没开始发送。另外，即使客户端不提供 `Content-Length`，FastAPI 也按实际读到的字节计数，读超了立即停止，不会先把整个请求体吃进内存再判断。这正是我原来中间件做不到的事。`max_body_size=0` 表示只接受空请求体，适合那种只允许 POST 无内容的触发接口。

## 三、form_limits：管住字段和文件的数量

`max_body_size` 管的是整个请求体，但表单还有一个维度：字段数量和单个字段的大小。0.165.0 加上了 `form_limits`，对应的三个键是 `max_fields`、`max_files`、`max_part_size`。

```python
from typing import Annotated

from fastapi import FastAPI, Form

app = FastAPI(
    max_body_size=8 * 1024 * 1024,
    form_limits={"max_fields": 10, "max_files": 3},
)


@app.post("/api/journal/import")
async def import_entry(
    title: Annotated[str, Form()],
    body: Annotated[str, Form(max_length=20000)],
):
    return {"title": title, "chars": len(body)}
```

三个键的默认值分别是：字段最多 1000 个、文件最多 1000 个、每个文本字段最多 1 MiB。`max_part_size` 统计的是字段大小，对 URL 编码的表单会把名字和值一起算进去。超限返回的是 400，而不是 413——这条边界要分清：413 是“整个请求太大”，400 是“表单结构不合规”。前端拿到状态码后的提示语应该不一样。

`form_limits` 的继承是逐键独立的，这点比 `max_body_size` 更细：你可以在应用上只设 `max_fields`，在某个接口上只覆盖 `max_files`，其余继续继承。它会在解析 `Form`、`File`、`UploadFile` 参数时传给 Starlette，包括写在依赖里的参数。如果你绕过 FastAPI 的参数声明、自己调 `request.form()`，那就要在第一次调用时把限制传进去，之后 Starlette 会缓存解析结果。

## 四、我在项目里的分层取值

把上面的机制落到具体接口，我给旅行日志定了这样一张表：

| 层级 | 写法 | 我设的值 | 理由 |
|---|---|---|---|
| 应用 | `FastAPI(max_body_size=...)` | 1 MiB | 普通 JSON 接口最大就是一条长笔记，留足余量 |
| 路由器 | `APIRouter(max_body_size=...)` | 20 MiB | 相册支持一次选多张图 |
| 单个接口 | `@router.post(..., max_body_size=...)` | 8 MiB | 单张照片的上限，和前端提示一致 |
| 表单 | `form_limits={...}` | 10 个字段、3 个文件 | 导入笔记最多带三个附件 |
| 未设置 | 默认 `None` | 不限制 | 新增路由必须显式写，不靠“忘了设” |

应用的默认值故意压得很小，因为它会作用于所有没单独配置的接口。反过来，路由器上的值比应用大，这在框架语义里是允许的——路径操作也可以比父级更大或更小。还别忘了 `max_body_size` 统计的是整个请求体：一个请求里放两个文件，两个文件的内容、表单字段、以及 multipart 编码本身的字节都计入同一个限额，不是每个文件单独算。

顺便说清楚它和 Pydantic 字段校验的分工。`Form(max_length=20000)` 是字段级规则，发生在表单解析完成、值交给 Pydantic 之后；而 `form_limits` 和 `max_body_size` 在读取阶段就掐断。前者能告诉用户具体哪个字段超长，后者防的是根本不该被读进内存的数据。两者不冲突，我两个都留着。

但有一种情况会让路由器上的大值失效：如果某个中间件在路由匹配之前调用了 `await request.body()`，那么起作用的是应用级的限制。我自己的日志中间件只用 `request.headers` 和 `request.url.path`，不碰请求体，所以没有这个问题；如果你的鉴权或审计中间件读了 body，就得把应用级限制放到足够大，再在具体接口上收紧。

还有一个容易忽略的点：路径操作如果自己读请求流（比如边收边写临时文件），它可能在 FastAPI 知道总大小之前就开始执行了。文档的建议是先把流读完、确认没有超限，再去发布文件。我的相册接口是把 `UploadFile` 读完后转存到对象存储，顺序上天然满足这个要求。

## 五、前端也做一道预检，但别把它当安全边界

服务器端限制是唯一的防线，前端检查只负责体验：别让用户等半分钟上传完才看到一个 413。

```javascript
const LIMIT = 8 * 1024 * 1024;

export async function uploadPhoto(file) {
  if (file.size > LIMIT) {
    throw new Error(`图片 ${(file.size / 1024 / 1024).toFixed(1)} MB，超过 8 MB 上限`);
  }
  const form = new FormData();
  form.append("file", file);
  const resp = await fetch("/api/journal/photos", { method: "POST", body: form });
  if (resp.status === 413) throw new Error("服务器拒绝了过大的请求");
  if (!resp.ok) throw new Error(`上传失败：${resp.status}`);
  return resp.json();
}
```

这段代码里 `file.size` 是浏览器给的元数据，改起来毫无难度，所以它只解决“早失败”，不解决“防滥用”。另外我的站点前面还有一层反向代理，它自己的请求体上限和应用侧是两套配置：代理的阈值必须比应用大，否则请求根本到不了 FastAPI，返回的是代理的页面，前端连 413 都拿不到。两边都要配，且要按“代理放宽、应用收紧”的顺序来。

最后提一句 0.165.2，它是 12 月 5 日发布的补丁版本，修的是 OpenTelemetry 1.46 的日志兼容问题，和请求体限制无关。如果你只关心这次的功能，0.165.0 之后的版本都可以。

## 小结

回头看，那次内存被打满的根源是我把“检查”和“消费”分在了两个地方：先看头部声明，再让下游读数据，中间没有任何约束。`max_body_size` 把这两件事合到了一起——计数发生在读取的同一个循环里，所以无论客户端怎么声明、怎么分块，超了就是超了。`form_limits` 则补上了表单结构的维度。升级之后我把中间件删了，代码少了二十多行，行为反而更严格。如果你的服务也有上传接口，不妨先跑一遍 `pip list | grep fastapi`，确认版本，再把这几个参数补上。

> 个人博客：https://www.sakura.work.gd/ ｜ GitHub：https://github.com/sakurajh

