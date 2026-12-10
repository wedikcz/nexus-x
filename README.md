# NEXUS X OS

Multi-agentní operační systém a control room s **bezklíčovým open-weight multimodálním provozem (`0,00 Kč`)**: autonomní plánování misí, 16členný Boardroom, živá OSINT rešerše, Multimodální Video Studio (Obrázek PNG + Audio WAV + Vícescénové MP4 přes FFmpeg / lokální ComfyUI & Kokoro TTS), kryptograficky podepsaný A2A bridge (Ed25519), MCP server a živá OpenAPI 3.1.0 specifikace.

## Bezklíčová Open-Weight AI architektura (0 Kč / Zero-API-Key)

Výchozí režim `NEXUS_PROVIDER_MODE=open-weight` nevyžaduje žádný placený API klíč:
1. **Text, JSON kontrakty & Tool-Calling**: automaticky používá lokální **Ollama / vLLM / llama.cpp** (`LOCAL_LLM_BASE_URL`, modely `qwen3:8b`, `qwen2.5-vl:7b`, `gemma3:12b`, `llama4:scout`, `deepseek-r1:8b`, `qwen2.5-coder:14b`) a při offline Ollama plynule přepíná na vestavěné CPU ONNX váhy **`onnx-community/Qwen2.5-0.5B-Instruct`** (`@huggingface/transformers`).
2. **Multimodální vstupy (Vision + Soubory)**: ve Workspace lze přikládat obrázky i textové soubory (`PNG/JPG/WEBP/MD/JSON/TS/CSV`); modely `qwen2.5-vl:7b` / `gemma3:12b` přijímají obraz přímo přes `image_url`.
3. **Vektorové RAG embeddingy**: lokální CPU ONNX **`Xenova/all-MiniLM-L6-v2` (384d)** v procesu nebo Ollama `nomic-embed-text`.
4. **Generování obrázků, hlasu a vícescénového videa**: lokální Diffusers / ComfyUI (`LOCAL_IMAGE_URL`, `flux.1-schnell`), lokální Kokoro-82M / Piper TTS (`LOCAL_TTS_URL`) a vestavěný `/usr/bin/ffmpeg` engine (editační PNG náhledy `9:16 | 16:9 | 1:1`, stereo WAV audio stopa a vícescénové `720×1280` H.264/AAC MP4 s vypálenými titulky a progress barem).
5. **Volitelný Cloud Override**: v `/nastaveni` lze volitelně zapnout `gemini` režim, pokud nastavíte `GEMINI_API_KEY`.

## Rychlé spuštění (lokálně bez API klíčů)

1. Nainstalujte závislosti:
   ```bash
   npm ci
   ```
2. Volitelně zkopírujte `.env.example` do `.env` (výchozí nastavení funguje ihned bez jakéhokoli API klíče):
   ```bash
   cp .env.example .env
   ```
3. Spusťte full-stack server (Express API + Vite React UI na portu `3000`):
   ```bash
   npm run dev
   ```
4. Ověřte testy, evaly, typecheck a produkční build:
   ```bash
   npm run lint
   npm test
   npm run eval
   npm run build
   ```

## Spuštění kompletního stacku přes Docker Compose (včetně Ollama)

```bash
docker compose -f docker/docker-compose.yml up --build
```

Spustí:
- `ollama` (`http://localhost:11434`) + `ollama-pull` (stáhne `qwen3:8b`, `qwen2.5-vl:7b`, `gemma3:4b`, `nomic-embed-text`)
- `web` (`http://localhost:3000`) — Node/Express + React Control Room UI + ONNX fallback
- `render` (`http://localhost:8000`, gRPC `:50051`) — Python 3.12 FastAPI + FFmpeg + `fastembed` ONNX + Ed25519 + gRPC `AgentService`
- `postgres` (`:5432`) a `redis` (`:6379`)
- volitelně `convex-backend` (`--profile convex`)

## Zapnutí gRPC AgentService (`proto/agent_service.proto`)

Python gRPC server implementuje `Run`, `Stream` a `Health`:

```bash
cd services/render
pip install -r requirements.txt
python -m grpc_tools.protoc -I../../proto --python_out=. --grpc_python_out=. ../../proto/agent_service.proto
python grpc_server.py
```

Node server přeposílá gRPC požadavky přes `RENDER_SERVICE_URL` (`POST /api/grpc/health`, `POST /api/grpc/run`).

## MCP Server (`POST /api/mcp`)

Vystavuje nástroje `list_agents`, `run_mission`, `research`, `get_debate` přes JSON-RPC 2.0 s Bearer autentizací:

```json
{
  "mcpServers": {
    "nexus-x-os": {
      "url": "http://localhost:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer nxk_VAS_API_KLIC"
      }
    }
  }
}
```

## Co produkt neumí a proč

- **Bez lokální GPU nesyntetizuje fotorealistickou difuzi ani neurální hlas v řádu milisekund**: Pokud není spuštěna externí GPU služba `LOCAL_IMAGE_URL` (FLUX.1/ComfyUI) nebo `LOCAL_TTS_URL` (Kokoro-82M), vestavěný `/usr/bin/ffmpeg` vygeneruje čistě programatickou editační grafiku PNG s vypálenou typografií, harmonickou WAV stopu a vícescénové MP4 video s titulky.
- **CPU ONNX model `Qwen2.5-0.5B-Instruct` má menší kapacitu uvažování než 8B–14B Ollama modely**: Slouží jako garantovaný bezklíčový offline runtime; pro plnou sílu 16 agentů doporučujeme lokální `ollama serve` s `qwen3:8b`, `qwen2.5-vl:7b` a `deepseek-r1:8b`.
- **Neobchází paywally ani `robots.txt`**: Crawler kontroluje `robots.txt`, respektuje allowlist veřejných domén (`cs.wikipedia.org`, `en.wikipedia.org`, `arxiv.org`, `github.com`, `hn.algolia.com`) a blokuje interní/SSRF adresy.
- **Negeneruje neomezeně obrázky ani videa**: Platí tvrdé rate limity (`mise 3/h`, `boardroom 8/h`, `thumbnail 5/24h`, `rešerše 20/h`, `API 60 req/min`) a tvrdý měsíční finanční stop v CZK pro volitelný cloud režim.
- **Ve výchozím lokálním běhu nepoužívá externí Convex Cloud bez nasazení**: Kompletní `convex/` backend je připraven v repozitáři, zatímco živý Express runtime používá souborové úložiště `.data/nexus-db.json`, aby bylo možné aplikaci okamžitě spustit jedním příkazem bez registrace externí databáze.

## Kontrolní dokumentace

- `docs/ARCHITECTURE.md`
- `docs/API.md`
- `docs/SECURITY.md`
- `docs/OPERATIONS.md`
- `docs/LIMITS.md`
- `docs/ADR-001.md` až `docs/ADR-005.md`
