import { createCursor } from "./cursor.mjs"
import { createDevin } from "./devin.mjs"
import { createQoder } from "./qoder.mjs"

export const providers = new Map([
  ["devin", (env) => createDevin(env.DEVIN_API_KEY)],
  ["cursor", (env) => createCursor({ access: env.CURSOR_ACCESS_TOKEN, apiKey: env.CURSOR_API_KEY })],
  ["qoder", (env) => createQoder("qoder", { pat: env.QODER_PAT, directory: env.QODER_CREDENTIAL_DIR })],
  ["qoder-cn", (env) => createQoder("qoder-cn", { pat: env.QODER_CN_PAT, directory: env.QODER_CREDENTIAL_DIR })],
])
