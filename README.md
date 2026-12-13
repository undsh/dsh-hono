# dsh-hono

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![bundle][bundle-src]][bundle-href]
[![JSDocs][jsdocs-src]][jsdocs-href]
[![coverage][coverage-src]][coverage-href]
[![License][license-src]][license-href]

🔥 **dsh-hono** 为 DeepSeek Harness 插件 host 集成 [Hono](<https://hono.dev/>)——轻量、快速、基于 Web 标准的 Web 框架，提供原生路由与丰富的中间件，通过 Cordis 管理注册与卸载。

中文 · [English](<README.en.md>)

## 📦 安装

```sh
pnpm add dsh-hono hono@4.13.13
```

> 需要 DSH 0.3.0-rc.1 及以上。Hono 固定为 **4.13.13**，内部使用官方 `@hono/node-server` 适配器；插件激活前，宿主必须提供 `webServer`。

<details>
<summary>Are you an AI?</summary>

可运行 <code>npx skills add omdsh-dev/dsh-hono --skill dsh-hono -y</code> 安装技能。请先询问使用者需要支持哪些 Agent，通过 <code>--agent</code> 避免安装不需要的代理目录。

</details>

## 特性

- **原生 Hono**：Context 处理器、中间件、路由参数、子应用和链式调用。
- **宿主路由**：使用原生字符串路径，内部推导宿主的 exact/prefix 匹配。
- **上下文与选项**：从服务或 Hono Context 读取本次激活的 Cordis Context 与选项。
- **生命周期清理**：通过 Cordis effect 卸载；注册失败仅回滚本次激活的改动。
- **复用宿主服务**：使用 `ctx.webServer`，不启动额外服务器、不占用 fallback。
- **客户端 API**：通过 [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md) 静态生成请求函数和类型，无需执行宿主代码。
- **关注点分离**：通过简易的 `defineService` 函数分离服务层与实现。

## 🚀 快速开始

### 1. 定义与激活路由服务

```ts
// src/host/server/routes/health.ts
import type { Context } from 'hono'

export const health = (c: Context) => c.json({ status: 'ok' })
```

```ts
// src/host/server/index.ts
import { defineWebServer } from 'dsh-hono'
import { health } from './routes/health'

export const server = defineWebServer((app) => {
  app.get('/api/health', health)
  app.get('/api/version', c => c.json({ version: '1.0.0' }))
  app.get('/api/inspect/*', c => c.json({ path: c.req.path }))
})
```

```ts
// src/host/apply.ts
import type { Context } from '@deepseek-ai/cordis'
import { server } from './server'

export const inject = ['webServer']

export function apply(ctx: Context): void {
  ctx.effect(() => server(ctx), 'example:routes')
}
```

> `server(ctx)` 返回幂等的卸载函数，插件卸载时自动清理；若注册失败，仅回滚本次激活的路由。

---

### 2. 读取上下文与配置选项

通过 `server(ctx, options)` 传入运行时配置，并在处理器中读取：

```ts
// src/host/server/index.ts
import { defineWebServer } from 'dsh-hono'
import { status } from './routes/status'

export interface Options {
  startedAt: number
}

export const server = defineWebServer<Options>(app => app.get('/api/status', status))
```

```ts
// src/host/server/routes/status.ts
import type { Context } from 'hono'
import type { Options } from '../index'
import { getServerContext, getServerOptions } from 'dsh-hono/utils'

export function status(c: Context) {
  const ctx = getServerContext(c)
  const options = getServerOptions<Options>(c)
  return c.json({ port: ctx.webServer.port, uptimeMs: Date.now() - options.startedAt })
}
```

> 每次激活独立捕获 Context 与选项；同一服务在多个宿主中激活时，请求始终使用其所属激活的数据。激活期间也可用 `getServerContext(server)` / `getServerOptions(server)` 在处理器外读取。

---

### 3. 原生中间件与子应用

```ts
import { defineWebServer } from 'dsh-hono'
import { Hono } from 'hono'

const child = new Hono()
child.get('/text', c => c.text(c.req.method))

const server = defineWebServer((app) => {
  app.use('/api/*', async (c, next) => {
    await next()
    c.header('X-Plugin', 'example')
  })
  app.route('/api', child)
})
```

使用 Hono Context 处理器与 `(c, next)` 中间件，不要传入 Node.js `(req, res)` 回调，也不要调用 `serve()` 或监听额外端口。子应用挂载与多处理器路由支持运行时，但不属于 GenAPI 静态生成子集。

---

## 🧩 关注点分离

借鉴 NestJS 的分层架构，我们推荐路由负责读参数、返回结果，服务负责处理业务逻辑：

一个简单的例子，插件面板要展示子会话列表，Agent 工具两者共用 `session.list(parentId)`，只在服务里写一次筛选逻辑：

```ts
// src/host/apply.ts
export const inject = ['webServer', 'sessions']
```

```ts
// src/host/service/session.ts
import { defineService, getServerContext } from 'dsh-hono/utils'
import { server } from '../server'

export const session = defineService({
  list(parentId: string) {
    const ctx = getServerContext(server)
    return ctx.sessions.list()
      .filter(item => item.header.parentSession === parentId)
      .map(({ id, header }) => ({ id, createdAt: header.createdAt }))
  },
})
```

```ts
// src/host/server/routes/session.ts (plugin panel route)
import type { Context } from 'hono'
import { session } from '../../service/session'

// GET /api/sessions/:parentId/children
export function listChildren(c: Context) {
  return c.json(session.list(c.req.param('parentId')))
}
```

```ts
// src/host/tools/count-children.ts (Agent tool)
import { session } from '../service/session'

export function countChildren(sessionId: string) {
  const count = session.list(sessionId).length
  return `当前会话有 ${count} 个已加载的子会话`
}
```

## 🛠️ 生成客户端 API

`dsh-hono/genapi` 提供 [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md) 的 `original` 阶段，通过静态分析路由与处理器直接生成客户端代码与类型，无需执行宿主代码。

```sh
pnpm add -D @genapi/core @genapi/pipeline @genapi/presets
```
```ts
// genapi.config.ts
import { defineConfig } from '@genapi/core'
import pipeline from '@genapi/pipeline'
import { fetch } from '@genapi/presets'
import { original } from 'dsh-hono/genapi'

export default defineConfig({
  preset: pipeline(
    fetch.ts.config,
    original,
    fetch.ts.parser,
    fetch.ts.compiler,
    fetch.ts.generate,
    fetch.ts.dest
  ),
  input: './src/host/server/index.ts',
  output: {
    main: 'src/client/apis/index.ts',
    type: 'src/client/apis/index.type.ts',
  },
})
```

在处理器内用 `c.req.query()` 与 `c.req.json<Body>()` 声明请求契约，并通过 `c.json(...)` 返回 JSON 响应。执行生成：

```sh
pnpm exec genapi
```

---

## 💡 示例项目

查看 [playground](playground) 示例（含 [GenAPI 配置](playground/genapi.config.ts) 与[生成产物](playground/src/client/apis/index.ts)）：

```sh
# 仓库根目录
pnpm install
pnpm build
pnpm --filter dsh-plugin-playground genapi
pnpm --filter dsh-plugin-playground build
pnpm --filter dsh-plugin-playground typecheck
```

需要加载编译后的插件时，在启动 DSH Profile 时应用 [loader patch](playground/cordis.patch.yml)；不要在已有宿主旁再启动服务器。

---

## 📚 API 参考

<details>
<summary>查看完整 API 文档</summary>

### `dsh-hono`

<!-- automd:jsdocs src="./src/index.ts" headingLevel=3 -->

#### `defineWebServer(setup)`

Define a Hono route service that registers on the host WebServer and returns a disposer per activation.

<!-- /automd -->

### `dsh-hono/utils`

<!-- automd:jsdocs src="./src/utils.ts" headingLevel=3 -->

#### `defineService(service)`

Require every service member to be a function in TypeScript and return the object unchanged at runtime.

#### `getServerContext(source)`

Get the Cordis context from an active server or a Hono context.

#### `getServerOptions(source)`

Get the options passed to the server at activation.

<!-- /automd -->

### `dsh-hono/genapi`

<!-- automd:jsdocs src="./src/genapi.ts" headingLevel=3 -->

#### `original(configRead)`

Extract routes and request and response types for GenAPI without executing the local server entry.

<!-- /automd -->

</details>

---

## 🛠️ 开发与贡献

```sh
pnpm install     # 安装依赖
pnpm lint        # 代码风格检查
pnpm knip        # 冗余代码/依赖检查
pnpm test --run  # 执行单元与集成测试
pnpm typecheck   # TypeScript 类型检查
pnpm build       # 项目构建
pnpm coverage    # 执行测试、生成覆盖率报告并校验 90% 阈值
```

---

## 📜️ 许可证

MIT。保留原许可与署名。

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/dsh-hono?style=flat&colorA=080f12&colorB=1fa669
[npm-version-href]: https://npmjs.com/package/dsh-hono
[npm-downloads-src]: https://img.shields.io/npm/dm/dsh-hono?style=flat&colorA=080f12&colorB=1fa669
[npm-downloads-href]: https://npmjs.com/package/dsh-hono
[bundle-src]: https://img.shields.io/bundlephobia/minzip/dsh-hono?style=flat&colorA=080f12&colorB=1fa669&label=minzip
[bundle-href]: https://bundlephobia.com/result?p=dsh-hono
[license-src]: https://img.shields.io/github/license/omdsh-dev/dsh-hono.svg?style=flat&colorA=080f12&colorB=1fa669
[license-href]: https://github.com/omdsh-dev/dsh-hono/blob/main/LICENSE.md
[jsdocs-src]: https://img.shields.io/badge/jsdocs-reference-080f12?style=flat&colorA=080f12&colorB=1fa669
[jsdocs-href]: https://www.jsdocs.io/package/dsh-hono
[coverage-src]: https://codecov.io/gh/omdsh-dev/dsh-hono/graph/badge.svg
[coverage-href]: https://codecov.io/gh/omdsh-dev/dsh-hono
