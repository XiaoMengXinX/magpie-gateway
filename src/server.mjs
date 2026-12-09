import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { createServer } from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { RequestError } from "./errors.mjs"

const openaiError = (status, message) => Response.json({ error: { message, type: "invalid_request_error", code: status } }, { status })
const anthropicError = (status, message) =>
  Response.json({ type: "error", error: { type: { 401: "authentication_error", 404: "not_found_error", 413: "request_too_large" }[status] ?? "invalid_request_error", message } }, { status })

const digest = (key) => createHash("sha256").update(key).digest()

export function createGateway({ apiKey, extraKeys = [], adapter }) {
  const keys = [apiKey, ...extraKeys].map(digest)
  const authenticate = (headers) => {
    const bearer = /^Bearer (.+)$/.exec(headers.authorization ?? "")?.[1]
    const key = bearer ?? headers["x-api-key"]
    if (typeof key !== "string") return
    const candidate = digest(key)
    return keys.find((expected) => timingSafeEqual(candidate, expected))
  }

  async function answer(req, signal) {
    const path = new URL(req.url, "http://gateway").pathname
    if (req.method === "GET" && path === "/health") {
      const auth = adapter.id === "devin" ? { devinKey: adapter.signedIn } : { provider: adapter.id, credentialConfigured: adapter.signedIn }
      return Response.json({ status: "ok", plugin: adapter.version, ...auth })
    }
    const route = adapter.routes[path]
    const error = route?.format === "anthropic" ? anthropicError : openaiError
    const caller = authenticate(req.headers)
    if (!caller) return error(401, "invalid API key")
    if (req.method === "GET" && path === "/v1/models")
      return Response.json({ object: "list", data: (await adapter.models()).map((model) => ({ id: model.id, object: "model", created: 0, owned_by: adapter.id, display_name: model.name })) })
    if (req.method !== "POST" || !route) return error(404, `no route for ${req.method} ${path}`)
    if (!adapter.signedIn) return error(401, adapter.missingAuth)
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
    } catch {
      return error(400, "the request body is not JSON")
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) return error(400, "the request body must be a JSON object")
    try {
      const scopeSession = (session) => session && createHmac("sha256", caller).update(adapter.id + "\0" + session).digest("hex")
      return await route.handle(body, { signal, headers: req.headers, scopeSession })
    } catch (err) {
      if (err instanceof RequestError) return error(err.status, err.message)
      throw err
    }
  }

  return createServer(async (req, res) => {
    const cancellation = new AbortController()
    res.on("close", () => {
      if (!res.writableFinished) cancellation.abort()
    })
    let reply
    try {
      reply = await answer(req, cancellation.signal)
    } catch {
      if (cancellation.signal.aborted) return
      console.error(`magpie-gateway: ${adapter.id} request failed`)
      reply = openaiError(500, "internal error")
    }
    if (cancellation.signal.aborted) return reply.body?.cancel().catch(() => {})
    const headers = { "Content-Type": reply.headers.get("content-type") ?? "application/json" }
    for (const name of ["Cache-Control", ...(adapter.responseHeaders ?? [])]) {
      const value = reply.headers.get(name)
      if (value !== null) headers[name] = value
    }
    res.writeHead(reply.status, headers)
    if (!reply.body) return res.end()
    await pipeline(Readable.fromWeb(reply.body), res).catch(() => {})
  })
}

