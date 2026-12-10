# API & Kontrakty

## OpenAPI 3.1.0
Živá specifikace se generuje na `GET /api/openapi.json` přímo z registrů v `src/shared/registry.ts` (`server/openapi.ts`). Součástí je `x-manus-contract`.

## Povinné endpointy
- `GET /api/health` — stav serveru, LLM adaptéru, FFmpeg/FastAPI a rozpočtu.
- `GET /api/agents`, `GET /api/agents/{id}` — 16 agentů ve 4 vrstvách.
- `GET /api/models`, `GET /api/tools`, `GET /api/workflows`, `GET /api/workflows/{id}` — živé registry.
- `GET /api/memory` — stránkovaný výpis paměťových kolekcí.
- `GET /api/missions`, `GET /api/missions/{id}`, `POST /api/missions` (`202` + `missionId`).
- `GET /api/debates`, `GET /api/debates/{id}`, `POST /api/debates` (`202` + `debateId`).
- `POST /api/bridge` — ověření A2A obálky (`202` nebo `422` s důvodem).
- `POST /api/mcp` — JSON-RPC 2.0 MCP server (`list_agents`, `run_mission`, `research`, `get_debate`).
- Nepodporované `POST /api/*` vracejí `405 Method Not Allowed` s vysvětlením.
