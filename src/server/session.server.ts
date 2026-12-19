// The signed-in user for a server function or API route (constitution IV: checked server-side).
import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from './auth.server'
import { RuleError } from './rules'

export interface Caller {
  sub: string
  email: string
}

export async function requireUser(headers?: Headers): Promise<Caller> {
  const session = await getAuth().api.getSession({ headers: headers ?? new Headers(getRequestHeaders()) })
  if (!session) throw new RuleError('UNAUTHENTICATED')
  return { sub: session.user.id, email: session.user.email.toLowerCase() }
}
