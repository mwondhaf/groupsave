// Row shapes returned by the server (camelCase of the D1 columns in migrations/0002_register.sql).
// Shared by client and server; types only.
import type { Entry } from './server/rules'

export interface Group {
  groupId: string
  name: string
  currency: string
  paymentInstructions: string | null
  /** The group's own new-member guide (markdown); null = the standard guide. */
  guide: string | null
  phase: string
  startedAt: string
  constitutionVersion: number
  rotation: number
  rotationsCompleted: number
  currentCycle: number | null
  lastReviewAt: string | null
  reviewDue: boolean
  createdAt: string
}

export interface Constitution {
  groupId: string
  version: number
  contributionAmount: number
  frequency: string
  deadlineDayOffset: number
  lateFine: number
  welfareLevy: number
  signatoriesRequired: number
  investedPercent: number
  exitRules: string | null
  payoutOrder: string[] | null
  lotterySeed: string | null
  effectiveFromCycle: number
  createdAt?: string
}

export interface Membership {
  groupId: string
  userId: string
  displayName: string
  email: string | null
  /** Set for members added without the app (no email). */
  phone?: string | null
  role: string
  status: string
  payoutPosition: number | null
  investPayout: boolean
  lastPaymentMethod: string | null
  joinedCycle: number | null
  createdAt?: string
}

export interface Cycle {
  groupId: string
  number: number
  rotation: number
  startsAt: string
  deadline: string
  recipientUserId: string
  status: string
  finesAppliedAt: string | null
}

export interface Invite {
  id: string
  groupId: string
  groupName: string | null
  email: string | null
  token: string
  role: string
  status: string
  expiresAt: string
  createdAt?: string
}

export type LedgerRow = Entry & {
  groupId: string
  transactionId?: string | null
  receiptKey?: string | null
  reason?: string | null
  syncedAt: string
  createdAt?: string
}

export interface Proposal {
  id: string
  groupId: string
  kind: string
  payload: Record<string, unknown>
  status: string
  result: string | null
  createdBy: string
  closesAt: string
  eligibleUserIds: string[]
  eligibleCount: number
  yesCount: number
  noCount: number
  decidedAt: string | null
  createdAt: string
}

export interface Vote {
  id: string
  groupId: string
  proposalId: string
  userId: string
  yes: boolean
  /** The treasurer who recorded it for a member without the app. */
  recordedBy?: string | null
}

export interface WithdrawalRequest {
  id: string
  groupId: string
  amount: number
  reason: string
  status: string
  requestedBy: string
  createdAt: string
}

export interface Approval {
  id: string
  groupId: string
  requestId: string
  signatoryUserId: string
}

export interface Loan {
  id: string
  groupId: string
  borrowerUserId: string
  principal: number
  termMonths: number
  /** Monthly simple interest in basis points (100 = 1%). */
  interestRateBp: number
  interestOnly: boolean
  status: string
  borrowerFloat: number
  requestedBy: string
  reason: string | null
  startsAt: string | null
  dueAt: string | null
  closedAt: string | null
  createdAt?: string
}

export interface LoanSeconder {
  loanId: string
  groupId: string
  userId: string
  amount: number
  status: string
  recordedBy?: string | null
  createdAt?: string
}

export interface Register {
  group: Group
  constitution: Constitution
  members: Membership[]
  cycles: Cycle[]
  entries: LedgerRow[]
  invites: Invite[]
  proposals: Proposal[]
  votes: Vote[]
  withdrawals: WithdrawalRequest[]
  approvals: Approval[]
  loans: Loan[]
  loanSeconders: LoanSeconder[]
}

export interface MyGroups {
  groups: (Group & { role: string })[]
  invites: Invite[]
}
