import mqtt from 'mqtt';
import { eventExists, insertEvent, updateSpotState, getSectorStatsFor, insertSectorSnapshot } from './db.js';
import { checkIncidents } from './incidentDetector.js';
import { evaluateRecommendation } from './recommendationEngine.js';

let client;

export function startMqttIngestion(brokerUrl = 'mqtt://localhost:1883') {
  client = mqtt.connect(brokerUrl);

  client.on('connect', () => {
    console.log('📡 Backend MQTT: connected to broker');

    // Subscribe to spot events from all sectors
    client.subscribe('campus/parking/sectors/+/spots/+/events', { qos: 1 }, (err) => {
      if (err) console.error('❌ Failed to subscribe to spot events:', err.message);
      else console.log('📡 Subscribed to spot events');
    });

    // Subscribe to gateway status
    client.subscribe('campus/parking/sectors/+/gateway/status', { qos: 0 }, (err) => {
      if (err) console.error('❌ Failed to subscribe to gateway status:', err.message);
      else console.log('📡 Subscribed to gateway status');
    });
  });

  client.on('message', (topic, message) => {
    try {
      const payload = JSON.parse(message.toString());

      if (topic.includes('/gateway/status')) {
        handleGatewayStatus(topic, payload);
      } else if (topic.includes('/events')) {
        handleSpotEvent(topic, payload);
      }
    } catch (err) {
      console.error('❌ Error processing MQTT message:', err.message);
    }
  });

  client.on('error', (err) => {
    console.error('❌ MQTT connection error:', err.message);
  });

  return client;
}

function handleGatewayStatus(topic, payload) {
  // Log gateway health — could store in a table if needed
  const sectorId = topic.split('/')[3];
  console.log(`🏗️  Gateway ${sectorId}: ${payload.status || 'unknown'} (uptime: ${payload.uptimeMin || '?'}min)`);
}

function handleSpotEvent(topic, payload) {
  const { eventId, ts, sectorId, spotId, state } = payload;

  if (!eventId || !ts || !sectorId || !spotId || !state) {
    console.warn('⚠️  Invalid event payload, missing required fields');
    return;
  }

  // Idempotency check
  if (eventExists(eventId)) {
    return; // Already processed
  }

  // Insert event into history
  insertEvent({
    eventId,
    ts,
    sectorId,
    spotId,
    state,
    rawPayloadJson: JSON.stringify(payload)
  });

  // Update current spot state
  updateSpotState(spotId, state, ts, eventId);

  // Take sector snapshot
  const stats = getSectorStatsFor(sectorId);
  if (stats) {
    insertSectorSnapshot(ts, sectorId, stats.occupiedCount, stats.freeCount, stats.occupancyRate);
  }

  // Check for incidents on this spot
  checkIncidents(spotId, sectorId, ts);

  // Evaluate recommendation if sector is getting full
  if (stats && stats.occupancyRate >= 0.90) {
    evaluateRecommendation(sectorId, ts, stats, client);
  }
}

export function getMqttClient() {
  return client;
}
