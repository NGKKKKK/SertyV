import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AbiCoder, ContractFactory, JsonRpcProvider, ZeroAddress, keccak256 } from 'ethers';
import { createApp } from '../src/app.js';
import { createWeb3 } from '../src/utils/web3.js';
const contractsDir = fileURLToPath(new URL('../../contracts/', import.meta.url));
const logger = { info() {} };
let child, provider, web3, app, config, admin, school, student, stranger, contract, studentAddress, schoolAddress, firstHash, notificationDir;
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
  notificationDir = await mkdtemp(join(tmpdir(), 'sertyv-notifications-'));
  config.notificationDbPath = join(notificationDir, 'notifications.sqlite');
  config.accountDbPath = join(notificationDir, 'accounts.sqlite');
  config.emailCertificateDbPath = join(notificationDir, 'email-certificates.sqlite');
  config.organizationDbPath = join(notificationDir, 'organizations.sqlite');
  web3 = createWeb3(config); await web3.initialize();
  app = createApp({ config, web3, logger });
});
afterAll(async () => { app?.locals.close(); web3?.close(); provider?.destroy(); if (child && child.exitCode === null) { const done = new Promise(resolve => child.once('exit', resolve)); child.kill(); await done; } });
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
  it('lists only the authenticated wallet user certificates with pagination', async () => {
    await request(app).get('/api/account/wallet-certificates').expect(401);
    const studentToken = 'Bearer ' + await token(student);
    const mine = (await request(app).get('/api/account/wallet-certificates?limit=2')
      .set('Authorization', studentToken).expect(200)).body;
    expect(mine).toMatchObject({ address: studentAddress, total: 4, offset: 0, limit: 2 });
    expect(mine.certificates.map(certificate => certificate.id)).toEqual(['1', '2']);

    const strangerToken = 'Bearer ' + await token(stranger);
    const strangerList = (await request(app).get('/api/account/wallet-certificates')
      .set('Authorization', strangerToken).expect(200)).body;
    expect(strangerList).toMatchObject({ address: await stranger.getAddress(), total: 0, certificates: [] });
  });
  it('lists wallet certificates issued by the authenticated organization', async () => {
    await request(app).get('/api/account/issued-certificates').expect(401);
    const schoolToken = 'Bearer ' + await token(school);
    const issued = (await request(app).get('/api/account/issued-certificates?limit=2')
      .set('Authorization', schoolToken).expect(200)).body;
    expect(issued).toMatchObject({ total: 4, offset: 0, limit: 2, syncing: false });
    expect(issued.certificates.map(certificate => certificate.id)).toEqual(['4', '3']);
    expect(issued.certificates[0]).toMatchObject({
      studentName: 'Nguyen Van A',
      studentAddress,
      courseTitle: 'Expired',
      status: 'EXPIRED',
    });
    const filteredByWallet = (await request(app)
      .get(`/api/account/issued-certificates?recipient=${encodeURIComponent(studentAddress)}`)
      .set('Authorization', schoolToken).expect(200)).body;
    expect(filteredByWallet.total).toBe(4);
    expect(filteredByWallet.certificates.every(certificate => certificate.studentAddress === studentAddress)).toBe(true);
    expect((await request(app).get('/api/account/issued-certificates?recipient=not-an-id')
      .set('Authorization', schoolToken).expect(400)).body.error.code).toBe('INVALID_RECIPIENT');

    const studentToken = 'Bearer ' + await token(student);
    await request(app).get('/api/account/issued-certificates').set('Authorization', studentToken).expect(403);
  });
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

  it('stores organization contact details privately and exposes them only to admins', async () => {
    const schoolToken = 'Bearer ' + await token(school);
    const studentToken = 'Bearer ' + await token(student);
    const adminToken = 'Bearer ' + await token(admin);
    await request(app).post('/api/institution/profile').send({ contactEmail: 'contact@example.test', organizationType: 'educational' }).expect(401);
    await request(app).post('/api/institution/profile').set('Authorization', studentToken)
      .send({ contactEmail: 'contact@example.test', organizationType: 'educational' }).expect(403);
    await request(app).post('/api/institution/profile').set('Authorization', schoolToken)
      .send({ contactEmail: 'not-an-email', organizationType: 'educational' }).expect(400);
    await request(app).post('/api/institution/profile').set('Authorization', schoolToken)
      .send({ contactEmail: 'contact@example.test', organizationType: 'unknown' }).expect(400);
    await request(app).post('/api/institution/profile').set('Authorization', schoolToken)
      .send({ contactEmail: 'Contact@Example.test', organizationType: 'educational' }).expect(204);

    const adminList = (await request(app).get('/api/admin/institutions').set('Authorization', adminToken).expect(200)).body;
    expect(adminList.verified.find(item => item.address === schoolAddress)).toMatchObject({
      name: 'SertyV University',
      contactEmail: 'contact@example.test',
      organizationType: 'educational',
    });
    const publicInstitution = (await request(app).get('/api/institution/' + schoolAddress).expect(200)).body;
    expect(publicInstitution).not.toHaveProperty('contactEmail');
    expect(publicInstitution).not.toHaveProperty('organizationType');
  });
});


