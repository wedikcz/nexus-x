import base64
import os
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from crypto_ed25519 import generate_ed25519_keypair, sign_envelope, verify_envelope
from embeddings import embed_text
from llm import generate_text

app = FastAPI(title="NEXUS X OS Open-Weight Render & Crypto Service", version="2.0.0")

STORAGE_DIR = Path(os.getenv("RENDER_STORAGE_DIR", "/tmp/nexus-renders"))
STORAGE_DIR.mkdir(parents=True, exist_ok=True)
JOBS: Dict[str, Dict[str, Any]] = {}
MAX_DURATION_SEC = 60
RENDER_TIMEOUT_SEC = 45

FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def _font_path() -> Optional[str]:
    for cand in FONT_CANDIDATES:
        if os.path.exists(cand):
            return cand
    return None


def _escape_drawtext(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace(":", "\\:")
        .replace("'", "\\'")
        .replace("%", "\\%")
        .replace("\r", " ")
        .replace("\n", " ")[:76]
    )


class SceneInput(BaseModel):
    index: int
    timeRange: str
    visual: str
    caption: str
    voiceover: str


class RenderRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    seconds: int = Field(default=30, ge=10, le=MAX_DURATION_SEC)
    hook: str = Field(..., min_length=1)
    cta: str = Field(..., min_length=1)
    scenes: List[SceneInput] = Field(default_factory=list)
    audioUrl: Optional[str] = None


class ImageRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    prompt: str = Field(..., min_length=3, max_length=1000)
    aspectRatio: Literal["9:16", "16:9", "1:1"] = "9:16"


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=2, max_length=2000)
    seconds: int = Field(default=15, ge=3, le=60)


class VerifyEnvelopeRequest(BaseModel):
    envelope: Dict[str, Any]
    publicKeyPem: str
    registeredAgents: Optional[List[str]] = None


class EmbeddingRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)


def _execute_render_job(job_id: str, req: RenderRequest) -> None:
    out_file = STORAGE_DIR / f"{job_id}.mp4"
    font = _font_path()
    cards = [
        {"badge": "HOOK", "heading": req.title, "caption": req.hook, "color": "#090b0e"},
        *[
            {
                "badge": f"SCENA {s.index} · {s.timeRange}",
                "heading": s.caption,
                "caption": s.visual,
                "color": "#0f141c" if idx % 2 == 0 else "#111822",
            }
            for idx, s in enumerate(req.scenes[:4])
        ],
        {"badge": "CTA", "heading": req.title, "caption": req.cta, "color": "#0b1116"},
    ]
    seg_dur = max(1.5, min(3.0, round(req.seconds / max(1, len(cards)) / 2, 1)))
    total_dur = round(seg_dur * len(cards), 2)

    try:
        JOBS[job_id]["status"] = "rendering"
        inputs: List[str] = []
        filter_parts: List[str] = []

        for idx, card in enumerate(cards):
            inputs.extend(["-f", "lavfi", "-i", f"color=c={card['color']}:s=720x1280:d={seg_dur}"])
            vf = [
                "drawbox=x=28:y=28:w=664:h=1224:color=#b8ff3b@0.35:t=2",
                "drawbox=x=44:y=118:w=120:h=5:color=#b8ff3b@0.95:t=fill",
                f"drawbox=x=44:y=1178:w={int(632 * (idx + 1) / len(cards))}:h=6:color=#b8ff3b@0.95:t=fill",
            ]
            if font:
                vf.extend([
                    f"drawtext=fontfile={font}:text='{_escape_drawtext(card['badge'])}':fontcolor=#b8ff3b:fontsize=22:x=44:y=84",
                    f"drawtext=fontfile={font}:text='{_escape_drawtext(card['heading'])}':fontcolor=#eef2f6:fontsize=34:x=44:y=460",
                    f"drawtext=fontfile={font}:text='{_escape_drawtext(card['caption'])}':fontcolor=#a8b3c2:fontsize=24:x=44:y=560",
                ])
            filter_parts.append(f"[{idx}:v]{','.join(vf)},format=yuv420p,setsar=1[v{idx}]")

        concat_inputs = "".join(f"[v{i}]" for i in range(len(cards)))
        filter_parts.append(f"{concat_inputs}concat=n={len(cards)}:v=1:a=0[vout]")

        audio_idx = len(cards)
        inputs.extend(["-f", "lavfi", "-i", f"sine=frequency=220:sample_rate=44100:duration={total_dur}"])
        filter_parts.append(
            f"[{audio_idx}:a]afade=t=in:st=0:d=0.3,afade=t=out:st={max(0.4, total_dur - 0.4)}:d=0.4,volume=0.10[aout]"
        )

        cmd = [
            "ffmpeg",
            "-y",
            *inputs,
            "-filter_complex",
            ";".join(filter_parts),
            "-map",
            "[vout]",
            "-map",
            "[aout]",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-c:a",
            "aac",
            "-shortest",
            "-movflags",
            "+faststart",
            str(out_file),
        ]
        subprocess.run(cmd, check=True, timeout=RENDER_TIMEOUT_SEC, capture_output=True)
        JOBS[job_id].update(
            {
                "status": "done",
                "videoUrl": f"/renders/{job_id}.mp4",
                "scenesRendered": len(cards),
                "finishedAt": time.time(),
            }
        )
    except Exception as exc:  # noqa: BLE001
        JOBS[job_id].update({"status": "failed", "error": str(exc), "finishedAt": time.time()})


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "nexus-render",
        "zeroKeyReady": True,
        "jobs": len(JOBS),
        "storageDir": str(STORAGE_DIR),
    }


