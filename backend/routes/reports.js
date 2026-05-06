import { Router } from 'express';
import { getTurnover } from '../db.js';

const router = Router();

/**
 * GET /api/v1/reports/turnover?sectorId=A&from=...&to=...
 * Returns turnover (number of FREE→OCCUPIED transitions) for a period.
 */
router.get('/turnover', (req, res) => {
  const { sectorId, from, to } = req.query;

  const result = getTurnover(sectorId || null, from || null, to || null);

  res.json({
    sectorId: sectorId || 'all',
    from: from || 'beginning',
    to: to || 'now',
    turnover: result.turnover,
    description: 'Number of vehicles that occupied a spot (FREE→OCCUPIED transitions)'
  });
});

export default router;
