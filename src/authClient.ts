// Better Auth on the client: email one-time code only (research R3). The signed-in user is cached
// in localStorage so the app opens offline on a phone that has signed in before (research R12).
import { createContext, useContext } from 'react'
import { createAuthClient } from 'better-auth/react'
import { emailOTPClient } from 'better-auth/client/plugins'

export const authClient = createAuthClient({ plugins: [emailOTPClient()] })

export interface CachedUser {
  id: string
  email: string
  locale?: string | null
}
const KEY = 'groupsave.user'

export function cachedUser(): CachedUser | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    return null
  }
}
export const cacheUser = (u: CachedUser | null) => (u ? localStorage.setItem(KEY, JSON.stringify(u)) : localStorage.removeItem(KEY))

/** The signed-in user's id, provided by the root route once signed in. */
export const UserContext = createContext('')
export const useUserId = () => useContext(UserContext)
