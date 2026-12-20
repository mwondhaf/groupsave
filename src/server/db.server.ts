// D1 access (research R18): plain SQL, camelCase rows in and out, and one atomic batch per action
// behind the per-group write guard (research R4). Server-only.
import { env } from 'cloudflare:workers'
import { RuleError } from './rules'

type Row = Record<string, unknown>
const JSON_COLS = new Set(['payout_order', 'payload', 'eligible_user_ids'])
const BOOL_COLS = new Set(['review_due', 'invest_payout', 'yes', 'interest_only'])

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())

function fromDb(row: Row): Row {
  const out: Row = {}
  for (const [col, v] of Object.entries(row)) {
    out[camel(col)] = v == null ? v : JSON_COLS.has(col) ? JSON.parse(String(v)) : BOOL_COLS.has(col) ? v === 1 : v
  }
  return out
}

function toDb(col: string, v: unknown): unknown {
  if (v === undefined || v === null) return null
  if (JSON_COLS.has(col)) return JSON.stringify(v)
  if (typeof v === 'boolean') return v ? 1 : 0
  return v
}

export async function all<T>(sql: string, ...args: unknown[]): Promise<T[]> {
  const { results } = await env.DB.prepare(sql).bind(...args).all<Row>()
  return results.map(fromDb) as T[]
}

export async function one<T>(sql: string, ...args: unknown[]): Promise<T | null> {
  const row = await env.DB.prepare(sql).bind(...args).first<Row>()
  return row ? (fromDb(row) as T) : null
}

/** Writes collected while an action runs; committed together in one D1 batch (a transaction). */
export class Tx {
  readonly stmts: D1PreparedStatement[] = []

  insert<T extends object>(table: string, value: T, opts: { orIgnore?: boolean } = {}): T {
    const row = value as Row
    const cols = Object.keys(row).filter((k) => row[k] !== undefined).map(snake)
    const sql = `INSERT ${opts.orIgnore ? 'OR IGNORE ' : ''}INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
    this.stmts.push(env.DB.prepare(sql).bind(...cols.map((c) => toDb(c, row[camel(c)]))))
    return value
  }

  update(table: string, key: Row, set: Row) {
    const sets = Object.keys(set).filter((k) => set[k] !== undefined)
    if (!sets.length) return
    const where = Object.keys(key)
    const sql = `UPDATE ${table} SET ${sets.map((k) => `${snake(k)} = ?`).join(', ')} WHERE ${where.map((k) => `${snake(k)} = ?`).join(' AND ')}`
    this.stmts.push(env.DB.prepare(sql).bind(...sets.map((k) => toDb(snake(k), set[k])), ...where.map((k) => toDb(snake(k), key[k]))))
  }

  /** A statement the camelCase mapping can't write, e.g. Better Auth's own "user" table. */
  raw(sql: string, ...args: unknown[]) {
    this.stmts.push(env.DB.prepare(sql).bind(...args))
  }

  delete(table: string, key: Row) {
    const where = Object.keys(key)
    this.stmts.push(env.DB.prepare(`DELETE FROM ${table} WHERE ${where.map((k) => `${snake(k)} = ?`).join(' AND ')}`).bind(...where.map((k) => key[k])))
  }
}

const isKeyClash = (err: unknown) => /UNIQUE constraint failed|PRIMARY KEY/i.test(String((err as Error)?.message ?? err))

/**
 * Run an action that reads, decides with rules.ts, and queues writes in `tx`; commit them in one
 * batch. With a groupId the batch first claims `write_seq + 1` for that group, so two writers that
 * read the same state cannot both commit: the loser's batch rolls back and the action re-runs on
 * fresh data (where the rules then see the winner's writes, e.g. DUPLICATE_TXN or ALREADY_VOTED).
 * ponytail: one writer at a time per group; move a group's writes into a Durable Object if a
 * single group ever needs more throughput.
 */
export async function writeGroup<T>(groupId: string | null, work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const tx = new Tx()
    let seq = 0
    if (groupId) {
      const g = await one<{ writeSeq: number }>('SELECT write_seq FROM savings_group WHERE group_id = ?', groupId)
      if (!g) throw new RuleError('NOT_FOUND')
      seq = g.writeSeq
    }
    const result = await work(tx)
    if (!tx.stmts.length) return result
    const guard = groupId
      ? [
          env.DB.prepare('INSERT INTO group_write (group_id, seq) VALUES (?, ?)').bind(groupId, seq + 1),
          env.DB.prepare('UPDATE savings_group SET write_seq = ? WHERE group_id = ?').bind(seq + 1, groupId),
        ]
      : []
    try {
      await env.DB.batch([...guard, ...tx.stmts])
      return result
    } catch (err) {
      if (!isKeyClash(err)) throw err
      if (attempt >= 3) throw new RuleError('BUSY')
      // Jitter so writers that collided don't collide again in lockstep.
      await new Promise((r) => setTimeout(r, (attempt + 1) * (20 + Math.random() * 60)))
    }
  }
}
