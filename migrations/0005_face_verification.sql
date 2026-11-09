CREATE TABLE attendance_faces (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  embedding TEXT NOT NULL
);

CREATE TABLE attendance_liveness (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  face_version TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('in', 'out')),
  shift_id INTEGER,
  sequence TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 0,
  nonce TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed INTEGER NOT NULL DEFAULT 0,
  photo_digest TEXT,
  face_score REAL
);
