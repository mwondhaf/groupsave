import { Amplify } from 'aws-amplify'
import { generateClient } from 'aws-amplify/data'
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime'
import type { Schema } from '../../data/resource'

export type DataClient = ReturnType<typeof generateClient<Schema>>

let client: DataClient | undefined

/** IAM-authorised data client for a function with schema-level resource access. */
export async function dataClient(): Promise<DataClient> {
  if (client) return client
  const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(
    process.env as Parameters<typeof getAmplifyDataClientConfig>[0],
  )
  Amplify.configure(resourceConfig, libraryOptions)
  client = generateClient<Schema>()
  return client
}

type Result<T> = { data: T; errors?: readonly { message: string; errorType?: string }[] }

/** Unwrap a data-client result or throw. */
export async function must<T>(p: Promise<Result<T>>): Promise<T> {
  const { data, errors } = await p
  if (errors?.length) {
    const err = new Error(errors.map((e) => e.message).join('; ')) as Error & { errorType?: string }
    err.errorType = errors[0].errorType
    throw err
  }
  return data
}

/** Follow nextToken until the list is complete. */
export async function listAll<T>(
  page: (nextToken?: string | null) => Promise<{ data: T[]; nextToken?: string | null; errors?: readonly { message: string }[] }>,
): Promise<T[]> {
  const out: T[] = []
  let token: string | null | undefined
  do {
    const r = await page(token)
    if (r.errors?.length) throw new Error(r.errors.map((e) => e.message).join('; '))
    out.push(...r.data)
    token = r.nextToken
  } while (token)
  return out
}
