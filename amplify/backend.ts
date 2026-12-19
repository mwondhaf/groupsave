import { defineBackend } from '@aws-amplify/backend'
import { PolicyStatement } from 'aws-cdk-lib/aws-iam'
import { auth } from './auth/resource'
import { data } from './data/resource'
import { storage } from './storage/resource'
import { recordEntry } from './functions/record-entry/resource'
import { scheduler } from './functions/scheduler/resource'

const backend = defineBackend({ auth, data, storage, recordEntry, scheduler })

// Receipt photos (research R8): only record-entry touches the bucket, via presigned URLs.
// Granted here (in the function's stack) rather than with storage `access` so the storage stack
// does not depend on the data stack.
const bucket = backend.storage.resources.bucket
backend.recordEntry.addEnvironment('RECEIPTS_BUCKET', bucket.bucketName)
backend.recordEntry.resources.lambda.addToRolePolicy(
  new PolicyStatement({ actions: ['s3:GetObject', 's3:PutObject'], resources: [bucket.arnForObjects('receipts/*')] }),
)

// One Cognito group per savings group (research R1).
const userPool = backend.auth.resources.userPool
backend.recordEntry.addEnvironment('AMPLIFY_AUTH_USERPOOL_ID', userPool.userPoolId)
backend.recordEntry.resources.lambda.addToRolePolicy(
  new PolicyStatement({ actions: ['cognito-idp:CreateGroup', 'cognito-idp:AdminAddUserToGroup', 'cognito-idp:AdminGetUser'], resources: [userPool.userPoolArn] }),
)
