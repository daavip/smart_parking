import mqtt from 'mqtt';
import { v4 as uuidv4 } from 'uuid';
import express from 'express';

// ─── Configuration ───────────────────────────────────────
const MQTT_BROKER = process.env.MQTT_BROKER || 'mqtt://localhost:1883';
const FAULT_PORT = process.env.FAULT_PORT || 3001;
const TIME_SCALE = 60; // 1 real second = 60 simulated seconds (1 min)
const TICK_INTERVAL_MS = 1000; // tick every 1 real second

const SECTORS = ['A', 'B', 'C'];
const SPOTS_PER_SECTOR = 30;

// ─── State ───────────────────────────────────────────────
const spots = {};       // { "A-01": { state, sectorId, occupiedSince, nextChangeAt } }
const faults = {};      // { "A-05": { type: "stuck_occupied" } }
let simulatedTime;      // Date object tracking simulated time
let tickCount = 0;

// ─── Initialize Spots ────────────────────────────────────
function initSpots() {
  // Start simulated day at 6:00 AM
  simulatedTime = new Date('2026-05-05T06:00:00.000Z');

  for (const sector of SECTORS) {
    for (let i = 1; i <= SPOTS_PER_SECTOR; i++) {
      const spotId = `${sector}-${String(i).padStart(2, '0')}`;
      spots[spotId] = {
        spotId,
        sectorId: sector,
        state: 'FREE',
        occupiedSince: null,
        nextChangeAt: getNextArrivalTime(simulatedTime),
      };
    }
  }
  console.log(`✅ Initialized ${Object.keys(spots).length} spots`);
}

// ─── Traffic Patterns ────────────────────────────────────
/**
 * Returns a probability multiplier (0-1) for arrivals based on hour of day.
 * Higher values = more likely to get a new vehicle.
 */
function getArrivalProbability(simDate) {
  const hour = simDate.getUTCHours();

  // Peak morning: 7-10
  if (hour >= 7 && hour < 10) return 0.85;
  // Late morning
  if (hour >= 10 && hour < 12) return 0.50;
  // Lunch
  if (hour >= 12 && hour < 14) return 0.60;
  // Afternoon
  if (hour >= 14 && hour < 17) return 0.45;
  // Peak evening: 17-19
  if (hour >= 17 && hour < 19) return 0.75;
  // Evening departure
  if (hour >= 19 && hour < 21) return 0.20;
  // Night
  return 0.05;
}

/**
 * Returns a random stay duration in simulated milliseconds (30min - 6h).
 */
function getStayDuration() {
  // Normal-ish distribution centered around 2 hours
  const minMin = 30;
  const maxMin = 360;
  const mean = 120;
  const stddev = 60;

  // Box-Muller transform for normal distribution
  const u1 = Math.random();
  const u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  let minutes = mean + z * stddev;
  minutes = Math.max(minMin, Math.min(maxMin, minutes));

  return minutes * 60 * 1000; // to ms
}

/**
 * Get next arrival time based on current probability.
 */
function getNextArrivalTime(simDate) {
  const prob = getArrivalProbability(simDate);
  // Higher probability = shorter wait (1-10 simulated minutes)
  const waitMin = Math.max(1, Math.floor((1 - prob) * 15 + Math.random() * 5));
  return new Date(simDate.getTime() + waitMin * 60 * 1000);
}

// ─── MQTT ────────────────────────────────────────────────
const mqttClient = mqtt.connect(MQTT_BROKER);

mqttClient.on('connect', () => {
  console.log(`📡 Simulator MQTT: connected to ${MQTT_BROKER}`);
});

mqttClient.on('error', (err) => {
  console.error('❌ Simulator MQTT error:', err.message);
});

function publishSpotEvent(spot) {
  const event = {
    eventId: uuidv4(),
    ts: simulatedTime.toISOString(),
    sectorId: spot.sectorId,
    spotId: spot.spotId,
    state: spot.state,
    source: 'sensor'
  };

  const topic = `campus/parking/sectors/${spot.sectorId}/spots/${spot.spotId}/events`;
  mqttClient.publish(topic, JSON.stringify(event), { qos: 1 });
}

function publishGatewayStatus(sectorId) {
  const sectorSpots = Object.values(spots).filter(s => s.sectorId === sectorId);
  const occupied = sectorSpots.filter(s => s.state === 'OCCUPIED').length;

  const status = {
    sectorId,
    status: 'online',
    ts: simulatedTime.toISOString(),
    uptimeMin: Math.floor((simulatedTime.getTime() - new Date('2026-05-05T06:00:00.000Z').getTime()) / 60000),
    spotsManaged: SPOTS_PER_SECTOR,
    occupiedCount: occupied
  };

  const topic = `campus/parking/sectors/${sectorId}/gateway/status`;
  mqttClient.publish(topic, JSON.stringify(status), { qos: 0 });
}

