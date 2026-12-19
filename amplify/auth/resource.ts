import { defineAuth } from '@aws-amplify/backend'

// Email one-time code sign-in only (FR-001, research R3). `locale` stores the language (FR-020).
// record-entry's Cognito group permissions are granted in backend.ts: an `access` rule here would
// make the auth stack depend on the data stack (where the function lives) → circular dependency.
export const auth = defineAuth({
  loginWith: { email: { otpLogin: true } },
  userAttributes: { locale: { mutable: true, required: false } },
})
