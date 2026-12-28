---
name: dsh-hono
description: Build or review DeepSeek Harness plugin routes with Hono and Cordis. Use for defineWebServer, getServerContext, getServerOptions, sharing domain logic with defineService, or generating typed clients with dsh-hono/genapi.
license: MIT
compatibility: Requires Node.js, pnpm, Hono 4.13.13 and a DSH 0.4.0-rc.1+ (0.4.x) host providing webServer.
metadata:
  author: hairyf
  version: "0.0.0"
---

# dsh-hono

Use the host's `ctx.webServer`, not a standalone Hono server. The official `@hono/node-server` adapter is internal; do not call `serve()` or bind another port. Read only the references relevant to the task.

| Task | Reference |
| --- | --- |
| Register native Hono routes, read context or options, or debug activation and cleanup | [Routing and lifecycle](references/api.md) |
| Share business logic between routes and Agent tools, access host services, or organize `defineService` methods | [Domain services](references/service.md) |
| Generate a typed client or troubleshoot handlers, paths, and JSON contracts | [GenAPI](references/genapi.md) |

Run the project's type checks and relevant tests. If a client contract changes, regenerate the client and review the diff.
