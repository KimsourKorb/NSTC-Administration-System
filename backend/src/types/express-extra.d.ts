// What the session middleware (src/middleware/auth.js → loadSession) adds to every request. Type checking only.
import 'express-serve-static-core';

declare global {
  namespace NSTC {
    /** The signed-in user, as loaded from the session. */
    interface SessionUser {
      id: number;
      username: string;
      email: string | null;
      fullNameKm: string;
      fullNameEn: string;
      departmentId: number | null;
      photo: boolean;
      language: string;
      mustChangePassword: boolean;
      mfaEnabled: boolean;
      role: { id: number; key: string; nameKm: string; nameEn: string; scope: string; isProtected: boolean; requiresMfa: boolean };
      isSuperAdmin: boolean;
      permissions: Set<string>;
    }
    /** The session behind the cookie. */
    interface Session { id: string; csrf: string; mfaVerified: boolean; persistent: boolean; expiresAt: Date }
  }
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Set for signed-in requests only. */
    user?: NSTC.SessionUser;
    sess?: NSTC.Session;
  }
}
