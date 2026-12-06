import { loadConfig } from './config.js';
import { createWeb3 } from './utils/web3.js';
import { createApp } from './app.js';
let web3;
try {
  const config = loadConfig();
  web3 = createWeb3(config);
  await web3.initialize();
  const app = createApp({ config, web3 });
  const server = app.listen(config.port, () => console.info('Certificate read API listening on port ' + config.port));
  server.on('error', () => { console.error('HTTP server could not start. Check PORT.'); app.locals.close(); web3.close(); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    server.close(() => { app.locals.close(); web3.close(); process.exit(0); });
    setTimeout(() => { app.locals.close(); web3.close(); process.exit(1); }, 5000).unref();
  });
} catch (error) {
  // Never print the original RPC error, URL, stack or credentials.
  const known = ['SEPOLIA_RPC_URL', 'CONTRACT_ADDRESS', 'CORS_ORIGIN', 'Invalid configuration:', 'RPC chain ID', 'CONTRACT_ADDRESS has no'];
  console.error(known.some(prefix => error.message.startsWith(prefix)) ? error.message : 'Blockchain initialization failed. Check RPC connectivity and configuration.');
  web3?.close();
  process.exitCode = 1;
}
