import os
import re
import time
from typing import Optional
import httpx

try:
    from google import genai
    from google.genai import types
except ImportError:  # pragma: no cover
    genai = None
    types = None


def get_local_llm_base_url() -> str:
    return (
        os.getenv("LOCAL_LLM_BASE_URL", "http://127.0.0.1:11434/v1").strip().rstrip("/")
        or "http://127.0.0.1:11434/v1"
    )


def get_default_model() -> str:
    mode = os.getenv("NEXUS_PROVIDER_MODE", "open-weight").strip().lower()
    if mode == "gemini" and os.getenv("GEMINI_API_KEY", "").strip():
        return os.getenv("GEMINI_MODEL", "gemini-4-hydrogen").strip() or "gemini-4-hydrogen"
    return os.getenv("OPEN_WEIGHT_TEXT_MODEL", "qwen3:8b").strip() or "qwen3:8b"


def get_gemini_client():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "MY_GEMINI_API_KEY" or genai is None:
        return None
    return genai.Client(api_key=api_key)


def _strip_think_tags(text: str) -> str:
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE).strip()
    return cleaned or text.strip()


def generate_text(prompt: str, system_instruction: str, model: Optional[str] = None) -> dict:
    chosen_model = model or get_default_model()
    started = time.time()
    mode = os.getenv("NEXUS_PROVIDER_MODE", "open-weight").strip().lower()

    # 1. Zero-key Open-Weight local OpenAI-compatible server (Ollama / vLLM / llama.cpp)
    if mode != "gemini":
        base_url = get_local_llm_base_url()
        try:
            with httpx.Client(timeout=45.0) as client:
                resp = client.post(
                    f"{base_url}/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": "Bearer ollama"},
                    json={
                        "model": chosen_model,
                        "messages": [
                            {"role": "system", "content": system_instruction},
                            {"role": "user", "content": prompt},
                        ],
                        "temperature": 0.2,
                        "max_tokens": 1600,
                    },
                )
                if resp.status_code == 200:
                    data = resp.json()
                    content = (
                        data.get("choices", [{}])[0]
                        .get("message", {})
                        .get("content", "")
                    )
                    text = _strip_think_tags(str(content))
                    if text:
                        return {
                            "text": text,
                            "model": chosen_model,
                            "engine": "ollama",
                            "costCzk": 0.0,
                            "latencyMs": int((time.time() - started) * 1000),
                        }
        except Exception as exc:  # noqa: BLE001
            if mode == "ollama":
                raise RuntimeError(
                    f"Lokální Ollama/Open-Weight server ({base_url}) neodpovídá: {exc}"
                ) from exc

    # 2. Optional Gemini cloud override when GEMINI_API_KEY is explicitly configured
    gem_client = get_gemini_client()
    if gem_client is not None and types is not None:
        gem_model = os.getenv("GEMINI_MODEL", "gemini-4-hydrogen").strip() or "gemini-4-hydrogen"
        last_err: Optional[Exception] = None
        for attempt in range(2):
            try:
                resp = gem_client.models.generate_content(
                    model=gem_model,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        seed=42 if attempt == 0 else 107,
                    ),
                )
                text = (resp.text or "").strip()
                if not text:
                    raise RuntimeError("Model vrátil prázdnou odpověď.")
                return {
                    "text": text,
                    "model": gem_model,
                    "engine": "gemini",
                    "latencyMs": int((time.time() - started) * 1000),
                }
            except Exception as exc:  # noqa: BLE001
                last_err = exc
        raise RuntimeError(f"LLM volání selhalo: {last_err}")

    raise RuntimeError(
        "Lokální open-weight runtime (LOCAL_LLM_BASE_URL) je offline a GEMINI_API_KEY není nastaven."
    )
