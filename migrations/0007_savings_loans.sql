-- Member savings (deposits / float) and loans made from the savings pool.
CREATE TABLE savings_loan (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES savings_group (group_id),
  borrower_user_id TEXT NOT NULL,
  principal INTEGER NOT NULL CHECK (principal > 0),
  term_months INTEGER NOT NULL CHECK (term_months BETWEEN 1 AND 60),
  interest_rate_bp INTEGER NOT NULL CHECK (interest_rate_bp BETWEEN 0 AND 10000), -- monthly, 100 = 1%
  interest_only INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'ACTIVE', 'CLOSED', 'DEFAULTED', 'REJECTED')),
  borrower_float INTEGER NOT NULL DEFAULT 0,     -- borrower's own savings locked as float
  requested_by TEXT NOT NULL,
  reason TEXT,
  starts_at TEXT,
  due_at TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX savings_loan_group ON savings_loan (group_id);

CREATE TABLE loan_seconder (
  loan_id TEXT NOT NULL REFERENCES savings_loan (id),
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),      -- savings pledged as security
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED')),
  recorded_by TEXT,                                -- treasurer who recorded a no-app member's consent
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (loan_id, user_id)
);
CREATE INDEX loan_seconder_group ON loan_seconder (group_id);
CREATE INDEX loan_seconder_user ON loan_seconder (user_id);
