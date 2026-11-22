import { Router } from 'express';
export default function routes(service) {
  const router = Router();
  router.get('/', async (_req, res) => res.json(await service.health()));
  return router;
}
