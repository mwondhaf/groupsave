// Write guard (research R4) and append-only ledger (FR-007) on SQLite with the real migrations.
import { readdirSync, readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { writeGroup, type Tx } from '../src/server/db.server'
import { sqlite } from './d1-stub'

const G = 'g-1'
const seq = () => (sqlite.prepare('SELECT write_seq AS s FROM savings_group WHERE group_id = ?').get(G) as { s: number }).s
const count = (t: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
const entry = (tx: Tx, id: string, amount = 100) =>
  tx.insert('ledger_entry', { id, groupId: G, type: 'CONTRIBUTION', amount, recordedBy: 'u', recordedAt: 'x', syncedAt: 'x' })

beforeEach(() => {
  sqlite.exec('DELETE FROM ledger_entry; DELETE FROM group_write; DELETE FROM savings_group')
  sqlite.prepare("INSERT INTO savings_group (group_id, name, phase, started_at, constitution_version) VALUES (?, 'G', 'FOUNDATION', 'x', 1)").run(G)
})

describe('writeGroup', () => {
  it('commits the writes and bumps the group sequence together', async () => {
    await writeGroup(G, async (tx) => entry(tx, 'a'))
    expect([seq(), count('group_write'), count('ledger_entry')]).toEqual([1, 1, 1])
  })

  it('re-runs an action that lost a race, so neither write is lost', async () => {
    let runs = 0
    await writeGroup(G, async (tx) => {
      // Another request commits between this action's read and its batch (first run only).
      if (runs++ === 0) await writeGroup(G, async (t2) => entry(t2, 'other'))
      entry(tx, 'mine')
    })
    expect(runs).toBe(2)
    expect([seq(), count('ledger_entry')]).toEqual([2, 2])
  })

  it('is all-or-nothing: a failing statement rolls back the guard too', async () => {
    await expect(writeGroup(G, async (tx) => { entry(tx, 'ok'); entry(tx, 'bad', -1) })).rejects.toThrow(/CHECK/)
    expect([seq(), count('group_write'), count('ledger_entry')]).toEqual([0, 0, 0])
  })

  it('gives up with BUSY when it keeps losing', async () => {
    await expect(writeGroup(G, async (tx) => {
      await writeGroup(G, async (t2) => entry(t2, crypto.randomUUID()))
      entry(tx, crypto.randomUUID())
    })).rejects.toThrow('BUSY')
  })
})

describe('ledger is append-only (FR-007)', () => {
  it('no server code updates or deletes ledger entries', () => {
    const src = readdirSync('src/server').map((f) => readFileSync(`src/server/${f}`, 'utf8')).join('\n')
    expect(src).not.toMatch(/UPDATE\s+ledger_entry|DELETE\s+FROM\s+ledger_entry|\.(update|delete)\(\s*'ledger_entry'/i)
  })
})
