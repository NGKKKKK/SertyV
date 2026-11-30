import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ContractFactory, JsonRpcProvider, ZeroAddress } from 'ethers';
import { createApp } from '../src/app.js';
import { createWeb3 } from '../src/utils/web3.js';
const contractsDir = fileURLToPath(new URL('../../contracts/', import.meta.url));
const logger = { info() {} };
let child, provider, web3, app, config, admin, school, student, stranger, contract, studentAddress, schoolAddress, firstHash;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
beforeAll(async () => {
  const port = await new Promise(resolve => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const extra = process.env.HARDHAT_TEST_PRELOAD ? ['--require', process.env.HARDHAT_TEST_PRELOAD] : [];
  child = spawn(process.execPath, [...extra, contractsDir + 'node_modules/hardhat/dist/src/cli.js', 'node', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: contractsDir, stdio: 'ignore', windowsHide: true });
  provider = new JsonRpcProvider('http://127.0.0.1:' + port, undefined, { cacheTimeout: -1 });
  provider.pollingInterval = 10;
  let ready = false;
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error('Hardhat node exited before becoming ready.');
    try { await provider.getBlockNumber(); ready = true; break; } catch { await sleep(100); }
  }
  if (!ready) throw new Error('Hardhat node startup timed out.');
  [admin, school, student, stranger] = await Promise.all([0, 1, 2, 3].map(i => provider.getSigner(i)));
  schoolAddress = await school.getAddress(); studentAddress = await student.getAddress();
  const artifact = JSON.parse(await readFile(new URL('../../contracts/artifacts/contracts/CertificateIssuer.sol/CertificateIssuer.json', import.meta.url), 'utf8'));
  contract = await new ContractFactory(artifact.abi, artifact.bytecode, admin).deploy();
  await contract.waitForDeployment();
  await (await contract.connect(school).registerInstitution('SertyV University')).wait();
  await (await contract.verifyInstitution(schoolAddress)).wait();
  for (const [course, days] of [['Permanent', 0], ['Long course', 30], ['Revoked', 0], ['Expired', 1]]) {
    await (await contract.connect(school).issueCertificate(studentAddress, 'Nguyen Van A', course, days)).wait();
  }
  await (await contract.connect(school).revokeCertificate(3)).wait();
  await provider.send('evm_increaseTime', [2 * 86400]); await provider.send('evm_mine', []);
  firstHash = (await contract.verifyCertificate(1))[0].certificateHash;
  config = { chainId: 31337, contractAddress: await contract.getAddress(), rpcUrl: 'http://127.0.0.1:' + port, rpcTimeoutMs: 3000, rpcConcurrency: 10, origins: ['http://localhost:5173'], rateLimit: 10000 };
  web3 = createWeb3(config); await web3.initialize();
  app = createApp({ config, web3, logger });
});
afterAll(async () => { web3?.close(); provider?.destroy(); if (child && child.exitCode === null) { const done = new Promise(resolve => child.once('exit', resolve)); child.kill(); await done; } });
describe('API against the real CertificateIssuer on local Hardhat', () => {
  it('reports chain, contract, count and latest block', async () => {
    const r = await request(app).get('/api/health').expect(200);
    expect(r.body).toMatchObject({ chainId: 31337, certificateCount: '4', contractAddress: config.contractAddress });
    expect(r.body.latestBlock).toBeGreaterThan(0);
  });
  it('returns verified institution, checksum address and ISO timestamp', async () => {
    const r = await request(app).get('/api/institution/' + schoolAddress.toLowerCase()).expect(200);
    expect(r.body).toMatchObject({ address: schoolAddress, name: 'SertyV University', isVerified: true });
    expect(Date.parse(r.body.dateRegisteredISO)).toBe(r.body.dateRegistered * 1000);
  });
  it('returns 404 for an unregistered institution', async () => {
    expect((await request(app).get('/api/institution/' + ZeroAddress).expect(404)).body.error.code).toBe('INSTITUTION_NOT_FOUND');
  });
  it('formats a permanent certificate and uses a string ID', async () => {
    const r = await request(app).get('/api/certificate/1').expect(200);
    expect(r.body).toMatchObject({ id: '1', issuerName: 'SertyV University', studentAddress, status: 'VALID', isCurrentlyValid: true, expiryDate: null, expiryDateISO: null, neverExpires: true });
    expect(Date.parse(r.body.issueDateISO)).toBe(r.body.issueDate * 1000);
  });
  it.each([[2, 'VALID'], [3, 'REVOKED'], [4, 'EXPIRED']])('returns 200 and correct state for certificate %s', async (id, status) => {
    const r = await request(app).get('/api/certificate/' + id).expect(200);
    expect(r.body.status).toBe(status);
    if (id === 4) expect(r.body.isValid).toBe(true);
  });
  it('maps CertificateNotFound custom error to 404', async () => {
    expect((await request(app).get('/api/certificate/999999').expect(404)).body.error.code).toBe('CERTIFICATE_NOT_FOUND');
  });
  it('compares hashes without case sensitivity', async () => {
    const r = await request(app).post('/api/certificate/verify').send({ certificateId: '1', certificateHash: '0x' + firstHash.slice(2).toUpperCase() }).expect(200);
    expect(r.body).toMatchObject({ certificateId: '1', hashMatches: true, status: 'VALID' });
    expect((await request(app).post('/api/certificate/verify').send({ certificateId: '1', certificateHash: '0x' + '0'.repeat(64) }).expect(200)).body.hashMatches).toBe(false);
  });
  it('omits hashMatches when no hash is supplied and verifies revoked/expired IDs', async () => {
    for (const id of ['3', '4']) {
      const r = await request(app).post('/api/certificate/verify').send({ certificateId: id }).expect(200);
      expect(r.body).not.toHaveProperty('hashMatches'); expect(r.body.isCurrentlyValid).toBe(false);
    }
  });
  it('returns all historical certificates in ID order', async () => {
    const r = await request(app).get('/api/student/' + studentAddress + '/certificates').expect(200);
    expect(r.body.total).toBe(4);
    expect(r.body.certificates.map(c => c.id)).toEqual(['1', '2', '3', '4']);
    expect(r.body.certificates[2].status).toBe('REVOKED');
  });
  it('paginates and returns an empty page past the end', async () => {
    const url = '/api/student/' + studentAddress + '/certificates';
    const r = await request(app).get(url + '?limit=2&offset=2').expect(200);
    expect(r.body).toMatchObject({ total: 4, offset: 2, limit: 2 });
    expect(r.body.certificates.map(c => c.id)).toEqual(['3', '4']);
    expect((await request(app).get(url + '?offset=100').expect(200)).body.certificates).toEqual([]);
  });
  it('returns 200 with total zero for a student without certificates', async () => {
    const r = await request(app).get('/api/student/' + await stranger.getAddress() + '/certificates').expect(200);
    expect(r.body).toMatchObject({ total: 0, certificates: [] });
  });
  it('rejects malformed addresses, IDs, hashes and pagination before RPC', async () => {
    for (const path of ['/api/institution/abc', '/api/student/abc/certificates']) expect((await request(app).get(path).expect(400)).body.error.code).toBe('INVALID_ADDRESS');
    for (const id of ['0', 'abc', '-1', '1.5', (2n ** 256n).toString()]) expect((await request(app).get('/api/certificate/' + id).expect(400)).body.error.code).toBe('INVALID_CERTIFICATE_ID');
    for (const body of [{}, { certificateId: 0 }, { certificateId: 9007199254740992 }]) expect((await request(app).post('/api/certificate/verify').send(body).expect(400)).body.error.code).toBe('INVALID_CERTIFICATE_ID');
    expect((await request(app).post('/api/certificate/verify').send({ certificateId: '1', certificateHash: 'bad' }).expect(400)).body.error.code).toBe('INVALID_HASH');
    for (const q of ['limit=101', 'limit=0', 'offset=-1', 'limit=2.5', 'limit=1&limit=2']) expect((await request(app).get('/api/student/' + studentAddress + '/certificates?' + q).expect(400)).body.error.code).toBe('INVALID_PAGINATION');
  });
  it('rejects wrong chain ID or contract without bytecode at startup', async () => {
    for (const overrides of [{ chainId: 11155111 }, { contractAddress: ZeroAddress }]) {
      const other = createWeb3({ ...config, ...overrides });
      try { await expect(other.initialize()).rejects.toThrow(); } finally { other.close(); }
    }
  });
});

