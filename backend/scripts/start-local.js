import { existsSync, readFileSync } from 'node:fs';

const deploymentPath = new URL('../../contracts/.local-deployment.json', import.meta.url);
if (!existsSync(deploymentPath)) {
  throw new Error('Local contract deployment not found. Run npm run deploy:local in contracts first.');
}

const deployment = JSON.parse(readFileSync(deploymentPath, 'utf8'));
process.env.RPC_URL = process.env.LOCAL_RPC_URL || 'http://127.0.0.1:8545';
process.env.CHAIN_ID = '31337';
process.env.CONTRACT_ADDRESS = deployment.address;

await import('../src/server.js');
