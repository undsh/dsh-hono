import type { Context } from '@deepseek-ai/cordis'
import { Context as CordisContext } from '@deepseek-ai/cordis'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'
import { afterEach, describe, expect, it } from 'vitest'
import { defineWebServer } from '../src'
import { getServerContext, getServerOptions } from '../src/utils'

describe('cordis lifecycle', () => {
  const contexts: CordisContext[] = []

  function createContext(): CordisContext {
    const ctx = new CordisContext()
    contexts.push(ctx)
    return ctx
  }

  afterEach(async () => {
    for (const dispose of contexts.splice(0).reverse())
      await dispose.fiber.dispose()
  })

  it('waits for webServer injection, serves plugin routes and cleans up on fiber disposal', async () => {
    const ctx = createContext()
    interface Options { label: string }
    const service = defineWebServer<Options>((app) => {
      app.use(async (c, next) => {
        c.header('x-plugin-label', getServerOptions<Options>(c).label)
        await next()
      })
      app.get('/lifecycle/hello', c => c.json({
        label: getServerOptions<Options>(c).label,
        port: getServerContext(c).webServer.port,
      }))
    })
    let activations = 0
    const plugin = {
      name: 'dsh-hono-lifecycle-fixture',
      inject: ['webServer'],
      apply(pluginCtx: Context): void {
        activations++
        pluginCtx.effect(() => service(pluginCtx, { label: 'first' }), 'dsh-hono:routes')
      },
    }

    const fiber = ctx.plugin(plugin)
    expect(activations).toBe(0)
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await fiber
    expect(activations).toBe(1)
    expect(getServerContext(service).webServer.port).toBe(ctx.webServer.port)
    expect(getServerOptions(service)).toEqual({ label: 'first' })

    const base = `http://127.0.0.1:${ctx.webServer.port}`
    const response = await fetch(`${base}/lifecycle/hello`)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-plugin-label')).toBe('first')
    expect(await response.json()).toEqual({ label: 'first', port: ctx.webServer.port })

    await fiber.dispose()
    expect((await fetch(`${base}/lifecycle/hello`)).status).toBe(404)
    expect(service.__host_instance).toBeUndefined()
    expect(() => getServerContext(service)).toThrow('service is not active')

    const reloaded = await ctx.plugin(plugin)
    expect(await (await fetch(`${base}/lifecycle/hello`)).json()).toEqual({ label: 'first', port: ctx.webServer.port })
    await reloaded.dispose()
    expect((await fetch(`${base}/lifecycle/hello`)).status).toBe(404)
  })

  it('keeps host authorization layered over anonymous route registration', async () => {
    const ctx = createContext()
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    const policies: string[] = []
    const off = ctx.on('webserver/authorize', (request, policy) => {
      policies.push(`${request.method} ${request.url.pathname} ${policy}`)
      if (request.url.pathname === '/public/blocked')
        return { kind: 'deny', status: 403 }
      return undefined
    })
    const dispose = defineWebServer((app) => {
      app.get('/public/ok', c => c.text('ok'))
      app.get('/public/blocked', c => c.text('blocked'))
    })(ctx)
    const base = `http://127.0.0.1:${ctx.webServer.port}`
    expect(await (await fetch(`${base}/public/ok`)).text()).toBe('ok')
    expect(policies).toEqual(['GET /public/ok anonymous'])
    const blocked = await fetch(`${base}/public/blocked`)
    expect(blocked.status).toBe(403)
    expect(policies).toEqual(['GET /public/ok anonymous', 'GET /public/blocked anonymous'])
    off()
    dispose()
  })

  it('drains in-flight fiber tasks before route effects unregister', async () => {
    const ctx = createContext()
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const events: string[] = []
    const service = defineWebServer((app) => {
      app.get('/tasks/wait', (c) => {
        void getServerContext(c).fiber.task(async () => {
          events.push('task:start')
          await gate
          events.push('task:end')
        })
        return c.text('started')
      })
    })
    const fiber = await ctx.plugin({
      name: 'dsh-hono-task-fixture',
      inject: ['webServer'],
      apply(pluginCtx: Context): void {
        pluginCtx.effect(() => {
          const dispose = service(pluginCtx)
          return () => {
            events.push('routes:dispose')
            dispose()
          }
        }, 'dsh-hono:task-routes')
      },
    })
    const base = `http://127.0.0.1:${ctx.webServer.port}`
    expect(await (await fetch(`${base}/tasks/wait`)).text()).toBe('started')
    expect(events).toEqual(['task:start'])

    let unloaded = false
    const unloading = fiber.dispose().then(() => {
      unloaded = true
    })
    await Promise.resolve()
    expect(unloaded).toBe(false)
    expect(events).toEqual(['task:start'])

    release()
    await unloading
    expect(unloaded).toBe(true)
    expect(events).toEqual(['task:start', 'task:end', 'routes:dispose'])
    expect((await fetch(`${base}/tasks/wait`)).status).toBe(404)
  })
})