describe('notification API on local chain', () => {
  async function login(signer) {
    const address = await signer.getAddress();
    const c = (await request(app).post('/api/auth/challenge').send({ address }).expect(200)).body;
    return 'Bearer ' + (await request(app).post('/api/auth/login').send({ nonce: c.nonce, signature: await signer.signMessage(c.message) }).expect(200)).body.token;
  }
  it('delivers registration, approval and issuance to the correct authenticated wallets and persists read status', async () => {
    await request(app).get('/api/notifications').expect(401);
    const a = await login(admin), schoolToken = await login(school), studentToken = await login(student), otherToken = await login(stranger);
    await request(app).get('/api/admin/institutions').expect(401);
    await request(app).get('/api/admin/institutions').set('Authorization', studentToken).expect(403);
    const adminList = (await request(app).get('/api/notifications').set('Authorization', a).expect(200)).body;
    expect(adminList.notifications.some(n => n.type === 'INSTITUTION_VERIFICATION_REQUESTED' && n.data.institutionAddress === schoolAddress)).toBe(true);

    const pendingSigner = await provider.getSigner(4);
    const pendingAddress = await pendingSigner.getAddress();
    await (await contract.connect(pendingSigner).registerInstitution('Pending University')).wait();
    const orgs = (await request(app).get('/api/admin/institutions').set('Authorization', a).expect(200)).body;
    expect(orgs.pending.some(org => org.address === pendingAddress && org.name === 'Pending University')).toBe(true);
    expect(orgs.verified.some(org => org.address === schoolAddress && org.name === 'SertyV University')).toBe(true);

    const verify = (await request(app).post(`/api/institution/${pendingAddress}/verify`).set('Authorization', a).send({}).expect(200)).body;
    await (await admin.sendTransaction(verify.transaction)).wait();
    expect((await request(app).get('/api/admin/institutions').set('Authorization', a).expect(200)).body.pending)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ address: pendingAddress })]));

    const revoke = (await request(app).post(`/api/institution/${pendingAddress}/revoke-verification`).set('Authorization', a).send({}).expect(200)).body;
    await (await admin.sendTransaction(revoke.transaction)).wait();
    const afterRevoke = (await request(app).get('/api/admin/institutions').set('Authorization', a).expect(200)).body;
    expect(afterRevoke.verified).not.toEqual(expect.arrayContaining([expect.objectContaining({ address: pendingAddress })]));
    expect(afterRevoke.pending).not.toEqual(expect.arrayContaining([expect.objectContaining({ address: pendingAddress })]));
    const adminNotificationsAfterRevoke = (await request(app).get('/api/notifications').set('Authorization', a).expect(200)).body.notifications;
    expect(adminNotificationsAfterRevoke.filter(notification => (
      notification.type === 'INSTITUTION_VERIFICATION_REVOKED'
      && notification.data.institutionAddress === pendingAddress
      && notification.data.institutionName === 'Pending University'
    ))).toHaveLength(1);

    const schoolList = (await request(app).get('/api/notifications').set('Authorization', schoolToken).expect(200)).body;
    expect(schoolList.notifications.map(n => n.type)).toEqual(expect.arrayContaining(['INSTITUTION_REGISTERED', 'INSTITUTION_VERIFIED']));
    const issuedBySchool = schoolList.notifications.filter(n => n.type === 'CERTIFICATE_ISSUED_BY_YOU');
    expect(issuedBySchool).toHaveLength(4);
    expect(issuedBySchool[0].data).toMatchObject({ certificateId: '4', recipientType: 'wallet', studentAddress });
    const studentList = (await request(app).get('/api/notifications').set('Authorization', studentToken).expect(200)).body;
    expect(studentList.notifications.filter(n => n.type === 'CERTIFICATE_ISSUED')).toHaveLength(5);
    const schoolCertificateNotification = studentList.notifications.find(notification => (
      notification.type === 'CERTIFICATE_ISSUED'
      && notification.data.issuerAddress.toLowerCase() === schoolAddress.toLowerCase()
    ));
    expect(schoolCertificateNotification.data.issuerName).toBe('SertyV University');
    const id = studentList.notifications[0].id;
    await request(app).post('/api/notifications/' + encodeURIComponent(id) + '/read').set('Authorization', otherToken).expect(404);
    await request(app).post('/api/notifications/' + encodeURIComponent(id) + '/read').set('Authorization', studentToken).expect(204);
    const after = (await request(app).get('/api/notifications?limit=1').set('Authorization', studentToken).expect(200)).body;
    expect(after.unreadCount).toBe(4); expect(after.notifications[0].isRead).toBe(true);
    const restartedApp = createApp({config, web3, logger});
    const c = (await request(restartedApp).post('/api/auth/challenge').send({ address: studentAddress })).body;
    const t = (await request(restartedApp).post('/api/auth/login').send({ nonce: c.nonce, signature: await student.signMessage(c.message) })).body.token;
    expect((await request(restartedApp).get('/api/notifications').set('Authorization','Bearer '+t).expect(200)).body.unreadCount).toBe(4);
    restartedApp.locals.close();
    await request(app).post('/api/notifications/read-all').set('Authorization', studentToken).expect(204);
    expect((await request(app).get('/api/notifications').set('Authorization', studentToken).expect(200)).body.unreadCount).toBe(0);
    await (await contract.connect(school).issueCertificate(studentAddress, 'Student', 'New notification', 0)).wait();
    const fresh = (await request(app).get('/api/notifications').set('Authorization', studentToken).expect(200)).body;
    expect(fresh.unreadCount).toBe(1);
    expect(fresh.notifications[0].type).toBe('CERTIFICATE_ISSUED');
  });
});

