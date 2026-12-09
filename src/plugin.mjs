export const CHAT = "/v1/chat/completions"

export async function loadPlugin(hooks, getAuth) {
  const id = hooks.auth.provider
  const config = {}
  await hooks.config(config)
  const provider = config.provider[id]
  const { fetch: send, baseURL } = await hooks.auth.loader(getAuth)

  return {
    id,
    signedIn: !!send,
    async models() {
      const models = await hooks.provider.models(provider, { auth: await getAuth() })
      return Object.entries(models).map(([id, model]) => ({ id: model.id ?? id, name: model.name }))
    },
    async send(path, body, signal, sessionID) {
      const output = { headers: {} }
      if (sessionID) await hooks["chat.headers"]({ model: { providerID: id }, sessionID }, output)
      return send(new URL(path, baseURL ?? "http://plugin.local").href, {
        method: "POST",
        body: JSON.stringify(body),
        signal,
        headers: output.headers,
      })
    },
  }
}
