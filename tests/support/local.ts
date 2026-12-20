// Local-dev helpers for e2e tests: the sign-in code Better Auth stored (plain text by default) in the
// local D1 that `npm run dev` uses.
import { readdirSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const D1_DIR = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject'

/** The latest sign-in code sent to `email`; waits briefly because the server stores it async. */
export async function codeFor(email: string): Promise<string> {
  // Newest database file: local state is keyed by database_id, so older files can linger.
  const file = readdirSync(D1_DIR)
    .filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
    .sort((x, y) => statSync(`${D1_DIR}/${y}`).mtimeMs - statSync(`${D1_DIR}/${x}`).mtimeMs)[0]
  if (!file) throw new Error(`no local D1 in ${D1_DIR}: run npm run db:migrate`)
  for (let i = 0; i < 20; i++) {
    const db = new DatabaseSync(`${D1_DIR}/${file}`, { readOnly: true })
    const row = db
      .prepare('SELECT value FROM verification WHERE identifier = ? ORDER BY createdAt DESC LIMIT 1')
      .get(`sign-in-otp-${email}`) as { value: string } | undefined
    db.close()
    if (row) return row.value.split(':')[0]
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`no sign-in code stored for ${email}`)
}

/** Any email may sign in and create a group; the local dev server logs its code. */
export function testEmail(): string {
  return process.env.E2E_EMAIL ?? 'e2e-treasurer@example.test'
}
