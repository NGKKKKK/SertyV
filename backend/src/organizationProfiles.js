import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getAddress } from 'ethers';
import { ApiError } from './errors.js';
import { deploymentScope } from './deploymentScope.js';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const organizationTypes = new Set(['educational', 'training_center', 'company', 'public_organization', 'other']);

export function createOrganizationProfiles(config) {
  const file = config.organizationDbPath || ':memory:';
  if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  const scope = deploymentScope(config);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS organization_profiles (
      scope TEXT NOT NULL,
      wallet_address TEXT NOT NULL,
      name TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      organization_type TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(scope, wallet_address)
    );
  `);

  function validate(input) {
    const contactEmail = typeof input?.contactEmail === 'string' ? input.contactEmail.trim().toLowerCase() : '';
    if (contactEmail.length > 254 || !emailPattern.test(contactEmail)) {
      throw new ApiError(400, 'INVALID_EMAIL', 'A valid organization contact email is required.');
    }
    if (typeof input?.organizationType !== 'string' || !organizationTypes.has(input.organizationType)) {
      throw new ApiError(400, 'INVALID_ORGANIZATION_TYPE', 'A supported organization type is required.');
    }
    return { contactEmail, organizationType: input.organizationType };
  }

  function save(walletAddress, name, input) {
    const address = getAddress(walletAddress).toLowerCase();
    const organizationName = typeof name === 'string' ? name.trim() : '';
    if (!organizationName || Buffer.byteLength(organizationName, 'utf8') > 256) {
      throw new ApiError(409, 'INVALID_ONCHAIN_ORGANIZATION_NAME', 'The registered organization name is invalid.');
    }
    const { contactEmail, organizationType } = validate(input);
    db.prepare(`INSERT INTO organization_profiles
      (scope,wallet_address,name,contact_email,organization_type,updated_at)
      VALUES(?,?,?,?,?,?)
      ON CONFLICT(scope,wallet_address) DO UPDATE SET
        name=excluded.name,
        contact_email=excluded.contact_email,
        organization_type=excluded.organization_type,
        updated_at=excluded.updated_at`)
      .run(scope, address, organizationName, contactEmail, organizationType, Date.now());
  }

  function get(walletAddress) {
    const row = db.prepare(`SELECT name,contact_email,organization_type,updated_at
      FROM organization_profiles WHERE scope = ? AND wallet_address = ?`)
      .get(scope, getAddress(walletAddress).toLowerCase());
    if (!row) return null;
    return {
      profileName: row.name,
      contactEmail: row.contact_email,
      organizationType: row.organization_type,
      profileUpdatedAt: row.updated_at,
    };
  }

  function close() {
    db.close();
  }

  return { save, get, close };
}