@app.post("/image")
def generate_image_asset(req: ImageRequest):
    dims = {"16:9": (1280, 720), "1:1": (1024, 1024), "9:16": (720, 1280)}[req.aspectRatio]
    local_img_url = os.getenv("LOCAL_IMAGE_URL", "").strip().rstrip("/")
    file_id = f"img_{uuid.uuid4().hex[:12]}.png"
    out_file = STORAGE_DIR / file_id

    if local_img_url:
        try:
            with httpx.Client(timeout=20.0) as client:
                r = client.post(
                    f"{local_img_url}/sdapi/v1/txt2img",
                    json={"prompt": f"{req.title}, {req.prompt}", "width": dims[0], "height": dims[1], "steps": 8},
                )
                if r.status_code == 200 and r.json().get("images"):
                    out_file.write_bytes(base64.b64decode(r.json()["images"][0]))
                    return {"imageUrl": f"/renders/{file_id}", "model": "flux.1-schnell"}
        except Exception:  # noqa: BLE001
            pass

    font = _font_path()
    vf = [
        f"drawbox=x=36:y=36:w={dims[0] - 72}:h={dims[1] - 72}:color=#b8ff3b@0.35:t=2",
        f"drawbox=x=52:y={int(dims[1] * 0.14)}:w=160:h=6:color=#b8ff3b@0.95:t=fill",
    ]
    if font:
        vf.extend([
            f"drawtext=fontfile={font}:text='NEXUS X OS // OPEN-WEIGHT':fontcolor=#b8ff3b:fontsize=22:x=52:y={int(dims[1] * 0.1)}",
            f"drawtext=fontfile={font}:text='{_escape_drawtext(req.title)}':fontcolor=#eef2f6:fontsize=44:x=52:y={int(dims[1] * 0.3)}",
            f"drawtext=fontfile={font}:text='{_escape_drawtext(req.prompt)}':fontcolor=#a8b3c2:fontsize=22:x=52:y={int(dims[1] * 0.6)}",
        ])

    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c=#090b0e:s={dims[0]}x{dims[1]}:d=1",
            "-vf",
            ",".join(vf),
            "-frames:v",
            "1",
            str(out_file),
        ],
        check=True,
        timeout=15,
        capture_output=True,
    )
    return {"imageUrl": f"/renders/{file_id}", "model": "ffmpeg-editorial (zero-key)"}


