# Estacionamento Inteligente — Plano de Implementação

MVP de estacionamento inteligente para campus com 3 setores (A, B, C), 30 vagas cada, usando **MQTT + HTTP REST + SQLite**.

## Arquitetura Geral

```mermaid
graph LR
    SIM["Simulador<br/>(90 sensores + 3 gateways)"] -->|MQTT publish| MOSQ["Mosquitto<br/>Broker"]
    MOSQ -->|MQTT subscribe| BACK["Backend<br/>(Express + SQLite)"]
    BACK -->|REST API| CLIENT["Clientes<br/>(curl / browser)"]
    SIM -->|HTTP inject faults| SIM
```

## Estrutura de Arquivos

```
smart_parking/
├── docker-compose.yml          # Mosquitto broker
├── mosquitto/
│   └── mosquitto.conf          # Mosquitto config (listener 1883, allow_anonymous)
├── package.json                # Dependencies + scripts
├── backend/
│   ├── server.js               # Express app + MQTT subscriber + startup
│   ├── db.js                   # SQLite init + helpers
│   ├── mqttIngestion.js        # MQTT message handler (idempotent)
│   ├── incidentDetector.js     # Stuck/flapping detection logic
│   ├── recommendationEngine.js # Sector-full recommendation logic
│   └── routes/
│       ├── map.js              # GET /api/v1/map
│       ├── sectors.js          # GET /api/v1/sectors, /sectors/:id/spots, /free-spots
│       ├── reports.js          # GET /api/v1/reports/turnover
│       ├── incidents.js        # GET /api/v1/incidents
│       └── recommendations.js  # GET /api/v1/recommendation
├── simulator/
│   ├── simulator.js            # Main simulator (sensors + gateways + patterns)
│   └── faultServer.js          # Mini HTTP server for fault injection (POST /faults)
└── README.md                   # Instruções de execução
```

---

## Tecnologias e Dependências

| Componente | Tecnologia |
|---|---|
| Runtime | Node.js (ES Modules) |
| MQTT Broker | Eclipse Mosquitto 2 (Docker) |
| MQTT Client | `mqtt` ^5.0.0 |
| HTTP Server | `express` ^4.x |
| Database | SQLite via `better-sqlite3` |
| IDs | `uuid` (v4) |

> [!NOTE]
> Escolhi **SQLite** (via `better-sqlite3`) por ser zero-config, sem necessidade de container extra, e adequado para um MVP. O `better-sqlite3` é síncrono e performante, ideal para este caso.

---

## Fase 1 — Infraestrutura (Docker + projeto)

### [NEW] docker-compose.yml
- Apenas Mosquitto broker (porta 1883)
- Volume para config customizada

### [NEW] mosquitto/mosquitto.conf
- `listener 1883`
- `allow_anonymous true`
- `persistence false`

### [NEW] package.json
- `"type": "module"`
- Dependencies: `mqtt`, `express`, `better-sqlite3`, `uuid`, `cors`
- Scripts: `"backend"`, `"simulator"`, `"dev"` (roda ambos)

---

## Fase 2 — Banco de Dados (SQLite)

### [NEW] backend/db.js

Criar e inicializar 5 tabelas:

