import { randomBytes, createHash } from 'node:crypto';
import { verifyMessage } from 'ethers';
import { ApiError } from './errors.js';
import { address } from './utils/validate.js';

// Sessions and challenges are deliberately process-local; restart invalidates them.
export function createAuth(web3, config) {
  const challenges = new Map(), sessions = new Map();
  const digest = token => createHash('sha256').update(token).digest('hex');
  const clean = map => { const now = Date.now(); for (const [key, value] of map) if (value.expires <= now) map.delete(key); };
  function challenge(input) {
    const wallet = address(input); clean(challenges);
    if (challenges.size >= 10000) throw new ApiError(503, 'AUTH_BUSY', 'Too many pending challenges.');
    const nonce = randomBytes(32).toString('hex');
    const expires = Date.now() + 5 * 60 * 1000;
    const message = ['SertyV wallet login', 'Address: ' + wallet, 'Chain ID: ' + config.chainId, 'Contract: ' + config.contractAddress, 'Nonce: ' + nonce, 'Expires: ' + new Date(expires).toISOString()].join('\n');
    challenges.set(nonce, { wallet, message, expires });
    return { nonce, message, expiresAt: new Date(expires).toISOString() };
  }
  async function login(nonce, signature) {
    if (typeof nonce !== 'string' || !/^[0-9a-f]{64}$/.test(nonce) || typeof signature !== 'string' || signature.length > 512) throw new ApiError(401, 'INVALID_LOGIN', 'Invalid or expired login challenge.');
    const entry = challenges.get(nonce); challenges.delete(nonce);
    if (!entry || entry.expires <= Date.now()) throw new ApiError(401, 'INVALID_LOGIN', 'Invalid or expired login challenge.');
    let recovered; try { recovered = verifyMessage(entry.message, signature); } catch { throw new ApiError(401, 'INVALID_LOGIN', 'Invalid signature.'); }
    if (recovered !== entry.wallet) throw new ApiError(401, 'INVALID_LOGIN', 'Invalid signature.');
    clean(sessions); if (sessions.size >= 10000) throw new ApiError(503, 'AUTH_BUSY', 'Too many active sessions.');
    const token = randomBytes(32).toString('hex'), expires = Date.now() + 60 * 60 * 1000;
    sessions.set(digest(token), { wallet: entry.wallet, expires });
    return { token, expiresAt: new Date(expires).toISOString(), ...(await identity(entry.wallet)) };
  }
  async function identity(wallet) {
    const [admin, inst] = await Promise.all([web3.admin(), web3.institution(wallet)]);
    return { authType: 'wallet', address: wallet, roles: ['USER', ...(wallet === admin ? ['ADMIN'] : []), ...(inst.dateRegistered !== 0n ? ['INSTITUTION'] : []), ...(inst.isVerified ? ['VERIFIED_INSTITUTION'] : [])] };
  }
  async function requireSession(req, _res, next) {
    try {
      const match = /^Bearer ([0-9a-f]{64})$/.exec(req.get('authorization') || '');
      const key = match && digest(match[1]), session = key && sessions.get(key);
      if (!session || session.expires <= Date.now()) { if (key) sessions.delete(key); throw new ApiError(401, 'UNAUTHORIZED', 'Valid login required.'); }
      req.identity = await identity(session.wallet); req.sessionKey = key; next();
    } catch (error) { next(error); }
  }
  function logout(key) { sessions.delete(key); }
  return { challenge, login, requireSession, logout };
}
