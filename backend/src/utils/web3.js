import { Contract, FetchRequest, JsonRpcProvider } from 'ethers';
import { readFileSync } from 'node:fs';
import { ApiError, missingCertificate, rpcUnavailable } from '../errors.js';
const abi = JSON.parse(readFileSync(new URL('../abi/CertificateIssuer.json', import.meta.url), 'utf8'));
export function createWeb3(config) {
  const request = new FetchRequest(config.rpcUrl);
  request.timeout = config.rpcTimeoutMs;
  const provider = new JsonRpcProvider(request, undefined, { batchMaxCount: 1, cacheTimeout: -1 });
  const contract = new Contract(config.contractAddress, abi, provider);
  let active = 0;
  const queue = [];
  async function acquire() {
    if (active < config.rpcConcurrency) { active++; return; }
    if (queue.length >= 200) throw rpcUnavailable();
    await new Promise((resolve, reject) => {
      const entry = { resolve, timer: setTimeout(() => { const i = queue.indexOf(entry); if (i >= 0) queue.splice(i, 1); reject(rpcUnavailable()); }, config.rpcTimeoutMs) };
      queue.push(entry);
    });
  }
  function release() {
    const next = queue.shift();
    if (next) { clearTimeout(next.timer); next.resolve(); } else active--;
  }
  async function call(fn) {
    await acquire();
    let timer;
    // Release capacity only once the real operation settles, even after a deadline.
    const operation = Promise.resolve().then(fn);
    operation.then(release, release);
    try {
      return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(rpcUnavailable()), config.rpcTimeoutMs); })]);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error.code === 'CALL_EXCEPTION' && (error.revert?.name === 'CertificateNotFound' || (() => { try { return contract.interface.parseError(error.data)?.name === 'CertificateNotFound'; } catch { return false; } })())) throw missingCertificate();
      if (['NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT', 'UNKNOWN_ERROR', 'BAD_DATA', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND'].includes(error.code)) throw rpcUnavailable();
      throw error;
    } finally { clearTimeout(timer); }
  }
  return {
    async initialize() {
      const network = await call(() => provider.getNetwork());
      if (network.chainId !== BigInt(config.chainId)) throw new Error('RPC chain ID does not match CHAIN_ID.');
      if (await call(() => provider.getCode(config.contractAddress)) === '0x') throw new Error('CONTRACT_ADDRESS has no deployed code on this network.');
    },
    admin: () => call(() => contract.admin()),
    encodeTransaction: (method, args) => contract.interface.encodeFunctionData(method, args),
    institution: (address) => call(() => contract.institutions(address)),
    certificate: (id) => call(() => contract.verifyCertificate(id)),
    studentIds: (address) => call(() => contract.getStudentCertificates(address)),
    async health() {
      const [network, count, latestBlock] = await Promise.all([call(() => provider.getNetwork()), call(() => contract.certificateCount()), call(() => provider.getBlockNumber())]);
      if (network.chainId !== BigInt(config.chainId)) throw rpcUnavailable();
      return { chainId: Number(network.chainId), contractAddress: config.contractAddress, certificateCount: count.toString(), latestBlock };
    },
    close() { provider.destroy(); }
  };
}
