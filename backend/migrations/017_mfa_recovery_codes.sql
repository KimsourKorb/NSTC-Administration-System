-- One-time recovery codes for two-step verification, so a lost phone does not lock an administrator out.
-- Only argon2id hashes are stored (see src/lib/recoveryCodes.js). A new set replaces the old one.
CREATE TABLE mfa_recovery_codes (
  id          bigserial PRIMARY KEY,
  user_id     integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mfa_recovery_codes_user_idx ON mfa_recovery_codes(user_id) WHERE used_at IS NULL;