```sql
-- Estado atual de cada vaga
CREATE TABLE IF NOT EXISTS spots (
  spotId TEXT PRIMARY KEY,
  sectorId TEXT NOT NULL,
  currentState TEXT DEFAULT 'FREE',
  lastChangeTs TEXT,
  lastEventId TEXT
);

-- Histórico de eventos (idempotente por eventId)
CREATE TABLE IF NOT EXISTS spot_events (
  eventId TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  sectorId TEXT NOT NULL,
  spotId TEXT NOT NULL,
  state TEXT NOT NULL,
  rawPayloadJson TEXT
);

-- Snapshots de setor (por minuto simulado)
CREATE TABLE IF NOT EXISTS sector_snapshots (
  ts TEXT NOT NULL,
  sectorId TEXT NOT NULL,
  occupiedCount INTEGER,
  freeCount INTEGER,
  occupancyRate REAL,
  PRIMARY KEY (ts, sectorId)
);

-- Incidentes detectados
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  tsOpen TEXT NOT NULL,
  tsClose TEXT,
  type TEXT NOT NULL,
  severity TEXT DEFAULT 'WARNING',
  sectorId TEXT NOT NULL,
  spotId TEXT NOT NULL,
  evidenceJson TEXT,
  status TEXT DEFAULT 'open'
);

-- Log de recomendações
CREATE TABLE IF NOT EXISTS recommendations_log (
  ts TEXT PRIMARY KEY,
  fromSector TEXT NOT NULL,
  recommendedSector TEXT NOT NULL,
  reason TEXT,
  dataJson TEXT
);
```

- Seed das 90 vagas no startup (A-01..A-30, B-01..B-30, C-01..C-30)

---

## Fase 3 — Backend MQTT Ingestion

### [NEW] backend/mqttIngestion.js

- Subscribe em `campus/parking/sectors/+/spots/+/events`
- Subscribe em `campus/parking/sectors/+/gateway/status`
- Para cada mensagem de evento:
  1. Parse JSON
  2. Verificar se `eventId` já existe em `spot_events` → se sim, ignorar (idempotência)
  3. Inserir em `spot_events`
  4. Atualizar `spots` (currentState, lastChangeTs, lastEventId)
  5. Acionar `incidentDetector` com o novo evento
  6. Verificar occupancy do setor → acionar `recommendationEngine` se ≥ 90%

---

## Fase 4 — Detecção de Incidentes

### [NEW] backend/incidentDetector.js

Lógica de detecção:

| Tipo | Condição |
|---|---|
| `STUCK_OCCUPIED` | Vaga OCCUPIED por mais de 4h simuladas sem mudança |
| `STUCK_FREE` | Vaga FREE por mais de 8h simuladas sem mudança (período ativo) |
| `FLAPPING` | ≥ 5 transições em 2 minutos simulados |

- Executa periodicamente (a cada 30s reais) varrendo `spot_events` recentes
- Cria/atualiza registros em `incidents`
- Não duplicar incidentes abertos para mesma vaga+tipo

---

## Fase 5 — HTTP API (Express)

### [NEW] backend/server.js
- Inicializa Express + CORS
- Inicializa SQLite (db.js)
- Conecta MQTT (mqttIngestion.js)
- Monta rotas
- Inicia detector de incidentes (loop periódico)
- Porta: `3000`

### [NEW] backend/routes/map.js
```
GET /api/v1/map
```
Retorna todas as vagas agrupadas por setor com estado atual.

### [NEW] backend/routes/sectors.js
```
GET /api/v1/sectors
GET /api/v1/sectors/:sectorId/spots
GET /api/v1/sectors/:sectorId/free-spots?limit=10
```

### [NEW] backend/routes/reports.js
```
GET /api/v1/reports/turnover?sectorId=A&from=...&to=...
```
Conta transições FREE→OCCUPIED no período.

### [NEW] backend/routes/incidents.js
```
GET /api/v1/incidents?status=open
```

### [NEW] backend/routes/recommendations.js
```
GET /api/v1/recommendation?fromSector=A
```

---

## Fase 6 — Recommendation Engine

### [NEW] backend/recommendationEngine.js

Quando `occupancyRate >= 0.90` para um setor:
1. Buscar vagas livres dos outros setores
2. Recomendar o setor com mais vagas livres
3. Gravar em `recommendations_log`
4. (Opcional) Publicar em MQTT `campus/parking/recommendations`

Formato de resposta:
```json
{
  "fromSector": "A",
  "recommendedSector": "B",
  "reason": "Sector A at 93% occupancy; Sector B has 12 free spots",
  "ts": "2026-04-29T10:20:00.000Z"
}
```

