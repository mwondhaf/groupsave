// App shell: email-code sign-in, language switch, online indicator; routes live in router.tsx (T014).
import { useEffect, useState, useSyncExternalStore } from 'react'
import { RouterProvider } from '@tanstack/react-router'
import { Authenticator } from '@aws-amplify/ui-react'
import '@aws-amplify/ui-react/styles.css'
import { updateUserAttributes } from 'aws-amplify/auth'
import { getLanguage, setLanguage, t, type Lang } from './i18n'
import { clearCache } from './api'
import { router } from './router'

const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}
const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine)

export default function App() {
  const online = useOnline()
  const [lang, setLang] = useState<Lang>(getLanguage())
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  function changeLanguage(l: Lang) {
    setLanguage(l)
    setLang(l)
    // Saved on the profile so the choice follows the user to other phones (FR-021); fine to fail offline.
    updateUserAttributes({ userAttributes: { locale: l } }).catch(() => {})
  }

  return (
    <Authenticator
      // A sign-in code is only emailed to existing accounts (Cognito hides unknown emails), so
      // invite links open on Create Account, and the sign-in screen says so.
      initialState={location.hash.startsWith('#/join/') ? 'signUp' : 'signIn'}
      components={{ Header: () => <p className="auth-hint">{t('app.signInHint')}</p> }}
      passwordless={{ preferredAuthMethod: 'EMAIL_OTP', hiddenAuthMethods: ['PASSWORD', 'WEB_AUTHN', 'SMS_OTP'] }}
    >
      {({ signOut, user }) => (
        <div key={lang}>
          <header className="row spread noprint">
            <a href="#/" className="brand">{t('app.name')}</a>
            <span className="row">
              <span className={online ? 'dot on' : 'dot off'} title={online ? 'online' : 'offline'} />
              <select aria-label={t('app.language')} value={lang} onChange={(e) => changeLanguage(e.target.value as Lang)}>
                <option value="en">English</option>
                <option value="lg">Luganda</option>
              </select>
              <button className="link" onClick={() => void clearCache().then(() => signOut?.())}>{t('app.signOut')}</button>
            </span>
          </header>
          {user && <RouterProvider router={router} context={{ userId: user.userId }} />}
        </div>
      )}
    </Authenticator>
  )
}
