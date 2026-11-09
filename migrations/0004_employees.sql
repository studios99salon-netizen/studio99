ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance ADD COLUMN checkout_photo_key TEXT;

CREATE TABLE employee_invites (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  code_hash TEXT NOT NULL UNIQUE,
  site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE employee_compensation (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  salary_paise INTEGER NOT NULL CHECK (salary_paise >= 0),
  bonus_paise INTEGER NOT NULL CHECK (bonus_paise >= 0),
  target_label TEXT NOT NULL,
  target_quantity INTEGER NOT NULL CHECK (target_quantity > 0),
  completed_quantity INTEGER NOT NULL CHECK (completed_quantity >= 0),
  PRIMARY KEY (user_id, month)
);
