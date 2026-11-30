import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { Wallet, Interface } from 'ethers';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
const abi = JSON.parse(readFileSync(new URL('../src/abi/CertificateIssuer.json', import.meta.url)));
const iface = new Interface(abi), admin = Wallet.createRandom(), school = Wallet.createRandom(), other = Wallet.createRandom(), student = Wallet.createRandom();
const config = { chainId: 31337, contractAddress: Wallet.createRandom().address, origins: ['http://localhost:5173'], rateLimit: 10000 };
let verified = true;
const web3 = { admin: async () => admin.address, institution: async a => a === school.address ? { dateRegistered: 1n, isVerified: verified } : { dateRegistered: 0n, isVerified: false }, certificate: async () => [{ issuerAddress: school.address, isValid: true }, true], encodeTransaction: (name, args) => iface.encodeFunctionData(name, args) };
const app = createApp({ config, web3, logger: { info() {} } });
async function login(wallet) { const c = (await request(app).post('/api/auth/challenge').send({address: wallet.address}).expect(200)).body; return (await request(app).post('/api/auth/login').send({nonce: c.nonce, signature: await wallet.signMessage(c.message)}).expect(200)).body.token; }
describe('wallet sessions and prepared transactions', () => {
  it('rejects forged signatures and replayed challenges', async () => {
    const c = (await request(app).post('/api/auth/challenge').send({address: school.address})).body;
    const sig = await other.signMessage(c.message);
    await request(app).post('/api/auth/login').send({nonce:c.nonce, signature:sig}).expect(401);
    await request(app).post('/api/auth/login').send({nonce:c.nonce, signature:await school.signMessage(c.message)}).expect(401);
  });
  it('requires login, enforces current roles and logout', async () => {
    await request(app).post('/api/certificate/issue').send({}).expect(401);
    const token = await login(school), bearer = 'Bearer ' + token;
    expect((await request(app).get('/api/auth/me').set('Authorization', bearer).expect(200)).body.roles).toContain('VERIFIED_INSTITUTION');
    verified = false;
    await request(app).post('/api/certificate/issue').set('Authorization',bearer).send({}).expect(403);
    verified = true;
    await request(app).post('/api/auth/logout').set('Authorization',bearer).expect(204);
    await request(app).get('/api/auth/me').set('Authorization',bearer).expect(401);
  });
  it('prepares each method only for authorized wallets', async () => {
    const a = 'Bearer '+await login(admin), s = 'Bearer '+await login(school), o = 'Bearer '+await login(other);
    const reg = await request(app).post('/api/institution/register').set('Authorization',o).send({name:'School'}).expect(200);
    expect(iface.parseTransaction({data:reg.body.transaction.data}).name).toBe('registerInstitution');
    await request(app).post('/api/institution/'+school.address+'/verify').set('Authorization',o).expect(403);
    verified = false;
    const v = await request(app).post('/api/institution/'+school.address+'/verify').set('Authorization',a).expect(200);
    expect(iface.parseTransaction({data:v.body.transaction.data}).name).toBe('verifyInstitution'); verified = true;
    const issue = await request(app).post('/api/certificate/issue').set('Authorization',s).send({studentAddress:student.address,studentName:'A',courseTitle:'AI',expiryDays:0}).expect(200);
    expect(iface.parseTransaction({data:issue.body.transaction.data}).name).toBe('issueCertificate');
    await request(app).post('/api/certificate/1/revoke').set('Authorization',o).expect(403);
    for (const token of [a,s]) { const r = await request(app).post('/api/certificate/1/revoke').set('Authorization',token).expect(200); expect(iface.parseTransaction({data:r.body.transaction.data}).name).toBe('revokeCertificate'); }
  });
});
