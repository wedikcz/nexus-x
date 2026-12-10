import React, { useState } from 'react';
import { Clapperboard, Film, Image as ImageIcon, Sparkles, Volume2 } from 'lucide-react';
import type { RenderJob, StudioStoryboard } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { ErrorState } from '../components/States.tsx';

function createEditableTemplate(
  topic: string,
  format: 'Shorts' | 'TikTok' | 'Reels',
  seconds: 30 | 45 | 60
): StudioStoryboard {
  const cleanTopic = topic.trim() || 'Autonomní AI agenti s Ed25519 bez API klíčů';
  return {
    title: cleanTopic,
    topic: cleanTopic,
    format,
    seconds,
    hook: `STOP: Proč platit API klíče, když ${cleanTopic} běží lokálně zdarma?`,
    scenes: [
      {
        index: 1,
        timeRange: '0-5s',
        visual: 'Kontrastní tmavý záběr control room terminálu s Ed25519 verifikací',
        caption: '0 Kč za API · Lokální Open-Weight jádro',
        voiceover: `Ukážeme si, jak ${cleanTopic} běží kompletně bez placených klíčů.`,
      },
      {
        index: 2,
        timeRange: '5-15s',
        visual: 'Schéma 16 agentů ve 4 vrstvách s váženým konsensem 0.66',
        caption: '16 agentů · 4 vrstvy · Veto ochrana',
        voiceover: 'Každý krok podepisuje Ed25519 obálky a ověřuje zdroje přes OSINT.',
      },
      {
        index: 3,
        timeRange: `15-${seconds}s`,
        visual: 'Export Markdown artefaktu a render výsledného MP4 videa',
        caption: 'Plná kontrola · RAG · Export ZIP/MP4',
        voiceover: 'Výsledky zůstávají pod vaší kontrolou v lokálním úložišti.',
      },
    ],
    cta: 'Otevřete NEXUS X OS a spusťte vlastní misi bez klíčů.',
    thumbnailPrompt: `Editorial cybernetic control room frame, high contrast dark carbon background, acid lime light bars, topic: ${cleanTopic}`,
  };
}

