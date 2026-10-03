ALTER TABLE subscriptions ADD COLUMN calendar_hidden INTEGER NOT NULL DEFAULT 0 CHECK (calendar_hidden IN (0, 1));