---

## Fase 7 — Simulador

### [NEW] simulator/simulator.js

**Configuração de tempo simulado**: 1 segundo real = 1 minuto simulado

**90 sensores** (1 por vaga), publicando via **3 gateways** (1 por setor):

- Cada sensor tem um estado interno (FREE/OCCUPIED)
- Padrões realistas de tráfego:
  - **Pico manhã** (8h-10h simulados): alta taxa de chegada (~70-90% ocupação)
  - **Meio-dia** (12h-14h): ocupação moderada (~50-70%)
  - **Pico fim de tarde** (17h-19h): alta taxa de chegada
  - **Noite** (20h+): vagas liberando gradualmente
- Tempo de permanência: 30min a 6h (distribuição normal, média ~2h)
- Publica em `campus/parking/sectors/<sectorId>/spots/<spotId>/events`
- Gateway status a cada 60s simulados em `campus/parking/sectors/<sectorId>/gateway/status`

### [NEW] simulator/faultServer.js

Mini servidor HTTP (porta 3001) para injeção de falhas:

```
POST /faults
Body: { "spotId": "A-05", "type": "stuck_occupied" }

GET /faults
Retorna falhas ativas

DELETE /faults/:spotId
Remove falha
```

Tipos de falha suportados:
- `stuck_occupied` — sensor sempre reporta OCCUPIED
- `stuck_free` — sensor sempre reporta FREE
- `flapping` — sensor troca estado a cada 2-3 segundos reais

---

## Decisões de Design

> [!IMPORTANT]
> **Tempo simulado**: 1 segundo real = 1 minuto simulado. Isso permite demonstrar um dia inteiro em ~24 minutos reais. O simulador usa timestamps simulados nos eventos.

> [!NOTE]
> **Separação simulator/backend**: O simulador é um processo independente que se comunica exclusivamente via MQTT (e tem seu próprio HTTP para fault injection). O backend é outro processo que consome MQTT e expõe a API REST. Isso garante desacoplamento realista.

---

## Open Questions

> [!IMPORTANT]
> **1. Dashboard Web?** O requisito menciona "demonstração" — deseja que eu crie também um **dashboard web** (frontend HTML/JS) para visualizar o mapa de vagas em tempo real, ou apenas os endpoints REST bastam?

> [!IMPORTANT]
> **2. Mosquitto config customizada?** No seu projeto MQTT-QoS você usa Mosquitto padrão. Devo manter a mesma abordagem simples (sem autenticação)?

> [!NOTE]
> **3. Porta do backend**: Pretendo usar porta 3000 para a API REST e 3001 para o servidor de fault injection do simulador. Está ok?

---

## Plano de Verificação

### Testes Automatizados (via curl/scripts)
1. Subir Mosquitto com `docker compose up -d`
2. Iniciar backend: `npm run backend`
3. Iniciar simulador: `npm run simulator`
4. Verificar endpoints:
   - `curl http://localhost:3000/api/v1/map` → retorna 90 vagas
   - `curl http://localhost:3000/api/v1/sectors` → retorna 3 setores com contagens
   - `curl http://localhost:3000/api/v1/sectors/A/free-spots?limit=5` → vagas livres
5. Injetar falha: `curl -X POST http://localhost:3001/faults -H "Content-Type: application/json" -d '{"spotId":"A-05","type":"stuck_occupied"}'`
6. Aguardar detecção → `curl http://localhost:3000/api/v1/incidents?status=open`
7. Lotar setor (ajustar simulador) → `curl http://localhost:3000/api/v1/recommendation?fromSector=A`

### Checklist de Demo
- [ ] Mosquitto + serviços + banco rodando
- [ ] Simulador gerando eventos MQTT
- [ ] `/map` e `/sectors` atualizando em tempo real
- [ ] Injetar falha → incidente aparece em `/incidents`
- [ ] Lotar setor (≥90%) → recomendação via HTTP + registrada no banco
