-- Each group keeps its money in one currency, chosen at creation. Amounts stay whole units of it.
ALTER TABLE savings_group ADD COLUMN currency TEXT NOT NULL DEFAULT 'UGX';
