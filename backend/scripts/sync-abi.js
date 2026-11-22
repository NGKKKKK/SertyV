import { readFile, writeFile } from 'node:fs/promises';
const source = new URL('../../contracts/artifacts/contracts/CertificateIssuer.sol/CertificateIssuer.json', import.meta.url);
const artifact = JSON.parse(await readFile(source, 'utf8'));
await writeFile(new URL('../src/abi/CertificateIssuer.json', import.meta.url), JSON.stringify(artifact.abi, null, 2) + '\n');
console.log('ABI synchronized from the compiled contract.');
