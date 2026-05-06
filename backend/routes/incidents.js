import { Router } from 'express';
import { getIncidents, closeIncident, closeAllOpenIncidents } from '../db.js';

const router = Router();

/**
 * GET /api/v1/incidents?status=open
 * Returns incidents, optionally filtered by status.
 */
router.get('/', (req, res) => {
  const { status } = req.query;
  const incidents = getIncidents(status || null);

  res.json({
    count: incidents.length,
    status: status || 'all',
    incidents: incidents.map(inc => ({
      ...inc,
      evidenceJson: inc.evidenceJson ? JSON.parse(inc.evidenceJson) : null
    }))
  });
});

/**
 * PATCH /api/v1/incidents/:id/close
 * Close a single incident by ID.
 */
router.patch('/:id/close', (req, res) => {
  const { id } = req.params;
  const tsClose = new Date().toISOString();

  try {
    closeIncident(id, tsClose);
    res.json({ message: `Incident ${id} closed`, id, tsClose });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/v1/incidents/close-all
 * Close all open incidents at once.
 */
router.post('/close-all', (req, res) => {
  const tsClose = new Date().toISOString();

  try {
    const count = closeAllOpenIncidents(tsClose);
    res.json({ message: `${count} incidents closed`, closedCount: count, tsClose });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
