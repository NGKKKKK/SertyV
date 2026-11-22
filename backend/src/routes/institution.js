import { Router } from 'express';
import { address } from '../utils/validate.js';
export default function routes(service) {
  const router = Router();
  router.get('/:address', async (req, res) => res.json(await service.institution(address(req.params.address))));
  return router;
}
