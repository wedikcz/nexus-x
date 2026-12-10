# Provozní příručka (Operations)

## Strukturované logy & Traceability
Každý HTTP požadavek dostane unikátní `traceId` (`X-Trace-Id` hlavička) propagovaný přes orchestraci, bezklíčový LLM adaptér, volání nástrojů i auditní log. Tajemství a hlavičky `Authorization` se z logů odstraňují.

## Zdravotní kontroly (Healthchecks)
- Web & AI Runtime: `GET /api/health` (vrací `zeroKeyReady: true`, stav lokální Ollama, ONNX vah a FFmpeg media enginů)
- Ollama Open-Weight: `GET http://ollama:11434/api/tags`
- Python Render: `GET http://render:8000/health`
- Docker Compose definice obsahuje `healthcheck` pro `ollama`, `web`, `render`, `postgres`, `redis` a volitelný `convex-backend`.

## Záloha & Export
Operátor může kdykoli stáhnout kompletní ZIP archiv (`GET /api/export/zip`), JSON snapshot (`GET /api/export/json`), CSV registrů (`GET /api/export/csv`) nebo Markdown konkrétní mise (`GET /api/missions/:id/markdown`). Vygenerované obrázky PNG, audio WAV a videa MP4 se ukládají do `.data/renders/`.
