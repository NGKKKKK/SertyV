import { ApiError } from '../errors.js';
export function errorHandler(error, _req, res, _next) {
  if (error instanceof ApiError) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds 10 KB.' } });
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred.' } });
}
