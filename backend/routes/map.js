import { Router } from 'express';
import { getAllSpots, getSectorStats } from '../db.js';

const router = Router();

/**
 * GET /api/v1/map
 * Returns all sectors, spots and current state.
 */
router.get('/', (req, res) => {
  const spots = getAllSpots();
  const stats = getSectorStats();

  // Group spots by sector
  const sectors = {};
  for (const stat of stats) {
    sectors[stat.sectorId] = {
      sectorId: stat.sectorId,
      totalSpots: stat.totalCount,
      occupiedCount: stat.occupiedCount,
      freeCount: stat.freeCount,
      occupancyRate: stat.occupancyRate,
      spots: []
    };
  }

  for (const spot of spots) {
    if (sectors[spot.sectorId]) {
      sectors[spot.sectorId].spots.push({
        spotId: spot.spotId,
        currentState: spot.currentState,
        lastChangeTs: spot.lastChangeTs,
        lastEventId: spot.lastEventId
      });
    }
  }

  res.json({
    campus: 'Smart Parking Campus',
    totalSpots: 90,
    sectors: Object.values(sectors),
    ts: new Date().toISOString()
  });
});

export default router;
