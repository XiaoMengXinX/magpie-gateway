import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { _internal } from "../upstream/packages/qoder/index.mjs"
import { providers } from "../src/provider.mjs"
import { listenFixture } from "./providers-fixture.mjs"

const sites = {
  "openapi.qoder.sh": { id: "qoder", openapi: true },
  "api3.qoder.sh": { id: "qoder", model: "efficient" },
  "openapi.qoder.com.cn": { id: "qoder-cn", openapi: true },
  "gateway.qoder.com.cn": { id: "qoder-cn", model: "dfmodel" },
}
const line = (body) => `data:${JSON.stringify({ headers: {}, body: typeof body === "string" ? body : JSON.stringify(body), statusCodeValue: 200 })}\n\n`
const real = globalThis.fetch

test("Qoder regions use their own PAT and model hooks and reload their independently rotated credentials", async () => {
  const directory = await mkdtemp(join(tmpdir(), "magpie-qoder-fixture-"))
  const exchanges = []
  const refreshes = []
  const listings = new Set()
  const chats = []
  const servers = []
  globalThis.fetch = async (url, init = {}) => {
    const { host, pathname } = new URL(url)
    const site = sites[host]
    if (!site) throw new Error(`unexpected fixture host ${host}`)
    if (site.openapi && pathname === "/api/v1/jobToken/exchange") {
      exchanges.push([site.id, JSON.parse(init.body).personal_token])
      return Response.json({ token: `jt-${site.id}-first`, refresh_token: `rt-${site.id}-first`, expires_in: 120_000 })
    }
    if (site.openapi && pathname === "/api/v1/userinfo") {
      expect(init.headers.Authorization).toBe(`Bearer jt-${site.id}-first`)
      return Response.json({ id: `uid-${site.id}`, email: `${site.id}@example.invalid` })
    }
    if (site.openapi && pathname === "/api/v1/jobToken/refresh") {
      refreshes.push([site.id, JSON.parse(init.body).refresh_token])
      return Response.json({ token: `jt-${site.id}-rotated`, refresh_token: `rt-${site.id}-rotated`, expires_in: 86_400_000 })
    }
    if (site.model && pathname.endsWith("/model/list")) {
      listings.add(site.id)
      return Response.json({ chat: [{ key: site.model, display_name: site.id, enable: true }] })
    }
    if (site.model && pathname === "/algo/api/v2/service/pro/sse/agent_chat_generation") {
      chats.push({ provider: site.id, body: JSON.parse(_internal.decodeBody(init.body)) })
      return new Response(line({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }) + line("[DONE]"), {
        headers: { "content-type": "text/event-stream" },
      })
    }
    throw new Error(`unexpected fixture path ${host}${pathname}`)
  }

  const env = { QODER_PAT: "pt-intl-fixture", QODER_CN_PAT: "pt-cn-fixture", QODER_CREDENTIAL_DIR: directory }
  const ask = async (gateway, model, messages) => {
    const response = await gateway.chat({ model, messages, prompt_cache_key: "unused" }, { "x-magpie-qoder-session": "qoder-thread" })
    expect({ status: response.status, body: await response.json() }).toMatchObject({
      status: 200, body: { choices: [{ message: { content: "ok" } }] },
    })
  }
  try {
    for (const [provider, model, pat] of [["qoder", "efficient", env.QODER_PAT], ["qoder-cn", "dfmodel", env.QODER_CN_PAT]]) {
      const make = providers.get(provider)
      const gateway = await listenFixture(await make(env), real)
      servers.push(gateway)
      const models = await gateway.request("/v1/models")
      expect((await models.json()).data).toEqual([expect.objectContaining({ id: model, owned_by: provider })])
      const user = { role: "user", content: "first user turn" }
      await ask(gateway, model, [{ role: "system", content: "first system" }, user])
      await ask(gateway, model, [{ role: "system", content: "changed system" }, user])
      const [first, second] = chats.filter((chat) => chat.provider === provider).map((chat) => chat.body)
      expect(first.session_id).toMatch(/^[0-9a-f-]{36}$/)
      expect(second.session_id).toBe(first.session_id)
      expect(second.request_set_id).toBe(first.request_set_id)

      const path = join(directory, `${provider}.json`)
      expect((await stat(path)).mode & 0o777).toBe(0o600)
      expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ provider, auth: {
        type: "oauth", pat, access: `jt-${provider}-rotated`, refresh: `rt-${provider}-rotated`, uid: `uid-${provider}`,
      } })
      await gateway.close()
      servers.pop()

      const restarted = await listenFixture(await make({ QODER_CREDENTIAL_DIR: directory }), real)
      servers.push(restarted)
      await ask(restarted, model, [user])
      const health = await restarted.request("/health")
      expect(await health.json()).toEqual({ status: "ok", plugin: expect.any(String), provider, credentialConfigured: true })
    }
    expect(exchanges).toEqual([["qoder", env.QODER_PAT], ["qoder-cn", env.QODER_CN_PAT]])
    expect(refreshes).toEqual([["qoder", "rt-qoder-first"], ["qoder-cn", "rt-qoder-cn-first"]])
    expect(listings).toEqual(new Set(["qoder", "qoder-cn"]))
    expect(chats.find((chat) => chat.provider === "qoder").body.session_id).not.toBe(chats.find((chat) => chat.provider === "qoder-cn").body.session_id)
  } finally {
    globalThis.fetch = real
    for (const server of servers) await server.close()
    await rm(directory, { recursive: true, force: true })
  }
})
