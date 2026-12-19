import { defineFunction } from '@aws-amplify/backend'

// Automatic fines and invite expiry (research R5). Idempotent; safe to re-run.
export const scheduler = defineFunction({
  name: 'scheduler',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 120,
  schedule: 'every 15m',
})
