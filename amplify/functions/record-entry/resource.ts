import { defineFunction, secret } from '@aws-amplify/backend'

// Sole writer for user actions (research R2). In the 'data' resource group to avoid a
// data ↔ function stack cycle, as it is both a resolver and a data client.
export const recordEntry = defineFunction({
  name: 'record-entry',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
  environment: { PILOT_CREATORS: secret('PILOT_CREATORS') },
})
