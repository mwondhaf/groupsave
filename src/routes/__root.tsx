// App shell: email-code sign-in, language switch, online indicator, offline cache and outbox.
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { OTPInput, OTPInputGroup, OTPInputSlot } from '@ui-sdk/react/otp-input'
import { OverlayHost } from '@ui-sdk/react/overlays'
import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { createRootRoute, HeadContent, Link, Outlet, Scripts } from '@tanstack/react-router'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { authClient, cachedUser, cacheUser, UserContext, type CachedUser } from '../authClient'
import { call, clearCache, currentUserId, persistOptions, queryClient, send, uploadPhoto } from '../api'
import { configureOutbox, startOutbox } from '../offline/outbox'
import { getLanguage, setLanguage, t, type Lang } from '../i18n'
import css from '../index.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'theme-color', content: '#1f6f50' },
      { title: 'GroupSave' },
    ],
    links: [
      { rel: 'stylesheet', href: css },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      { rel: 'manifest', href: '/manifest.webmanifest' },
    ],
  }),
  shellComponent: ({ children }: { children: ReactNode }) => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
  component: App,
})

const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}
const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true)

function App() {
  useEffect(() => {
    if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js')
    configureOutbox({
      send,
      uploadPhoto,
      currentUserId,
      isOnline: () => navigator.onLine,
      // Queued/sent/rejected items change both the outbox list and, once synced, the register.
      onChange: () => void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'outbox' || q.queryKey[0] === 'register' }),
    })
    return startOutbox()
  }, [])

  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <Gate />
      {/* Renders ui-sdk confirm() dialogs and toasts opened from anywhere. */}
      <OverlayHost />
    </PersistQueryClientProvider>
  )
}

/** Signed in (or offline with a cached user) → the app; otherwise the sign-in form. */
function Gate() {
  const online = useOnline()
  const session = authClient.useSession()
  const [lang, setLang] = useState<Lang>(getLanguage())
  // Read after mount: the prerendered shell has no user, so the first render must match it.
  const [user, setUser] = useState<CachedUser | null>(null)
  useEffect(() => setUser(cachedUser()), [])

  useEffect(() => {
    if (session.isPending) return
    const u = session.data?.user as (CachedUser & { locale?: string | null }) | undefined
    if (u) {
      const next = { id: u.id, email: u.email, locale: u.locale }
      cacheUser(next)
      setUser(next)
      if (u.locale && u.locale !== getLanguage()) changeLanguage(u.locale as Lang, false)
    } else if (!session.error && navigator.onLine) {
      // The server says no session: forget the cached user (keep it when we simply can't reach the server).
      cacheUser(null)
      setUser(null)
    }
  }, [session.isPending, session.data, session.error])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  function changeLanguage(l: Lang, save = true) {
    setLanguage(l)
    setLang(l)
    // Saved on the profile so the choice follows the user to other phones (FR-021); fine to fail offline.
    if (save) call('setLocale', { locale: l }).catch(() => {})
  }

  async function signOut() {
    await clearCache()
    cacheUser(null)
    setUser(null)
    await authClient.signOut()
  }

  if (!user && session.isPending) return <p className="app">{t('app.loading')}</p>
  return (
    <div key={lang} className="app">
      <header className="row spread noprint">
        <Link to="/" className="brand">{t('app.name')}</Link>
        <span className="row">
          <span className={online ? 'dot on' : 'dot off'} title={online ? 'online' : 'offline'} />
          <select aria-label={t('app.language')} value={lang} onChange={(e) => changeLanguage(e.target.value as Lang)}>
            <option value="en">English</option>
            <option value="lg">Luganda</option>
          </select>
          {user && <Button className="link" onClick={() => void signOut()}>{t('app.signOut')}</Button>}
        </span>
      </header>
      {user ? (
        <UserContext.Provider value={user.id}>
          <Outlet />
        </UserContext.Provider>
      ) : (
        <SignIn online={online} onDone={() => void session.refetch()} />
      )}
    </div>
  )
}

/** A sign-in in progress. Phones often reload a background tab while the user reads the code
 *  in their mail app, so it lives in sessionStorage (this tab only) until the code expires. */
interface Pending {
  email: string
  sentAt: number
  otp?: string
}
const PENDING = 'groupsave.signin'
const CODE_TTL = 5 * 60_000 // emailOTP expiresIn (src/server/auth.server.ts)

function loadPending(): Pending | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null') as Pending | null
    return p && Date.now() - p.sentAt < CODE_TTL ? p : null
  } catch {
    return null // no sessionStorage (server render) or bad JSON
  }
}
const savePending = (p: Pending | null) => (p ? sessionStorage.setItem(PENDING, JSON.stringify(p)) : sessionStorage.removeItem(PENDING))

/** Email → 6-digit code → session. Unknown emails get an account on first sign-in. */
function SignIn({ online, onDone }: { online: boolean; onDone: () => void }) {
  const [pending] = useState(loadPending)
  const [email, setEmail] = useState(pending?.email ?? '')
  const [sent, setSent] = useState(!!pending)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    const f = new FormData(e.currentTarget)
    const res = sent
      ? await authClient.signIn.emailOtp({ email, otp: String(f.get('otp')).trim() })
      : await authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' })
    setBusy(false)
    if (res.error) return setError(sent ? t('auth.failed') : (res.error.message ?? t('error.UNKNOWN')))
    if (sent) {
      savePending(null)
      onDone()
    } else {
      savePending({ email, sentAt: Date.now() })
      setSent(true)
    }
  }

  if (!online) return <main><p className="error">{t('auth.offline')}</p></main>
  return (
    <main>
      <h1>{t('auth.title')}</h1>
      {error && <p role="alert" className="error">{error}</p>}
      <form onSubmit={submit} className="form">
        {!sent ? (
          <label>
            {t('auth.email')}
            <Input type="email" required autoComplete="email" value={email} onValueChange={(v) => setEmail(v.trim().toLowerCase())} />
          </label>
        ) : (
          <>
            <p>{t('auth.codeSent', { email })}</p>
            {/* 6 digit boxes; pasting or SMS/email autofill fills them all. Submits as `otp`. */}
            <OTPInput
              name="otp"
              autoFocus
              aria-label={t('auth.code')}
              className="otp"
              defaultValue={pending?.otp}
              onValueChange={(otp) => {
                const p = loadPending()
                if (p) savePending({ ...p, otp })
              }}
            >
              <OTPInputGroup>
                {[0, 1, 2, 3, 4, 5].map((i) => <OTPInputSlot key={i} index={i} />)}
              </OTPInputGroup>
            </OTPInput>
          </>
        )}
        <div className="row">
          <Button type="submit" disabled={busy}>{sent ? t('auth.signIn') : t('auth.sendCode')}</Button>
          {sent && <Button type="button" className="secondary" onClick={() => { savePending(null); setSent(false) }}>{t('auth.otherEmail')}</Button>}
        </div>
      </form>
    </main>
  )
}
