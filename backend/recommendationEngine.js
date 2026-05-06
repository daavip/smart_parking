import { getSectorStats, insertRecommendation, getLatestRecommendation } from './db.js';

/**
 * Evaluate and generate a recommendation when a sector reaches >= 90% occupancy.
 * @param {string} fullSectorId - The sector that is getting full
 * @param {string} ts - Current timestamp
 * @param {object} fullSectorStats - Stats of the full sector
 * @param {object} mqttClient - MQTT client to optionally publish recommendation
 */
export function evaluateRecommendation(fullSectorId, ts, fullSectorStats, mqttClient) {
  const allStats = getSectorStats();

  // Find the sector with the most free spots (excluding the full one)
  let bestCandidate = null;
  let bestFreeCount = -1;

  for (const stats of allStats) {
    if (stats.sectorId === fullSectorId) continue;
    if (stats.freeCount > bestFreeCount) {
      bestFreeCount = stats.freeCount;
      bestCandidate = stats;
    }
  }

  if (!bestCandidate || bestCandidate.freeCount === 0) {
    // No available sectors — all are full
    console.log(`⚠️  All sectors are full, no recommendation possible`);
    return null;
  }

  const occupancyPct = Math.round(fullSectorStats.occupancyRate * 100);
  const reason = `Sector ${fullSectorId} at ${occupancyPct}% occupancy; Sector ${bestCandidate.sectorId} has ${bestCandidate.freeCount} free spots`;

  const recommendation = {
    fromSector: fullSectorId,
    recommendedSector: bestCandidate.sectorId,
    reason,
    ts
  };

  // Don't spam — only log if different from the last recommendation or enough time passed
  const lastRec = getLatestRecommendation(fullSectorId);
  const shouldLog = !lastRec
    || lastRec.recommendedSector !== recommendation.recommendedSector
    || (new Date(ts).getTime() - new Date(lastRec.ts).getTime()) > 60000; // 1 min gap

  if (shouldLog) {
    insertRecommendation({
      ts,
      fromSector: fullSectorId,
      recommendedSector: bestCandidate.sectorId,
      reason,
      dataJson: JSON.stringify({
        fullSectorOccupancy: fullSectorStats.occupancyRate,
        candidateFreeCount: bestCandidate.freeCount,
        allStats
      })
    });

    console.log(`💡 RECOMMENDATION: ${reason}`);

    // Optionally publish via MQTT
    if (mqttClient && mqttClient.connected) {
      mqttClient.publish(
        'campus/parking/recommendations',
        JSON.stringify(recommendation),
        { qos: 0 }
      );
    }
  }

  return recommendation;
}

/**
 * Get recommendation for a specific sector (called by HTTP API).
 */
export function getRecommendationForSector(fromSectorId) {
  const stats = getSectorStats();
  const fromStats = stats.find(s => s.sectorId === fromSectorId);

  if (!fromStats) return null;

  // Always calculate fresh recommendation
  let bestCandidate = null;
  let bestFreeCount = -1;

  for (const s of stats) {
    if (s.sectorId === fromSectorId) continue;
    if (s.freeCount > bestFreeCount) {
      bestFreeCount = s.freeCount;
      bestCandidate = s;
    }
  }

  if (!bestCandidate || bestCandidate.freeCount === 0) {
    return {
      fromSector: fromSectorId,
      recommendedSector: null,
      reason: 'All sectors are full, no recommendation available',
      ts: new Date().toISOString()
    };
  }

  const occupancyPct = Math.round(fromStats.occupancyRate * 100);
  return {
    fromSector: fromSectorId,
    recommendedSector: bestCandidate.sectorId,
    reason: `Sector ${fromSectorId} at ${occupancyPct}% occupancy; Sector ${bestCandidate.sectorId} has ${bestCandidate.freeCount} free spots`,
    ts: new Date().toISOString()
  };
}
