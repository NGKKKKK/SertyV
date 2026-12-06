import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const deploymentPath = new URL('../../contracts/.local-deployment.json', import.meta.url);
if (!existsSync(deploymentPath)) {
  throw new Error('Local contract deployment not found. Run npm run deploy:local in contracts first.');
}

const deployment = JSON.parse(readFileSync(deploymentPath, 'utf8'));
if (!deployment.deploymentId) {
  deployment.deploymentId = randomUUID();
  writeFileSync(deploymentPath, `${JSON.stringify(deployment, null, 2)}\n`);
}
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deployment.deploymentId)) {
  throw new Error('Local deployment ID is invalid. Run npm run deploy:local again.');
}
process.env.RPC_URL = process.env.LOCAL_RPC_URL || 'http://127.0.0.1:8545';
process.env.CHAIN_ID = '31337';
process.env.CONTRACT_ADDRESS = deployment.address;
process.env.DEPLOYMENT_ID = deployment.deploymentId;
const deploymentDataPath = resolve(process.env.LOCAL_DEPLOYMENT_DATA_DIR || 'data/deployments', deployment.deploymentId);
process.env.EMAIL_CERTIFICATE_DB_PATH = resolve(deploymentDataPath, 'email-certificates.sqlite');
process.env.ORGANIZATION_DB_PATH = resolve(deploymentDataPath, 'organizations.sqlite');
process.env.NOTIFICATION_DB_PATH = resolve(deploymentDataPath, 'notifications.sqlite');

await import('../src/server.js');
