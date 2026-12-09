import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { mkdir, open, rename, rm } from "node:fs/promises"
import { join } from "node:path"

export async function openCredentialStore(directory, provider) {
  const path = join(directory, `${provider}.json`)
  let credential
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await file.stat()
      if (!stat.isFile() || (stat.mode & 0o077)) throw new Error("credential file must be private")
      const saved = JSON.parse(await file.readFile("utf8"))
      if (saved.provider !== provider || saved.auth?.type !== "oauth" || !saved.auth.access || !saved.auth.uid || !saved.auth.patAuth) {
        throw new Error("invalid Qoder credential file")
      }
      credential = saved.auth
    } finally {
      await file.close()
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error
  }

  return {
    get: () => credential,
    async set({ path: { id }, body }) {
      if (id !== provider) throw new Error("Qoder credential provider mismatch")
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const temporary = join(directory, `.${provider}-${randomUUID()}.tmp`)
      try {
        const file = await open(temporary, "wx", 0o600)
        try {
          await file.writeFile(JSON.stringify({ provider, auth: body }))
          await file.sync()
        } finally {
          await file.close()
        }
        await rename(temporary, path)
        credential = body
      } finally {
        await rm(temporary, { force: true })
      }
    },
  }
}
