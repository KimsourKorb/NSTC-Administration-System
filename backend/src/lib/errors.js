export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status; this.code = code; this.details = details;
  }
}
export const badRequest = (msg, details) => new HttpError(400, 'bad_request', msg, details);
export const unauthorized = (msg = 'Authentication required') => new HttpError(401, 'unauthorized', msg);
export const forbidden = (msg = 'You do not have permission to perform this action') => new HttpError(403, 'forbidden', msg);
export const notFound = (msg = 'Record not found') => new HttpError(404, 'not_found', msg);
export const conflict = (msg, details) => new HttpError(409, 'conflict', msg, details);

/** Wrap async route handlers so rejections reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const PG_MESSAGES = {
  '23505': [409, 'conflict', 'A record with the same unique value already exists'],
  '23503': [409, 'conflict', 'This record is referenced by other records or references a missing record'],
  '23514': [400, 'bad_request', 'A value is outside the allowed range'],
  '22P02': [400, 'bad_request', 'Invalid value format'],
  '22007': [400, 'bad_request', 'Invalid date'],
  '22008': [400, 'bad_request', 'Invalid date'],
};

// Unique constraints → the form field they belong to, so the UI can highlight it.
const UNIQUE_FIELDS = {
  users_username_key: ['username', 'This username is already taken'],
  users_email_key: ['email', 'This e-mail is already registered'],
  departments_code_key: ['code', 'This department code is already in use'],
  sports_code_key: ['code', 'This sport code is already in use'],
  roles_key_key: ['key', 'This role key is already in use'],
  athletes_athlete_code_key: ['athlete_code', 'This athlete code is already in use'],
  coaches_coach_code_key: ['coach_code', 'This coach code is already in use'],
  documents_doc_type_doc_number_key: ['doc_number', 'A document of this type with this number already exists'],
};

export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err?.code === '23505' && UNIQUE_FIELDS[err.constraint]) {
      const [field, message] = UNIQUE_FIELDS[err.constraint];
      return res.status(409).json({ error: { code: 'conflict', message, details: { fields: { [field]: message } } } });
    }
    if (err?.code && PG_MESSAGES[err.code]) {
      const [status, code, message] = PG_MESSAGES[err.code];
      return res.status(status).json({ error: { code, message, details: err.constraint ? { constraint: err.constraint } : undefined } });
    }
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'too_large', message: 'Request body too large' } });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_request', message: 'Malformed JSON' } });
    if (err?.name === 'MulterError') return res.status(400).json({ error: { code: 'bad_upload', message: err.message } });
    logger.error({ err, url: req.originalUrl }, 'unhandled error');
    res.status(500).json({ error: { code: 'internal', message: 'An unexpected error occurred. It has been logged.' } });
  };
}
