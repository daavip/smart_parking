import express from 'express';
import cors from 'cors';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync } from 'fs';
import swaggerUi from 'swagger-ui-express';
import { initDatabase } from './db.js';
import { startMqttIngestion } from './mqttIngestion.js';
import { runStuckScan } from './incidentDetector.js';
import mapRoutes from './routes/map.js';
import sectorRoutes from './routes/sectors.js';
import reportRoutes from './routes/reports.js';
import incidentRoutes from './routes/incidents.js';
import recommendationRoutes from './routes/recommendations.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = process.env.PORT || 3000;
const MQTT_BROKER = process.env.MQTT_BROKER || 'mqtt://localhost:1883';
const SIMULATOR_URL = process.env.SIMULATOR_URL || 'http://localhost:3001';

// ─── Initialize ──────────────────────────────────────────
console.log('🚗 Smart Parking Backend starting...');

// 1. Database
const db = initDatabase();

// 2. Express
const app = express();
app.use(cors());
app.use(express.json());

// Serve static dashboard files
app.use(express.static(join(__dirname, '..', 'public')));

// ─── Swagger UI ──────────────────────────────────────────
const swaggerDocument = JSON.parse(
  readFileSync(join(__dirname, 'swagger.json'), 'utf-8')
);
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument, {
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Smart Parking API Docs'
}));

// ─── API Routes ──────────────────────────────────────────
app.use('/api/v1/map', mapRoutes);
app.use('/api/v1/sectors', sectorRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/incidents', incidentRoutes);
app.use('/api/v1/recommendation', recommendationRoutes);

// Health check
app.get('/api/v1/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), ts: new Date().toISOString() });
});

// ─── Simulator Proxy Endpoints ───────────────────────────
// These proxy requests to the simulator's fault injection server (port 3001)
// so the dashboard can interact with faults via the same origin.

app.get('/api/v1/simulator/status', async (req, res) => {
  try {
    const resp = await fetch(`${SIMULATOR_URL}/status`);
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Simulator not available', detail: err.message });
  }
});

app.get('/api/v1/simulator/faults', async (req, res) => {
  try {
    const resp = await fetch(`${SIMULATOR_URL}/faults`);
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Simulator not available', detail: err.message });
  }
});

app.post('/api/v1/simulator/faults', async (req, res) => {
  try {
    const resp = await fetch(`${SIMULATOR_URL}/faults`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body)
    });
    const data = await resp.json();
    res.status(resp.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'Simulator not available', detail: err.message });
  }
});

app.delete('/api/v1/simulator/faults/:spotId', async (req, res) => {
  try {
    const resp = await fetch(`${SIMULATOR_URL}/faults/${req.params.spotId}`, {
      method: 'DELETE'
    });
    const data = await resp.json();
    res.status(resp.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'Simulator not available', detail: err.message });
  }
});

// ─── Start HTTP Server ───────────────────────────────────
app.listen(PORT, () => {
  console.log(`🌐 HTTP API running on http://localhost:${PORT}`);
  console.log(`📊 Dashboard at http://localhost:${PORT}/`);
  console.log(`📖 Swagger UI at http://localhost:${PORT}/api-docs`);
  console.log(`📡 Connecting to MQTT broker at ${MQTT_BROKER}...`);

  // 3. MQTT
  startMqttIngestion(MQTT_BROKER);

  // 4. Periodic stuck sensor scan (every 30 seconds real time)
  setInterval(() => {
    try {
      runStuckScan();
    } catch (err) {
      console.error('❌ Stuck scan error:', err.message);
    }
  }, 30000);
});
