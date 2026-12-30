// Central configuration, read once from the environment. Fails fast on unsafe production settings.
const env = process.env;
const isProd = env.NODE_ENV === 'production';
const isTest = env.NODE_ENV === 'test';

function required(name, fallback) {
  const v = env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name}`);
  return v;
}

const config = {
  env: env.NODE_ENV || 'development',
  isProd,
  isTest,
  port: Number(env.PORT || 4000),
  databaseUrl: required('DATABASE_URL', isTest
    ? 'postgres://nstc:nstc_dev_pw@localhost:5432/nstc_test'
    : (isProd ? undefined : 'postgres://nstc:nstc_dev_pw@localhost:5432/nstc')),
  dbPoolMax: Number(env.DB_POOL_MAX || 20),
  // API processes (one per processor core is usual). Each has its own pool of DB_POOL_MAX connections.
  webConcurrency: Math.max(1, Math.min(16, Number(env.WEB_CONCURRENCY || 1) || 1)),
  // 32-byte key (hex or base64) used to encrypt MFA secrets and sensitive settings.
  dataKey: required('DATA_ENCRYPTION_KEY', isProd ? undefined : '0'.repeat(64)),
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
  trustProxy: env.TRUST_PROXY || (isProd ? '1' : 'loopback'),
  storageDir: env.STORAGE_DIR || new URL('../storage/', import.meta.url).pathname,
  publicDir: env.PUBLIC_DIR || new URL('../../frontend/dist/', import.meta.url).pathname,
  // MFA is enforced for roles flagged requires_mfa. Can be disabled only outside production.
  mfaEnforced: isProd ? true : env.MFA_ENFORCED !== 'false',
  // Rate limits. Offices share one internet address, so the strict limits count per person, not per address:
  // sign-in attempts per address AND sign-in name (15 min), failed sign-ins per address (15 min),
  // API requests per signed-in session (1 min), and a coarse flood guard on all API requests per address (1 min).
  loginRateLimit: Number(env.LOGIN_RATE_LIMIT || (isTest ? 1000 : 20)),
  loginIpRateLimit: Number(env.LOGIN_IP_RATE_LIMIT || (isTest ? 1000 : 100)),
  apiRateLimit: Number(env.API_RATE_LIMIT || (isTest ? 100000 : 1200)),
  apiIpRateLimit: Number(env.API_IP_RATE_LIMIT || (isTest ? 1000000 : 20000)),
  logLevel: env.LOG_LEVEL || (isTest ? 'silent' : 'info'),
  appName: 'NSTC Admin',
};

if (isProd && /^0+$/.test(config.dataKey)) {
  throw new Error('DATA_ENCRYPTION_KEY must be set to a random 32-byte key in production');
}

export default config;
