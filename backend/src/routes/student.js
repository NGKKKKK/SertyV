import { Router } from 'express';
import { address, pagination } from '../utils/validate.js';
export default function routes(service) {
  const router = Router();
  router.get('/:address/certificates', async (req, res) => {
    const addr = address(req.params.address);
    const { offset, limit } = pagination(req.query);
    res.json(await service.student(addr, offset, limit));
  });
  return router;
}
