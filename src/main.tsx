import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Amplify } from 'aws-amplify'
import { fetchAuthSession } from 'aws-amplify/auth'
import './index.css'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import App from './App.tsx'
import { currentUserId, persistOptions, queryClient, send, uploadPhoto } from './api'
import { configureOutbox, startOutbox } from './offline/outbox'

// amplify_outputs.json is written by `npx ampx sandbox` / the Amplify build; the glob keeps
// `npm run build` working before a backend exists.
const outputs = Object.values(import.meta.glob('../amplify_outputs.json', { eager: true, import: 'default' }))[0]
// Send the ID token, not Amplify's default access token: only the ID token carries the `email`
// claim that invite owner-auth (Invite.email) matches on. It also carries `cognito:groups`.
const idTokenHeader = async () => {
  const token = (await fetchAuthSession()).tokens?.idToken
  return token ? { Authorization: token.toString() } : ({} as Record<string, string>)
}
if (outputs) Amplify.configure(outputs as Parameters<typeof Amplify.configure>[0], { API: { GraphQL: { headers: idTokenHeader } } })
else console.warn('amplify_outputs.json missing — run `npx ampx sandbox` first')

configureOutbox({
  send,
  uploadPhoto,
  currentUserId,
  isOnline: () => navigator.onLine,
  // Queued/sent/rejected items change both the outbox list and, once synced, the register.
  onChange: () => void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'outbox' || q.queryKey[0] === 'register' }),
})
startOutbox()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <App />
    </PersistQueryClientProvider>
  </StrictMode>,
)
