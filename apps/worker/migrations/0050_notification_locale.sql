ALTER TABLE settings ADD COLUMN notification_locale TEXT
  CHECK (notification_locale IN ('zh-CN', 'en-US'));
