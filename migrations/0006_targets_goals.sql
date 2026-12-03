-- Several monthly targets per person, each with its own bonus, and personal goals that employees set for themselves.
-- Existing single targets are copied into employee_targets before employee_compensation keeps only the salary.

CREATE TABLE employee_targets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  target_quantity INTEGER NOT NULL CHECK (target_quantity > 0),
  completed_quantity INTEGER NOT NULL CHECK (completed_quantity >= 0),
  bonus_paise INTEGER NOT NULL CHECK (bonus_paise >= 0)
);
CREATE INDEX idx_targets_user_month ON employee_targets(user_id, month, position);

INSERT INTO employee_targets (user_id, month, position, label, target_quantity, completed_quantity, bonus_paise)
  SELECT user_id, month, 0, target_label, target_quantity, completed_quantity, bonus_paise FROM employee_compensation;

CREATE TABLE employee_pay (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  salary_paise INTEGER NOT NULL CHECK (salary_paise >= 0),
  PRIMARY KEY (user_id, month)
);
INSERT INTO employee_pay (user_id, month, salary_paise) SELECT user_id, month, salary_paise FROM employee_compensation;
DROP TABLE employee_compensation;

CREATE TABLE employee_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  -- NULL for a goal that is simply done or not; otherwise progress counts up to it.
  target_quantity INTEGER CHECK (target_quantity IS NULL OR target_quantity > 0),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  due_date TEXT,
  done_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_goals_user ON employee_goals(user_id, done_at, created_at);