@app.post("/tts")
def synthesize_tts(req: TtsRequest):
    file_id = f"aud_{uuid.uuid4().hex[:12]}.wav"
    out_file = STORAGE_DIR / file_id
    local_tts = os.getenv("LOCAL_TTS_URL", "").strip().rstrip("/")
    if local_tts:
        try:
            with httpx.Client(timeout=20.0) as client:
                r = client.post(
                    f"{local_tts}/v1/audio/speech",
                    json={"model": "kokoro-82m", "input": req.text, "voice": "af_bella", "response_format": "wav"},
                )
                if r.status_code == 200 and len(r.content) > 256:
                    out_file.write_bytes(r.content)
                    return {"audioUrl": f"/renders/{file_id}", "model": "kokoro-82m", "durationSec": req.seconds}
        except Exception:  # noqa: BLE001
            pass

    dur = min(18, max(4, round(req.seconds / 4)))
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=220:sample_rate=44100:duration={dur}",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=330:sample_rate=44100:duration={dur}",
            "-filter_complex",
            f"[0:a][1:a]amix=inputs=2:duration=shortest,afade=t=in:st=0:d=0.4,afade=t=out:st={max(0.5, dur - 0.5)}:d=0.5,volume=0.14[aout]",
            "-map",
            "[aout]",
            "-ac",
            "2",
            str(out_file),
        ],
        check=True,
        timeout=15,
        capture_output=True,
    )
    return {"audioUrl": f"/renders/{file_id}", "model": "ffmpeg-synth-audio (zero-key)", "durationSec": dur}


@app.post("/render")
def start_render(req: RenderRequest):
    if len(JOBS) > 200:
        raise HTTPException(status_code=429, detail="Render queue capacity reached.")
    job_id = f"rnd_{uuid.uuid4().hex[:12]}"
    JOBS[job_id] = {
        "jobId": job_id,
        "status": "queued",
        "title": req.title,
        "durationSec": req.seconds,
        "createdAt": time.time(),
    }
    _execute_render_job(job_id, req)
    return JOBS[job_id]


@app.get("/render/{job_id}")
def get_render(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Render job not found.")
    return job


@app.get("/renders/{file_name}")
def download_render(file_name: str):
    allowed_ext = (".mp4", ".png", ".jpg", ".wav", ".mp3")
    if "/" in file_name or ".." in file_name or not file_name.endswith(allowed_ext):
        raise HTTPException(status_code=400, detail="Invalid render filename.")
    target = (STORAGE_DIR / file_name).resolve()
    if not str(target).startswith(str(STORAGE_DIR.resolve())) or not target.exists():
        raise HTTPException(status_code=404, detail="Render file not found.")
    media = (
        "image/png"
        if file_name.endswith(".png")
        else "image/jpeg"
        if file_name.endswith(".jpg")
        else "audio/wav"
        if file_name.endswith(".wav")
        else "audio/mpeg"
        if file_name.endswith(".mp3")
        else "video/mp4"
    )
    return FileResponse(target, media_type=media)


@app.post("/crypto/keygen")
def crypto_keygen():
    pub, priv = generate_ed25519_keypair()
    return {"algorithm": "Ed25519", "publicKeyPem": pub, "privateKeyPem": priv}


@app.post("/crypto/sign")
def crypto_sign(payload: Dict[str, Any]):
    sig = sign_envelope(payload["envelope"], payload["privateKeyPem"])
    return {"signature": sig}


@app.post("/crypto/verify")
def crypto_verify(req: VerifyEnvelopeRequest):
    agents = set(req.registeredAgents) if req.registeredAgents is not None else None
    ok, reason = verify_envelope(req.envelope, req.publicKeyPem, agents)
    if not ok:
        raise HTTPException(status_code=422, detail=reason)
    return {"valid": True, "reason": reason}


@app.post("/embeddings")
def create_embedding(req: EmbeddingRequest):
    return embed_text(req.text)


@app.post("/grpc/health")
def grpc_health_bridge():
    return {"status": "SERVING", "transport": "http-bridge", "version": "2.0.0", "zeroKeyReady": True}


@app.post("/grpc/run")
def grpc_run_bridge(body: Dict[str, Any]):
    payload = body.get("payload", {})
    try:
        res = generate_text(str(payload.get("objective", "")), "Jsi agent NEXUS X OS.")
        return {"status": "OK", "output": res}
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=501, detail=str(exc)) from exc
