import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AbiCoder, keccak256 } from 'ethers';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { ApiError } from './errors.js';
import { deploymentScope } from './deploymentScope.js';

const coder = AbiCoder.defaultAbiCoder();
const scryptAsync = promisify(scrypt);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const sessionLifetime = 60 * 60 * 1000;
const passwordParameters = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function normalizeEmail(value) {
  if (typeof value !== 'string') throw new ApiError(400, 'INVALID_EMAIL', 'A valid email address is required.');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !emailPattern.test(email)) throw new ApiError(400, 'INVALID_EMAIL', 'A valid email address is required.');
  return email;
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function makeUserId() {
  return `SV-${randomBytes(10).toString('hex').toUpperCase()}`;
}

function validatePassword(password, { registration = false } = {}) {
  if (typeof password !== 'string' || [...password].length > 128
    || (registration && [...password].length < 12)
    || (!registration && password.length === 0)) {
    throw new ApiError(400, 'INVALID_PASSWORD', registration
      ? 'Password must be between 12 and 128 characters.'
      : 'A password of at most 128 characters is required.');
  }
}

export function createEmailAccounts(config, web3) {
  const accountFile = config.accountDbPath || resolve('data/accounts.sqlite');
  const certificateFile = config.emailCertificateDbPath || accountFile;
  const openDatabase = file => {
    if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true });
    const database = new DatabaseSync(file);
    database.exec('PRAGMA busy_timeout = 5000;');
    return database;
  };
  const db = openDatabase(accountFile);
  const sameDatabase = accountFile === certificateFile
    || (accountFile !== ':memory:' && certificateFile !== ':memory:' && resolve(accountFile) === resolve(certificateFile));
  const certificateDb = sameDatabase ? db : openDatabase(certificateFile);
  const scope = deploymentScope(config);
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_accounts (
      user_id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS legacy_email_accounts (
      user_id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      archived_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS email_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES email_accounts(user_id),
      expires_at INTEGER NOT NULL
    );
  `);
  certificateDb.exec(`
    CREATE TABLE IF NOT EXISTS user_certificate_drafts (
      draft_id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_id_commitment TEXT NOT NULL,
      certificate_hash TEXT NOT NULL,
      student_name TEXT NOT NULL,
      course_title TEXT NOT NULL,
      issuer_address TEXT NOT NULL,
      expiry_days INTEGER NOT NULL,
      user_id_salt TEXT NOT NULL,
      content_salt TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_certificates (
      scope TEXT NOT NULL,
      certificate_id TEXT NOT NULL,
      draft_id TEXT NOT NULL,
      transaction_hash TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_id_commitment TEXT NOT NULL,
      certificate_hash TEXT NOT NULL,
      student_name TEXT NOT NULL,
      course_title TEXT NOT NULL,
      issuer_address TEXT NOT NULL,
      expiry_days INTEGER NOT NULL,
      user_id_salt TEXT NOT NULL,
      content_salt TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(scope,certificate_id),
      UNIQUE(scope,draft_id),
      UNIQUE(scope,transaction_hash)
    );
    CREATE INDEX IF NOT EXISTS user_certificates_by_user ON user_certificates(scope,user_id,CAST(certificate_id AS INTEGER));
    CREATE TABLE IF NOT EXISTS user_certificate_notification_reads (
      scope TEXT NOT NULL,
      user_id TEXT NOT NULL,
      certificate_id TEXT NOT NULL,
      read_at INTEGER NOT NULL,
      PRIMARY KEY(scope,user_id,certificate_id)
    );
  `);
  if (!db.prepare('PRAGMA table_info(email_accounts)').all().some(column => column.name === 'password_hash')) {
    db.exec('ALTER TABLE email_accounts ADD COLUMN password_hash TEXT');
  }
  function userRecord(email) {
    return db.prepare('SELECT user_id, email, password_hash FROM email_accounts WHERE email = ?').get(email);
  }

  function identity(user) {
    return { authType: 'email', userId: user.user_id, email: user.email, roles: ['USER'] };
  }

  async function hashPassword(password) {
    const salt = randomBytes(16);
    const derived = await scryptAsync(password, salt, 32, passwordParameters);
    return `scrypt$16384$8$1$${salt.toString('hex')}$${derived.toString('hex')}`;
  }

  async function passwordMatches(password, encodedHash) {
    const parts = typeof encodedHash === 'string' ? encodedHash.split('$') : [];
    if (parts.length !== 6 || parts[0] !== 'scrypt' || parts[1] !== '16384' || parts[2] !== '8'
      || parts[3] !== '1' || !/^[0-9a-f]{32}$/.test(parts[4]) || !/^[0-9a-f]{64}$/.test(parts[5])) {
      await scryptAsync(password, randomBytes(16), 32, passwordParameters);
      return false;
    }
    const expected = Buffer.from(parts[5], 'hex');
    const derived = await scryptAsync(password, Buffer.from(parts[4], 'hex'), 32, passwordParameters);
    return timingSafeEqual(expected, derived);
  }

  function createSession(user) {
    const token = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + sessionLifetime;
    db.prepare('DELETE FROM email_sessions WHERE expires_at <= ?').run(Date.now());
    db.prepare('INSERT INTO email_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token), user.user_id, expiresAt);
    return { token, expiresAt: new Date(expiresAt).toISOString(), user: identity(user) };
  }

  async function register(inputEmail, password) {
    const email = normalizeEmail(inputEmail);
    validatePassword(password, { registration: true });
    const previousAccount = userRecord(email);
    if (previousAccount?.password_hash) throw new ApiError(409, 'EMAIL_ALREADY_REGISTERED', 'This email is already registered. Choose email login instead.');
    const passwordHash = await hashPassword(password);
    let user;
    db.exec('BEGIN');
    try {
      if (previousAccount) {
        db.prepare('INSERT INTO legacy_email_accounts(user_id,email,archived_at) VALUES(?,?,?)')
          .run(previousAccount.user_id, email, Date.now());
        db.prepare('UPDATE email_accounts SET email = ? WHERE user_id = ? AND password_hash IS NULL')
          .run(`legacy+${previousAccount.user_id.toLowerCase()}@accounts.invalid`, previousAccount.user_id);
        db.prepare('DELETE FROM email_sessions WHERE user_id = ?').run(previousAccount.user_id);
      }
      for (let attempt = 0; attempt < 5; attempt++) {
        const userId = makeUserId();
        try {
          db.prepare('INSERT INTO email_accounts(user_id,email,password_hash,created_at) VALUES(?,?,?,?)')
            .run(userId, email, passwordHash, Date.now());
          user = { user_id: userId, email };
          break;
        } catch (error) {
          const message = String(error.message);
          if (message.includes('email_accounts.email')) {
            throw new ApiError(409, 'EMAIL_ALREADY_REGISTERED', 'This email is already registered. Choose email login instead.');
          }
          if (!message.includes('email_accounts.user_id')) throw error;
        }
      }
      if (!user) throw new ApiError(503, 'USER_ID_ALLOCATION_FAILED', 'Could not allocate a unique user ID.');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return createSession(user);
  }

  async function login(inputEmail, password) {
    const email = normalizeEmail(inputEmail);
    validatePassword(password);
    const user = userRecord(email);
    const valid = await passwordMatches(password, user?.password_hash);
    if (!user || !valid) {
      throw new ApiError(401, 'INVALID_EMAIL_LOGIN', 'Email or password is incorrect.');
    }
    return createSession(user);
  }

  function requireSession(req, _res, next) {
    try {
      const match = /^Bearer ([0-9a-f]{64})$/.exec(req.get('authorization') || '');
      const session = match && db.prepare(`SELECT a.user_id,a.email,s.expires_at,s.token_hash
        FROM email_sessions s JOIN email_accounts a USING(user_id) WHERE s.token_hash = ?`).get(hashToken(match[1]));
      if (!session || session.expires_at <= Date.now()) {
        if (session) db.prepare('DELETE FROM email_sessions WHERE token_hash = ?').run(session.token_hash);
        throw new ApiError(401, 'UNAUTHORIZED', 'Valid email login required.');
      }
      req.identity = identity(session);
      req.emailSessionHash = session.token_hash;
      next();
    } catch (error) {
      next(error);
    }
  }

  function logout(key) {
    if (key) db.prepare('DELETE FROM email_sessions WHERE token_hash = ?').run(key);
  }

  function account(userId) {
    if (typeof userId !== 'string') return null;
    return db.prepare('SELECT user_id,email FROM email_accounts WHERE user_id = ?').get(userId.toUpperCase()) || null;
  }

  function prepareCertificate({ userId, studentName, courseTitle, expiryDays, issuerAddress }) {
    const recipient = account(userId);
    if (!recipient) throw new ApiError(404, 'USER_NOT_FOUND', 'No verified email account was found for this user ID.');
    const userIdSalt = randomBytes(32);
    const contentSalt = randomBytes(32);
    const userIdCommitment = keccak256(coder.encode(['string', 'bytes32'], [recipient.user_id, userIdSalt]));
    const certificateHash = keccak256(coder.encode(
      ['string', 'string', 'string', 'address', 'uint256', 'bytes32'],
      [recipient.user_id, studentName, courseTitle, issuerAddress, expiryDays, contentSalt],
    ));
    const draftId = randomBytes(32).toString('hex');
    certificateDb.prepare('DELETE FROM user_certificate_drafts WHERE scope = ? AND created_at < ?').run(scope, Date.now() - 24 * 60 * 60 * 1000);
    certificateDb.prepare(`INSERT INTO user_certificate_drafts
      (draft_id,scope,user_id,user_id_commitment,certificate_hash,student_name,course_title,issuer_address,expiry_days,user_id_salt,content_salt,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      draftId, scope, recipient.user_id, userIdCommitment, certificateHash, studentName, courseTitle,
      issuerAddress.toLowerCase(), expiryDays, userIdSalt.toString('hex'), contentSalt.toString('hex'), Date.now(),
    );
    return { draftId, userId: recipient.user_id, userIdCommitment, certificateHash };
  }

  async function confirmCertificate({ draftId, transactionHash, issuerAddress }) {
    if (typeof draftId !== 'string' || !/^[0-9a-f]{64}$/.test(draftId)) throw new ApiError(400, 'INVALID_DRAFT', 'Invalid certificate draft.');
    if (typeof transactionHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(transactionHash)) throw new ApiError(400, 'INVALID_TRANSACTION_HASH', 'A valid transaction hash is required.');
    const draft = certificateDb.prepare('SELECT * FROM user_certificate_drafts WHERE scope = ? AND draft_id = ?').get(scope, draftId);
    if (!draft) {
      const confirmed = certificateDb.prepare('SELECT certificate_id,transaction_hash,issuer_address FROM user_certificates WHERE scope = ? AND draft_id = ?').get(scope, draftId);
      if (confirmed && confirmed.issuer_address === issuerAddress.toLowerCase() && confirmed.transaction_hash.toLowerCase() === transactionHash.toLowerCase()) {
        return { certificateId: confirmed.certificate_id };
      }
      throw new ApiError(404, 'CERTIFICATE_DRAFT_NOT_FOUND', 'Certificate draft not found.');
    }
    if (draft.issuer_address !== issuerAddress.toLowerCase()) throw new ApiError(404, 'CERTIFICATE_DRAFT_NOT_FOUND', 'Certificate draft not found.');
    if (Date.now() - draft.created_at > 24 * 60 * 60 * 1000) {
      certificateDb.prepare('DELETE FROM user_certificate_drafts WHERE scope = ? AND draft_id = ?').run(scope, draftId);
      throw new ApiError(410, 'CERTIFICATE_DRAFT_EXPIRED', 'Certificate draft has expired.');
    }

    const receipt = await web3.transactionReceipt(transactionHash);
    if (!receipt || receipt.status !== 1) throw new ApiError(400, 'TRANSACTION_NOT_CONFIRMED', 'A successful confirmed transaction is required.');
    const event = web3.userIdCertificateEvent(receipt).find(item =>
      item.issuer.toLowerCase() === issuerAddress.toLowerCase()
      && item.userIdCommitment.toLowerCase() === draft.user_id_commitment.toLowerCase()
      && item.certificateHash.toLowerCase() === draft.certificate_hash.toLowerCase());
    if (!event) throw new ApiError(400, 'CERTIFICATE_EVENT_MISMATCH', 'The transaction does not match this certificate draft.');
    const [chainCert] = await web3.certificate(event.id);
    if (!(await web3.isUserIdCertificate(event.id)) || chainCert.certificateHash.toLowerCase() !== draft.certificate_hash.toLowerCase()) {
      throw new ApiError(400, 'CERTIFICATE_EVENT_MISMATCH', 'The transaction is not an email-user certificate.');
    }

    certificateDb.exec('BEGIN');
    try {
      certificateDb.prepare(`INSERT OR IGNORE INTO user_certificates
        (scope,certificate_id,draft_id,transaction_hash,user_id,user_id_commitment,certificate_hash,student_name,course_title,issuer_address,expiry_days,user_id_salt,content_salt,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        scope, event.id, draftId, transactionHash.toLowerCase(), draft.user_id, draft.user_id_commitment, draft.certificate_hash, draft.student_name,
        draft.course_title, draft.issuer_address, draft.expiry_days, draft.user_id_salt, draft.content_salt, Date.now(),
      );
      certificateDb.prepare('DELETE FROM user_certificate_drafts WHERE scope = ? AND draft_id = ?').run(scope, draftId);
      certificateDb.exec('COMMIT');
    } catch (error) {
      certificateDb.exec('ROLLBACK');
      throw error;
    }
    return { certificateId: event.id };
  }

  function certificatesForUser(userId) {
    return certificateDb.prepare(`SELECT certificate_id,user_id,user_id_commitment,certificate_hash,student_name,course_title,
      issuer_address,expiry_days,user_id_salt,content_salt FROM user_certificates
      WHERE scope = ? AND user_id = ? ORDER BY CAST(certificate_id AS INTEGER) DESC`).all(scope, userId);
  }

  function certificatesForIssuer(issuerAddress) {
    return certificateDb.prepare(`SELECT certificate_id,user_id,user_id_commitment,certificate_hash,student_name,course_title,
      issuer_address,expiry_days,user_id_salt,content_salt FROM user_certificates
      WHERE scope = ? AND issuer_address = ? ORDER BY CAST(certificate_id AS INTEGER) DESC`)
      .all(scope, issuerAddress.toLowerCase());
  }

  function certificateRecipientUserId(certificateId, issuerAddress) {
    const row = certificateDb.prepare(`SELECT user_id FROM user_certificates
      WHERE scope = ? AND certificate_id = ? AND issuer_address = ?`)
      .get(scope, String(certificateId), issuerAddress.toLowerCase());
    return row?.user_id || null;
  }

  function notificationsForUser(userId, offset, limit) {
    const total = certificateDb.prepare('SELECT COUNT(*) AS count FROM user_certificates WHERE scope = ? AND user_id = ?').get(scope, userId).count;
    const unreadCount = certificateDb.prepare(`SELECT COUNT(*) AS count FROM user_certificates c
      LEFT JOIN user_certificate_notification_reads r
        ON r.scope = c.scope AND r.user_id = c.user_id AND r.certificate_id = c.certificate_id
      WHERE c.scope = ? AND c.user_id = ? AND r.read_at IS NULL`).get(scope, userId).count;
    const rows = certificateDb.prepare(`SELECT c.certificate_id,c.transaction_hash,c.issuer_address,c.created_at,r.read_at
      FROM user_certificates c
      LEFT JOIN user_certificate_notification_reads r
        ON r.scope = c.scope AND r.user_id = c.user_id AND r.certificate_id = c.certificate_id
      WHERE c.scope = ? AND c.user_id = ?
      ORDER BY CAST(c.certificate_id AS INTEGER) DESC LIMIT ? OFFSET ?`).all(scope, userId, limit, offset);
    return {
      notifications: rows.map(row => ({
        id: row.certificate_id,
        type: 'CERTIFICATE_ISSUED',
        transactionHash: row.transaction_hash,
        data: { certificateId: row.certificate_id, issuerAddress: row.issuer_address },
        isRead: row.read_at !== null,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      unreadCount,
      total,
      offset,
      limit,
      syncing: false,
    };
  }

  function markNotificationRead(userId, certificateId) {
    if (typeof certificateId !== 'string' || !/^[1-9]\d*$/.test(certificateId)) {
      throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
    }
    const result = certificateDb.prepare(`INSERT INTO user_certificate_notification_reads(scope,user_id,certificate_id,read_at)
      SELECT scope,user_id,certificate_id,? FROM user_certificates
      WHERE scope = ? AND user_id = ? AND certificate_id = ?
      ON CONFLICT(scope,user_id,certificate_id) DO UPDATE SET read_at = excluded.read_at`)
      .run(Date.now(), scope, userId, certificateId);
    if (result.changes === 0) throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
  }

  function markAllNotificationsRead(userId) {
    const ids = certificateDb.prepare('SELECT certificate_id FROM user_certificates WHERE scope = ? AND user_id = ?').all(scope, userId);
    const insert = certificateDb.prepare(`INSERT OR IGNORE INTO user_certificate_notification_reads(scope,user_id,certificate_id,read_at)
      VALUES(?,?,?,?)`);
    const now = Date.now();
    for (const row of ids) insert.run(scope, userId, row.certificate_id, now);
  }

  function close() {
    if (certificateDb !== db) certificateDb.close();
    db.close();
  }

  return {
    register, login, requireSession, logout, account,
    prepareCertificate, confirmCertificate, certificatesForUser, certificatesForIssuer, certificateRecipientUserId, notificationsForUser,
    markNotificationRead, markAllNotificationsRead, close,
  };
}
