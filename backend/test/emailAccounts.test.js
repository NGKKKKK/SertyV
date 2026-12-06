import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmailAccounts } from '../src/emailAccounts.js';

let directory;
let accounts;
let databasePath;
const legacyUserId = 'SV-AAAAAAAAAAAAAAAAAAAA';
const legacyEmail = 'legacy@example.test';
const certificateScope = '31337:0x0000000000000000000000000000000000000001';

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'sertyv-email-accounts-'));
  databasePath = join(directory, 'accounts.sqlite');
  const legacyDb = new DatabaseSync(databasePath);
  legacyDb.exec(`CREATE TABLE email_accounts (
    user_id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  )`);
  legacyDb.prepare('INSERT INTO email_accounts(user_id,email,created_at) VALUES(?,?,?)')
    .run(legacyUserId, legacyEmail, Date.now());
  legacyDb.close();

  accounts = createEmailAccounts({
    accountDbPath: databasePath,
    chainId: 31337,
    contractAddress: '0x0000000000000000000000000000000000000001',
  }, {});

  const db = new DatabaseSync(databasePath);
  db.prepare(`INSERT INTO user_certificates
    (scope,certificate_id,draft_id,transaction_hash,user_id,user_id_commitment,certificate_hash,student_name,course_title,issuer_address,expiry_days,user_id_salt,content_salt,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    certificateScope,
    '7',
    'a'.repeat(64),
    '0x' + 'b'.repeat(64),
    legacyUserId,
    '0x' + 'c'.repeat(64),
    '0x' + 'd'.repeat(64),
    'Legacy Student',
    'Legacy Course',
    '0x0000000000000000000000000000000000000001',
    0,
    'e'.repeat(64),
    'f'.repeat(64),
    Date.now(),
  );
  db.close();
});

afterAll(async () => {
  accounts?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe('legacy email account password migration', () => {
  it('keeps accounts but isolates certificate metadata across deployments', () => {
    const nextDeployment = createEmailAccounts({
      accountDbPath: databasePath,
      emailCertificateDbPath: join(directory, 'deployments', 'next', 'email-certificates.sqlite'),
      chainId: 31337,
      contractAddress: '0x0000000000000000000000000000000000000001',
      deploymentId: '123e4567-e89b-42d3-a456-426614174001',
    });
    try {
      expect(nextDeployment.account(legacyUserId)).not.toBeNull();
      expect(nextDeployment.certificatesForUser(legacyUserId)).toEqual([]);
    } finally {
      nextDeployment.close();
    }
  });

  it('registers a legacy email directly and keeps old certificate records isolated', async () => {
    const db = new DatabaseSync(databasePath);
    expect(db.prepare('PRAGMA table_info(email_accounts)').all().some(column => column.name === 'password_hash')).toBe(true);
    db.close();

    await expect(accounts.register(legacyEmail, 'short')).rejects.toThrow('12 and 128 characters');
    const registration = await accounts.register(legacyEmail, 'correct horse battery staple');
    expect(registration.user.userId).not.toBe(legacyUserId);
    expect((await accounts.login(legacyEmail, 'correct horse battery staple')).user.userId).toBe(registration.user.userId);
    expect(accounts.notificationsForUser(registration.user.userId, 0, 10).total).toBe(0);
    expect(accounts.certificatesForUser(legacyUserId)).toHaveLength(1);

    const verifyDb = new DatabaseSync(databasePath);
    expect(verifyDb.prepare('SELECT email FROM legacy_email_accounts WHERE user_id = ?').get(legacyUserId).email).toBe(legacyEmail);
    const storedPasswordHash = verifyDb.prepare('SELECT password_hash FROM email_accounts WHERE user_id = ?').get(registration.user.userId).password_hash;
    expect(storedPasswordHash).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(storedPasswordHash).not.toContain('correct horse battery staple');
    verifyDb.close();
  });
});