export function StudioPage() {
  const { apiFetch, refreshGlobal } = useNexus();
  const [topic, setTopic] = useState('');
  const [format, setFormat] = useState<'Shorts' | 'TikTok' | 'Reels'>('Shorts');
  const [seconds, setSeconds] = useState<30 | 45 | 60>(30);
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [storyboard, setStoryboard] = useState<StudioStoryboard | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string>('/src/assets/images/studio_default_frame_1796881692954.jpg');
  const [thumbnailModel, setThumbnailModel] = useState<string>('');
  const [audioUrl, setAudioUrl] = useState<string>('');
  const [audioModel, setAudioModel] = useState<string>('');
  const [renderJob, setRenderJob] = useState<RenderJob | null>(null);
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');
  const [busyAction, setBusyAction] = useState<'storyboard' | 'thumb' | 'audio' | 'render' | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const handleGenerateStoryboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (topic.trim().length < 3 || busyAction) return;
    setBusyAction('storyboard');
    setState('loading');
    setErrorMsg('');
    try {
      const res = await apiFetch<{ storyboard: StudioStoryboard }>('/api/studio/storyboard', {
        method: 'POST',
        body: JSON.stringify({ topic: topic.trim(), format, seconds }),
      });
      setStoryboard(res.storyboard);
      setRenderJob(null);
      setAudioUrl('');
      setState('ready');
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setState('error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadTemplate = () => {
    const sb = createEditableTemplate(topic, format, seconds);
    setStoryboard(sb);
    setRenderJob(null);
    setErrorMsg('');
  };

  const handleGenerateThumbnail = async () => {
    if (!storyboard || busyAction) return;
    setBusyAction('thumb');
    setErrorMsg('');
    try {
      const res = await apiFetch<{ imageUrl: string; model: string }>('/api/studio/thumbnail', {
        method: 'POST',
        body: JSON.stringify({
          prompt: storyboard.thumbnailPrompt,
          title: storyboard.title,
          aspectRatio,
        }),
      });
      setThumbnailUrl(res.imageUrl);
      setThumbnailModel(res.model);
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateAudio = async () => {
    if (!storyboard || busyAction) return;
    setBusyAction('audio');
    setErrorMsg('');
    try {
      const scriptText = [
        storyboard.hook,
        ...storyboard.scenes.map((s) => s.voiceover),
        storyboard.cta,
      ].join(' ');
      const res = await apiFetch<{ audioUrl: string; model: string }>('/api/studio/voiceover', {
        method: 'POST',
        body: JSON.stringify({
          title: storyboard.title,
          text: scriptText,
          seconds: storyboard.seconds,
        }),
      });
      setAudioUrl(res.audioUrl);
      setAudioModel(res.model);
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRenderMp4 = async () => {
    if (!storyboard || busyAction) return;
    setBusyAction('render');
    setErrorMsg('');
    try {
      const job = await apiFetch<RenderJob>('/api/studio/render', {
        method: 'POST',
        body: JSON.stringify({
          title: storyboard.title,
          seconds: storyboard.seconds,
          hook: storyboard.hook,
          cta: storyboard.cta,
          imageUrl: thumbnailUrl,
          audioUrl: audioUrl || undefined,
          scenes: storyboard.scenes,
        }),
      });
      setRenderJob(job);
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl min-w-0" data-testid="studio-page" data-state={state}>
      <section className="nexus-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">Multimodální Video & Media Studio</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Storyboard (30/45/60 s) · Open-Weight Image (FLUX / FFmpeg) · Audio / TTS · Multi-Scene MP4 bez API klíčů
            </p>
          </div>
          <button
            type="button"
            onClick={handleLoadTemplate}
            className="nexus-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-lime)]" aria-hidden="true" />
            Načíst rychlou šablonu
          </button>
        </div>

        <form onSubmit={(e) => void handleGenerateStoryboard(e)} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6">
            <label htmlFor="studio-topic" className="sr-only">
              Téma videa
            </label>
            <input
              id="studio-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Např. Jak funguje kryptografické podepisování Ed25519 mezi AI agenty"
              className="nexus-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="studio-format" className="sr-only">
              Formát
            </label>
            <select
              id="studio-format"
              value={format}
              onChange={(e) => setFormat(e.target.value as 'Shorts' | 'TikTok' | 'Reels')}
              className="nexus-input w-full px-3 py-2 text-sm"
            >
              <option value="Shorts">YouTube Shorts</option>
              <option value="TikTok">TikTok</option>
              <option value="Reels">Instagram Reels</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label htmlFor="studio-seconds" className="sr-only">
              Délka v sekundách
            </label>
            <select
              id="studio-seconds"
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value) as 30 | 45 | 60)}
              className="nexus-input w-full px-3 py-2 text-sm"
            >
              <option value={30}>30 s</option>
              <option value={45}>45 s</option>
              <option value={60}>60 s</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={busyAction !== null || topic.trim().length < 3}
              className="nexus-btn-primary w-full px-4 py-2 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Clapperboard className="w-4 h-4" aria-hidden="true" />
              {busyAction === 'storyboard' ? 'Tvořím...' : 'Storyboard'}
            </button>
          </div>
        </form>
      </section>

      {errorMsg && <ErrorState message={errorMsg} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-4">
          {!storyboard ? (
            <div className="nexus-surface p-8 text-center text-sm text-[var(--text-muted)]">
              Zadejte téma výše pro AI storyboard nebo klikněte na <strong>Načíst rychlou šablonu</strong> a ihned vyzkoušejte generování obrazu, zvuku a MP4.
            </div>
          ) : (
            <div className="nexus-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-mono-tabular text-[var(--accent-lime)]">
                    {storyboard.format} · {storyboard.seconds} s
                  </div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">{storyboard.title}</h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Poměr stran obrázku"
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1')}
                    className="nexus-input px-2 py-1.5 text-xs font-mono-tabular"
                  >
                    <option value="9:16">9:16</option>
                    <option value="16:9">16:9</option>
                    <option value="1:1">1:1</option>
                  </select>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleGenerateThumbnail()}
                    className="nexus-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    {busyAction === 'thumb' ? 'Generuji...' : 'Generovat obraz'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleGenerateAudio()}
                    className="nexus-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {busyAction === 'audio' ? 'Syntetizuji...' : 'Generovat audio'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleRenderMp4()}
                    className="nexus-btn-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    {busyAction === 'render' ? 'Renderuji MP4...' : 'Renderovat MP4'}
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-1">
                <div className="font-semibold text-[var(--text-primary)]">Hook (funguje bez zvuku)</div>
                <div className="text-[var(--text-secondary)]">{storyboard.hook}</div>
              </div>

              <div className="space-y-2.5">
                {storyboard.scenes.map((scene) => (
                  <div
                    key={scene.index}
                    className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-1"
                  >
                    <div className="font-mono-tabular text-[var(--accent-lime)]">
                      Záběr {scene.index} · {scene.timeRange}
                    </div>
                    <div className="text-[var(--text-primary)]">
                      <strong>Obraz:</strong> {scene.visual}
                    </div>
                    <div className="text-[var(--text-secondary)]">
                      <strong>Titulky:</strong> {scene.caption}
                    </div>
                    <div className="text-[var(--text-muted)]">
                      <strong>Voiceover:</strong> {scene.voiceover}
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-1">
                <div>
                  <strong className="text-[var(--text-primary)]">CTA:</strong>{' '}
                  <span className="text-[var(--text-secondary)]">{storyboard.cta}</span>
                </div>
                <div>
                  <strong className="text-[var(--text-primary)]">Thumbnail prompt:</strong>{' '}
                  <span className="text-[var(--text-muted)]">{storyboard.thumbnailPrompt}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 space-y-4">
          <div className="nexus-surface p-4 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Náhled & Multimodální Výstup</h3>
            {renderJob?.videoUrl ? (
              <div className="space-y-2">
                <video
                  controls
                  src={renderJob.videoUrl}
                  className="w-full rounded-lg border border-[var(--border-hairline)] aspect-[9/16] bg-black"
                />
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)] font-mono-tabular">
                  <span>Engine: {renderJob.engine}</span>
                  <a href={renderJob.videoUrl} download className="text-[var(--accent-lime)] underline">
                    Stáhnout MP4
                  </a>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <img
                  src={thumbnailUrl}
                  alt={storyboard?.title || 'Studio preview'}
                  referrerPolicy="no-referrer"
                  className="w-full aspect-[9/16] object-cover rounded-lg border border-[var(--border-hairline)]"
                />
                {thumbnailModel && (
                  <div className="flex items-center justify-between text-xs font-mono-tabular text-[var(--text-muted)]">
                    <span className="truncate">{thumbnailModel}</span>
                    <a href={thumbnailUrl} download className="text-[var(--accent-lime)] underline shrink-0">
                      Stáhnout PNG
                    </a>
                  </div>
                )}
              </div>
            )}

            {audioUrl && (
              <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                <div className="flex items-center justify-between text-xs font-mono-tabular text-[var(--text-muted)]">
                  <span>Audio: {audioModel}</span>
                  <a href={audioUrl} download className="text-[var(--accent-lime)] underline">
                    Stáhnout WAV
                  </a>
                </div>
                <audio controls src={audioUrl} className="w-full" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