// ─── Simulation Tick ─────────────────────────────────────
function tick() {
  // Advance simulated time
  simulatedTime = new Date(simulatedTime.getTime() + TIME_SCALE * 1000);
  tickCount++;

  let eventsThisTick = 0;

  for (const spotId in spots) {
    const spot = spots[spotId];
    const fault = faults[spotId];

    // Handle faults
    if (fault) {
      switch (fault.type) {
        case 'stuck_occupied':
          if (spot.state !== 'OCCUPIED') {
            spot.state = 'OCCUPIED';
            publishSpotEvent(spot);
            eventsThisTick++;
          }
          continue;

        case 'stuck_free':
          if (spot.state !== 'FREE') {
            spot.state = 'FREE';
            publishSpotEvent(spot);
            eventsThisTick++;
          }
          continue;

        case 'flapping':
          // Toggle state every tick (every ~1 simulated minute)
          spot.state = spot.state === 'FREE' ? 'OCCUPIED' : 'FREE';
          publishSpotEvent(spot);
          eventsThisTick++;
          continue;
      }
    }

    // Normal behavior
    if (spot.state === 'FREE') {
      // Check if it's time for a new arrival
      if (simulatedTime >= spot.nextChangeAt) {
        const prob = getArrivalProbability(simulatedTime);
        if (Math.random() < prob) {
          spot.state = 'OCCUPIED';
          spot.occupiedSince = simulatedTime;
          spot.nextChangeAt = new Date(simulatedTime.getTime() + getStayDuration());
          publishSpotEvent(spot);
          eventsThisTick++;
        } else {
          // Skip this window, try again later
          spot.nextChangeAt = getNextArrivalTime(simulatedTime);
        }
      }
    } else {
      // OCCUPIED — check if it's time to leave
      if (simulatedTime >= spot.nextChangeAt) {
        spot.state = 'FREE';
        spot.occupiedSince = null;
        spot.nextChangeAt = getNextArrivalTime(simulatedTime);
        publishSpotEvent(spot);
        eventsThisTick++;
      }
    }
  }

  // Log progress every 10 ticks (10 simulated minutes)
  if (tickCount % 10 === 0) {
    const occupied = Object.values(spots).filter(s => s.state === 'OCCUPIED').length;
    const hour = simulatedTime.toISOString().slice(11, 16);
    console.log(`⏰ ${simulatedTime.toISOString().slice(0, 10)} ${hour} | Occupied: ${occupied}/90 (${Math.round(occupied / 90 * 100)}%) | Events this tick: ${eventsThisTick}`);
  }

  // Publish gateway status every 60 ticks (≈1 simulated hour)
  if (tickCount % 60 === 0) {
    for (const sector of SECTORS) {
      publishGatewayStatus(sector);
    }
  }
}

// ─── Fault Injection HTTP Server ─────────────────────────
const faultApp = express();
faultApp.use(express.json());

// Get all active faults
faultApp.get('/faults', (req, res) => {
  res.json({
    activeFaults: Object.entries(faults).map(([spotId, fault]) => ({
      spotId,
      ...fault
    })),
    count: Object.keys(faults).length
  });
});

// Inject a fault
faultApp.post('/faults', (req, res) => {
  const { spotId, type } = req.body;

  if (!spotId || !type) {
    return res.status(400).json({ error: 'spotId and type are required' });
  }

  const validTypes = ['stuck_occupied', 'stuck_free', 'flapping'];
  if (!validTypes.includes(type)) {
    return res.status(400).json({ error: `Invalid type. Valid: ${validTypes.join(', ')}` });
  }

  if (!spots[spotId]) {
    return res.status(404).json({ error: `Spot '${spotId}' not found` });
  }

  faults[spotId] = { type, injectedAt: simulatedTime.toISOString() };
  console.log(`🔧 FAULT INJECTED: ${spotId} → ${type}`);

  res.json({
    message: `Fault '${type}' injected on ${spotId}`,
    spotId,
    type,
    injectedAt: simulatedTime.toISOString()
  });
});

// Remove a fault
faultApp.delete('/faults/:spotId', (req, res) => {
  const { spotId } = req.params;

  if (!faults[spotId]) {
    return res.status(404).json({ error: `No active fault on '${spotId}'` });
  }

  delete faults[spotId];
  console.log(`🔧 FAULT REMOVED: ${spotId}`);

  res.json({ message: `Fault removed from ${spotId}` });
});

// Get simulator status
faultApp.get('/status', (req, res) => {
  const occupied = Object.values(spots).filter(s => s.state === 'OCCUPIED').length;
  const sectorStats = {};
  for (const sector of SECTORS) {
    const sectorSpots = Object.values(spots).filter(s => s.sectorId === sector);
    const occ = sectorSpots.filter(s => s.state === 'OCCUPIED').length;
    sectorStats[sector] = {
      occupied: occ,
      free: SPOTS_PER_SECTOR - occ,
      occupancyRate: Math.round(occ / SPOTS_PER_SECTOR * 100) / 100
    };
  }

  res.json({
    simulatedTime: simulatedTime.toISOString(),
    tickCount,
    totalOccupied: occupied,
    totalFree: 90 - occupied,
    sectorStats,
    activeFaults: Object.keys(faults).length
  });
});

// ─── Start Everything ────────────────────────────────────
initSpots();

faultApp.listen(FAULT_PORT, () => {
  console.log(`🔧 Fault injection server on http://localhost:${FAULT_PORT}`);
  console.log(`   POST /faults { "spotId": "A-05", "type": "stuck_occupied" }`);
  console.log(`   GET  /faults`);
  console.log(`   DELETE /faults/A-05`);
  console.log(`   GET  /status`);
});

// Wait for MQTT connection before starting ticks
mqttClient.on('connect', () => {
  console.log(`\n🎬 Simulation starting! (1 real second = ${TIME_SCALE} simulated seconds)`);
  console.log(`   Simulated start: ${simulatedTime.toISOString()}\n`);
  setInterval(tick, TICK_INTERVAL_MS);
});
