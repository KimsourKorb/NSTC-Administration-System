# Security design and OWASP ASVS Level 2 notes

This document maps the implementation to the main OWASP ASVS 4.0 Level 2 areas, to support a security review. It is a self-assessment, not a certification. An independent review and penetration test are recommended before production use.

## V2 Authentication

| Control | Implementation |
| --- | --- |
| Password storage | argon2id (m=19 MiB, t=2, p=1), via `@node-rs/argon2`. `backend/src/lib/password.js` |
| Password policy | Configurable minimum length (default 12) and character classes. Rejects passwords containing the username or e-mail name. Reuse of the last N passwords is blocked (default 5). Optional maximum age. |
| Credential stuffing and brute force | Sign-in rate limits per account and address, plus failed attempts per address (API), and a per-address flood guard (nginx). Progressive per-account lockout: 5 failures lock the account for 15 minutes, doubling up to 24 hours. Every attempt is audited. |
| User enumeration | Same error and similar timing (a dummy hash is verified) for unknown users, wrong passwords, and locked or inactive accounts. Forgot-password always answers `202`. |
| MFA | TOTP (RFC 6238). Enforced for roles flagged `requires_mfa` (all administrator roles by default), and always in production. Secrets are encrypted at rest with AES-256-GCM. Replayed codes are rejected. MFA endpoints are rate-limited per account (10 codes per 5 minutes). Ten one-time recovery codes are issued at enrolment, for a lost phone: 50 bits each, stored only as argon2id hashes, shown once, and the user is notified each time one is used. Regenerating them asks for the password again, and a new set replaces the old. Administrators can reset another user's MFA, which also removes their codes, and the reset is audited. |
| Initial and reset passwords | Generated randomly, shown once to the administrator, and must be changed at first sign-in. Imported accounts are created `pending` with an unusable password. There are no default credentials; the first Super Administrator is created from the server console. |

## V3 Session management

- Opaque 256-bit random tokens. Only their SHA-256 hash is stored, in `sessions`.
- Cookie flags: `HttpOnly`, `Secure`, `SameSite=Strict`, `__Host-` prefix, `Path=/`.
- Configurable idle timeout (default 30 minutes) and absolute lifetime (default 12 hours).
- The token is rotated after MFA completes, which prevents session fixation.
- Sessions are revoked on logout, password change (other sessions), password reset, MFA reset, role change, deactivation and suspension.

## V4 Access control

- RBAC with 51 module × action permissions. Every endpoint is checked on the server by `requirePerm()`.
- Department scope is applied in the SQL of every list, export and report, and checked for every single-record read and write.
- The Super Administrator account and role are protected:
  - Only Super Administrators can modify Super Administrator accounts or assign that role.
  - The role's permissions are immutable.
  - The last active Super Administrator cannot be removed.
- Privilege escalation is prevented: a non-super-admin can only grant or remove permissions they hold themselves, cannot edit their own role, and cannot assign roles more powerful than their own.
- Denied requests are audited (`access.denied`).

## V5 Validation, sanitisation and encoding

- Every request body and query is validated with zod schemas: types, lengths, enums, dates and ranges.
- SQL: parameterised queries only. Sort columns come from server-side whitelists.
- XSS: React escapes all output. The Content-Security-Policy blocks inline and third-party scripts (`script-src 'self'`) and framing (`frame-ancestors 'none'`).
- Excel exports neutralise formula injection (cells starting with `= + - @`).

## V7 Errors and logging

- Generic messages are returned to clients. Stack traces are logged only on the server (pino JSON), with cookies and CSRF headers redacted.
- The audit log records sign-in and sign-out, failures, lockouts, user, role, permission, department, athlete, coach and document changes, document file access, data exports, settings and maintenance changes, and denied access.
- Each record holds the user, action, module, record, outcome, IP, user agent and time.
- Tamper evidence:
  - Rows are hash-chained (SHA-256 over the canonical content and the previous hash).
  - A database trigger blocks `UPDATE`, `DELETE` and `TRUNCATE`.
  - The runtime database role has those privileges revoked.
  - **Audit log → Verify integrity** checks the chain.

## V8 Data protection

- Uploaded documents and photos are stored outside the web root, under random names, and served only through authorised endpoints with `Cache-Control: private, no-store` and a sandboxing CSP.
- Sensitive settings (the SMTP password) are encrypted at rest, never returned by the API, and never written to the audit log.
- Backups are encrypted (AES-256 with PBKDF2). The passphrase is kept outside the database.

## V9 Communications

- HTTPS only through nginx (TLS 1.2 and 1.3), with HTTP redirected to HTTPS and HSTS set.
- The API sends `Strict-Transport-Security` in production as well.

## V12 Files

- Size limits: documents 10 MB, photos 3 MB, logo 2 MB, imports 5 MB.
- The type is detected from magic bytes (PDF, PNG, JPEG, WebP, XLSX), never from the file name or the client's MIME type.
- Uploads are written with `wx` (no overwrite) and mode `0640`.
- Path traversal is prevented when stored files are resolved.

## V13 API and V14 configuration

- CSRF: a double-submit token in `X-CSRF-Token` on every state-changing request, plus an `Origin` check.
- Security headers via helmet: CSP, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`.
- In production the server refuses to start with a zero encryption key. MFA cannot be disabled in production.
- `npm audit` reports 0 known vulnerabilities in production dependencies at the time of writing.
- The containers run as a non-root user.

## Known limitations and recommendations

- **Password reset** is administrator-mediated: the user asks, and an administrator verifies their identity and resets the password. There is no self-service reset link by e-mail.
- **MFA recovery** is self-service with the one-time recovery codes. Someone who has lost both the phone and the codes still needs an administrator MFA reset after identity verification.
- **Malware scanning** of uploads is not included. If required, place ClamAV in front of `/api/documents`.
- **Database superuser.** The audit log is protected from the application role. A PostgreSQL superuser can still disable triggers. Restrict database host access, and consider shipping audit rows to an external log store for full non-repudiation.
- Rate limits count per person where it matters: sign-in attempts per account and address, and API requests per signed-in session. Only failed sign-ins (100 per 15 minutes) and a flood guard count per address, so an office behind one NAT address is not blocked. Account lockout after repeated failures applies as well.
- An independent penetration test is recommended before go-live.
