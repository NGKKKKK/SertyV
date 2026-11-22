import { Router } from 'express';
import { certificateId, hash } from '../utils/validate.js';
export default function routes(service) {
  const router = Router();
  router.get('/:id', async (req, res) => res.json(await service.certificate(certificateId(req.params.id))));
  router.post('/verify', async (req, res) => {
    const id = certificateId(req.body?.certificateId);
    const suppliedHash = req.body?.certificateHash === undefined ? undefined : hash(req.body.certificateHash);
    const cert = await service.certificate(id);
    res.json({ ...cert, certificateId: cert.id, ...(suppliedHash === undefined ? {} : { hashMatches: cert.certificateHash.toLowerCase() === suppliedHash.toLowerCase() }) });
  });
  return router;
}
