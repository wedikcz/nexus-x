# Architektura NEXUS X OS

## Vrstvy systému
1. **Control Room Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 (sémantické CSS tokeny). 9 adresovatelných tras (`/`, `/mise`, `/boardroom`, `/vyzkum`, `/studio`, `/agenti`, `/knihovna`, `/dokumentace`, `/nastaveni`), multimodální upload souborů/obrázků, Video Studio (PNG + WAV + vícescénové MP4), Cmd/Ctrl+K paleta, bezpečný React Markdown renderer.
2. **Gateway & Orchestrace (`server.ts`, `server/*`)**:
   - Jednotný bezklíčový adaptér `server/llm.ts`: lokální Open-Weight server (`Ollama` / `vLLM` / `llama.cpp` přes `LOCAL_LLM_BASE_URL`), vestavěné CPU ONNX modely (`@huggingface/transformers`: `onnx-community/Qwen2.5-0.5B-Instruct` a `Xenova/all-MiniLM-L6-v2`), volitelný cloud override (`@google/genai`), lokální Diffusers/Kokoro TTS bridge a vestavěný `/usr/bin/ffmpeg` multimediální generátor PNG/WAV.
   - Vícescénový video renderer `server/renderBridge.ts` (`/usr/bin/ffmpeg` `720×1280` H.264/AAC MP4 s vypálenými titulky a progress barem).
   - Deterministický DAG executor `server/workflowEngine.ts` pro paralelní i sekvenční větve.
   - Ed25519 kryptografické jádro `server/crypto.ts` pro podepisování a ověřování A2A obálek.
   - Respektující OSINT kolektor `server/osint.ts` (`robots.txt`, allowlist, SSRF blokace, prompt-injection hranice).
3. **Convex Backend (`convex/`)**: Úplné schéma 14 tabulek s indexy pro stránkování, vektorovým indexem, `@convex-dev/auth` a `convex/llm.ts` s podporou `LOCAL_LLM_BASE_URL`.
4. **Python FastAPI & gRPC Služba (`services/render/`, `proto/agent_service.proto`)**: Samostatná bezklíčová služba pro vícescénový render MP4 (`/render`), PNG (`/image`), WAV (`/tts`), `fastembed` 384d ONNX embeddings, Ed25519 verifikaci a gRPC `AgentService` (`Run`, `Stream`, `Health`).
