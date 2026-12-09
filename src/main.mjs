import { providers } from "./provider.mjs"
import { createGateway } from "./server.mjs"

const apiKey = process.env.GATEWAY_API_KEY
if (!apiKey) throw new Error("GATEWAY_API_KEY is required")
const provider = process.env.PROVIDER || "devin"
const createAdapter = providers.get(provider)
if (!createAdapter) throw new Error("PROVIDER must be devin, cursor, qoder or qoder-cn")

let extraKeys = []
if (process.env.GATEWAY_API_KEYS) {
  try {
    extraKeys = JSON.parse(process.env.GATEWAY_API_KEYS)
    if (!Array.isArray(extraKeys) || extraKeys.some((key) => typeof key !== "string" || !key.trim())) throw new Error()
  } catch {
    throw new Error("GATEWAY_API_KEYS must be a JSON array of non-empty strings")
  }
}

const adapter = await createAdapter(process.env).catch(() => {
  throw new Error(`could not initialize ${provider}; check its credential configuration and storage`)
})
const port = Number(process.env.PORT || 8790)
createGateway({ apiKey, extraKeys, adapter }).listen(port, () => console.log(`magpie-gateway listening on :${port}, ${adapter.id} plugin ${adapter.version}, credential ${adapter.signedIn ? "configured" : "missing"}`))
