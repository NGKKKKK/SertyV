import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { ContractFactory, JsonRpcProvider } from 'ethers';

const rpcUrl = process.env.LOCAL_RPC_URL || 'http://127.0.0.1:8545';
const provider = new JsonRpcProvider(rpcUrl, 31337);
const signer = await provider.getSigner(0);
const artifact = JSON.parse(readFileSync(
  new URL('../artifacts/contracts/CertificateIssuer.sol/CertificateIssuer.json', import.meta.url),
  'utf8',
));
const contract = await new ContractFactory(artifact.abi, artifact.bytecode, signer).deploy();
await contract.waitForDeployment();

const deployment = {
  deploymentId: randomUUID(),
  address: await contract.getAddress(),
  admin: await signer.getAddress(),
};
writeFileSync(new URL('../.local-deployment.json', import.meta.url), `${JSON.stringify(deployment, null, 2)}\n`);
console.log(`Local contract: ${deployment.address}`);
console.log(`Local admin: ${deployment.admin}`);
