-- Group register (data-model.md). Amounts are INTEGER UGX; timestamps are ISO-8601 UTC text.
-- JSON columns: constitution_version.payout_order, proposal.payload, proposal.eligible_user_ids.
-- The ledger is append-only: the app never UPDATEs or DELETEs ledger_entry rows (constitution II).

CREATE TABLE savings_group (
  group_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phase TEXT NOT NULL,
  started_at TEXT NOT NULL,
  constitution_version INTEGER NOT NULL,
  rotation INTEGER NOT NULL DEFAULT 1,
  rotations_completed INTEGER NOT NULL DEFAULT 0,
  current_cycle INTEGER,
  last_review_at TEXT,
  review_due INTEGER NOT NULL DEFAULT 0,
  write_seq INTEGER NOT NULL DEFAULT 0,          -- write guard (research R4)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE constitution_version (
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  version INTEGER NOT NULL,
  contribution_amount INTEGER NOT NULL CHECK (contribution_amount > 0),
  frequency TEXT NOT NULL CHECK (frequency IN ('WEEKLY', 'FORTNIGHTLY', 'MONTHLY')),
  deadline_day_offset INTEGER NOT NULL,
  late_fine INTEGER NOT NULL CHECK (late_fine >= 0),
  welfare_levy INTEGER NOT NULL CHECK (welfare_levy >= 0),
  signatories_required INTEGER NOT NULL CHECK (signatories_required IN (2, 3)),
  invested_percent INTEGER NOT NULL DEFAULT 0 CHECK (invested_percent BETWEEN 0 AND 100),
  exit_rules TEXT,
  payout_order TEXT,                             -- JSON string[]
  lottery_seed TEXT,
  effective_from_cycle INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (group_id, version)
);

CREATE TABLE membership (
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  user_id TEXT NOT NULL REFERENCES "user" ("id"),
  display_name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('MEMBER', 'TREASURER', 'SIGNATORY')),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'EXITING', 'EXITED', 'WAITING')),
  payout_position INTEGER,
  invest_payout INTEGER NOT NULL DEFAULT 0,
  last_payment_method TEXT,
  joined_cycle INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX membership_user ON membership (user_id);

CREATE TABLE invite (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  group_name TEXT,
  email TEXT,
  token TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'EXPIRED')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX invite_group ON invite (group_id);
CREATE INDEX invite_email ON invite (email, status);

CREATE TABLE cycle (
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  number INTEGER NOT NULL,
  rotation INTEGER NOT NULL,
  starts_at TEXT NOT NULL,
  deadline TEXT NOT NULL,
  recipient_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'COMPLETE')),
  fines_applied_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (group_id, number)
);
CREATE INDEX cycle_due ON cycle (status, deadline);

CREATE TABLE ledger_entry (
  id TEXT PRIMARY KEY,                           -- client UUID, {paymentId}#n, fine#…, rev#… (retry-safe)
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  type TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  user_id TEXT,
  cycle_number INTEGER,
  payment_id TEXT,
  source TEXT,
  payment_method TEXT,
  transaction_id TEXT,
  receipt_key TEXT,
  reverses_id TEXT,
  reason TEXT,
  ref_id TEXT,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX ledger_group ON ledger_entry (group_id, cycle_number);
CREATE INDEX ledger_payment ON ledger_entry (payment_id);

-- One live payment per mobile-money transaction ID; deleted with the payment's reversal (research R4).
CREATE TABLE txn_ref (
  group_id TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  PRIMARY KEY (group_id, payment_method, transaction_id)
);

-- Write guard: every group write inserts write_seq + 1; a concurrent writer fails the key (research R4).
CREATE TABLE group_write (
  group_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (group_id, seq)
);

CREATE TABLE proposal (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,                         -- JSON
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PASSED', 'REJECTED')),
  result TEXT,
  created_by TEXT NOT NULL,
  closes_at TEXT NOT NULL,
  eligible_user_ids TEXT NOT NULL,               -- JSON string[], frozen at creation
  eligible_count INTEGER NOT NULL,
  yes_count INTEGER NOT NULL DEFAULT 0,
  no_count INTEGER NOT NULL DEFAULT 0,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX proposal_group ON proposal (group_id);
CREATE INDEX proposal_open ON proposal (status, closes_at);

CREATE TABLE vote (
  id TEXT NOT NULL,                              -- {proposalId}#{userId}
  group_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL REFERENCES proposal (id),
  user_id TEXT NOT NULL,
  yes INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (proposal_id, user_id)
);
CREATE INDEX vote_group ON vote (group_id);

CREATE TABLE withdrawal_request (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'EXECUTED')),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX withdrawal_group ON withdrawal_request (group_id);

CREATE TABLE approval (
  id TEXT NOT NULL,                              -- {requestId}#{userId}
  group_id TEXT NOT NULL,
  request_id TEXT NOT NULL REFERENCES withdrawal_request (id),
  signatory_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (request_id, signatory_user_id)
);
CREATE INDEX approval_group ON approval (group_id);
