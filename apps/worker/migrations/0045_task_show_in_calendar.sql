ALTER TABLE tasks ADD COLUMN show_in_calendar INTEGER NOT NULL DEFAULT 1 CHECK (show_in_calendar IN (0, 1));
