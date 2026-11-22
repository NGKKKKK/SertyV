import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../../contracts/', import.meta.url));
const extra = process.env.HARDHAT_TEST_PRELOAD ? ['--require', process.env.HARDHAT_TEST_PRELOAD] : [];
const result = spawnSync(process.execPath, [...extra, cwd + 'node_modules/hardhat/dist/src/cli.js', 'build'], { cwd, stdio: 'inherit', windowsHide: true });
if (result.error) console.error('Could not build test contract. Run npm ci in contracts first.');
process.exit(result.status ?? 1);
