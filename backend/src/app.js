import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import pino from 'pino';
import fs from 'node:fs';
import path from 'node:path';
import config from './config.js';
import { pool } from './db/pool.js';
import { errorHandler, HttpError } from './lib/errors.js';
import { loadSession, csrfProtect, requireAuth, maintenanceGate } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import userRoutes from './routes/users.js';
import roleRoutes from './routes/roles.js';
import departmentRoutes from './routes/departments.js';
import { peopleRouter } from './routes/people.js';
import documentRoutes from './routes/documents.js';
import eventRoutes from './routes/events.js';
import reportRoutes from './routes/reports.js';
import adminRoutes, { serveLogo } from './routes/admin.js';
import registryRoutes from './routes/registry.js';
import formRoutes from './routes/forms.js';
import cardRoutes from './routes/cards.js';
import importRoutes from './routes/imports.js';
import listRoutes from './routes/lists.js';
import teamRoutes from './routes/teams.js';
import checkinRoutes from './routes/checkin.js';
import universityGamesRoutes from './routes/universityGames.js';

export const logger = pino({ level: config.logLevel, redact: ['req.headers.cookie', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]'] });

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'font-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false,
  }));
  if (!config.isTest) app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url.startsWith('/api/health') } }));
  app.use(cookieParser());

  // ---- health (no auth) ----
  app.get('/api/health', (req, res) => res.json({ status: 'ok', uptime: Math.round(process.uptime()) }));
  app.get('/api/health/ready', async (req, res) => {
    try { await pool.query('SELECT 1'); res.json({ status: 'ready' }); }
    catch { res.status(503).json({ status: 'database unavailable' }); }
  });
  app.get('/api/public/logo', serveLogo);

  const api = express.Router();
  const tooMany = { error: { code: 'rate_limited', message: 'Too many requests. Slow down and try again shortly.' } };
  // Flood guard per address, before any database work. Generous: a whole office can share one address.
  api.use(rateLimit({ windowMs: 60_000, limit: config.apiIpRateLimit, standardHeaders: 'draft-7', legacyHeaders: false, message: tooMany }));
  api.use(express.json({ limit: '1mb' }));
  api.use(loadSession);
  // The real limit: per signed-in session, so colleagues behind the same address do not slow each other down.
  // Requests before sign-in are few and cheap; they meet the guard above, and sign-in has its own limits.
  api.use(rateLimit({ windowMs: 60_000, limit: config.apiRateLimit, standardHeaders: 'draft-7', legacyHeaders: false, message: tooMany,
    skip: (req) => !req.sess, keyGenerator: (req) => `s:${req.sess.id}` }));
  api.use(csrfProtect);
  api.use(maintenanceGate);
  api.use(authRoutes);
  api.use(requireAuth);
  api.use(dashboardRoutes, userRoutes, roleRoutes, departmentRoutes, peopleRouter('athlete'), peopleRouter('coach'), peopleRouter('official'), registryRoutes,
    documentRoutes, eventRoutes, reportRoutes, formRoutes, cardRoutes, importRoutes, listRoutes, teamRoutes, checkinRoutes, universityGamesRoutes, adminRoutes);
  api.use((req, res, next) => next(new HttpError(404, 'not_found', 'Unknown API endpoint')));
  app.use('/api', api);

  // ---- built frontend (single-page app) ----
  const index = path.join(config.publicDir, 'index.html');
  if (fs.existsSync(index)) {
    app.use(express.static(config.publicDir, { index: false, maxAge: '1h', setHeaders: (res, p) => {
      if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } }));
    // A file of an earlier version: "not found", rather than the page's HTML in place of a script.
    app.get('/assets/*', (req, res) => res.status(404).type('text').send('Not found'));
    app.get('*', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(index); });
  }

  app.use(errorHandler(logger));
  return app;
}
