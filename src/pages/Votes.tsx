// Votes (T039, FR-004a): open proposals with tally and countdown, voting, new proposals, history.
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { errorText, useCall, useRegister, type Membership, type Proposal, type Register } from '../api'
import { isYearOld, PROPOSAL_KINDS, RULE_FIELDS, votesNeeded, type ProposalKind } from '../server/rules'
import { formatDate, formatMoney, t } from '../i18n'
import GroupNav from './GroupNav'

export const payloadOf = (p: Proposal): Record<string, unknown> =>
  typeof p.payload === 'string' ? JSON.parse(p.payload) : ((p.payload as Record<string, unknown>) ?? {})

/** One line describing what a proposal would do. */
export function describe(p: Proposal, name: (id?: unknown) => string): string {
  const x = payloadOf(p)
  switch (p.kind) {
    case 'WELFARE_OUT':
      return `${t('kind.WELFARE_OUT')}: ${formatMoney(Number(x.amount))}${x.userId ? ` → ${name(x.userId)}` : ''} — ${x.reason}`
    case 'WELFARE_COVER':
      return `${t('kind.WELFARE_COVER')}: ${name(x.userId)}, ${formatMoney(Number(x.amount))}`
    case 'ROLE_CHANGE':
      return `${t('kind.ROLE_CHANGE')}: ${name(x.userId)} → ${t(`role.${x.role}`)}`
    case 'INVESTED_PERCENT':
      return `${t('kind.INVESTED_PERCENT')}: ${x.investedPercent}%`
    case 'SHORT_PAYOUT':
      return `${t('kind.SHORT_PAYOUT', { n: Number(x.cycle) })} — ${x.reason}`
    default:
      return `${t('kind.RULE_CHANGE')}: ${Object.entries(x).map(([k, v]) => `${k} = ${v}`).join(', ')}`
  }
}