describe('signed wallet API workflow on local chain', () => {
  async function token(signer) {
    const address = await signer.getAddress();
    const challenge = (await request(app).post('/api/auth/challenge').send({ address }).expect(200)).body;
    const signature = await signer.signMessage(challenge.message);
    return (await request(app).post('/api/auth/login').send({ nonce: challenge.nonce, signature }).expect(200)).body.token;
  }
  async function sendPrepared(signer, route, body) {
    const authorization = 'Bearer ' + await token(signer);
    const response = await request(app).post(route).set('Authorization', authorization).send(body).expect(200);
    return (await signer.sendTransaction(response.body.transaction)).wait();
  }
  it('registers, verifies, issues and revokes using transactions signed by the correct wallets', async () => {
    const target = await stranger.getAddress();
    await sendPrepared(stranger, '/api/institution/register', { name: 'New institution' });
    await sendPrepared(admin, '/api/institution/' + target + '/verify', {});
    await sendPrepared(stranger, '/api/certificate/issue', { studentAddress, studentName: 'Student', courseTitle: 'API workflow', expiryDays: 0 });
    const id = (await contract.certificateCount()).toString();
    expect((await request(app).get('/api/certificate/' + id).expect(200)).body.status).toBe('VALID');
    await sendPrepared(stranger, '/api/certificate/' + id + '/revoke', {});
    expect((await request(app).get('/api/certificate/' + id).expect(200)).body.status).toBe('REVOKED');
  });
});
