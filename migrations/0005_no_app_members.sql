-- Members added by a treasurer without the app: a phone number to reach them, and votes a treasurer recorded for them.
ALTER TABLE membership ADD COLUMN phone TEXT;
ALTER TABLE vote ADD COLUMN recorded_by TEXT;
