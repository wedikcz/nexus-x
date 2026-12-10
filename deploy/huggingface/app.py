import os
from pathlib import Path
import gradio as gr
import httpx

from embeddings import embed_text
from llm import generate_text
from main import (
    ImageRequest,
    RenderRequest,
    SceneInput,
    TtsRequest,
    app as fastapi_app,
    generate_image_asset,
    start_render,
    synthesize_tts,
)

STORAGE_DIR = Path(os.getenv("RENDER_STORAGE_DIR", "/tmp/nexus-renders"))


def run_chat(prompt: str, system_prompt: str) -> str:
    try:
        res = generate_text(prompt=prompt, system_instruction=system_prompt)
        return f"[{res.get('engine')} · {res.get('model')} · {res.get('latencyMs')} ms · 0 Kč]\n\n{res['text']}"
    except Exception as exc:  # noqa: BLE001
        return f"Open-Weight endpoint (LOCAL_LLM_BASE_URL) není připojen: {exc}"


def run_osint(query: str) -> str:
    sources = []
    try:
        with httpx.Client(timeout=8.0) as client:
            wiki = client.get(
                "https://en.wikipedia.org/w/api.php",
                params={"action": "opensearch", "search": query, "limit": 4, "format": "json"},
            )
            if wiki.status_code == 200:
                payload = wiki.json()
                titles = payload[1] if len(payload) > 1 else []
                urls = payload[3] if len(payload) > 3 else []
                for title, url in zip(titles, urls):
                    sources.append(f"- [Wikipedia] {title}: {url}")

            hn = client.get(
                "https://hn.algolia.com/api/v1/search",
                params={"query": query, "hitsPerPage": 4},
            )
            if hn.status_code == 200:
                for hit in hn.json().get("hits", []):
                    title = hit.get("title") or hit.get("story_title") or "HN Thread"
                    url = hit.get("url") or f"https://news.ycombinator.com/item?id={hit.get('objectID')}"
                    sources.append(f"- [Hacker News] {title}: {url}")
    except Exception as exc:  # noqa: BLE001
        sources.append(f"- Chyba OSINT dotazu: {exc}")

    return "\n".join(sources) if sources else "Nenalezeny žádné veřejné zdroje."


def run_studio_allgen(title: str, prompt: str, ratio: str, hook: str, cta: str):
    img = generate_image_asset(ImageRequest(title=title, prompt=prompt, aspectRatio=ratio))  # type: ignore[arg-type]
    img_path = str(STORAGE_DIR / Path(img["imageUrl"]).name)

    aud = synthesize_tts(TtsRequest(text=f"{hook}. {prompt}. {cta}", seconds=30))
    aud_path = str(STORAGE_DIR / Path(aud["audioUrl"]).name)

    job = start_render(
        RenderRequest(
            title=title,
            seconds=30,
            hook=hook,
            cta=cta,
            scenes=[
                SceneInput(index=1, timeRange="0-10s", visual=prompt, caption=hook, voiceover=hook),
                SceneInput(index=2, timeRange="10-20s", visual=prompt, caption=title, voiceover=prompt),
                SceneInput(index=3, timeRange="20-30s", visual=prompt, caption=cta, voiceover=cta),
            ],
        )
    )
    vid_path = str(STORAGE_DIR / Path(job["videoUrl"]).name)
    return img_path, aud_path, vid_path


def run_embedding_probe(text: str) -> str:
    res = embed_text(text)
    vec = res["vector"]
    return f"Mode: {res['mode']} | Dimenze: {len(vec)} | Ukázka [0..5]: {[round(x, 4) for x in vec[:5]]}"


with gr.Blocks(title="NEXUS X OS — Zero-Key Open-Weight Space") as demo:
    gr.Markdown("# NEXUS X OS · Zero-Key Open-Weight Control Room (Hugging Face Space)")
    with gr.Tab("OSINT Rešerše"):
        q = gr.Textbox(label="Dotaz", value="Ed25519 cryptography multi-agent systems")
        out_osint = gr.Markdown()
        gr.Button("Spustit OSINT").click(run_osint, inputs=[q], outputs=[out_osint])

    with gr.Tab("AllGen Studio (PNG + WAV + MP4)"):
        t_in = gr.Textbox(label="Titulek", value="NEXUS X OS Open-Weight")
        p_in = gr.Textbox(label="Vizuální prompt", value="High contrast cybernetic editorial frame")
        r_in = gr.Dropdown(label="Poměr stran", choices=["9:16", "16:9", "1:1"], value="9:16")
        h_in = gr.Textbox(label="Hook", value="0 Kč za API · Lokální Open-Weight runtime")
        c_in = gr.Textbox(label="CTA", value="Spusťte bez API klíčů")
        img_out = gr.Image(label="Obrázek PNG")
        aud_out = gr.Audio(label="Audio WAV")
        vid_out = gr.Video(label="Video MP4")
        gr.Button("Generovat vše (AllGen)").click(
            run_studio_allgen,
            inputs=[t_in, p_in, r_in, h_in, c_in],
            outputs=[img_out, aud_out, vid_out],
        )

    with gr.Tab("Open-Weight LLM & Embeddings"):
        sys_in = gr.Textbox(label="System prompt", value="Jsi agent NEXUS X OS.")
        usr_in = gr.Textbox(label="Prompt", value="Shrň výhody zero-key AI orchestrace.")
        llm_out = gr.Textbox(label="Výstup")
        gr.Button("Spustit LLM").click(run_chat, inputs=[usr_in, sys_in], outputs=[llm_out])

        emb_in = gr.Textbox(label="Text pro 384d MiniLM-L6-v2", value="NEXUS X OS Semantic RAG")
        emb_out = gr.Textbox(label="Vektor")
        gr.Button("Spočítat embedding").click(run_embedding_probe, inputs=[emb_in], outputs=[emb_out])

app = gr.mount_gradio_app(fastapi_app, demo, path="/")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "7860")))
