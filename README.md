# 🅿️ Smart Parking — Estacionamento Inteligente (Campus)

MVP de estacionamento inteligente para campus com **3 setores (A, B, C)**, cada um com **30 vagas**, usando **MQTT + HTTP REST + SQLite**.

## Arquitetura

```
┌──────────────┐     MQTT      ┌──────────────┐     HTTP     ┌──────────┐
│  Simulador   │──────────────▶│   Mosquitto  │◀────────────▶│ Backend  │
│ (90 sensores │               │   (Broker)   │              │ (Express │
│  3 gateways) │               └──────────────┘              │ + SQLite)│
│              │                                             │          │
│ Fault Server │                                             │ Dashboard│
│ :3001        │                                             │ :3000    │
└──────────────┘                                             └──────────┘
```

## Pré-requisitos

- **Node.js** >= 18
- **Docker** e **Docker Compose**

## Início Rápido

```bash
# 1. Instalar dependências
npm install

# 2. Subir o Mosquitto
docker compose up -d

# 3. Iniciar o backend (terminal 1)
npm run backend

# 4. Iniciar o simulador (terminal 2)
npm run simulator

# 5. Abrir o dashboard
# http://localhost:3000
```

## Endpoints da API

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| GET | `/api/v1/map` | Mapa completo com setores e vagas |
| GET | `/api/v1/sectors` | Estatísticas de ocupação por setor |
| GET | `/api/v1/sectors/:id/spots` | Vagas de um setor |
| GET | `/api/v1/sectors/:id/free-spots?limit=10` | Vagas livres |
| GET | `/api/v1/reports/turnover?sectorId=A&from=...&to=...` | Rotatividade |
| GET | `/api/v1/incidents?status=open` | Incidentes detectados |
| GET | `/api/v1/recommendation?fromSector=A` | Recomendação de setor |
| GET | `/api/v1/health` | Health check |

## Injeção de Falhas (Simulador)

```bash
# Injetar falha
curl -X POST http://localhost:3001/faults \
  -H "Content-Type: application/json" \
  -d '{"spotId": "A-05", "type": "stuck_occupied"}'

# Ver falhas ativas
curl http://localhost:3001/faults

# Remover falha
curl -X DELETE http://localhost:3001/faults/A-05

# Status do simulador
curl http://localhost:3001/status
```

**Tipos de falha:** `stuck_occupied`, `stuck_free`, `flapping`

## Tópicos MQTT

- `campus/parking/sectors/<sectorId>/spots/<spotId>/events` — eventos de vaga
- `campus/parking/sectors/<sectorId>/gateway/status` — status do gateway
- `campus/parking/recommendations` — recomendações (opcional)

## Tempo Simulado

- **1 segundo real = 1 minuto simulado**
- Um dia completo simula em ~24 minutos
- Horários de pico: 7h-10h e 17h-19h

## Tecnologias

- Node.js (ES Modules)
- Express.js
- Eclipse Mosquitto 2 (Docker)
- SQLite (better-sqlite3)
- MQTT.js
