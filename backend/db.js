import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DB_PATH = join(__dirname, '..', 'parking.db');

let db;

export function initDatabase() {
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS spots (
      spotId TEXT PRIMARY KEY,
      sectorId TEXT NOT NULL,
      currentState TEXT NOT NULL DEFAULT 'FREE',
      lastChangeTs TEXT,
      lastEventId TEXT
    );

    CREATE TABLE IF NOT EXISTS spot_events (
      eventId TEXT PRIMARY KEY,
      ts TEXT NOT NULL,
      sectorId TEXT NOT NULL,
      spotId TEXT NOT NULL,
      state TEXT NOT NULL,
      rawPayloadJson TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_spot_events_spot_ts
      ON spot_events(spotId, ts);

    CREATE INDEX IF NOT EXISTS idx_spot_events_sector_ts
      ON spot_events(sectorId, ts);

    CREATE TABLE IF NOT EXISTS sector_snapshots (
      ts TEXT NOT NULL,
      sectorId TEXT NOT NULL,
      occupiedCount INTEGER NOT NULL,
      freeCount INTEGER NOT NULL,
      occupancyRate REAL NOT NULL,
      PRIMARY KEY (ts, sectorId)
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      tsOpen TEXT NOT NULL,
      tsClose TEXT,
      type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'WARNING',
      sectorId TEXT NOT NULL,
      spotId TEXT NOT NULL,
      evidenceJson TEXT,
      status TEXT NOT NULL DEFAULT 'open'
    );

    CREATE INDEX IF NOT EXISTS idx_incidents_status
      ON incidents(status);

    CREATE TABLE IF NOT EXISTS recommendations_log (
      ts TEXT NOT NULL,
      fromSector TEXT NOT NULL,
      recommendedSector TEXT NOT NULL,
      reason TEXT,
      dataJson TEXT,
      PRIMARY KEY (ts, fromSector)
    );
  `);

  // Seed the 90 spots if not present
  const count = db.prepare('SELECT COUNT(*) as c FROM spots').get().c;
  if (count === 0) {
    const insert = db.prepare(
      'INSERT INTO spots (spotId, sectorId, currentState) VALUES (?, ?, ?)'
    );
    const seedAll = db.transaction(() => {
      for (const sector of ['A', 'B', 'C']) {
        for (let i = 1; i <= 30; i++) {
          const spotId = `${sector}-${String(i).padStart(2, '0')}`;
          insert.run(spotId, sector, 'FREE');
        }
      }
    });
    seedAll();
    console.log('✅ Database seeded with 90 spots');
  }

  console.log('✅ Database initialized');
  return db;
}

export function getDb() {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  return db;
}

// ─── Helpers ──────────────────────────────────────────────

export function getSpot(spotId) {
  return getDb().prepare('SELECT * FROM spots WHERE spotId = ?').get(spotId);
}

export function getAllSpots() {
  return getDb().prepare('SELECT * FROM spots ORDER BY spotId').all();
}

export function getSpotsBySector(sectorId) {
  return getDb().prepare('SELECT * FROM spots WHERE sectorId = ? ORDER BY spotId').all(sectorId);
}

export function getFreeSpotsBySector(sectorId, limit = 10) {
  return getDb().prepare(
    "SELECT * FROM spots WHERE sectorId = ? AND currentState = 'FREE' ORDER BY spotId LIMIT ?"
  ).all(sectorId, limit);
}

export function getSectorStats() {
  return getDb().prepare(`
    SELECT
      sectorId,
      COUNT(*) as totalCount,
      SUM(CASE WHEN currentState = 'OCCUPIED' THEN 1 ELSE 0 END) as occupiedCount,
      SUM(CASE WHEN currentState = 'FREE' THEN 1 ELSE 0 END) as freeCount,
      ROUND(CAST(SUM(CASE WHEN currentState = 'OCCUPIED' THEN 1 ELSE 0 END) AS REAL) / COUNT(*), 4) as occupancyRate
    FROM spots
    GROUP BY sectorId
    ORDER BY sectorId
  `).all();
}

export function getSectorStatsFor(sectorId) {
  return getDb().prepare(`
    SELECT
      sectorId,
      COUNT(*) as totalCount,
      SUM(CASE WHEN currentState = 'OCCUPIED' THEN 1 ELSE 0 END) as occupiedCount,
      SUM(CASE WHEN currentState = 'FREE' THEN 1 ELSE 0 END) as freeCount,
      ROUND(CAST(SUM(CASE WHEN currentState = 'OCCUPIED' THEN 1 ELSE 0 END) AS REAL) / COUNT(*), 4) as occupancyRate
    FROM spots
    WHERE sectorId = ?
    GROUP BY sectorId
  `).get(sectorId);
}

export function eventExists(eventId) {
  const row = getDb().prepare('SELECT 1 FROM spot_events WHERE eventId = ?').get(eventId);
  return !!row;
}

export function insertEvent(event) {
  getDb().prepare(`
    INSERT INTO spot_events (eventId, ts, sectorId, spotId, state, rawPayloadJson)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(event.eventId, event.ts, event.sectorId, event.spotId, event.state, event.rawPayloadJson);
}

export function updateSpotState(spotId, state, ts, eventId) {
  getDb().prepare(`
    UPDATE spots SET currentState = ?, lastChangeTs = ?, lastEventId = ? WHERE spotId = ?
  `).run(state, ts, eventId, spotId);
}

export function insertSectorSnapshot(ts, sectorId, occupiedCount, freeCount, occupancyRate) {
  getDb().prepare(`
    INSERT OR REPLACE INTO sector_snapshots (ts, sectorId, occupiedCount, freeCount, occupancyRate)
    VALUES (?, ?, ?, ?, ?)
  `).run(ts, sectorId, occupiedCount, freeCount, occupancyRate);
}

export function insertIncident(incident) {
  getDb().prepare(`
    INSERT INTO incidents (id, tsOpen, type, severity, sectorId, spotId, evidenceJson, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'open')
  `).run(incident.id, incident.tsOpen, incident.type, incident.severity, incident.sectorId, incident.spotId, incident.evidenceJson);
}

export function getOpenIncidentForSpot(spotId, type) {
  return getDb().prepare(
    "SELECT * FROM incidents WHERE spotId = ? AND type = ? AND status = 'open'"
  ).get(spotId, type);
}

export function closeIncident(id, tsClose) {
  getDb().prepare(
    "UPDATE incidents SET status = 'closed', tsClose = ? WHERE id = ?"
  ).run(tsClose, id);
}

export function closeAllOpenIncidents(tsClose) {
  const result = getDb().prepare(
    "UPDATE incidents SET status = 'closed', tsClose = ? WHERE status = 'open'"
  ).run(tsClose);
  return result.changes;
}

export function getIncidents(status) {
  if (status) {
    return getDb().prepare('SELECT * FROM incidents WHERE status = ? ORDER BY tsOpen DESC').all(status);
  }
  return getDb().prepare('SELECT * FROM incidents ORDER BY tsOpen DESC').all();
}

export function getRecentEventsForSpot(spotId, sinceTs) {
  return getDb().prepare(
    'SELECT * FROM spot_events WHERE spotId = ? AND ts >= ? ORDER BY ts DESC'
  ).all(spotId, sinceTs);
}

export function getTurnover(sectorId, from, to) {
  let query = `
    SELECT COUNT(*) as turnover
    FROM spot_events
    WHERE state = 'OCCUPIED'
  `;
  const params = [];

  if (sectorId) {
    query += ' AND sectorId = ?';
    params.push(sectorId);
  }
  if (from) {
    query += ' AND ts >= ?';
    params.push(from);
  }
  if (to) {
    query += ' AND ts <= ?';
    params.push(to);
  }

  return getDb().prepare(query).get(...params);
}

export function insertRecommendation(rec) {
  getDb().prepare(`
    INSERT OR REPLACE INTO recommendations_log (ts, fromSector, recommendedSector, reason, dataJson)
    VALUES (?, ?, ?, ?, ?)
  `).run(rec.ts, rec.fromSector, rec.recommendedSector, rec.reason, rec.dataJson);
}

export function getLatestRecommendation(fromSector) {
  return getDb().prepare(
    'SELECT * FROM recommendations_log WHERE fromSector = ? ORDER BY ts DESC LIMIT 1'
  ).get(fromSector);
}
