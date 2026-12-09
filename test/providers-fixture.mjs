import { once } from "node:events"
import { createGateway } from "../src/server.mjs"

export async function listenFixture(adapter, fetch) {
  const server = createGateway({ apiKey: "caller-one", extraKeys: ["caller-two"], adapter }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    close: () => new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    }),
    request(path, init = {}) {
      return fetch(base + path, { ...init, headers: { authorization: "Bearer caller-one", ...init.headers } })
    },
    chat(body, headers, signal) {
      return this.request("/v1/chat/completions", { method: "POST", body: JSON.stringify(body), headers, signal })
    },
  }
}
