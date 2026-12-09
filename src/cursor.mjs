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
          return plugin.send(CHAT, chat, signal, scopeSession(session))
        },
      },
    },
  }
}
