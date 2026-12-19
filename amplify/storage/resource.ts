import { defineStorage } from '@aws-amplify/backend'

// Private bucket for receipt photos. No client access: the record-entry function issues
// presigned URLs after checking group membership (research R8). The function's S3 permissions
// are added in backend.ts so the storage stack does not depend on the data stack.
export const storage = defineStorage({ name: 'receipts' })
