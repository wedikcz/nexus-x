# Nasazení zdarma bez API klíčů (Docker, Hugging Face Spaces, Cloudflare Workers AI, Render/Fly)

NEXUS X OS je navržen pro provoz s nulovými náklady na API klíče (`0,00 Kč`). Vyberte si z níže uvedených bezplatných variant nasazení:

## 1. Lokální Docker Compose (včetně Ollama Open-Weight)
```bash
cp .env.example .env
docker compose -f docker/docker-compose.yml up --build
```
- Web UI + Gateway (`docker/Dockerfile.web` nebo `docker/Dockerfile.nextjs`): `http://localhost:3000`
- FastAPI + FFmpeg + `fastembed` + gRPC (`docker/Dockerfile.render`): `http://localhost:8000`
- Ollama (`qwen3:8b`, `qwen2.5-vl:7b`, `gemma3:4b`, `nomic-embed-text`): `http://localhost:11434`

## 2. Hugging Face Spaces (Docker + Gradio 5 Space, zdarma na `hf.co/spaces`)
1. Vytvořte nový Space s SDK **Docker** na `https://huggingface.co/new-space`.
2. Nahrajte obsah repozitáře a zkopírujte `/deploy/huggingface/Dockerfile` jako kořenový `Dockerfile` (nebo nastavte cestu ke Space Dockerfile).
3. Space na portu `7860` automaticky spustí Gradio 5 studio (OSINT, AllGen PNG/WAV/MP4, MiniLM-L6-v2 embeddings) nad FastAPI `/render`, `/image`, `/tts`, `/embeddings` a `/crypto/*`.

## 3. Cloudflare Workers AI (OpenAI-compatible Free Tier Proxy)
1. Vstupte do `deploy/cloudflare/` a přihlaste se přes Wrangler CLI:
   ```bash
   npx wrangler login
   npx wrangler deploy
   ```
2. Získáte bezplatnou URL typu `https://nexus-x-os-workers-ai.<ucet>.workers.dev/v1`.
3. V Nastavení NEXUS X OS (`/nastaveni`) vložte tuto URL do:
   - `Ollama / OpenAI-Compatible URL`: `https://nexus-x-os-workers-ai.<ucet>.workers.dev/v1`
   - `Volitelné Image URL`: `https://nexus-x-os-workers-ai.<ucet>.workers.dev`
   Tím okamžitě získáte bezplatné cloudové GPU pro Llama 3.1/3.2 Vision + FLUX.1-Schnell + BGE embeddings bez jediného API klíče v prohlížeči.

## 4. Render.com & Fly.io (Free Tier)
- **Render Blueprint**: použijte `/deploy/free-cloud/render.yaml` (`web` + `render` služba).
- **Fly.io**: `fly launch --config deploy/free-cloud/fly.toml`.
