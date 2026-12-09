import { DevinAuthPlugin } from "../upstream/packages/devin/index.mjs"
import pkg from "../upstream/packages/devin/package.json" with { type: "json" }
import { RequestError } from "./errors.mjs"
import { CHAT, loadPlugin } from "./plugin.mjs"
import { fromMessages, toMessages } from "./responses.mjs"

const MESSAGES = "/v1/messages"
function checkPrefill(body) {
  if (Array.isArray(body.messages) && body.messages.at(-1)?.role === "assistant") {
    throw new RequestError("the conversation must end with a user message or a tool result; assistant prefill is not supported")
  }
  return body
}

export async function createDevin(key) {
  const plugin = await loadPlugin(await DevinAuthPlugin(), () => key ? { type: "api", key } : undefined)
  return {
    ...plugin,
    version: pkg.version,
    missingAuth: "DEVIN_API_KEY is not set",
    routes: {
      [CHAT]: { handle: (body, { signal }) => plugin.send(CHAT, checkPrefill(body), signal) },
      [MESSAGES]: {
        format: "anthropic",
        handle: (body, { signal }) => plugin.send(MESSAGES, checkPrefill(body), signal),
      },
      "/v1/responses": {
        async handle(body, { signal }) {
          const reply = await plugin.send(MESSAGES, checkPrefill(toMessages(body)), signal)
          return fromMessages(reply, body)
        },
      },
    },
  }
}
