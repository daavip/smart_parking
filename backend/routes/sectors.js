import { Router } from 'express';
import { getSectorStats, getSpotsBySector, getFreeSpotsBySector } from '../db.js';

const router = Router();

/**
 * GET /api/v1/sectors
 * Returns occupancy stats for all sectors.
 */
router.get('/', (req, res) => {
  const stats = getSectorStats();
  const result = stats.map(s => ({
    sectorId: s.sectorId,
    totalSpots: s.totalCount,
    occupiedCount: s.occupiedCount,
    freeCount: s.freeCount,
    occupancyRate: s.occupancyRate,
    lastUpdateTs: new Date().toISOString()
  }));
  res.json(result);
});

/**
 * GET /api/v1/sectors/:sectorId/spots
 * Returns all spots in a sector.
 */
router.get('/:sectorId/spots', (req, res) => {
  const { sectorId } = req.params;
  const validSectors = ['A', 'B', 'C'];

  if (!validSectors.includes(sectorId.toUpperCase())) {
    return res.status(404).json({ error: `Sector '${sectorId}' not found` });
  }

  const spots = getSpotsBySector(sectorId.toUpperCase());
  res.json({
    sectorId: sectorId.toUpperCase(),
    totalSpots: spots.length,
    spots
  });
});

/**
 * GET /api/v1/sectors/:sectorId/free-spots?limit=10
 * Returns free spots in a sector.
 */
router.get('/:sectorId/free-spots', (req, res) => {
  const { sectorId } = req.params;
  const limit = parseInt(req.query.limit) || 10;
  const validSectors = ['A', 'B', 'C'];

  if (!validSectors.includes(sectorId.toUpperCase())) {
    return res.status(404).json({ error: `Sector '${sectorId}' not found` });
  }

  const freeSpots = getFreeSpotsBySector(sectorId.toUpperCase(), limit);
  res.json({
    sectorId: sectorId.toUpperCase(),
    freeCount: freeSpots.length,
    limit,
    spots: freeSpots
  });
});

export default router;
