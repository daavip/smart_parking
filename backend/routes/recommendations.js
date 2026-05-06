import { Router } from 'express';
import { getRecommendationForSector } from '../recommendationEngine.js';
import { getLatestRecommendation } from '../db.js';

const router = Router();

/**
 * GET /api/v1/recommendation?fromSector=A
 * Returns a recommendation for an alternative sector.
 */
router.get('/', (req, res) => {
  const { fromSector } = req.query;

  if (!fromSector) {
    return res.status(400).json({ error: 'Query parameter "fromSector" is required' });
  }

  const validSectors = ['A', 'B', 'C'];
  const sector = fromSector.toUpperCase();

  if (!validSectors.includes(sector)) {
    return res.status(404).json({ error: `Sector '${fromSector}' not found` });
  }

  // Get fresh recommendation
  const recommendation = getRecommendationForSector(sector);

  if (!recommendation) {
    return res.status(404).json({ error: 'Could not generate recommendation' });
  }

  // Also include the last logged recommendation if available
  const lastLogged = getLatestRecommendation(sector);

  res.json({
    current: recommendation,
    lastLogged: lastLogged || null
  });
});

export default router;
