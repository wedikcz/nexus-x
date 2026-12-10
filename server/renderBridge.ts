import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { RenderJob, StoryboardScene } from '../src/shared/types.ts';
import { store } from './store.ts';

const execFileAsync = promisify(execFile);
const RENDERS_DIR = path.resolve(process.cwd(), '.data', 'renders');
fs.mkdirSync(RENDERS_DIR, { recursive: true });

export function getRendersDir(): string {
  return RENDERS_DIR;
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ')
    .slice(0, 68);
}

function wrapText(text: string, maxChars = 22): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

function getFontPath(): string {
  const candidates = [
    '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[1];
}

export async function renderStoryboardVideo(params: {
  title: string;
  seconds: 30 | 45 | 60;
  hook: string;
  scenes: StoryboardScene[];
  cta: string;
  imageUrl?: string;
  audioUrl?: string;
}): Promise<RenderJob> {
  const jobId = `rnd_${crypto.randomBytes(6).toString('hex')}`;
  const renderServiceUrl = process.env.RENDER_SERVICE_URL?.trim();

  // 1. Try external Python FastAPI render microservice if configured & reachable
  if (renderServiceUrl) {
    try {
      const resp = await fetch(`${renderServiceUrl.replace(/\/$/, '')}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(10_000),
      });
      if (resp.ok) {
        const remote = (await resp.json()) as { jobId: string; status: RenderJob['status']; videoUrl?: string };
        const job: RenderJob = {
          jobId: remote.jobId || jobId,
          status: remote.status || 'done',
          videoUrl: remote.videoUrl
            ? remote.videoUrl.startsWith('http')
              ? remote.videoUrl
              : `${renderServiceUrl.replace(/\/$/, '')}${remote.videoUrl}`
            : undefined,
          engine: 'fastapi',
          durationSec: params.seconds,
          createdAt: Date.now(),
        };
        store.upsertRenderJob(job);
        return job;
      }
    } catch {
      // Fall back to local multi-scene ffmpeg renderer
    }
  }

  // 2. Local multi-scene /usr/bin/ffmpeg renderer (Hook -> Scenes -> CTA + audio track)
  const ffmpegBin = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
  const outPath = path.join(RENDERS_DIR, `${jobId}.mp4`);
  const font = getFontPath();

  const segments: Array<{ tag: string; heading: string; caption: string; dur: number }> = [
    { tag: 'HOOK // 0s', heading: params.title, caption: params.hook, dur: 2 },
    ...params.scenes.slice(0, 5).map((s) => ({
      tag: `ZÁBĚR ${s.index} · ${s.timeRange}`,
      heading: s.caption || params.title,
      caption: s.visual || s.voiceover,
      dur: 2,
    })),
    { tag: 'CTA // ZÁVĚR', heading: params.cta, caption: 'NEXUS X OS · OPEN-WEIGHT STUDIO', dur: 2 },
  ];

  const totalDur = segments.reduce((acc, s) => acc + s.dur, 0);
  const job: RenderJob = {
    jobId,
    status: 'rendering',
    engine: 'local-ffmpeg',
    durationSec: totalDur,
    createdAt: Date.now(),
  };
  store.upsertRenderJob(job);

  // Resolve optional background image poster
  let posterPath = path.resolve(process.cwd(), 'src/assets/images/studio_default_frame_1796881692954.jpg');
  if (params.imageUrl?.startsWith('/api/renders/')) {
    const file = path.basename(params.imageUrl);
    const cand = path.join(RENDERS_DIR, file);
    if (fs.existsSync(cand)) posterPath = cand;
  } else if (params.imageUrl?.startsWith('/src/assets/')) {
    const cand = path.resolve(process.cwd(), params.imageUrl.slice(1));
    if (fs.existsSync(cand)) posterPath = cand;
  } else if (params.imageUrl?.startsWith('data:image/')) {
    const b64 = params.imageUrl.split(',')[1];
    if (b64) {
      const tmpImg = path.join(RENDERS_DIR, `${jobId}_poster.png`);
      fs.writeFileSync(tmpImg, Buffer.from(b64, 'base64'));
      posterPath = tmpImg;
    }
  }

  // Resolve optional synthesized voiceover WAV
  let audioFile: string | null = null;
  if (params.audioUrl?.startsWith('/api/renders/')) {
    const cand = path.join(RENDERS_DIR, path.basename(params.audioUrl));
    if (fs.existsSync(cand)) audioFile = cand;
  }

  const segFiles: string[] = [];
  const concatTxt = path.join(RENDERS_DIR, `${jobId}_concat.txt`);

  try {
    const hasPoster = fs.existsSync(posterPath);
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const segPath = path.join(RENDERS_DIR, `${jobId}_seg_${i}.mp4`);
      const progressW = Math.max(40, Math.round(((i + 1) / segments.length) * 616));
      const headLines = wrapText(seg.heading, 19);
      const capLines = wrapText(seg.caption, 28);

      const vfParts: string[] = [
        hasPoster
          ? 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,gblur=sigma=16,eq=brightness=-0.34:contrast=1.05'
          : 'format=yuv420p',
        'drawbox=x=32:y=360:w=656:h=560:color=#090b0e@0.92:t=fill',
        'drawbox=x=32:y=360:w=656:h=560:color=#b8ff3b@0.45:t=2',
        `drawbox=x=52:y=1200:w=616:h=8:color=#ffffff@0.15:t=fill`,
        `drawbox=x=52:y=1200:w=${progressW}:h=8:color=#b8ff3b@0.95:t=fill`,
        `drawtext=fontfile=${font}:text='${escapeDrawtext(seg.tag)}':fontcolor=#b8ff3b:fontsize=24:x=56:y=398`,
      ];

      headLines.forEach((line, lIdx) => {
        vfParts.push(
          `drawtext=fontfile=${font}:text='${escapeDrawtext(line)}':fontcolor=#eef2f6:fontsize=40:x=56:y=${480 + lIdx * 52}`
        );
      });

      capLines.forEach((line, lIdx) => {
        vfParts.push(
          `drawtext=fontfile=${font}:text='${escapeDrawtext(line)}':fontcolor=#a8b3c2:fontsize=24:x=56:y=${690 + lIdx * 34}`
        );
      });

      vfParts.push('format=yuv420p');

      const segArgs = hasPoster
        ? ['-y', '-loop', '1', '-t', String(seg.dur), '-i', posterPath, '-vf', vfParts.join(','), '-c:v', 'libx264', '-preset', 'ultrafast', '-r', '24', '-an', segPath]
        : ['-y', '-f', 'lavfi', '-i', `color=c=#090b0e:s=720x1280:d=${seg.dur}`, '-vf', vfParts.join(','), '-c:v', 'libx264', '-preset', 'ultrafast', '-r', '24', '-an', segPath];

      await execFileAsync(ffmpegBin, segArgs, { timeout: 20_000 });
      segFiles.push(segPath);
    }

    fs.writeFileSync(
      concatTxt,
      segFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8'
    );

    const finalArgs = audioFile
      ? [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatTxt,
          '-stream_loop',
          '-1',
          '-i',
          audioFile,
          '-t',
          String(totalDur),
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-shortest',
          '-movflags',
          '+faststart',
          outPath,
        ]
      : [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatTxt,
          '-f',
          'lavfi',
          '-i',
          `sine=frequency=220:sample_rate=44100:duration=${totalDur}`,
          '-af',
          'volume=0.06',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-shortest',
          '-movflags',
          '+faststart',
          outPath,
        ];

    await execFileAsync(ffmpegBin, finalArgs, { timeout: 25_000 });

    // Cleanup intermediate segment files
    for (const f of segFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    if (fs.existsSync(concatTxt)) fs.unlinkSync(concatTxt);

    job.status = 'done';
    job.videoUrl = `/api/renders/${jobId}.mp4`;
    store.upsertRenderJob(job);
    return job;
  } catch (err) {
    for (const f of segFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    if (fs.existsSync(concatTxt)) fs.unlinkSync(concatTxt);
    job.status = 'failed';
    job.error = `Render služba selhala: ${err instanceof Error ? err.message : String(err)}`;
    store.upsertRenderJob(job);
    throw new Error(job.error);
  }
}
