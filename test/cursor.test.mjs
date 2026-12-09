import { afterEach, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import http2 from "node:http2"
import { end, getBlob, item, message, nest, number, readResult, readWire, string, text, tool, uint, update } from "../upstream/packages/cursor/native-test-wire.mjs"
import { providers } from "../src/provider.mjs"
import { listenFixture } from "./providers-fixture.mjs"

const real = globalThis.fetch
const cleanup = []
const model = "gateway-fixture-model"
const session = "x-magpie-cursor-session"
const continuity = "x-magpie-cursor-continuity"
const user = { role: "user", content: "fixture conversation" }
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  globalThis.fetch = real
})

async function cursorFixture({ calls = false, stall = false } = {}) {
  const runs = []
  const results = []
  const sockets = new Set()
  const upstream = http2.createServer()
  const closed = Promise.withResolvers()
  upstream.on("session", (socket) => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
  })
  upstream.on("stream", (stream) => {
    stream.on("close", closed.resolve)
    stream.on("error", () => {})
    stream.respond({ ":status": 200, "content-type": "application/connect+proto" })
    let buffer = Buffer.alloc(0)
    let remaining
    let result
    const finish = (value) => {
      stream.write(update(1, text(1, value)))
      if (calls) stream.write(update(31, message(text(1, "final-step"), uint(2, 13), uint(3, 5), uint(4, 7), uint(5, 3))))
      stream.write(update(14, message(uint(1, 23), uint(2, 8), uint(3, 11), uint(4, 5))))
      stream.end(end())
    }
    const start = () => {
      if (calls) {
        stream.write(update(27, uint(1, 1)))
        stream.write(tool(7, "fixture call ID"))
      } else if (stall) stream.write(update(1, text(1, "partial")))
      else finish("ok")
    }
    stream.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      while (buffer.length >= 5 && buffer.length >= 5 + buffer.readUInt32BE(1)) {
        const size = 5 + buffer.readUInt32BE(1)
        const payload = buffer.subarray(5, size)
        buffer = buffer.subarray(size)
        if (item(payload, 1)) {
          const run = nest(payload, 1)
          runs.push(string(run, 5))
          const refs = readWire(nest(run, 1)).filter((field) => field.no === 1)
          remaining = new Set(refs.map((_, index) => index + 100))
          for (const [index, ref] of refs.entries()) stream.write(getBlob(index + 100, ref.data))
          if (!remaining.size) start()
        } else if (item(payload, 3)) {
          if (remaining.delete(number(nest(payload, 3), 1)) && !remaining.size) start()
        } else if (item(payload, 2)) {
          result = readResult(payload)
          results.push(result)
        } else if (item(payload, 5) && item(nest(payload, 5), 1)) {
          expect(number(nest(nest(payload, 5), 1), 1)).toBe(7)
          finish(result.content[0].text)
        }
      }
    })
  })
  upstream.listen(0, "127.0.0.1")
  await once(upstream, "listening")
  cleanup.push(() => new Promise((resolve) => {
    for (const socket of sockets) socket.destroy()
    upstream.close(resolve)
  }))
  const agentUrl = `http://127.0.0.1:${upstream.address().port}`
  globalThis.fetch = async (url) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith("/GetServerConfig")) return Response.json({ agentUrlConfig: { agentUrl } })
    if (pathname.endsWith("/GetUsableModels")) return Response.json({ models: [{ modelId: model, displayName: "Fixture" }] })
    if (pathname.endsWith("/AvailableModels")) return Response.json({ models: [{ name: model, clientDisplayName: "Fixture" }] })
    if (pathname.endsWith("/GetFilteredUsageEvents")) return Response.json({ usageEventsDisplay: [] })
    throw new Error(`unexpected fixture path ${pathname}`)
  }
  const access = `e30.${Buffer.from(JSON.stringify({ sub: randomUUID() })).toString("base64url")}.fixture`
  const gateway = await listenFixture(await providers.get("cursor")({ CURSOR_ACCESS_TOKEN: access }), real)
  cleanup.push(gateway.close)
  return { gateway, runs, results, closed: closed.promise }
}

