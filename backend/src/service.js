import { ApiError } from './errors.js';
import * as format from './utils/format.js';
export function createService(web3) {
  async function certificate(id) {
    const [cert, valid] = await web3.certificate(id);
    const issuer = await web3.institution(cert.issuerAddress);
    return format.certificate(cert, valid, issuer.dateRegistered === 0n ? null : issuer.name);
  }
  return {
    async institution(address) {
      const inst = await web3.institution(address);
      if (inst.dateRegistered === 0n) throw new ApiError(404, 'INSTITUTION_NOT_FOUND', 'Institution not found.');
      return format.institution(address, inst);
    },
    certificate,
    async student(address, offset, limit) {
      const ids = [...await web3.studentIds(address)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      const selected = ids.slice(offset, offset + limit);
      const certificates = new Array(selected.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(10, selected.length) }, async () => {
        while (next < selected.length) { const i = next++; certificates[i] = await certificate(selected[i]); }
      }));
      return { address, total: ids.length, offset, limit, certificates };
    },
    health: () => web3.health()
  };
}