describe('demo email accounts and private user-ID certificates', () => {
  it('registers without mailbox verification, issues by user ID, and keeps recipient details off-chain', async () => {
    const email = 'learner@example.test';
    const password = 'correct horse battery staple';
    const registered = (await request(app).post('/api/auth/email/register').send({ email, password }).expect(200)).body;
    expect(registered.user).toMatchObject({ authType: 'email', email, roles: ['USER'] });
    expect(registered.user.userId).toMatch(/^SV-[0-9A-F]{20}$/);
    const emailToken = `Bearer ${registered.token}`;

    await request(app).get('/api/auth/email/me').set('Authorization', emailToken).expect(200);
    await request(app).get('/api/notifications').set('Authorization', emailToken).expect(401);
    await request(app).post('/api/institution/register').set('Authorization', emailToken).send({ name: 'Must not write' }).expect(401);
    await request(app).post('/api/certificate/issue-by-user-id').set('Authorization', emailToken)
      .send({ userId: registered.user.userId, studentName: 'Private Student', courseTitle: 'Private Course', expiryDays: 0 }).expect(401);

    const walletAddress = await school.getAddress();
    const challenge = (await request(app).post('/api/auth/challenge').send({ address: walletAddress }).expect(200)).body;
    const issuerToken = 'Bearer ' + (await request(app).post('/api/auth/login')
      .send({ nonce: challenge.nonce, signature: await school.signMessage(challenge.message) }).expect(200)).body.token;
    const prepared = (await request(app).post('/api/certificate/issue-by-user-id').set('Authorization', issuerToken)
      .send({ userId: registered.user.userId, studentName: 'Private Student', courseTitle: 'Private Course', expiryDays: 30 }).expect(200)).body;
    expect(prepared.transaction.data.toLowerCase()).not.toContain(Buffer.from(registered.user.userId).toString('hex').toLowerCase());
    expect(prepared.transaction.data.toLowerCase()).not.toContain(Buffer.from('Private Student').toString('hex').toLowerCase());
    expect(prepared.transaction.data.toLowerCase()).not.toContain(Buffer.from('Private Course').toString('hex').toLowerCase());
    const transaction = await school.sendTransaction(prepared.transaction);
    await transaction.wait();
    const confirmation = (await request(app).post('/api/certificate/issue-by-user-id/confirm').set('Authorization', issuerToken)
      .send({ draftId: prepared.draftId, transactionHash: transaction.hash }).expect(200)).body;
    expect((await request(app).post('/api/certificate/issue-by-user-id/confirm').set('Authorization', issuerToken)
      .send({ draftId: prepared.draftId, transactionHash: transaction.hash }).expect(200)).body.certificateId).toBe(confirmation.certificateId);

    const chainCertificate = (await contract.verifyCertificate(confirmation.certificateId))[0];
    expect(await contract.isUserIdCertificate(confirmation.certificateId)).toBe(true);
    expect(chainCertificate.studentName).toBe('');
    expect(chainCertificate.courseTitle).toBe('');
    expect(chainCertificate.studentAddress).toBe(ZeroAddress);
    expect((await request(app).get('/api/certificate/' + confirmation.certificateId).expect(404)).body.error.code).toBe('CERTIFICATE_NOT_FOUND');

    const mine = (await request(app).get('/api/account/certificates').set('Authorization', emailToken).expect(200)).body;
    expect(mine).toMatchObject({ userId: registered.user.userId, total: 1 });
    expect(mine.certificates[0]).toMatchObject({
      id: confirmation.certificateId,
      studentId: registered.user.userId,
      studentName: 'Private Student',
      studentAddress: null,
      courseTitle: 'Private Course',
      status: 'VALID',
    });
    const salts = mine.certificates[0].verificationSalts;
    const coder = AbiCoder.defaultAbiCoder();
    expect(await contract.getUserIdCommitment(confirmation.certificateId)).toBe(
      keccak256(coder.encode(['string', 'bytes32'], [registered.user.userId, '0x' + salts.userId])),
    );
    expect(chainCertificate.certificateHash).toBe(
      keccak256(coder.encode(
        ['string', 'string', 'string', 'address', 'uint256', 'bytes32'],
        [registered.user.userId, 'Private Student', 'Private Course', walletAddress, 30, '0x' + salts.content],
      )),
    );

    const notifications = (await request(app).get('/api/account/notifications').set('Authorization', emailToken).expect(200)).body;
    expect(notifications).toMatchObject({ total: 1, unreadCount: 1, syncing: false });
    const issuerNotifications = (await request(app).get('/api/notifications').set('Authorization', issuerToken).expect(200)).body.notifications;
    expect(issuerNotifications.some(notification => (
      notification.type === 'CERTIFICATE_ISSUED_BY_YOU'
      && notification.data.certificateId === confirmation.certificateId
      && notification.data.userId === registered.user.userId
    ))).toBe(true);
    const issuedToUserId = (await request(app).get('/api/account/issued-certificates')
      .set('Authorization', issuerToken).expect(200)).body.certificates.find(item => item.id === confirmation.certificateId);
    expect(issuedToUserId).toMatchObject({
      studentId: registered.user.userId,
      studentName: 'Private Student',
      studentAddress: null,
      courseTitle: 'Private Course',
    });
    const filteredByUserId = (await request(app)
      .get(`/api/account/issued-certificates?recipient=${encodeURIComponent(registered.user.userId)}`)
      .set('Authorization', issuerToken).expect(200)).body;
    expect(filteredByUserId).toMatchObject({ total: 1 });
    expect(filteredByUserId.certificates[0]).toMatchObject({ id: confirmation.certificateId, studentId: registered.user.userId });
    expect(notifications.notifications[0]).toMatchObject({
      type: 'CERTIFICATE_ISSUED',
      data: { certificateId: confirmation.certificateId },
      isRead: false,
    });
    await request(app).post(`/api/account/notifications/${confirmation.certificateId}/read`).set('Authorization', emailToken).expect(204);
    expect((await request(app).get('/api/account/notifications').set('Authorization', emailToken).expect(200)).body.unreadCount).toBe(0);

    await request(app).post('/api/auth/email/login').send({ email, password: 'wrong password' }).expect(401);
    const loggedIn = (await request(app).post('/api/auth/email/login').send({ email, password }).expect(200)).body;
    expect(loggedIn.user.userId).toBe(registered.user.userId);
  });

  it('accepts a fake but syntactically valid email without SMTP configuration', async () => {
    const email = 'demo@not-a-real-inbox.example.test';
    const registered = (await request(app).post('/api/auth/email/register')
      .send({ email, password: 'correct horse battery staple' }).expect(200)).body;
    expect(registered.user.email).toBe(email);
  });

  it('re-registers a legacy account with the same email and preserves its old ID data', async () => {
    const email = 'legacy@example.test';
    const legacyUserId = 'SV-AAAAAAAAAAAAAAAAAAAA';
    const legacyDb = new DatabaseSync(config.accountDbPath);
    legacyDb.prepare('INSERT INTO email_accounts(user_id,email,created_at) VALUES(?,?,?)')
      .run(legacyUserId, email, Date.now());
    legacyDb.close();

    const metadataDb = new DatabaseSync(config.emailCertificateDbPath);
    metadataDb.prepare(`INSERT INTO user_certificates
      (scope,certificate_id,draft_id,transaction_hash,user_id,user_id_commitment,certificate_hash,student_name,course_title,issuer_address,expiry_days,user_id_salt,content_salt,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `${config.chainId}:${config.contractAddress.toLowerCase()}`,
      '900000',
      'a'.repeat(64),
      '0x' + 'b'.repeat(64),
      legacyUserId,
      '0x' + 'c'.repeat(64),
      '0x' + 'd'.repeat(64),
      'Legacy Student',
      'Legacy Course',
      await school.getAddress(),
      0,
      'e'.repeat(64),
      'f'.repeat(64),
      Date.now(),
    );
    metadataDb.close();

    const registered = (await request(app).post('/api/auth/email/register')
      .send({ email, password: 'correct horse battery staple' }).expect(200)).body;
    expect(registered.user.userId).not.toBe(legacyUserId);
    expect((await request(app).get('/api/account/notifications').set('Authorization', `Bearer ${registered.token}`).expect(200)).body.total).toBe(0);

    const verifyDb = new DatabaseSync(config.accountDbPath);
    expect(verifyDb.prepare('SELECT email FROM legacy_email_accounts WHERE user_id = ?').get(legacyUserId).email).toBe(email);
    expect(verifyDb.prepare('SELECT email FROM email_accounts WHERE user_id = ?').get(legacyUserId).email)
      .toBe(`legacy+${legacyUserId.toLowerCase()}@accounts.invalid`);
    verifyDb.close();
    const verifyMetadataDb = new DatabaseSync(config.emailCertificateDbPath);
    expect(verifyMetadataDb.prepare('SELECT student_name FROM user_certificates WHERE user_id = ?').get(legacyUserId).student_name)
      .toBe('Legacy Student');
    verifyMetadataDb.close();
  });
});