async function readChunks(response) {
  expect(response.status).toBe(200)
  const body = await response.text()
  expect(body).toContain("data: [DONE]")
  return body.split("\n").filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)))
}

test("Cursor resumes the native tool ID with Floway's null refusal and streams pending and final usage", async () => {
  const { gateway, runs, results } = await cursorFixture({ calls: true })
  const chat = { model, stream: true, messages: [user], tools: [{ type: "function", function: { name: "audit_echo", parameters: { type: "object" } } }] }
  const first = await gateway.chat(chat, { [session]: "thread" })
  expect(first.headers.get(continuity)).toContain("same-run")
  const chunks = await readChunks(first)
  const deltas = chunks.flatMap((chunk) => chunk.choices[0]?.delta?.tool_calls ?? [])
  const [{ id, function: { name } }] = deltas.filter((call) => call.id)
  expect(id).toMatch(/^call_cursor_/)
  expect(chunks.find((chunk) => chunk.usage).usage).toMatchObject({ total_tokens: 0, magpie_native: { accounting: "pending" } })

  const argumentsText = deltas.map((call) => call.function?.arguments ?? "").join("")
  const assistant = { role: "assistant", content: null, refusal: null, tool_calls: [{ id, type: "function", function: { name, arguments: argumentsText } }] }
  const toolResult = { role: "tool", tool_call_id: id, content: "fixture tool result" }
  const second = await gateway.chat({ ...chat, messages: [user, assistant, toolResult], prompt_cache_key: "thread" }, { [session]: "ignored" })
  expect(second.headers.get(continuity)).toContain("same-run")
  const final = await readChunks(second)
  expect(final.flatMap((chunk) => chunk.choices[0]?.delta?.content ?? []).join("")).toBe(toolResult.content)
  expect(final.find((chunk) => chunk.usage).usage).toMatchObject({
    prompt_tokens: 13, completion_tokens: 5, total_tokens: 18,
    prompt_tokens_details: { cached_tokens: 7, cache_write_tokens: 3 },
    magpie_deferred: { prompt_tokens: 10, completion_tokens: 3, cached_tokens: 4, cache_write_tokens: 2 },
  })
  expect(runs).toHaveLength(1)
  expect(results).toEqual([{ id: 7, execID: "exec-7", content: [{ type: "text", text: toolResult.content }], isError: false }])
})

test("Cursor session priority and caller isolation reach the upstream conversation ID", async () => {
  const { gateway, runs } = await cursorFixture()
  const chat = { model, messages: [user] }
  for (const [body, headers] of [
    [chat, { [session]: "  thread  " }],
    [{ ...chat, prompt_cache_key: "thread" }, { [session]: "different" }],
    [{ ...chat, prompt_cache_key: " " }, { [session]: "thread" }],
    [{ ...chat, prompt_cache_key: "thread" }, { authorization: "Bearer caller-two" }],
  ]) {
    const response = await gateway.chat(body, headers)
    expect(response.status).toBe(200)
    await response.text()
  }
  expect(runs).toHaveLength(4)
  expect(runs[0]).toMatch(/^[0-9a-f-]{36}$/)
  expect(runs.slice(0, 3)).toEqual([runs[0], runs[0], runs[0]])
  expect(runs[3]).not.toBe(runs[0])
  const models = await gateway.request("/v1/models")
  expect((await models.json()).data).toContainEqual(expect.objectContaining({ id: model, owned_by: "cursor" }))
  expect((await gateway.request("/v1/messages/count_tokens", { method: "POST" })).status).toBe(404)
})

test("Cursor closes the upstream Run when the HTTP client disconnects mid-stream", async () => {
  const { gateway, closed } = await cursorFixture({ stall: true })
  const client = new AbortController()
  const response = await gateway.chat({ model, stream: true, messages: [user] }, { [session]: "cancel" }, client.signal)
  expect(response.status).toBe(200)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let output = ""
  while (!output.includes("partial")) {
    const part = await reader.read()
    expect(part.done).toBe(false)
    output += decoder.decode(part.value, { stream: true })
  }
  client.abort()
  await closed
})
