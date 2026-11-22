import { loadConfig } from '../src/config.js';
import { createWeb3 } from '../src/utils/web3.js';
import { createService } from '../src/service.js';
let web3;
try {
  const config = loadConfig(); web3 = createWeb3(config); await web3.initialize();
  const service = createService(web3); const health = await service.health();
  console.log(JSON.stringify({ health }));
  if (BigInt(health.certificateCount) > 0n) {
    const cert = await service.certificate(1n);
    // Print identifiers and statuses only, not student names or RPC credentials.
    console.log(JSON.stringify({ certificateId: cert.id, status: cert.status, issuerAddress: cert.issuerAddress, studentAddress: cert.studentAddress, certificateHash: cert.certificateHash }));
    const list = await service.student(cert.studentAddress, 0, 2);
    console.log(JSON.stringify({ studentTotal: list.total, returned: list.certificates.length }));
  }
} catch { console.error('Smoke check failed. Check RPC, chain and contract configuration.'); process.exitCode = 1; }
finally { web3?.close(); }
