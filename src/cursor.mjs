import { CursorAuthPlugin } from "../upstream/packages/cursor/index.mjs"
import pkg from "../upstream/packages/cursor/package.json" with { type: "json" }
import { CHAT, loadPlugin } from "./plugin.mjs"

export async function createCursor({ access, apiKey }) {
  if (access && apiKey) throw new Error("configure one Cursor credential")
  const auth = access ? { type: "oauth", access } : apiKey ? { type: "api", key: apiKey } : undefined
  const plugin = await loadPlugin(await CursorAuthPlugin(), () => auth)
  return {
    ...plugin,
    version: pkg.version,
    missingAuth: "CURSOR_ACCESS_TOKEN or CURSOR_API_KEY is required",
    responseHeaders: ["X-Magpie-Cursor-Continuity"],
    routes: {
      [CHAT]: {
        handle({ prompt_cache_key: cacheKey, ...chat }, { headers, signal, scopeSession }) {
          const key = typeof cacheKey === "string" ? cacheKey.trim() : ""
          const session = key || headers["x-magpie-cursor-session"]?.trim()
          const messages = Array.isArray(chat.messages) ? chat.messages.map((message) => {
            if (message?.role !== "assistant" || message.refusal !== null) return message
            const { refusal, ...assistant } = message
            return assistant
          }) : chat.messages
          return plugin.send(CHAT, { ...chat, messages }, signal, scopeSession(session))
        },
      },
    },
  }
}
