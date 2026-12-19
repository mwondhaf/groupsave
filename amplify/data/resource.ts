import { a, defineData, type ClientSchema } from '@aws-amplify/backend'
import { recordEntry } from '../functions/record-entry/resource'
import { scheduler } from '../functions/scheduler/resource'

// Members read only their own group's data (Cognito group named after the group id, research R1).
// Clients never get create/update/delete: every write is a custom mutation handled by
// record-entry, or done by the scheduler (constitution II, IV).
const handler = a.handler.function(recordEntry)
const json = a.json()

const schema = a
  .schema({
    SavingsGroup: a
      .model({
        groupId: a.id().required(), // = the Cognito group name
        name: a.string().required(),
        phase: a.string().required(),
        startedAt: a.datetime().required(),
        constitutionVersion: a.integer().required(),
        rotation: a.integer().required(),
        rotationsCompleted: a.integer().required(),
        currentCycle: a.integer(),
        lastReviewAt: a.datetime(),
        reviewDue: a.boolean(),
      })
      .identifier(['groupId'])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    ConstitutionVersion: a
      .model({
        groupId: a.id().required(),
        version: a.integer().required(),
        contributionAmount: a.integer().required(),
        frequency: a.string().required(),
        deadlineDayOffset: a.integer().required(),
        lateFine: a.integer().required(),
        welfareLevy: a.integer().required(),
        signatoriesRequired: a.integer().required(),
        investedPercent: a.integer().required(),
        exitRules: a.string(),
        payoutOrder: a.string().array(),
        lotterySeed: a.string(),
        effectiveFromCycle: a.integer().required(),
      })
      .identifier(['groupId', 'version'])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    Invite: a
      .model({
        groupId: a.id().required(),
        groupName: a.string(),
        email: a.string(),
        token: a.string().required(),
        role: a.string().required(),
        status: a.string().required(),
        expiresAt: a.datetime().required(),
      })
      .secondaryIndexes((index) => [index('groupId')])
      .authorization((allow) => [
        allow.groupDefinedIn('groupId').to(['read']),
        // The invitee sees email invites addressed to them (research R1).
        allow.ownerDefinedIn('email').identityClaim('email').to(['read']),
      ]),

    Membership: a
      .model({
        groupId: a.id().required(),
        userId: a.string().required(),
        displayName: a.string().required(),
        email: a.string(),
        role: a.string().required(),
        status: a.string().required(),
        payoutPosition: a.integer(),
        investPayout: a.boolean(),
        lastPaymentMethod: a.string(),
        joinedCycle: a.integer(),
      })
      .identifier(['groupId', 'userId'])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    Cycle: a
      .model({
        groupId: a.id().required(),
        number: a.integer().required(),
        rotation: a.integer().required(),
        startsAt: a.datetime().required(),
        deadline: a.datetime().required(),
        recipientUserId: a.string().required(),
        status: a.string().required(),
        finesAppliedAt: a.datetime(),
      })
      .identifier(['groupId', 'number'])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    LedgerEntry: a
      .model({
        groupId: a.id().required(),
        type: a.string().required(),
        amount: a.integer().required(),
        userId: a.string(),
        cycleNumber: a.integer(),
        paymentId: a.string(),
        source: a.string(),
        paymentMethod: a.string(),
        transactionId: a.string(),
        receiptKey: a.string(),
        reversesId: a.string(),
        reason: a.string(),
        refId: a.string(),
        recordedBy: a.string().required(),
        recordedAt: a.datetime().required(),
        syncedAt: a.datetime().required(),
      })
      .secondaryIndexes((index) => [index('groupId').sortKeys(['recordedAt']).queryField('entriesByGroup')])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    // Votes (FR-004a, research R14). Online-only; counts are recomputed from Vote rows on each vote.
    Proposal: a
      .model({
        groupId: a.id().required(),
        kind: a.string().required(), // RULE_CHANGE | WELFARE_OUT | WELFARE_COVER | INVESTED_PERCENT | ROLE_CHANGE
        payload: a.json().required(),
        status: a.string().required(), // OPEN | PASSED | REJECTED
        result: a.string(), // why a passed proposal could not be applied, if so
        createdBy: a.string().required(),
        closesAt: a.datetime().required(),
        eligibleUserIds: a.string().array().required(), // frozen at creation
        eligibleCount: a.integer().required(),
        yesCount: a.integer().required(),
        noCount: a.integer().required(),
        decidedAt: a.datetime(),
      })
      .secondaryIndexes((index) => [index('groupId')])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    // id = `${proposalId}#${userId}`: one vote per member, never changed.
    Vote: a
      .model({
        groupId: a.id().required(),
        proposalId: a.string().required(),
        userId: a.string().required(),
        yes: a.boolean().required(),
      })
      .secondaryIndexes((index) => [index('groupId'), index('proposalId')])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    // Unit-trust withdrawals need N distinct signatories (FR-010).
    WithdrawalRequest: a
      .model({
        groupId: a.id().required(),
        amount: a.integer().required(),
        reason: a.string().required(),
        status: a.string().required(), // PENDING | APPROVED | EXECUTED
        requestedBy: a.string().required(),
      })
      .secondaryIndexes((index) => [index('groupId')])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    // id = `${requestId}#${signatoryUserId}`: one approval per signatory.
    Approval: a
      .model({
        groupId: a.id().required(),
        requestId: a.string().required(),
        signatoryUserId: a.string().required(),
      })
      .secondaryIndexes((index) => [index('groupId'), index('requestId')])
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    // Transaction-ID uniqueness marker (research R4). Written only by record-entry; members can
    // read their own group's markers (the same transaction ids are already on their entries).
    TxnRef: a
      .model({ groupId: a.id().required(), paymentId: a.string().required() })
      .authorization((allow) => [allow.groupDefinedIn('groupId').to(['read'])]),

    createGroup: a
      .mutation()
      .arguments({
        name: a.string().required(),
        displayName: a.string().required(),
        contributionAmount: a.integer().required(),
        frequency: a.string().required(),
        deadlineDayOffset: a.integer().required(),
        lateFine: a.integer().required(),
        welfareLevy: a.integer().required(),
        signatoriesRequired: a.integer().required(),
        exitRules: a.string(),
      })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    inviteMember: a
      .mutation()
      .arguments({ groupId: a.id().required(), role: a.string().required(), email: a.string() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    acceptInvite: a
      .mutation()
      .arguments({ inviteId: a.id().required(), token: a.string().required(), displayName: a.string().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    assignRole: a
      .mutation()
      .arguments({ groupId: a.id().required(), userId: a.string().required(), role: a.string().required(), refId: a.string() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    drawPayoutOrder: a
      .mutation()
      .arguments({ groupId: a.id().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    recordPayment: a
      .mutation()
      .arguments({
        id: a.id().required(),
        groupId: a.id().required(),
        userId: a.string().required(),
        amount: a.integer().required(),
        paymentMethod: a.string().required(),
        transactionId: a.string(),
        receiptKey: a.string(),
        recordedAt: a.datetime().required(),
        confirmDuplicate: a.boolean(),
      })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    recordEntry: a
      .mutation()
      .arguments({
        id: a.id().required(),
        groupId: a.id().required(),
        type: a.string().required(),
        amount: a.integer().required(),
        recordedAt: a.datetime().required(),
        userId: a.string(),
        cycleNumber: a.integer(),
        paymentMethod: a.string(),
        transactionId: a.string(),
        receiptKey: a.string(),
        source: a.string(),
        refId: a.string(),
      })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    reverseEntry: a
      .mutation()
      .arguments({
        id: a.id().required(),
        groupId: a.id().required(),
        targetId: a.string().required(),
        reason: a.string().required(),
        recordedAt: a.datetime().required(),
      })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    exitMember: a
      .mutation()
      .arguments({
        id: a.id().required(),
        groupId: a.id().required(),
        userId: a.string().required(),
        recordedAt: a.datetime().required(),
      })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    propose: a
      .mutation()
      .arguments({ groupId: a.id().required(), kind: a.string().required(), payload: a.json().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    vote: a
      .mutation()
      .arguments({ proposalId: a.id().required(), yes: a.boolean().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    requestWithdrawal: a
      .mutation()
      .arguments({ groupId: a.id().required(), amount: a.integer().required(), reason: a.string().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    approveWithdrawal: a
      .mutation()
      .arguments({ requestId: a.id().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    // A member opts to have their own payout invested in the unit trust (FR-012, phase 3).
    setInvestPayout: a
      .mutation()
      .arguments({ groupId: a.id().required(), investPayout: a.boolean().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    getReceiptUploadUrl: a
      .mutation()
      .arguments({ groupId: a.id().required(), id: a.id().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),

    getReceiptUrl: a
      .mutation()
      .arguments({ groupId: a.id().required(), receiptKey: a.string().required() })
      .returns(json)
      .authorization((allow) => [allow.authenticated()])
      .handler(handler),
  })
  .authorization((allow) => [allow.resource(recordEntry), allow.resource(scheduler)])

export type Schema = ClientSchema<typeof schema>

export const data = defineData({
  schema,
  authorizationModes: { defaultAuthorizationMode: 'userPool' },
})