export default function Votes({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)
  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const name = (id?: unknown) => reg.members.find((m) => m.userId === id)?.displayName ?? '?'
  const sorted = [...reg.proposals].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const open = sorted.filter((p) => p.status === 'OPEN')
  const past = sorted.filter((p) => p.status !== 'OPEN')
  const treasurer = reg.members.some((m) => m.userId === userId && m.role === 'TREASURER')

  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight">{t('votes.title')}</h1>
      {action.error && <Alert variant="destructive"><AlertDescription>{errorText(action.error)}</AlertDescription></Alert>}

      <h2 className="font-serif text-2xl">{t('votes.open')}</h2>
      {open.length === 0 && <Empty><EmptyHeader><EmptyDescription>{t('votes.none')}</EmptyDescription></EmptyHeader></Empty>}
      <div className="flex flex-col gap-2">
        {open.map((p) => {
          const mine = reg.votes.find((v) => v.proposalId === p.id && v.userId === userId)
          const eligible = p.eligibleUserIds.includes(userId)
          // Members without the app who haven't voted yet: a treasurer records what they said.
          const proxies = treasurer ? reg.members.filter((m) => !m.email && p.eligibleUserIds.includes(m.userId) && !reg.votes.some((v) => v.proposalId === p.id && v.userId === m.userId)) : []
          return (
            <Card key={p.id}><CardContent className="flex flex-col gap-2">
              <strong className="font-serif text-lg">{describe(p, name)}</strong>
              <p className="text-xs tracking-wide text-muted-foreground uppercase">
                {t('votes.tally', { yes: p.yesCount, no: p.noCount, needed: votesNeeded(p.eligibleCount), eligible: p.eligibleCount })}
                {' · '}{t('votes.closes', { date: formatDate(p.closesAt) })}
              </p>
              {mine ? (
                <Badge variant="outline">{t('votes.voted', { choice: mine.yes ? t('votes.yes') : t('votes.no') })}</Badge>
              ) : !eligible ? (
                <p className="text-sm text-muted-foreground">{t('votes.notEligible')}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {/* Votes are online-only: the result has to be immediate (research R14). */}
                  <Button disabled={action.isPending || !navigator.onLine} onClick={() => action.mutate({ name: 'vote', args: { proposalId: p.id, yes: true } }, { onSuccess: () => toast.success(t('toast.voteRecorded')) })}>{t('votes.yes')}</Button>
                  <Button variant="secondary" disabled={action.isPending || !navigator.onLine} onClick={() => action.mutate({ name: 'vote', args: { proposalId: p.id, yes: false } }, { onSuccess: () => toast.success(t('toast.voteRecorded')) })}>{t('votes.no')}</Button>
                  {!navigator.onLine && <p className="text-sm text-muted-foreground">{t('votes.offline')}</p>}
                </div>
              )}
              {proxies.length > 0 && (
                <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
                  <p className="text-xs text-muted-foreground">{t('votes.forNoApp')}</p>
                  {proxies.map((m) => (
                    <div key={m.userId} className="flex items-center justify-between gap-2">
                      <span className="truncate font-serif">{m.displayName}</span>
                      <span className="flex shrink-0 gap-1">
                        <Button size="sm" variant="secondary" disabled={action.isPending || !navigator.onLine} onClick={() => action.mutate({ name: 'vote', args: { proposalId: p.id, yes: true, forUserId: m.userId } }, { onSuccess: () => toast.success(t('toast.voteRecorded')) })}>{t('votes.yes')}</Button>
                        <Button size="sm" variant="ghost" disabled={action.isPending || !navigator.onLine} onClick={() => action.mutate({ name: 'vote', args: { proposalId: p.id, yes: false, forUserId: m.userId } }, { onSuccess: () => toast.success(t('toast.voteRecorded')) })}>{t('votes.no')}</Button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent></Card>
          )
        })}
      </div>

      {reg.members.some((m) => m.userId === userId && (m.status === 'ACTIVE' || m.status === 'EXITING')) && (
        <NewProposal reg={reg} onSubmit={(kind, payload) => action.mutate({ name: 'propose', args: { groupId, kind, payload: JSON.stringify(payload) } }, { onSuccess: () => toast.success(t('toast.proposalStarted')) })} busy={action.isPending} />
      )}

      <h2 className="font-serif text-2xl">{t('votes.history')}</h2>
      <div className="flex flex-col gap-2">
        {past.map((p) => (
          <Card key={p.id}><CardContent className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-serif">{describe(p, name)}</span>
              <Badge variant="outline">{t(`votes.status.${p.status}`)}</Badge>
            </div>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">
              {t('votes.tally', { yes: p.yesCount, no: p.noCount, needed: votesNeeded(p.eligibleCount), eligible: p.eligibleCount })}
              {p.decidedAt && ` · ${formatDate(p.decidedAt)}`}
            </p>
            {p.result && <p className="text-sm text-destructive">{t('votes.result', { reason: t(`error.${p.result}`, { detail: '' }) })}</p>}
          </CardContent></Card>
        ))}
      </div>
    </main>
  )
}

function NewProposal({ reg, onSubmit, busy }: { reg: Register; onSubmit: (kind: ProposalKind, payload: Record<string, unknown>) => void; busy: boolean }) {
  const [kind, setKind] = useState<ProposalKind>('WELFARE_OUT')
  const yearOld = isYearOld(reg.group.startedAt, new Date())
  const people = reg.members.filter((m) => m.status !== 'EXITED')

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const num = (k: string) => Number(f.get(k))
    const str = (k: string) => String(f.get(k) ?? '').trim()
    let payload: Record<string, unknown> = {}
    if (kind === 'WELFARE_OUT') payload = { amount: num('amount'), reason: str('reason'), ...(str('userId') ? { userId: str('userId') } : {}) }
    if (kind === 'WELFARE_COVER') payload = { amount: num('amount'), userId: str('userId') }
    if (kind === 'ROLE_CHANGE') payload = { userId: str('userId'), role: str('role') }
    if (kind === 'INVESTED_PERCENT') payload = { investedPercent: num('investedPercent') }
    if (kind === 'RULE_CHANGE') {
      for (const k of RULE_FIELDS) {
        const v = str(k)
        if (v !== '') payload[k] = k === 'frequency' || k === 'exitRules' ? v : Number(v)
      }
    }
    onSubmit(kind, payload)
    e.currentTarget.reset()
  }

  const member = (optional = false) => (
    <Field>
      <FieldLabel htmlFor="proposal-member">{t('field.member')}</FieldLabel>
      <NativeSelect id="proposal-member" name="userId" required={!optional} defaultValue="" className="w-full">
        {optional && <NativeSelectOption value="">—</NativeSelectOption>}
        {people.map((m: Membership) => <NativeSelectOption key={m.userId} value={m.userId}>{m.displayName}</NativeSelectOption>)}
      </NativeSelect>
    </Field>
  )

  return (
    <Card>
      <CardContent>
        <form onSubmit={submit}>
          <FieldGroup>
            <h2 className="font-serif text-2xl">{t('votes.new')}</h2>
            <Field>
              <FieldLabel htmlFor="proposal-kind">{t('votes.kind')}</FieldLabel>
              <NativeSelect id="proposal-kind" value={kind} onChange={(e) => setKind(e.target.value as ProposalKind)} className="w-full">
                {PROPOSAL_KINDS.filter((k) => k !== 'SHORT_PAYOUT').map((k) => <NativeSelectOption key={k} value={k} disabled={k === 'INVESTED_PERCENT' && !yearOld}>{t(`kind.${k}`)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
            {kind === 'INVESTED_PERCENT' && !yearOld && <FieldDescription>{t('kind.investedLocked')}</FieldDescription>}
            {(kind === 'WELFARE_OUT' || kind === 'WELFARE_COVER') && (
              <Field>
                <FieldLabel htmlFor="proposal-amount">{t('field.amount')}</FieldLabel>
                <Input id="proposal-amount" name="amount" type="number" min={1} step={1} required inputMode="numeric" />
              </Field>
            )}
            {kind === 'WELFARE_OUT' && (
              <>
                {member(true)}
                <Field>
                  <FieldLabel htmlFor="proposal-reason">{t('field.reason')}</FieldLabel>
                  <Input id="proposal-reason" name="reason" required maxLength={200} />
                </Field>
              </>
            )}
            {kind === 'WELFARE_COVER' && member()}
            {kind === 'ROLE_CHANGE' && (
              <>
                {member()}
                <Field>
                  <FieldLabel htmlFor="proposal-role">{t('field.role')}</FieldLabel>
                  <NativeSelect id="proposal-role" name="role" className="w-full">
                    {['MEMBER', 'TREASURER', 'SIGNATORY'].map((r) => <NativeSelectOption key={r} value={r}>{t(`role.${r}`)}</NativeSelectOption>)}
                  </NativeSelect>
                </Field>
              </>
            )}
            {kind === 'INVESTED_PERCENT' && (
              <Field>
                <FieldLabel htmlFor="proposal-invested">{t('field.investedPercent')}</FieldLabel>
                <Input id="proposal-invested" name="investedPercent" type="number" min={0} max={100} step={1} required defaultValue="20" />
              </Field>
            )}
            {kind === 'RULE_CHANGE' && (
              <>
                <FieldDescription>{t('field.ruleHint')}</FieldDescription>
                <Field>
                  <FieldLabel htmlFor="proposal-contribution">{t('form.contribution')}</FieldLabel>
                  <Input id="proposal-contribution" name="contributionAmount" type="number" min={1} step={1} placeholder={String(reg.constitution.contributionAmount)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="proposal-frequency">{t('form.frequency')}</FieldLabel>
                  <NativeSelect id="proposal-frequency" name="frequency" defaultValue="" className="w-full">
                    <NativeSelectOption value="">—</NativeSelectOption>
                    {['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY'].map((f) => <NativeSelectOption key={f} value={f}>{t(`freq.${f}`)}</NativeSelectOption>)}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor="proposal-deadline">{t('form.deadlineDays')}</FieldLabel>
                  <Input id="proposal-deadline" name="deadlineDayOffset" type="number" min={0} max={30} placeholder={String(reg.constitution.deadlineDayOffset)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="proposal-fine">{t('form.lateFine')}</FieldLabel>
                  <Input id="proposal-fine" name="lateFine" type="number" min={0} step={1} placeholder={String(reg.constitution.lateFine)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="proposal-levy">{t('form.levy')}</FieldLabel>
                  <Input id="proposal-levy" name="welfareLevy" type="number" min={0} step={1} placeholder={String(reg.constitution.welfareLevy)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="proposal-signatories">{t('form.signatories')}</FieldLabel>
                  <Input id="proposal-signatories" name="signatoriesRequired" type="number" min={2} max={3} placeholder={String(reg.constitution.signatoriesRequired)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="proposal-exit">{t('form.exitRules')}</FieldLabel>
                  <Textarea id="proposal-exit" name="exitRules" rows={2} placeholder={reg.constitution.exitRules ?? ''} />
                </Field>
              </>
            )}
            <Button type="submit" size="lg" className="min-h-11" disabled={busy || !navigator.onLine}>{t('votes.submit')}</Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
