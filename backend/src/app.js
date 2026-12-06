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
import { pagination, recipientIdentifier } from './utils/validate.js';
import writeRoutes from './routes/write.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createEmailAccounts } from './emailAccounts.js';
import { createOrganizationProfiles } from './organizationProfiles.js';
import { ApiError } from './errors.js';
import * as format from './utils/format.js';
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
  const emailAccounts = createEmailAccounts(config, web3);
  const auth = createAuth(web3, config);
  const notifications = createNotifications(web3, config, emailAccounts);
  const service = createService(web3, emailAccounts, notifications);
  const organizationProfiles = createOrganizationProfiles(config);
  app.post('/api/auth/challenge', (req, res) => res.json(auth.challenge(req.body?.address)));
  app.post('/api/auth/login', async (req, res) => res.json(await auth.login(req.body?.nonce, req.body?.signature)));
  app.get('/api/auth/me', auth.requireSession, (req, res) => res.json(req.identity));
  app.post('/api/auth/logout', auth.requireSession, (req, res) => { auth.logout(req.sessionKey); res.status(204).end(); });
  app.post('/api/auth/email/register', async (req, res) => res.json(await emailAccounts.register(req.body?.email, req.body?.password)));
  app.post('/api/auth/email/login', async (req, res) => res.json(await emailAccounts.login(req.body?.email, req.body?.password)));
  app.get('/api/auth/email/me', emailAccounts.requireSession, (req, res) => res.json(req.identity));
  app.post('/api/auth/email/logout', emailAccounts.requireSession, (req, res) => { emailAccounts.logout(req.emailSessionHash); res.status(204).end(); });
  app.get('/api/account/certificates', emailAccounts.requireSession, async (req, res) => res.json(await service.accountCertificates(req.identity.userId)));
  app.get('/api/account/wallet-certificates', auth.requireSession, async (req, res) => {
    const { offset, limit } = pagination(req.query);
    res.json(await service.student(req.identity.address, offset, limit));
  });
  app.get('/api/account/issued-certificates', auth.requireSession, async (req, res) => {
    if (!req.identity.roles.includes('INSTITUTION')) throw new ApiError(403, 'FORBIDDEN', 'Only an organization can view its issued certificates.');
    const { offset, limit } = pagination(req.query);
    res.json(await service.issuedCertificates(req.identity.address, offset, limit, recipientIdentifier(req.query.recipient)));
  });
  app.post('/api/institution/profile', auth.requireSession, async (req, res) => {
    if (!req.identity.roles.includes('INSTITUTION')) throw new ApiError(403, 'FORBIDDEN', 'Only a registered organization can save its profile.');
    const institution = await web3.institution(req.identity.address);
    if (institution.dateRegistered === 0n) throw new ApiError(409, 'INSTITUTION_NOT_REGISTERED', 'Register the organization on-chain before saving its profile.');
    organizationProfiles.save(req.identity.address, institution.name, req.body);
    res.status(204).end();
  });
  app.get('/api/account/notifications', emailAccounts.requireSession, (req, res) => {
    const { offset, limit } = pagination(req.query);
    res.json(emailAccounts.notificationsForUser(req.identity.userId, offset, limit));
  });
  app.post('/api/account/notifications/read-all', emailAccounts.requireSession, (req, res) => {
    emailAccounts.markAllNotificationsRead(req.identity.userId);
    res.status(204).end();
  });
  app.post('/api/account/notifications/:id/read', emailAccounts.requireSession, (req, res) => {
    emailAccounts.markNotificationRead(req.identity.userId, req.params.id);
    res.status(204).end();
  });
  app.get('/api/admin/institutions', auth.requireSession, async (req, res) => {
    if (!req.identity.roles.includes('ADMIN')) throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions.');
    const history = await notifications.institutionHistory();
    const previouslyVerified = new Set(history.verifiedAddresses);
    const pending = [], verified = [];
    for (let offset = 0; offset < history.registrations.length; offset += config.rpcConcurrency) {
      const batch = history.registrations.slice(offset, offset + config.rpcConcurrency);
      const states = await Promise.all(batch.map(async item => {
        const state = await web3.institution(item.address);
        if (state.dateRegistered === 0n) return null;
        const profile = organizationProfiles.get(item.address);
        return {
          ...format.institution(item.address, state),
          profileName: profile?.profileName ?? null,
          contactEmail: profile?.contactEmail ?? null,
          organizationType: profile?.organizationType ?? null,
          profileUpdatedAt: profile?.profileUpdatedAt ?? null,
        };
      }));
      for (const institution of states) {
        if (!institution) continue;
        if (institution.isVerified) verified.push(institution);
        else if (!previouslyVerified.has(institution.address.toLowerCase())) pending.push(institution);
      }
    }
    const newestFirst = (left, right) => right.dateRegistered - left.dateRegistered;
    res.json({
      pending: pending.sort(newestFirst),
      verified: verified.sort(newestFirst),
      syncing: history.syncing,
      indexedThroughBlock: history.indexedThroughBlock,
      latestBlock: history.latestBlock,
    });
  });
  app.get('/api/notifications', auth.requireSession, async (req, res) => {
    const { offset, limit } = pagination(req.query);
    res.json(await notifications.list(req.identity.address, offset, limit));
  });
  app.post('/api/notifications/read-all', auth.requireSession, (req, res) => { notifications.markAllRead(req.identity.address); res.status(204).end(); });
  app.post('/api/notifications/:id/read', auth.requireSession, (req, res) => { notifications.markRead(req.identity.address, req.params.id); res.status(204).end(); });
  app.use('/api', writeRoutes(auth, web3, config, emailAccounts));
  app.use('/api/institution', institution(service));
  app.use('/api/certificate', certificate(service));
  app.use('/api/student', student(service));
  app.use('/api/health', health(service));
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } }));
  app.use(errorHandler);
  app.locals.close = () => { emailAccounts.close(); organizationProfiles.close(); notifications.close(); };
  return app;
}
