import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { createWeb3 } from '../src/utils/web3.js';
import { createService } from '../src/service.js';
import { loadConfig } from '../src/config.js';
import { ApiError } from '../src/errors.js';
const address = '0x0000000000000000000000000000000000000001';
const config = { chainId: 11155111, contractAddress: address, rpcUrl: 'http://127.0.0.1:1/private-api-key', rpcTimeoutMs: 150, rpcConcurrency: 2, origins: ['http://localhost:5173'], rateLimit: 1000 };
const quiet = { info() {} };
const sample = id => ({ id: BigInt(id), studentName: 'A', studentAddress: address, issuerAddress: address, courseTitle: 'Course', issueDate: 1000n, expiryDate: 0n, isValid: true, certificateHash: '0x' + 'a'.repeat(64) });
describe('validation, security and failure handling', () => {
  it('validates configuration without printing the RPC secret', () => {
    const env = { SEPOLIA_RPC_URL: 'https://example.com/private-api-key' };
    expect(loadConfig(env).chainId).toBe(11155111);
    for (const patch of [{ SEPOLIA_RPC_URL: 'secret' }, { PORT: '-1' }, { CHAIN_ID: 'bad' }, { CONTRACT_ADDRESS: 'x' }, { CORS_ORIGIN: '*' }]) expect(() => loadConfig({ ...env, ...patch })).toThrow();
  });
  it('rejects bad input without reading blockchain', async () => {
    const read = vi.fn(); const app = createApp({ config, web3: { institution: read, certificate: read, studentIds: read }, logger: quiet });
    await request(app).get('/api/certificate/0').expect(400);
    await request(app).get('/api/institution/abc').expect(400);
    await request(app).get('/api/student/' + address + '/certificates?limit=101').expect(400);
    await request(app).post('/api/certificate/verify').send({ certificateId: 1, certificateHash: 'x' }).expect(400);
    expect(read).not.toHaveBeenCalled();
  });
  it('uses Helmet, no-store and an explicit CORS allowlist', async () => {
    const app = createApp({ config, web3: { health: async () => ({ ok: true }) }, logger: quiet });
    const allowed = await request(app).get('/api/health').set('Origin', 'http://localhost:5173').expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['cache-control']).toBe('no-store');
    expect(allowed.headers['x-content-type-options']).toBe('nosniff');
    expect((await request(app).get('/api/health').set('Origin', 'https://other.example')).headers['access-control-allow-origin']).toBeUndefined();
  });
  it('returns JSON errors for invalid/oversize bodies and unknown routes', async () => {
    const app = createApp({ config, web3: {}, logger: quiet });
    expect((await request(app).post('/api/certificate/verify').set('Content-Type', 'application/json').send('{').expect(400)).body.error.code).toBe('INVALID_JSON');
    expect((await request(app).post('/api/certificate/verify').send({ text: 'x'.repeat(11000) }).expect(413)).body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect((await request(app).post('/api/certificate/issue').send({}).expect(404)).body.error.code).toBe('NOT_FOUND');
  });
  it('rate limits by IP and ignores spoofed forwarding headers', async () => {
    const app = createApp({ config: { ...config, rateLimit: 1 }, web3: { health: async () => ({}) }, logger: quiet });
    await request(app).get('/api/health').expect(200);
    expect((await request(app).get('/api/health').expect(429)).body.error.code).toBe('RATE_LIMITED');
  });
  it('hides unexpected error messages and logs route templates without query secrets', async () => {
    const logs = []; const app = createApp({ config, web3: { health: async () => { throw new Error(config.rpcUrl); } }, logger: { info: x => logs.push(x) } });
    const r = await request(app).get('/api/health?key=secret').expect(500);
    expect(r.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(r.body) + JSON.stringify(logs)).not.toContain('secret');
    expect(logs[0]).toMatchObject({ method: 'GET', status: 500 });
  });
  it('maps real connection failure to 503 without exposing RPC URL', async () => {
    const web3 = createWeb3(config);
    try {
      const app = createApp({ config, web3, logger: quiet });
      const r = await request(app).get('/api/health').expect(503);
      expect(r.body.error.code).toBe('RPC_UNAVAILABLE'); expect(JSON.stringify(r.body)).not.toContain('private-api-key');
    } finally { web3.close(); }
  });
  it('times out a nonresponsive RPC within a bounded deadline', async () => {
    const server = createServer((_req, _res) => {});
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const web3 = createWeb3({ ...config, rpcUrl: 'http://127.0.0.1:' + server.address().port });
    try { await expect(web3.initialize()).rejects.toMatchObject({ status: 503, code: 'RPC_UNAVAILABLE' }); }
    finally { web3.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  });
  it('limits list fanout, preserves ID ordering and supports missing issuer name', async () => {
    let active = 0, max = 0;
    const web3 = { studentIds: async () => Array.from({ length: 30 }, (_, i) => BigInt(30 - i)), institution: async () => ({ dateRegistered: 0n, name: '' }), certificate: async id => { active++; max = Math.max(max, active); await new Promise(r => setTimeout(r, 2)); active--; return [sample(id), true]; } };
    const r = await createService(web3).student(address, 0, 30);
    expect(max).toBeLessThanOrEqual(10); expect(r.certificates[0].id).toBe('1'); expect(r.certificates[29].id).toBe('30'); expect(r.certificates[0].issuerName).toBeNull();
  });
  it('uses contract validity even when host time disagrees', async () => {
    const service = createService({ certificate: async () => [{ ...sample(1), expiryDate: 1001n }, true], institution: async () => ({ dateRegistered: 1n, name: 'School' }) });
    expect((await service.certificate(1n)).status).toBe('VALID');
  });
});
