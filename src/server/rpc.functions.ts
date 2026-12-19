// The one server function the client calls: { name, args } → actions[name] (contracts/server-functions.md).
// Safe to import on the client: TanStack Start replaces the handler with an RPC stub there.
import { createServerFn } from '@tanstack/react-start'
import type { ActionName, Args } from './actions.server'

export interface RpcInput {
  name: ActionName
  args: Args
}

export const rpc = createServerFn({ method: 'POST' })
  .validator((input: unknown): RpcInput => {
    const { name, args } = (input ?? {}) as { name?: unknown; args?: unknown }
    if (typeof name !== 'string') throw new Error('VALIDATION: action')
    if (args != null && (typeof args !== 'object' || Array.isArray(args))) throw new Error('VALIDATION: args')
    return { name: name as ActionName, args: (args ?? {}) as Args }
  })
  .handler(async ({ data }) => {
    // Server-only modules are loaded here so the client bundle never sees them.
    const [{ actions }, { RuleError }, { requireUser }] = await Promise.all([
      import('./actions.server'), import('./rules'), import('./session.server'),
    ])
    try {
      if (!Object.hasOwn(actions, data.name)) throw new RuleError('VALIDATION', 'action')
      const caller = await requireUser()
      const fn = actions[data.name] as (a: Args, c: typeof caller) => Promise<unknown>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- typed per action on the client (src/api.ts)
      return (await fn(data.args, caller)) as any
    } catch (err) {
      // Business errors travel as "CODE" / "CODE: detail" (shown via t('error.CODE')); anything
      // else is logged here and reaches the client as a generic, retryable failure.
      if (err instanceof RuleError) throw new Error(err.message)
      console.error(JSON.stringify({ msg: 'action failed', action: data.name, error: String((err as Error)?.stack ?? err) }))
      throw new Error('server error')
    }
  })
