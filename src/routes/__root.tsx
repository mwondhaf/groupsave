// App shell: email-code sign-in, language switch, online indicator, offline cache and outbox.
import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { createRootRoute, HeadContent, Link, Outlet, Scripts, useRouterState } from '@tanstack/react-router'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { authClient, cachedUser, cacheUser, UserContext, type CachedUser } from '../authClient'
import { call, clearCache, currentUserId, persistOptions, queryClient, send, uploadPhoto } from '../api'
import { configureOutbox, startOutbox } from '../offline/outbox'
import { getLanguage, setLanguage, t, type Lang } from '../i18n'
import { LogOutIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Toaster } from '@/components/ui/sonner'
import css from '../index.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'theme-color', content: '#f4f1eb' },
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
      onChange: () => void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'outbox' || q.queryKey[0] === 'register' }),
    })
    return startOutbox()
  }, [])

  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <Gate />
      <Toaster position="top-center" />
    </PersistQueryClientProvider>
  )
}

function Gate() {
  const online = useOnline()
  const session = authClient.useSession()
  const [lang, setLang] = useState<Lang>(getLanguage())
  const [user, setUser] = useState<CachedUser | null>(null)
  useEffect(() => setUser(cachedUser()), [])
  // The guide is public: someone thinking of joining can read it before signing in.
  const publicPage = useRouterState({ select: (st) => st.location.pathname.startsWith('/guide') })

  useEffect(() => {
    if (session.isPending) return
    const u = session.data?.user as (CachedUser & { locale?: string | null }) | undefined
    if (u) {
      const next = { id: u.id, email: u.email, locale: u.locale }
      cacheUser(next)
      setUser(next)
      if (u.locale && u.locale !== getLanguage()) changeLanguage(u.locale as Lang, false)
    } else if (!session.error && navigator.onLine) {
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
    if (save) call('setLocale', { locale: l }).catch(() => {})
  }

  async function signOut() {
    await clearCache()
    cacheUser(null)
    setUser(null)
    await authClient.signOut()
  }

  if (!user && session.isPending && !publicPage) return <p className="px-6 pt-16 text-muted-foreground">{t('app.loading')}</p>
  return (
    <div key={lang} className="mx-auto flex w-full max-w-[640px] flex-col gap-6 px-5 pt-8 pb-16">
      <header className="flex items-center justify-between gap-4">
        <Link to="/" className="font-serif text-3xl leading-none tracking-tight text-foreground">
          Group<em className="text-primary italic">Save</em>
        </Link>
        <span className="flex items-center gap-2">
          <span className={online ? 'size-2 rounded-full bg-primary' : 'size-2 rounded-full bg-destructive'} role="status" aria-label={online ? 'online' : 'offline'} />
          <NativeSelect aria-label={t('app.language')} value={lang} onChange={(e) => changeLanguage(e.target.value as Lang)} size="sm" className="w-20 shrink-0">
            <NativeSelectOption value="en">EN</NativeSelectOption>
            <NativeSelectOption value="lg">LG</NativeSelectOption>
          </NativeSelect>
          {user && (
            <Button variant="ghost" size="icon-lg" className="size-10" onClick={() => void signOut()} aria-label={t('app.signOut')} title={t('app.signOut')}>
              <LogOutIcon />
            </Button>
          )}
        </span>
      </header>
      {user ? (
        <UserContext.Provider value={user.id}>
          <Outlet />
        </UserContext.Provider>
      ) : publicPage ? (
        <Outlet />
      ) : (
        <SignIn online={online} onDone={() => void session.refetch()} />
      )}
    </div>
  )
}

interface Pending {
  email: string
  sentAt: number
  otp?: string
}
const PENDING = 'groupsave.signin'
const CODE_TTL = 5 * 60_000

function loadPending(): Pending | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null') as Pending | null
    return p && Date.now() - p.sentAt < CODE_TTL ? p : null
  } catch {
    return null
  }
}
const savePending = (p: Pending | null) => (p ? sessionStorage.setItem(PENDING, JSON.stringify(p)) : sessionStorage.removeItem(PENDING))

function SignIn({ online, onDone }: { online: boolean; onDone: () => void }) {
  const [pending] = useState(loadPending)
  const [email, setEmail] = useState(pending?.email ?? '')
  const [otp, setOtp] = useState(pending?.otp ?? '')
  const [sent, setSent] = useState(!!pending)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    const res = sent
      ? await authClient.signIn.emailOtp({ email, otp: otp.trim() })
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

  if (!online) return <Alert variant="destructive"><AlertDescription>{t('auth.offline')}</AlertDescription></Alert>
  return (
    <main className="flex flex-col gap-6">
      <h1 className="font-serif text-3xl tracking-tight text-balance">{t('auth.title')}</h1>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <form onSubmit={submit}>
        <FieldGroup>
          {!sent ? (
            <Field>
              <FieldLabel htmlFor="email">{t('auth.email')}</FieldLabel>
              <Input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value.trim().toLowerCase())} />
            </Field>
          ) : (
            <Field>
              <FieldLabel>{t('auth.code')}</FieldLabel>
              <p className="text-sm text-muted-foreground">{t('auth.codeSent', { email })}</p>
              <InputOTP
                maxLength={6}
                aria-label={t('auth.code')}
                value={otp}
                onChange={(value) => {
                  setOtp(value)
                  const p = loadPending()
                  if (p) savePending({ ...p, otp: value })
                }}
              >
                <InputOTPGroup>
                  {[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}
                </InputOTPGroup>
              </InputOTP>
            </Field>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="lg" className="min-h-11" disabled={busy}>{sent ? t('auth.signIn') : t('auth.sendCode')}</Button>
            {sent && <Button type="button" variant="secondary" size="lg" className="min-h-11" onClick={() => { savePending(null); setSent(false); setOtp('') }}>{t('auth.otherEmail')}</Button>}
          </div>
        </FieldGroup>
      </form>
      <Link to="/guide" className="text-sm text-primary">{t('guide.read')} →</Link>
    </main>
  )
}
