import { QoderAuthPlugin, QoderCNAuthPlugin } from "../upstream/packages/qoder/index.mjs"
import pkg from "../upstream/packages/qoder/package.json" with { type: "json" }
import { CHAT, loadPlugin } from "./plugin.mjs"
import { openCredentialStore } from "./qoder-credentials.mjs"

export async function createQoder(id, { pat, directory = ".credentials" }) {
  const store = await openCredentialStore(directory, id)
  const factory = id === "qoder-cn" ? QoderCNAuthPlugin : QoderAuthPlugin
  const hooks = await factory({ client: { auth: { set: store.set } } })
  pat = pat?.trim()
  if (pat && store.get()?.pat !== pat) {
    const method = hooks.auth.methods.find((method) => method.type === "oauth" && method.prompts?.some((prompt) => prompt.key === "pat"))
    const flow = await method.authorize({ pat })
    const { type, ...fields } = await flow.callback()
    if (type !== "success") throw new Error("Qoder PAT sign-in failed")
    await store.set({ path: { id }, body: { ...fields, type: "oauth" } })
  }

  const plugin = await loadPlugin(hooks, store.get)
  const variable = id === "qoder-cn" ? "QODER_CN_PAT" : "QODER_PAT"
  return {
    ...plugin,
    version: pkg.version,
    missingAuth: `${variable} or a saved credential is required`,
    routes: {
      [CHAT]: {
        handle(body, { headers, signal, scopeSession }) {
          return plugin.send(CHAT, body, signal, scopeSession(headers["x-magpie-qoder-session"]?.trim()))
        },
      },
    },
  }
}
