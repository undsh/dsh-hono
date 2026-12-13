# dsh-hono

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![bundle][bundle-src]][bundle-href]
[![JSDocs][jsdocs-src]][jsdocs-href]
[![coverage][coverage-src]][coverage-href]
[![License][license-src]][license-href]

🔥 **dsh-hono** integrates [Hono](<https://hono.dev/>) into the DeepSeek Harness plugin host. Hono is a fast, lightweight Web framework built on Web Standards, with native routing and a rich middleware ecosystem. Cordis manages registration and disposal.

[中文](<README.md>) · English

## 📦 Install

```sh
pnpm add dsh-hono hono@4.13.13
```

> Requires DSH 0.3.0-rc.1 or later. Hono is pinned to **4.13.13**, with the official `@hono/node-server` adapter used internally. The host must provide `webServer` before the plugin activates.

<details>
<summary>Are you an AI?</summary>

Run <code>npx skills add omdsh-dev/dsh-hono --skill dsh-hono -y</code> to install the skill. Ask your owner which agents need to be supported and use <code>--agent</code> to avoid installing unnecessary agent directories.

</details>

## Features

- **Native Hono**: Context handlers, middleware, route parameters, sub-apps, and chaining.
- **Host routing**: native string paths, with host `exact`/`prefix` matching inferred internally.
- **Context and options**: access the Cordis Context and options of each activation from the service or a Hono Context.
- **Lifecycle cleanup**: unregister through a Cordis effect; failed registrations roll back only their own changes.
- **Reuse the host service**: uses `ctx.webServer`, starts no extra server, and takes no fallback slot.
- **Client API**: statically generate request functions and types with [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md), without executing host code.
- **Separation of concerns**: split the service layer from the implementation with the simple `defineService` helper.

## 🚀 Quick start

### 1. Define and activate a route service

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

> `server(ctx)` returns an idempotent disposer that cleans up automatically when the plugin unloads; if registration fails, only the routes from this activation are rolled back.

---

### 2. Read the context and options

Pass runtime configuration through `server(ctx, options)` and read it in the handlers:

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

> Each activation captures its own Context and options; requests always retain their activation's data even when the same service is activated in multiple hosts. While active, `getServerContext(server)` / `getServerOptions(server)` also work outside handlers.

---

### 3. Native middleware and sub-apps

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

Use Hono Context handlers and `(c, next)` middleware, not Node.js `(req, res)` callbacks, and do not call `serve()` or bind another port. Mounted sub-apps and multiple-handler routes work at runtime but are outside GenAPI's static subset.

---

## 🧩 Separation of concerns

Borrowing NestJS's layered architecture, we recommend that routes read params and return results, while services handle the business logic.

A simple example: the plugin panel shows the list of child sessions, and the Agent tool shares the same `session.list(parentId)`; the filtering logic lives in the service only once:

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
  return `This session has ${count} loaded child sessions`
}
```

## 🛠️ Generate the client API

`dsh-hono/genapi` provides the `original` stage of [GenAPI](https://github.com/hairyf/genapi/blob/main/README_CN.md): it statically analyses routes and handlers to generate client code and types directly, without executing host code.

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

Inside handlers, declare request contracts with `c.req.query()` and `c.req.json<Body>()`, and return JSON responses with `c.json(...)`. Run code generation:

```sh
pnpm exec genapi
```

---

## 💡 Example project

See the [playground](playground) example (including the [GenAPI config](playground/genapi.config.ts) and the [generated output](playground/src/client/apis/index.ts)):

```sh
# From the repository root
pnpm install
pnpm build
pnpm --filter dsh-plugin-playground genapi
pnpm --filter dsh-plugin-playground build
pnpm --filter dsh-plugin-playground typecheck
```

To load the built plugin, apply the [loader patch](playground/cordis.patch.yml) when starting your DSH profile; do not start a second server alongside an existing host.

---

## 📚 API reference

<details>
<summary>View the full API documentation</summary>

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

## 🛠️ Development and contributing

```sh
pnpm install     # install dependencies
pnpm lint        # code style check
pnpm knip        # unused code/dependency check
pnpm test --run  # run unit and integration tests
pnpm typecheck   # TypeScript type check
pnpm build       # build the project
pnpm coverage    # run tests, emit coverage reports and enforce the 90% thresholds
```

---

## 📜️ License

MIT. The original license and attribution are retained.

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
