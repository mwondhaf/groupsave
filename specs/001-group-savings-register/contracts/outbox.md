# Contract: Client offline outbox (`src/offline/outbox.ts`)

Every treasurer write (`recordPayment`, `recordEntry`, `reverseEntry`, `exitMember`) goes
through the outbox, online or offline. Votes, proposals and withdrawal approvals are online-only.

```ts
type OutboxItem = {
  id: string;                 // = server entry id (UUID created here) → retry-safe
  userId: string;             // owner; items of other users on a shared phone are not sent
  groupId: string;
  op: 'recordPayment' | 'recordEntry' | 'reverseEntry' | 'exitMember';
  args: Record<string, unknown>;
  photo?: Blob;               // already resized (≤ ~300 KB)
  recordedAt: string;         // device time, ISO UTC
  status: 'PENDING' | 'SENDING' | 'REJECTED' | 'SENT_NO_PHOTO'; // SENT_NO_PHOTO: money recorded, photo failed 3 times
  error?: string;             // server error code, shown via t('error.<code>')
  attempts: number;
};

enqueue(item: Omit<OutboxItem, 'status' | 'attempts'>): Promise<void>  // then flush()
flush(): Promise<void>        // no-op if offline or already flushing
list(groupId): Promise<OutboxItem[]>  // for "not yet synced" / "rejected" badges
dismiss(id): Promise<void>    // treasurer acknowledges a REJECTED item
confirm(id): Promise<void>    // POSSIBLE_DUPLICATE → set args.confirmDuplicate = true, PENDING, flush
```

Rules:
1. Storage: IndexedDB via `idb-keyval`; survives app close and phone restart.
2. Order: FIFO per group; one item in flight per group; a REJECTED item does not block the next.
3. Photo: `PUT /api/receipts/{id}?groupId=` with the JPEG (409 = already uploaded → treat as
   success) → call op with `receiptKey`. Upload fails 3× → send without photo, keep a "photo not uploaded" note.
4. Errors: network / 5xx / `BUSY` → back to PENDING, `attempts++`, retry on next
   trigger. Business error code → REJECTED with `error`. Never deleted without success or
   dismiss. POSSIBLE_DUPLICATE is REJECTED with a "Save anyway" action (`confirm`).
5. Triggers: app start, `online` event, page becomes visible, every 30 s while PENDING items
   exist and `navigator.onLine`.
6. Session: a 401 / `UNAUTHENTICATED` while flushing stops the flush, keeps items and shows the
   sign-in screen; items resume after sign-in as the same `userId` (research R12).
7. UI: register rows from the outbox render with a "not yet synced" badge (or "rejected:
   <reason>") above synced entries; balances show "includes N unsynced" when relevant.
