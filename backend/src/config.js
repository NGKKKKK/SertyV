import 'dotenv/config';
import { getAddress, isAddress } from 'ethers';
import { fileURLToPath } from 'node:url';
export function loadConfig(env = process.env) {
  const integer = (key, fallback, min, max) => {
    const text = env[key] ?? String(fallback);
    const n = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < min || n > max) throw new Error('Invalid configuration: ' + key);
    return n;
  };
  let url;
  try { url = new URL(env.RPC_URL || env.SEPOLIA_RPC_URL); } catch { throw new Error('RPC_URL or SEPOLIA_RPC_URL must be an HTTP(S) URL.'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('RPC_URL or SEPOLIA_RPC_URL must be an HTTP(S) URL.');
  const contractAddress = env.CONTRACT_ADDRESS || '0x5855437E04893A5586Ab81e2129f0725d44E0201';
  if (!isAddress(contractAddress)) throw new Error('Invalid CONTRACT_ADDRESS.');
  const deploymentId = env.DEPLOYMENT_ID || undefined;
  if (deploymentId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deploymentId)) {
    throw new Error('Invalid DEPLOYMENT_ID.');
  }
  const origins = (env.CORS_ORIGIN || 'http://localhost:5173').split(',').map(x => x.trim());
  if (origins.some(x => { try { const u = new URL(x); return !['http:', 'https:'].includes(u.protocol) || u.origin !== x; } catch { return true; } })) throw new Error('CORS_ORIGIN must contain exact HTTP(S) origins.');
  const accountDbPath = env.ACCOUNT_DB_PATH || fileURLToPath(new URL('../data/accounts.sqlite', import.meta.url));
  return {
    port: integer('PORT', 3000, 1, 65535),
    rpcUrl: url.toString(),
    contractAddress: getAddress(contractAddress),
    chainId: integer('CHAIN_ID', 11155111, 1, Number.MAX_SAFE_INTEGER),
    deploymentId,
    origins,
    rateLimit: integer('RATE_LIMIT_PER_MIN', 60, 1, 100000),
    rpcTimeoutMs: integer('RPC_TIMEOUT_MS', 10000, 100, 60000),
    rpcConcurrency: integer('RPC_CONCURRENCY', 10, 1, 10),
    notificationStartBlock: env.NOTIFICATION_START_BLOCK === undefined ? undefined : integer('NOTIFICATION_START_BLOCK', 0, 0, Number.MAX_SAFE_INTEGER),
    notificationDbPath: env.NOTIFICATION_DB_PATH || fileURLToPath(new URL('../data/notifications.sqlite', import.meta.url)),
    accountDbPath,
    emailCertificateDbPath: env.EMAIL_CERTIFICATE_DB_PATH || accountDbPath,
    organizationDbPath: env.ORGANIZATION_DB_PATH || fileURLToPath(new URL('../data/organizations.sqlite', import.meta.url)),
  };
}
