import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getAddress } from 'ethers';
import { ApiError } from './errors.js';
import { deploymentScope } from './deploymentScope.js';

export function createNotifications(web3, config, emailAccounts) {
  let db, syncing;
  const scope = deploymentScope(config);
  function database() {
    if (db) return db;
    const file = config.notificationDbPath || resolve('data/notifications.sqlite');
    if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true });
    db = new DatabaseSync(file);
    db.exec(`CREATE TABLE IF NOT EXISTS notifications (
      scope TEXT NOT NULL, id TEXT NOT NULL, recipient TEXT NOT NULL, type TEXT NOT NULL,
      block_number INTEGER NOT NULL, log_index INTEGER NOT NULL, transaction_hash TEXT NOT NULL,
      payload TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(scope, recipient, id));
      CREATE INDEX IF NOT EXISTS notifications_recipient ON notifications(scope, recipient, block_number DESC, log_index DESC);
      CREATE TABLE IF NOT EXISTS notification_cursor (scope TEXT PRIMARY KEY, block_number INTEGER NOT NULL, block_hash TEXT NOT NULL);`);
    return db;
  }
  async function sync() {
    if (syncing) return syncing;
    syncing = (async () => {
      const store = database();
      let cursor = store.prepare('SELECT block_number, block_hash FROM notification_cursor WHERE scope = ?').get(scope);
      const head = await web3.notificationHead();
      if (cursor) {
        const block = cursor.block_number <= head ? await web3.notificationBlock(cursor.block_number) : null;
        if (!block || block.hash !== cursor.block_hash) {
          store.prepare('DELETE FROM notifications WHERE scope = ?').run(scope);
          store.prepare('DELETE FROM notification_cursor WHERE scope = ?').run(scope);
          cursor = null;
        }
      }
      let from = cursor ? cursor.block_number + 1 : (config.notificationStartBlock ?? await web3.notificationDeploymentBlock(head));
      const admin = getAddress(await web3.admin()).toLowerCase();
      for (let i = 0; i < 10 && from <= head; i++) {
        const to = Math.min(from + 1999, head);
        const [events, block] = await Promise.all([web3.notificationEvents(from, to), web3.notificationBlock(to)]);
        if (!block) throw new ApiError(503, 'RPC_UNAVAILABLE', 'Blockchain RPC is unavailable. Try again later.');
        const insert = store.prepare('INSERT OR IGNORE INTO notifications(scope,id,recipient,type,block_number,log_index,transaction_hash,payload) VALUES (?,?,?,?,?,?,?,?)');
        store.exec('BEGIN');
        try {
          for (const e of events) {
            const eventId = e.blockHash.toLowerCase() + ':' + e.logIndex;
            const add = (recipient, type, payload) => insert.run(scope, eventId + ':' + type, getAddress(recipient).toLowerCase(), type, e.blockNumber, e.logIndex, e.transactionHash, JSON.stringify(payload));
            if (e.name === 'InstitutionRegistered') {
              const [institutionAddress, name] = e.args;
              add(institutionAddress, 'INSTITUTION_REGISTERED', { institutionAddress, name });
              add(admin, 'INSTITUTION_VERIFICATION_REQUESTED', { institutionAddress, name });
            } else if (e.name === 'InstitutionVerified') {
              add(e.args[0], 'INSTITUTION_VERIFIED', { institutionAddress: e.args[0] });
            } else if (e.name === 'InstitutionVerificationRevoked') {
              add(admin, 'INSTITUTION_VERIFICATION_REVOKED', { institutionAddress: e.args[0] });
            } else if (e.name === 'CertificateIssued') {
              const [certificateId, studentAddress, issuerAddress] = e.args;
              add(studentAddress, 'CERTIFICATE_ISSUED', { certificateId, studentAddress, issuerAddress });
              add(issuerAddress, 'CERTIFICATE_ISSUED_BY_YOU', {
                certificateId,
                issuerAddress,
                recipientType: 'wallet',
                studentAddress,
              });
            } else if (e.name === 'CertificateIssuedToUserId') {
              const [certificateId, , issuerAddress] = e.args;
              add(issuerAddress, 'CERTIFICATE_ISSUED_BY_YOU', {
                certificateId,
                issuerAddress,
                recipientType: 'email',
                userId: emailAccounts?.certificateRecipientUserId(certificateId, issuerAddress) || null,
              });
            }
          }
          store.prepare('INSERT INTO notification_cursor(scope,block_number,block_hash) VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET block_number=excluded.block_number, block_hash=excluded.block_hash').run(scope, to, block.hash);
          store.exec('COMMIT');
        } catch (error) { store.exec('ROLLBACK'); throw error; }
        from = to + 1;
      }
      return { syncing: from <= head, indexedThroughBlock: Math.min(from - 1, head), latestBlock: head };
    })();
    try { return await syncing; } finally { syncing = null; }
  }
  async function list(wallet, offset, limit) {
    const progress = await sync(), store = database(), recipient = wallet.toLowerCase();
    const unreadCount = Number(store.prepare('SELECT count(*) AS n FROM notifications WHERE scope=? AND recipient=? AND is_read=0').get(scope, recipient).n);
    const total = Number(store.prepare('SELECT count(*) AS n FROM notifications WHERE scope=? AND recipient=?').get(scope, recipient).n);
    const rows = store.prepare('SELECT id,type,block_number,transaction_hash,payload,is_read FROM notifications WHERE scope=? AND recipient=? ORDER BY block_number DESC, log_index DESC, id DESC LIMIT ? OFFSET ?').all(scope, recipient, limit, offset);
    const issuerNameRequests = new Map();
    const institutionNameRequests = new Map();
    const notifications = await Promise.all(rows.map(async row => {
      const data = JSON.parse(row.payload);
      if (row.type === 'CERTIFICATE_ISSUED' && data.issuerAddress && !data.issuerName) {
        const key = data.issuerAddress.toLowerCase();
        if (!issuerNameRequests.has(key)) {
          issuerNameRequests.set(key, web3.institution(data.issuerAddress).then(institution => (
            institution.dateRegistered === 0n ? null : institution.name || null
          )));
        }
        data.issuerName = await issuerNameRequests.get(key);
        if (data.issuerName) {
          store.prepare('UPDATE notifications SET payload=? WHERE scope=? AND recipient=? AND id=?')
            .run(JSON.stringify(data), scope, recipient, row.id);
        }
      }
      if (row.type === 'INSTITUTION_VERIFICATION_REVOKED' && data.institutionAddress && !data.institutionName) {
        const key = data.institutionAddress.toLowerCase();
        if (!institutionNameRequests.has(key)) {
          institutionNameRequests.set(key, web3.institution(data.institutionAddress).then(institution => (
            institution.dateRegistered === 0n ? null : institution.name || null
          )));
        }
        data.institutionName = await institutionNameRequests.get(key);
        if (data.institutionName) {
          store.prepare('UPDATE notifications SET payload=? WHERE scope=? AND recipient=? AND id=?')
            .run(JSON.stringify(data), scope, recipient, row.id);
        }
      }
      if (row.type === 'CERTIFICATE_ISSUED_BY_YOU' && data.recipientType === 'email' && !data.userId) {
        data.userId = emailAccounts?.certificateRecipientUserId(data.certificateId, data.issuerAddress) || null;
      }
      return { id: row.id, type: row.type, blockNumber: row.block_number, transactionHash: row.transaction_hash, data, isRead: Boolean(row.is_read) };
    }));
    return {
      notifications,
      unreadCount,
      total,
      offset,
      limit,
      ...progress,
    };
  }
  async function issuedBy(wallet, offset, limit, recipientFilter) {
    const progress = await sync(), store = database(), issuer = wallet.toLowerCase();
    const select = `SELECT id,block_number,transaction_hash,payload FROM notifications
      WHERE scope=? AND recipient=? AND type='CERTIFICATE_ISSUED_BY_YOU'
      ORDER BY block_number DESC, log_index DESC, id DESC`;
    const allRows = recipientFilter ? store.prepare(select).all(scope, issuer) : null;
    const filteredRows = allRows?.filter(row => {
      const data = JSON.parse(row.payload);
      if (data.recipientType === 'email' && !data.userId) {
        data.userId = emailAccounts?.certificateRecipientUserId(data.certificateId, wallet) || null;
      }
      return recipientFilter.type === 'wallet'
        ? data.recipientType === 'wallet' && data.studentAddress?.toLowerCase() === recipientFilter.value.toLowerCase()
        : data.recipientType === 'email' && data.userId === recipientFilter.value;
    });
    const total = recipientFilter
      ? filteredRows.length
      : Number(store.prepare(`SELECT count(*) AS n FROM notifications
        WHERE scope=? AND recipient=? AND type='CERTIFICATE_ISSUED_BY_YOU'`).get(scope, issuer).n);
    const rows = recipientFilter
      ? filteredRows.slice(offset, offset + limit)
      : store.prepare(`${select} LIMIT ? OFFSET ?`).all(scope, issuer, limit, offset);
    return {
      issuances: rows.map(row => ({
        id: row.id,
        blockNumber: row.block_number,
        transactionHash: row.transaction_hash,
        data: (() => {
          const data = JSON.parse(row.payload);
          if (data.recipientType === 'email' && !data.userId) {
            data.userId = emailAccounts?.certificateRecipientUserId(data.certificateId, wallet) || null;
          }
          return data;
        })(),
      })),
      total,
      offset,
      limit,
      ...progress,
    };
  }
  async function institutionHistory() {
    const progress = await sync();
    const rows = database().prepare(`SELECT type,payload FROM notifications
      WHERE scope = ? AND type IN ('INSTITUTION_REGISTERED','INSTITUTION_VERIFIED')
      ORDER BY block_number,log_index`).all(scope);
    const registrations = new Map();
    const verifiedAddresses = new Set();
    for (const row of rows) {
      const payload = JSON.parse(row.payload);
      if (row.type === 'INSTITUTION_REGISTERED') {
        registrations.set(payload.institutionAddress.toLowerCase(), {
          address: payload.institutionAddress,
          name: payload.name,
        });
      } else {
        verifiedAddresses.add(payload.institutionAddress.toLowerCase());
      }
    }
    return { registrations: [...registrations.values()], verifiedAddresses: [...verifiedAddresses], ...progress };
  }
  function markRead(wallet, id) {
    if (typeof id !== 'string' || id.length > 160) throw new ApiError(400, 'INVALID_NOTIFICATION_ID', 'Invalid notification ID.');
    const result = database().prepare('UPDATE notifications SET is_read=1 WHERE scope=? AND recipient=? AND id=?').run(scope, wallet.toLowerCase(), id);
    if (!result.changes) throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
  }
  function markAllRead(wallet) { database().prepare('UPDATE notifications SET is_read=1 WHERE scope=? AND recipient=? AND is_read=0').run(scope, wallet.toLowerCase()); }
  function close() {
    if (db) {
      db.close();
      db = null;
    }
  }
  return { list, issuedBy, institutionHistory, markRead, markAllRead, close };
}
