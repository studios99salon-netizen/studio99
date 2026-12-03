-- Employees can scan their own face on the phone (FACE_CHECK_MODE=basic). `model` says which engine made the
-- stored embedding so a server (SFace) reference is never compared with an on-device one.
ALTER TABLE attendance_faces ADD COLUMN model TEXT NOT NULL DEFAULT 'sface';
ALTER TABLE attendance_faces ADD COLUMN photo_key TEXT;
ALTER TABLE attendance_faces ADD COLUMN enrolled_at INTEGER;
