// Email one-time-code sign-in (research R3). Unknown emails are registered on first sign-in, so
// invitees never need a separate sign-up. Codes are emailed through Resend; with no
// RESEND_API_KEY (local dev only) they are printed to the dev server log.
import { env, waitUntil } from 'cloudflare:workers'
import { betterAuth } from 'better-auth'
import { emailOTP } from 'better-auth/plugins/email-otp'
import { tanstackStartCookies } from 'better-auth/tanstack-start'

async function sendCode(email: string, otp: string) {
  const text = `Your GroupSave sign-in code is ${otp}\n\nIt expires in 5 minutes. If you did not ask for it, ignore this email.`
  const key = (env as unknown as { RESEND_API_KEY?: string }).RESEND_API_KEY
  if (!key) {
    if (!env.BETTER_AUTH_URL.startsWith('http://localhost')) throw new Error('RESEND_API_KEY is not set')
    console.log(`[dev] sign-in code for ${email}: ${otp}`)
    return
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [email], subject: 'Your GroupSave code', text }),
  })
  if (!res.ok) console.error(JSON.stringify({ msg: 'resend failed', status: res.status, body: await res.text() }))
}

function create() {
  return betterAuth({
    appName: 'GroupSave',
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    session: { expiresIn: 30 * 24 * 3600, updateAge: 24 * 3600 }, // long: treasurers record offline (R12)
    user: { additionalFields: { locale: { type: 'string', required: false, input: false } } },
    // Worker isolates don't share memory, so rate-limit counters live in D1.
    rateLimit: {
      enabled: true,
      storage: 'database',
      customRules: { '/email-otp/send-verification-otp': { window: 60, max: 3 } },
    },
    // Cloudflare sets the caller's IP here; without it every user shares one rate-limit bucket.
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    // Dev only: phones on the same Wi-Fi open the dev server at http://<LAN IP>:5173, so trust
    // private-network origins when the server itself runs on localhost. Production trusts baseURL only.
    trustedOrigins: (request) => {
      const origin = request?.headers.get('origin')
      const lan = /^http:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){2,3}:\d+$/
      return env.BETTER_AUTH_URL.startsWith('http://localhost') && origin && lan.test(origin) ? [origin] : []
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 3,
        // Not awaited: the response time must not reveal whether the email exists.
        async sendVerificationOTP({ email, otp }) {
          waitUntil(sendCode(email, otp))
        },
      }),
      tanstackStartCookies(), // must stay last
    ],
  })
}

// One instance per isolate: built from env (constant per deployment), holds no request state.
let instance: ReturnType<typeof create> | undefined
export const getAuth = () => (instance ??= create())
