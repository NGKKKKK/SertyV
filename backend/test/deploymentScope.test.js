import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNotifications } from '../src/notifications.js';
import { createOrganizationProfiles } from '../src/organizationProfiles.js';
import { deploymentScope } from '../src/deploymentScope.js';

let directory;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'sertyv-deployment-scope-'));
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe('deployment-scoped records', () => {
  const baseConfig = {
    chainId: 31337,
    contractAddress: '0x0000000000000000000000000000000000000001',
  };
  const firstDeployment = '123e4567-e89b-42d3-a456-426614174000';
  const secondDeployment = '123e4567-e89b-42d3-a456-426614174001';

  it('uses a distinct scope for each deployment and preserves the legacy fallback', () => {
    expect(deploymentScope({ ...baseConfig, deploymentId: firstDeployment }))
      .not.toBe(deploymentScope({ ...baseConfig, deploymentId: secondDeployment }));
    expect(deploymentScope(baseConfig)).toBe('31337:0x0000000000000000000000000000000000000001');
  });

  it('does not expose organization profiles from another deployment', () => {
    const first = createOrganizationProfiles({
      ...baseConfig,
      deploymentId: firstDeployment,
      organizationDbPath: join(directory, firstDeployment, 'organizations.sqlite'),
    });
    first.save(baseConfig.contractAddress, 'Previous deployment', {
      contactEmail: 'old@example.test',
      organizationType: 'educational',
    });
    first.close();

    const next = createOrganizationProfiles({
      ...baseConfig,
      deploymentId: secondDeployment,
      organizationDbPath: join(directory, secondDeployment, 'organizations.sqlite'),
    });
    try {
      expect(next.get(baseConfig.contractAddress)).toBeNull();
      next.save(baseConfig.contractAddress, 'Current deployment', {
        contactEmail: 'new@example.test',
        organizationType: 'company',
      });
      expect(next.get(baseConfig.contractAddress)).toMatchObject({
        profileName: 'Current deployment',
        contactEmail: 'new@example.test',
      });
    } finally {
      next.close();
    }
  });

  it('keeps wallet notifications in the deployment-specific database', async () => {
    const wallet = '0x0000000000000000000000000000000000000002';
    const web3 = {
      notificationHead: async () => 0,
      notificationDeploymentBlock: async () => 0,
      notificationBlock: async () => ({ hash: `0x${'a'.repeat(64)}` }),
      notificationEvents: async () => [],
      admin: async () => baseConfig.contractAddress,
    };
    const firstConfig = {
      ...baseConfig,
      deploymentId: firstDeployment,
      notificationStartBlock: 0,
      notificationDbPath: join(directory, firstDeployment, 'notifications.sqlite'),
    };
    const nextConfig = {
      ...baseConfig,
      deploymentId: secondDeployment,
      notificationStartBlock: 0,
      notificationDbPath: join(directory, secondDeployment, 'notifications.sqlite'),
    };
    const first = createNotifications(web3, firstConfig);
    const next = createNotifications(web3, nextConfig);
    try {
      await first.list(wallet, 0, 10);
      const database = new DatabaseSync(firstConfig.notificationDbPath);
      database.prepare(`INSERT INTO notifications
        (scope,id,recipient,type,block_number,log_index,transaction_hash,payload,is_read)
        VALUES(?,?,?,?,?,?,?,?,0)`).run(
        deploymentScope(firstConfig),
        'event-1',
        wallet,
        'CERTIFICATE_ISSUED',
        0,
        0,
        `0x${'b'.repeat(64)}`,
        JSON.stringify({ certificateId: '1' }),
      );
      database.close();

      expect((await next.list(wallet, 0, 10)).total).toBe(0);
      expect((await first.list(wallet, 0, 10)).total).toBe(1);
    } finally {
      first.close();
      next.close();
    }
  });
});
