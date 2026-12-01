import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createService } from './service.js';
import institution from './routes/institution.js';
import certificate from './routes/certificate.js';
import student from './routes/student.js';
import health from './routes/health.js';
import { createAuth } from './auth.js';
import { createNotifications } from './notifications.js';
import { pagination } from './utils/validate.js';
import writeRoutes from './routes/write.js';
import { errorHandler } from './middleware/errorHandler.js';
export function createApp({ config, web3, logger = console }) {
  const app = express();
  app.disable('x-powered-by');
  // Remain false by default: do not trust client-supplied X-Forwarded-For.
  app.set('trust proxy', false);
  app.use((req, res, next) => {
    const start = performance.now();
    res.set('Cache-Control', 'no-store');
    res.on('finish', () => logger.info({ method: req.method, path: req.route ? req.baseUrl + req.route.path : '<unmatched>', status: res.statusCode, durationMs: Math.round(performance.now() - start) }));
    next();
  });
  app.use(helmet());
  app.use(cors({ origin: config.origins, methods: ['GET', 'POST'], allowedHeaders: ['Content-Type', 'Authorization'] }));
  app.use('/api', rateLimit({ windowMs: 60000, limit: config.rateLimit, standardHeaders: 'draft-8', legacyHeaders: false, handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' } }) }));
  app.use(express.json({ limit: '10kb' }));
  const service = createService(web3);
  const auth = createAuth(web3, config);
  const notifications = createNotifications(web3, config);
  app.post('/api/auth/challenge', (req, res) => res.json(auth.challenge(req.body?.address)));
  app.post('/api/auth/login', async (req, res) => res.json(await auth.login(req.body?.nonce, req.body?.signature)));
  app.get('/api/auth/me', auth.requireSession, (req, res) => res.json(req.identity));
  app.post('/api/auth/logout', auth.requireSession, (req, res) => { auth.logout(req.sessionKey); res.status(204).end(); });
  app.get('/api/notifications', auth.requireSession, async (req, res) => {
    const { offset, limit } = pagination(req.query);
    res.json(await notifications.list(req.identity.address, offset, limit));
  });
  app.post('/api/notifications/read-all', auth.requireSession, (req, res) => { notifications.markAllRead(req.identity.address); res.status(204).end(); });
  app.post('/api/notifications/:id/read', auth.requireSession, (req, res) => { notifications.markRead(req.identity.address, req.params.id); res.status(204).end(); });
  app.use('/api', writeRoutes(auth, web3, config));
  app.use('/api/institution', institution(service));
  app.use('/api/certificate', certificate(service));
  app.use('/api/student', student(service));
  app.use('/api/health', health(service));
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } }));
  app.use(errorHandler);
  return app;
}
