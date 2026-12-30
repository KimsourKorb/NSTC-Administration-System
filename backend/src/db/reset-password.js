// Console recovery for an account, for when no other administrator can help (for example the only Super
// Administrator forgot the password or lost the phone). Run on the server through deploy/reset-password.sh.
//   RESET_LOGIN      sign-in name or e-mail of the account
//   RESET_PASSWORD   the new password (checked against the password policy)
//   RESET_MFA=true   also remove two-step verification; it is set up again at the next sign-in
// Unlocks the account, signs out its sessions, and records the reset in the audit log.
import { pool, withTx } from './pool.js';
import { checkPolicy, setPassword } from '../lib/password.js';
import { audit } from '../lib/audit.js';

const e = process.env;
async function main() {
  if (!e.RESET_LOGIN) throw new Error('Set RESET_LOGIN (sign-in name or e-mail)');
  if (!e.RESET_PASSWORD) throw new Error('Set RESET_PASSWORD');
  const { rows: [u] } = await pool.query('SELECT id, username, email FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1)', [e.RESET_LOGIN.trim()]);
  if (!u) throw new Error(`No account "${e.RESET_LOGIN}"`);
  await checkPolicy(e.RESET_PASSWORD, { username: u.username, email: u.email });
  const mfa = e.RESET_MFA === 'true';
  await withTx(async (c) => {
    await setPassword(c, u.id, e.RESET_PASSWORD); // also clears the failed-attempt count and the lock
    if (mfa) {
      // Like an administrator's MFA reset: the authenticator and its recovery codes go together.
      await c.query('UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL, mfa_pending_secret_enc = NULL, mfa_last_step = NULL WHERE id = $1', [u.id]);
      await c.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [u.id]);
    }
    await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [u.id]);
    await audit({ userId: u.id, username: u.username, action: 'user.password_reset', module: 'users', recordType: 'user', recordId: u.id,
      details: { via: 'console', mfa_reset: mfa } }, c);
  });
  console.log(`New password set for "${u.username}"; account unlocked${mfa ? '; two-step verification removed (set it up again at sign-in)' : ''}.`);
}
main().then(() => pool.end()).catch((err) => { console.error(err.message); process.exit(1); });
