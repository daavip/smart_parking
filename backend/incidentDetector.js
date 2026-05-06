import { v4 as uuidv4 } from 'uuid';
import {
  getRecentEventsForSpot,
  getOpenIncidentForSpot,
  insertIncident,
  getDb
} from './db.js';

// ─── Configuration (in simulated time) ───────────────────
const STUCK_THRESHOLD_MS = 4 * 60 * 60 * 1000;  // 4 hours simulated
const FLAPPING_WINDOW_MS = 2 * 60 * 1000;         // 2 minutes simulated
const FLAPPING_MIN_TRANSITIONS = 5;

/**
 * Check a specific spot for incidents after a new event arrives.
 */
export function checkIncidents(spotId, sectorId, currentTs) {
  checkFlapping(spotId, sectorId, currentTs);
}

/**
 * Check for flapping: too many transitions in a short window.
 */
function checkFlapping(spotId, sectorId, currentTs) {
  const windowStart = new Date(new Date(currentTs).getTime() - FLAPPING_WINDOW_MS).toISOString();
  const recentEvents = getRecentEventsForSpot(spotId, windowStart);

  if (recentEvents.length >= FLAPPING_MIN_TRANSITIONS) {
    let transitions = 0;
    for (let i = 1; i < recentEvents.length; i++) {
      if (recentEvents[i].state !== recentEvents[i - 1].state) {
        transitions++;
      }
    }

    if (transitions >= FLAPPING_MIN_TRANSITIONS) {
      const existing = getOpenIncidentForSpot(spotId, 'FLAPPING');
      if (!existing) {
        insertIncident({
          id: uuidv4(),
          tsOpen: currentTs,
          type: 'FLAPPING',
          severity: 'WARNING',
          sectorId,
          spotId,
          evidenceJson: JSON.stringify({
            transitions,
            windowMs: FLAPPING_WINDOW_MS,
            eventCount: recentEvents.length
          })
        });
        console.log(`🚨 INCIDENT: FLAPPING detected on ${spotId} (${transitions} transitions)`);
      }
    }
  }
}

/**
 * Periodic scan for stuck sensors. Uses the latest event ts as "now"
 * so it works correctly with simulated time.
 */
export function runStuckScan() {
  const db = getDb();

  // Get the latest event timestamp to use as "now" in simulated time
  const latestEvent = db.prepare('SELECT ts FROM spot_events ORDER BY ts DESC LIMIT 1').get();
  if (!latestEvent) return; // No events yet

  const now = new Date(latestEvent.ts);
  const spots = db.prepare('SELECT * FROM spots WHERE lastChangeTs IS NOT NULL').all();

  for (const spot of spots) {
    const lastChange = new Date(spot.lastChangeTs);
    const elapsed = now.getTime() - lastChange.getTime();

    if (elapsed >= STUCK_THRESHOLD_MS) {
      const type = spot.currentState === 'OCCUPIED' ? 'STUCK_OCCUPIED' : 'STUCK_FREE';
      const existing = getOpenIncidentForSpot(spot.spotId, type);

      if (!existing) {
        insertIncident({
          id: uuidv4(),
          tsOpen: now.toISOString(),
          type,
          severity: type === 'STUCK_OCCUPIED' ? 'HIGH' : 'WARNING',
          sectorId: spot.sectorId,
          spotId: spot.spotId,
          evidenceJson: JSON.stringify({
            stuckState: spot.currentState,
            stuckSinceTs: spot.lastChangeTs,
            elapsedMs: elapsed
          })
        });
        console.log(`🚨 INCIDENT: ${type} detected on ${spot.spotId} (stuck for ${Math.round(elapsed / 60000)}min sim)`);
      }
    }
  }
}
