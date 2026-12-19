// Test stand-in for `cloudflare:workers`: env.DB is an in-memory SQLite with the real migrations
// and D1's prepare/bind/all/first/batch surface (batch = one transaction, like D1).
// ponytail: @cloudflare/vitest-pool-workers would run real workerd, but it doesn't support vitest 5 yet.
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export const sqlite = new DatabaseSync(':memory:')
for (const f of readdirSync('migrations').sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))

class Stmt {
  sql: string
  args: SQLInputValue[]
  constructor(sql: string, args: SQLInputValue[] = []) {
    this.sql = sql
    this.args = args
  }
  bind(...args: SQLInputValue[]) {
    return new Stmt(this.sql, args)
  }
  async all() {
    return { results: sqlite.prepare(this.sql).all(...this.args) }
  }
  async first() {
    return sqlite.prepare(this.sql).get(...this.args) ?? null
  }
  async run() {
    return sqlite.prepare(this.sql).run(...this.args)
  }
}

export const env = {
  DB: {
    prepare: (sql: string) => new Stmt(sql),
    async batch(stmts: Stmt[]) {
      sqlite.exec('BEGIN')
      try {
        for (const s of stmts) sqlite.prepare(s.sql).run(...s.args)
        sqlite.exec('COMMIT')
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
    },
  },
}
