import hashlib
import math
import os
from typing import List, Optional
import httpx

from llm import get_gemini_client, get_local_llm_base_url

_FASTEMBED_MODEL = None


def _get_fastembed():
    global _FASTEMBED_MODEL
    if _FASTEMBED_MODEL is not None:
        return _FASTEMBED_MODEL
    try:
        from fastembed import TextEmbedding  # type: ignore

        model_name = os.getenv("OPEN_WEIGHT_EMBED_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
        _FASTEMBED_MODEL = TextEmbedding(model_name=model_name)
        return _FASTEMBED_MODEL
    except Exception:  # noqa: BLE001
        return None


def embed_text(text: str) -> dict:
    mode = os.getenv("NEXUS_PROVIDER_MODE", "open-weight").strip().lower()
    snippet = text[:4000]

    # 1. Try local Ollama / OpenAI-compatible /embeddings
    if mode != "gemini":
        base_url = get_local_llm_base_url()
        embed_model = os.getenv("OLLAMA_EMBED_MODEL", "nomic-embed-text").strip()
        try:
            with httpx.Client(timeout=3.0) as client:
                resp = client.post(
                    f"{base_url}/embeddings",
                    headers={"Content-Type": "application/json", "Authorization": "Bearer ollama"},
                    json={"model": embed_model, "input": snippet},
                )
                if resp.status_code == 200:
                    data = resp.json().get("data", [])
                    if data and data[0].get("embedding"):
                        return {"vector": list(data[0]["embedding"]), "mode": "ollama-embed"}
        except Exception:  # noqa: BLE001
            pass

    # 2. Try local CPU ONNX fastembed (all-MiniLM-L6-v2 384d, zero-key)
    fe = _get_fastembed()
    if fe is not None:
        try:
            vec = list(next(fe.embed([snippet])))
            return {"vector": [float(v) for v in vec], "mode": "onnx-minilm-384d"}
        except Exception:  # noqa: BLE001
            pass

    # 3. Optional Gemini Embeddings when explicitly configured
    if mode == "gemini":
        client = get_gemini_client()
        if client is not None:
            try:
                model = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-2")
                res = client.models.embed_content(model=model, contents=snippet)
                if res.embeddings and res.embeddings[0].values:
                    return {"vector": list(res.embeddings[0].values), "mode": "gemini"}
            except Exception:  # noqa: BLE001
                pass

    # 4. Deterministic 64-dim FNV-1a hashed lexical projection
    vec = [0.0] * 64
    for tok in snippet.lower().split():
        digest = hashlib.sha256(tok.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % 64
        vec[idx] += 1.0
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return {"vector": [v / norm for v in vec], "mode": "lexical-fallback"}


def cosine_similarity(a: List[float], b: List[float]) -> float:
    length = min(len(a), len(b))
    if length == 0:
        return 0.0
    dot = sum(a[i] * b[i] for i in range(length))
    na = math.sqrt(sum(a[i] * a[i] for i in range(length)))
    nb = math.sqrt(sum(b[i] * b[i] for i in range(length)))
    denom = na * nb
    return dot / denom if denom > 0 else 0.0
