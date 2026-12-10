import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  GoogleGenAI,
  type FunctionDeclaration,
  type Schema,
  Type,
} from '@google/genai';
import { MODEL_PRICING } from '../src/shared/registry.ts';
import type { ChatAttachment, ProviderMode, ToolCallTrace } from '../src/shared/types.ts';
import { store } from './store.ts';

const execFileAsync = promisify(execFile);
const HF_CACHE_DIR = process.env.HF_CACHE_DIR?.trim() || '/tmp/nexus-hf-cache';
const RENDERS_DIR = path.resolve(process.cwd(), '.data', 'renders');
fs.mkdirSync(HF_CACHE_DIR, { recursive: true });
fs.mkdirSync(RENDERS_DIR, { recursive: true });
const LEGACY_WORKSPACE_HF = path.resolve(process.cwd(), '.data', 'hf-cache');
if (fs.existsSync(LEGACY_WORKSPACE_HF)) {
  try {
    fs.rmSync(LEGACY_WORKSPACE_HF, { recursive: true, force: true });
  } catch {
    // ignore cleanup failure
  }
}

export class LlmAdapterError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly traceId: string,
    public readonly code: string
  ) {
    super(message);
    this.name = 'LlmAdapterError';
  }
}

export type ActiveEngine = 'ollama' | 'embedded-onnx' | 'gemini';

const ONNX_DEFAULT_TEXT_MODEL = 'onnx-community/Qwen2.5-0.5B-Instruct';
const ONNX_DEFAULT_EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2';

// Cached pipelines so weights load once in process memory
type TextGenPipeline = (
  messages: Array<{ role: string; content: string }>,
  options: Record<string, unknown>
) => Promise<Array<{ generated_text: Array<{ role: string; content: string }> | string }>>;

type EmbedPipeline = (
  text: string,
  options: { pooling: 'mean'; normalize: boolean }
) => Promise<{ data: Float32Array | number[] }>;

let embedderPromise: Promise<EmbedPipeline> | null = null;
let onnxTextPromise: Promise<TextGenPipeline> | null = null;
let onnxTextReady = false;
let onnxEmbedReady = false;

let lastOllamaProbe: { checkedAt: number; url: string; online: boolean; models: string[] } = {
  checkedAt: 0,
  url: '',
  online: false,
  models: [],
};

export function getDefaultModel(): string {
  const settings = store.getSettings();
  if (settings.providerMode === 'gemini' && isGeminiConfigured()) {
    return process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
  }
  if (settings.providerMode === 'embedded-onnx') {
    return ONNX_DEFAULT_TEXT_MODEL;
  }
  return settings.openWeightModel || process.env.OPEN_WEIGHT_TEXT_MODEL?.trim() || 'qwen3:8b';
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function isLlmConfigured(): boolean {
  // Zero-key Open-Weight mode is always ready (Ollama or built-in ONNX CPU weights)
  const mode = store.getSettings().providerMode;
  if (mode === 'gemini') return isGeminiConfigured();
  return true;
}

export async function probeLocalOllama(force = false): Promise<{
  online: boolean;
  url: string;
  models: string[];
}> {
  const settings = store.getSettings();
  const baseUrl = (settings.localLlmUrl || process.env.LOCAL_LLM_BASE_URL || 'http://127.0.0.1:11434/v1').replace(/\/$/, '');
  const now = Date.now();
  if (!force && lastOllamaProbe.url === baseUrl && now - lastOllamaProbe.checkedAt < 10_000) {
    return { online: lastOllamaProbe.online, url: lastOllamaProbe.url, models: lastOllamaProbe.models };
  }

  try {
    const resp = await fetch(`${baseUrl}/models`, {
      signal: AbortSignal.timeout(700),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean);
      lastOllamaProbe = { checkedAt: now, url: baseUrl, online: true, models };
      return { online: true, url: baseUrl, models };
    }
  } catch {
    // offline or not started
  }
  lastOllamaProbe = { checkedAt: now, url: baseUrl, online: false, models: [] };
  return { online: false, url: baseUrl, models: [] };
}

export async function resolveActiveEngine(traceId: string): Promise<{
  engine: ActiveEngine;
  model: string;
  baseUrl?: string;
  providerMode: ProviderMode;
}> {
  const settings = store.getSettings();
  const mode = settings.providerMode;

  if (mode === 'gemini') {
    if (!isGeminiConfigured()) {
      throw new LlmAdapterError(
        'Režim gemini vyžaduje platný GEMINI_API_KEY nebo přepnutí na bezklíčový režim open-weight v Nastavení.',
        501,
        traceId,
        'GEMINI_KEY_MISSING'
      );
    }
    return {
      engine: 'gemini',
      model: process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen',
      providerMode: mode,
    };
  }

  if (mode === 'ollama' || mode === 'open-weight') {
    const probe = await probeLocalOllama();
    if (probe.online) {
      const requested = settings.openWeightModel || 'qwen3:8b';
      const chosen =
        probe.models.includes(requested) || probe.models.length === 0 ? requested : probe.models[0];
      return {
        engine: 'ollama',
        model: chosen,
        baseUrl: probe.url,
        providerMode: mode,
      };
    }
    if (mode === 'ollama') {
      throw new LlmAdapterError(
        `Lokální Ollama / OpenAI-compatible server na ${probe.url} neodpovídá. Spusťte "ollama serve" a "ollama pull ${settings.openWeightModel}" nebo přepněte režim na open-weight / embedded-onnx.`,
        503,
        traceId,
        'OLLAMA_OFFLINE'
      );
    }
  }

  return {
    engine: 'embedded-onnx',
    model: ONNX_DEFAULT_TEXT_MODEL,
    providerMode: mode,
  };
}

export async function getRuntimeCapabilities() {
  const settings = store.getSettings();
  const probe = await probeLocalOllama();
  return {
    providerMode: settings.providerMode,
    zeroKeyReady: true,
    ollamaOnline: probe.online,
    ollamaUrl: probe.url,
    ollamaModels: probe.models,
    embeddedTextModel: ONNX_DEFAULT_TEXT_MODEL,
    embeddedEmbedModel: ONNX_DEFAULT_EMBED_MODEL,
    onnxTextReady,
    onnxEmbedReady,
    localImageConfigured: Boolean(settings.localImageUrl),
    localTtsConfigured: Boolean(settings.localTtsUrl),
    geminiConfigured: isGeminiConfigured(),
    defaultModel: probe.online ? settings.openWeightModel : ONNX_DEFAULT_TEXT_MODEL,
  };
}

function getGeminiClient(traceId: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new LlmAdapterError('Chybí GEMINI_API_KEY.', 501, traceId, 'LLM_NOT_CONFIGURED');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function getEmbedderPipeline(): Promise<EmbedPipeline> {
  if (!embedderPromise) {
    embedderPromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = HF_CACHE_DIR;
      if (env.backends?.onnx?.wasm) {
        env.backends.onnx.wasm.numThreads = 2;
      }
      const pipe = await pipeline('feature-extraction', ONNX_DEFAULT_EMBED_MODEL, { dtype: 'q8' });
      onnxEmbedReady = true;
      return pipe as unknown as EmbedPipeline;
    })();
  }
  return embedderPromise;
}

async function getOnnxTextPipeline(): Promise<TextGenPipeline> {
  if (!onnxTextPromise) {
    onnxTextPromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = HF_CACHE_DIR;
      if (env.backends?.onnx?.wasm) {
        env.backends.onnx.wasm.numThreads = 2;
      }
      const pipe = await pipeline('text-generation', ONNX_DEFAULT_TEXT_MODEL, { dtype: 'q4' });
      onnxTextReady = true;
      return pipe as unknown as TextGenPipeline;
    })();
  }
  return onnxTextPromise;
}

export function computeCostCzk(modelId: string, tokensIn: number, tokensOut: number): number {
  const spec = MODEL_PRICING.find((m) => m.id === modelId);
  if (!spec) return 0; // Open-weight local models cost 0 CZK
  const cost = (tokensIn / 1000) * spec.inputCzkPer1k + (tokensOut / 1000) * spec.outputCzkPer1k;
  return Math.round(cost * 10000) / 10000;
}

export function extractJsonFromText<T>(rawText: string): T | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  // Strip DeepSeek/Qwen <think>...</think> blocks cleanly before JSON parsing
  const withoutThink = trimmed.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const candidates = [withoutThink, trimmed];
  for (const cand of candidates) {
    if (!cand) continue;
    try {
      return JSON.parse(cand) as T;
    } catch {
      const fenced = cand.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fenced?.[1]) {
        try {
          return JSON.parse(fenced[1].trim()) as T;
        } catch {
          // continue
        }
      }
      const firstBrace = cand.indexOf('{');
      const lastBrace = cand.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          return JSON.parse(cand.slice(firstBrace, lastBrace + 1)) as T;
        } catch {
          // continue
        }
      }
      const firstBracket = cand.indexOf('[');
      const lastBracket = cand.lastIndexOf(']');
      if (firstBracket !== -1 && lastBracket > firstBracket) {
        try {
          return JSON.parse(cand.slice(firstBracket, lastBracket + 1)) as T;
        } catch {
          // continue
        }
      }
    }
  }
  return null;
}

function buildSchemaHint(schema: Schema): string {
  const props = (schema.properties ?? {}) as Record<string, { type?: unknown; enum?: unknown[] }>;
  const keys = Object.keys(props);
  const desc = keys
    .map((k) => {
      const p = props[k];
      if (Array.isArray(p?.enum)) return `"${k}": ${p.enum.map((v) => `"${String(v)}"`).join(' | ')}`;
      return `"${k}"`;
    })
    .join(', ');
  return `Vrať výhradně validní JSON objekt s klíči { ${desc} } bez vysvětlení okolo.`;
}

function summarizeAttachmentsForPrompt(attachments?: ChatAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  const parts: string[] = [];
  for (const att of attachments) {
    if (att.kind === 'text' && att.textContent) {
      parts.push(`[ATTACHED FILE: ${att.name} (${att.mime}, ${att.sizeBytes} B)]\n${att.textContent.slice(0, 3500)}\n[/ATTACHED FILE]`);
    } else if (att.kind === 'image') {
      const sha = att.dataUrl ? crypto.createHash('sha256').update(att.dataUrl).digest('hex').slice(0, 12) : 'n/a';
      parts.push(`[ATTACHED IMAGE: ${att.name}, mime=${att.mime}, size=${att.sizeBytes} B, sha256=${sha}]`);
    }
  }
  return parts.length > 0 ? `\n\n--- PŘILOŽENÉ MULTIMODÁLNÍ VSTUPY ---\n${parts.join('\n')}` : '';
}

async function callOllamaChat(params: {
  baseUrl: string;
  model: string;
  messages: Array<{ role: string; content: unknown }>;
  tools?: Array<{ type: 'function'; function: { name: string; description: string; parameters: unknown } }>;
  jsonMode?: boolean;
  maxTokens?: number;
  traceId: string;
}): Promise<{
  text: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  tokensIn: number;
  tokensOut: number;
}> {
  const resp = await fetch(`${params.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ollama',
    },
    body: JSON.stringify({
      model: params.model,
      messages: params.messages,
      temperature: 0.2,
      max_tokens: params.maxTokens ?? 1800,
      ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(params.tools && params.tools.length > 0 ? { tools: params.tools } : {}),
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new LlmAdapterError(
      `Lokální open-weight runtime vrátil HTTP ${resp.status}: ${errBody.slice(0, 200)}`,
      502,
      params.traceId,
      'OLLAMA_HTTP_ERROR'
    );
  }
  const json = (await resp.json()) as {
    choices?: Array<{
      message?: {
        content?: string;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const msg = json.choices?.[0]?.message;
  const text = (msg?.content ?? '').trim();
  const rawCalls = msg?.tool_calls ?? [];
  const toolCalls = rawCalls
    .filter((c) => c.function?.name)
    .map((c, i) => {
      let args: Record<string, unknown> = {};
      try {
        args = c.function?.arguments ? (JSON.parse(c.function.arguments) as Record<string, unknown>) : {};
      } catch {
        args = {};
      }
      return {
        id: c.id || `tc_${i}`,
        name: c.function!.name!,
        args,
      };
    });

  return {
    text,
    toolCalls,
    tokensIn: json.usage?.prompt_tokens ?? 300,
    tokensOut: json.usage?.completion_tokens ?? Math.ceil(text.length / 4),
  };
}

async function callEmbeddedOnnxText(params: {
  messages: Array<{ role: string; content: string }>;
  maxNewTokens?: number;
  traceId: string;
}): Promise<{ text: string; tokensIn: number; tokensOut: number }> {
  try {
    const pipe = await getOnnxTextPipeline();
    const out = await pipe(params.messages, {
      max_new_tokens: params.maxNewTokens ?? 320,
      do_sample: false,
      return_full_text: false,
    });
    const first = out?.[0]?.generated_text;
    const text =
      typeof first === 'string'
        ? first.trim()
        : Array.isArray(first)
          ? String(first.at(-1)?.content ?? '').trim()
          : '';
    if (!text) {
      throw new LlmAdapterError('Lokální ONNX model vrátil prázdnou odpověď.', 502, params.traceId, 'ONNX_EMPTY');
    }
    const promptChars = params.messages.reduce((acc, m) => acc + m.content.length, 0);
    return {
      text,
      tokensIn: Math.ceil(promptChars / 4),
      tokensOut: Math.ceil(text.length / 4),
    };
  } catch (err) {
    if (err instanceof LlmAdapterError) throw err;
    throw new LlmAdapterError(
      `Lokální ONNX inference selhala: ${err instanceof Error ? err.message : String(err)}`,
      502,
      params.traceId,
      'ONNX_FAILED'
    );
  }
}

export interface LlmTextResponse {
  text: string;
  model: string;
  engine: ActiveEngine;
  tokensIn: number;
  tokensOut: number;
  costCzk: number;
  latencyMs: number;
}

export async function callLlmText(params: {
  prompt: string;
  systemInstruction: string;
  model?: string;
  traceId: string;
  useGoogleSearch?: boolean;
  attachments?: ChatAttachment[];
  maxTokens?: number;
}): Promise<LlmTextResponse> {
  const started = Date.now();
  const resolved = await resolveActiveEngine(params.traceId);
  const attachText = summarizeAttachmentsForPrompt(params.attachments);
  const fullPrompt = `${params.prompt}${attachText}`;

  if (resolved.engine === 'ollama') {
    const settings = store.getSettings();
    const hasImages = Boolean(params.attachments?.some((a) => a.kind === 'image' && a.dataUrl));
    const chosenModel = hasImages
      ? settings.visionModel || 'qwen2.5-vl:7b'
      : params.model && !params.model.startsWith('gemini-') && !params.model.startsWith('onnx-')
        ? params.model
        : resolved.model;

    const userContent: unknown = hasImages
      ? [
          { type: 'text', text: fullPrompt },
          ...(params.attachments ?? [])
            .filter((a) => a.kind === 'image' && a.dataUrl)
            .map((a) => ({ type: 'image_url', image_url: { url: a.dataUrl! } })),
        ]
      : fullPrompt;

    const out = await callOllamaChat({
      baseUrl: resolved.baseUrl!,
      model: chosenModel,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: userContent },
      ],
      maxTokens: params.maxTokens ?? 1600,
      traceId: params.traceId,
    });
    const text = out.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() || out.text;
    return {
      text,
      model: chosenModel,
      engine: 'ollama',
      tokensIn: out.tokensIn,
      tokensOut: out.tokensOut,
      costCzk: 0,
      latencyMs: Date.now() - started,
    };
  }

  if (resolved.engine === 'embedded-onnx') {
    const out = await callEmbeddedOnnxText({
      messages: [
        { role: 'system', content: `${params.systemInstruction}\nOdpověz stručně, věcně a v češtině.` },
        { role: 'user', content: fullPrompt.slice(0, 3200) },
      ],
      maxNewTokens: Math.min(360, params.maxTokens ?? 320),
      traceId: params.traceId,
    });
    return {
      text: out.text,
      model: ONNX_DEFAULT_TEXT_MODEL,
      engine: 'embedded-onnx',
      tokensIn: out.tokensIn,
      tokensOut: out.tokensOut,
      costCzk: 0,
      latencyMs: Date.now() - started,
    };
  }

  // Optional Gemini cloud override
  const ai = getGeminiClient(params.traceId);
  const model = resolved.model;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: fullPrompt,
        config: {
          systemInstruction: params.systemInstruction,
          seed: attempt === 0 ? 42 : 107,
          ...(params.useGoogleSearch ? { tools: [{ googleSearch: {} }] } : {}),
        },
      });
      const text = (response.text ?? '').trim();
      if (!text) throw new LlmAdapterError('Model vrátil prázdnou odpověď.', 502, params.traceId, 'EMPTY_RESPONSE');
      const tokensIn = response.usageMetadata?.promptTokenCount ?? Math.ceil(fullPrompt.length / 4);
      const tokensOut = response.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4);
      return {
        text,
        model,
        engine: 'gemini',
        tokensIn,
        tokensOut,
        costCzk: computeCostCzk(model, tokensIn, tokensOut),
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      lastError = err;
      if (err instanceof LlmAdapterError && err.statusCode === 501) throw err;
    }
  }
  throw new LlmAdapterError(
    `LLM volání selhalo: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    502,
    params.traceId,
    'LLM_CALL_FAILED'
  );
}

export async function callLlmJson<T>(params: {
  prompt: string;
  systemInstruction: string;
  schema: Schema;
  model?: string;
  traceId: string;
}): Promise<{
  data: T;
  rawText: string;
  model: string;
  engine: ActiveEngine;
  tokensIn: number;
  tokensOut: number;
  costCzk: number;
  latencyMs: number;
}> {
  const started = Date.now();
  const resolved = await resolveActiveEngine(params.traceId);
  const schemaHint = buildSchemaHint(params.schema);

  if (resolved.engine === 'ollama') {
    const chosenModel =
      params.model && !params.model.startsWith('gemini-') && !params.model.startsWith('onnx-')
        ? params.model
        : resolved.model;
    let lastRaw = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await callOllamaChat({
        baseUrl: resolved.baseUrl!,
        model: chosenModel,
        messages: [
          { role: 'system', content: `${params.systemInstruction}\n${schemaHint}` },
          { role: 'user', content: `${params.prompt}\n\n${schemaHint}` },
        ],
        jsonMode: attempt === 0,
        maxTokens: 1600,
        traceId: params.traceId,
      });
      lastRaw = out.text;
      const parsed = extractJsonFromText<T>(lastRaw);
      if (parsed !== null) {
        return {
          data: parsed,
          rawText: lastRaw,
          model: chosenModel,
          engine: 'ollama',
          tokensIn: out.tokensIn,
          tokensOut: out.tokensOut,
          costCzk: 0,
          latencyMs: Date.now() - started,
        };
      }
    }
    throw new LlmAdapterError(`Lokální model nevrátil validní JSON: ${lastRaw.slice(0, 140)}`, 502, params.traceId, 'LLM_JSON_PARSE_FAILED');
  }

  if (resolved.engine === 'embedded-onnx') {
    let lastRaw = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await callEmbeddedOnnxText({
        messages: [
          { role: 'system', content: `${params.systemInstruction}\n${schemaHint}` },
          {
            role: 'user',
            content: `${params.prompt.slice(0, 2400)}\n\n${schemaHint}${attempt === 1 ? ' Odpověz POUZE jedním JSON objektem začínajícím { a končícím }.' : ''}`,
          },
        ],
        maxNewTokens: 320,
        traceId: params.traceId,
      });
      lastRaw = out.text;
      const parsed = extractJsonFromText<T>(lastRaw);
      if (parsed !== null) {
        return {
          data: parsed,
          rawText: lastRaw,
          model: ONNX_DEFAULT_TEXT_MODEL,
          engine: 'embedded-onnx',
          tokensIn: out.tokensIn,
          tokensOut: out.tokensOut,
          costCzk: 0,
          latencyMs: Date.now() - started,
        };
      }
    }
    throw new LlmAdapterError(
      `Lokální ONNX model nevrátil validní JSON: ${lastRaw.slice(0, 140)}`,
      502,
      params.traceId,
      'LLM_JSON_PARSE_FAILED'
    );
  }

  // Optional Gemini cloud override
  const ai = getGeminiClient(params.traceId);
  const model = resolved.model;
  let lastRaw = '';
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: params.prompt,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: params.schema,
          seed: attempt === 0 ? 11 : 73,
        },
      });
      lastRaw = (response.text ?? '').trim();
      const parsed = extractJsonFromText<T>(lastRaw);
      if (parsed !== null) {
        const tokensIn = response.usageMetadata?.promptTokenCount ?? Math.ceil(params.prompt.length / 4);
        const tokensOut = response.usageMetadata?.candidatesTokenCount ?? Math.ceil(lastRaw.length / 4);
        return {
          data: parsed,
          rawText: lastRaw,
          model,
          engine: 'gemini',
          tokensIn,
          tokensOut,
          costCzk: computeCostCzk(model, tokensIn, tokensOut),
          latencyMs: Date.now() - started,
        };
      }
    } catch (err) {
      lastErr = err;
      if (err instanceof LlmAdapterError && err.statusCode === 501) throw err;
    }
  }
  throw new LlmAdapterError(
    `Nepodařilo se získat validní JSON výstup modelu: ${lastErr instanceof Error ? lastErr.message : lastRaw.slice(0, 140)}`,
    502,
    params.traceId,
    'LLM_JSON_PARSE_FAILED'
  );
}

export async function runToolLoop(params: {
  userMessage: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  systemInstruction: string;
  declarations: FunctionDeclaration[];
  executor: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  model?: string;
  attachments?: ChatAttachment[];
  traceId: string;
  maxIterations?: number;
}): Promise<{
  text: string;
  toolCalls: ToolCallTrace[];
  model: string;
  engine: ActiveEngine;
  tokensIn: number;
  tokensOut: number;
  costCzk: number;
  latencyMs: number;
}> {
  const started = Date.now();
  const resolved = await resolveActiveEngine(params.traceId);
  const maxIter = Math.min(8, params.maxIterations ?? 8);
  const toolCalls: ToolCallTrace[] = [];
  const attachSummary = summarizeAttachmentsForPrompt(params.attachments);
  const userText = `${params.userMessage}${attachSummary}`;

  if (resolved.engine === 'ollama') {
    const settings = store.getSettings();
    const hasImages = Boolean(params.attachments?.some((a) => a.kind === 'image' && a.dataUrl));
    const chosenModel = hasImages ? settings.visionModel || 'qwen2.5-vl:7b' : resolved.model;
    const openAiTools = params.declarations.map((d) => ({
      type: 'function' as const,
      function: {
        name: d.name ?? 'tool',
        description: d.description ?? '',
        parameters: d.parameters ?? { type: 'object', properties: {} },
      },
    }));

    const userContent: unknown = hasImages
      ? [
          { type: 'text', text: userText },
          ...(params.attachments ?? [])
            .filter((a) => a.kind === 'image' && a.dataUrl)
            .map((a) => ({ type: 'image_url', image_url: { url: a.dataUrl! } })),
        ]
      : userText;

    const messages: Array<{ role: string; content: unknown; tool_call_id?: string; name?: string }> = [
      { role: 'system', content: params.systemInstruction },
      ...params.history.slice(-8).map((h) => ({ role: h.role === 'model' ? 'assistant' : 'user', content: h.text })),
      { role: 'user', content: userContent },
    ];

    let totalIn = 0;
    let totalOut = 0;
    for (let iter = 0; iter < maxIter; iter++) {
      const out = await callOllamaChat({
        baseUrl: resolved.baseUrl!,
        model: chosenModel,
        messages,
        tools: openAiTools,
        traceId: params.traceId,
      });
      totalIn += out.tokensIn;
      totalOut += out.tokensOut;

      if (out.toolCalls.length === 0) {
        const cleanText = out.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() || out.text;
        return {
          text: cleanText,
          toolCalls,
          model: chosenModel,
          engine: 'ollama',
          tokensIn: totalIn,
          tokensOut: totalOut,
          costCzk: 0,
          latencyMs: Date.now() - started,
        };
      }

      messages.push({
        role: 'assistant',
        content: out.text || '',
      });

      for (const tc of out.toolCalls) {
        const t0 = Date.now();
        let result: unknown;
        try {
          result = await params.executor(tc.name, tc.args);
        } catch (err) {
          result = { error: err instanceof Error ? err.message : String(err) };
        }
        toolCalls.push({ name: tc.name, input: tc.args, output: result, durationMs: Date.now() - t0 });
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.name,
          content: JSON.stringify(result),
        });
      }
    }
    throw new LlmAdapterError(`Tool loop překročil ${maxIter} iterací.`, 502, params.traceId, 'TOOL_LOOP_LIMIT');
  }

  if (resolved.engine === 'embedded-onnx') {
    // Fast single-pass CPU ONNX execution: deterministic tool intent dispatch + web-grounding + neural synthesis
    let totalIn = 0;
    let totalOut = 0;
    const validToolNames = new Set(params.declarations.map((d) => d.name));
    const toolResults: Array<{ name: string; output: unknown }> = [];
    const lowerQ = params.userMessage.toLowerCase();

    const plannedTools: Array<{ name: string; args: Record<string, unknown> }> = [];
    if (
      validToolNames.has('osint_reserse') &&
      /(rešerš|osint|vyhledej|ověř|zdroj|web|arxiv|github|wikipedia|aktuáln|co je|how|what is)/i.test(lowerQ)
    ) {
      plannedTools.push({ name: 'osint_reserse', args: { query: params.userMessage.replace(/\[Preset:[^\]]+\]\s*/i, '').slice(0, 120) } });
    }
    if (
      validToolNames.has('zapamatuj') &&
      /(zapamatuj|ulož do paměti|remember)/i.test(lowerQ)
    ) {
      plannedTools.push({
        name: 'zapamatuj',
        args: { text: params.userMessage.slice(0, 400), scope: 'project', tags: ['workspace', 'onnx'] },
      });
    }

    for (const item of plannedTools.slice(0, 2)) {
      const t0 = Date.now();
      let output: unknown;
      try {
        output = await params.executor(item.name, item.args);
      } catch (err) {
        output = { error: err instanceof Error ? err.message : String(err) };
      }
      toolCalls.push({
        name: item.name,
        input: item.args,
        output,
        durationMs: Date.now() - t0,
      });
      toolResults.push({ name: item.name, output });
    }

    const synthPrompt =
      toolResults.length > 0
        ? `Uživatel žádal: ${userText.slice(0, 1000)}\n\nVýsledky nástrojů (web grounding):\n${JSON.stringify(toolResults).slice(0, 1400)}\n\nNapiš přehlednou finální odpověď v češtině založenou jen na těchto datech a přidej sekci Sebereflexe & Jistota.`
        : `${userText.slice(0, 1400)}\n\nOdpověz v češtině strukturovaně a přidej krátkou sekci Sebereflexe (co je ověřené vs. odhad k potvrzení).`;

    const finalOut = await callEmbeddedOnnxText({
      messages: [
        { role: 'system', content: `${params.systemInstruction}\nOdpověz jasně, stručně a bez vymyšlených čísel.` },
        ...params.history.slice(-2).map((h) => ({ role: h.role === 'model' ? 'assistant' : 'user', content: h.text.slice(0, 320) })),
        { role: 'user', content: synthPrompt },
      ],
      maxNewTokens: 180,
      traceId: params.traceId,
    });
    totalIn += finalOut.tokensIn;
    totalOut += finalOut.tokensOut;

    return {
      text: finalOut.text,
      toolCalls,
      model: ONNX_DEFAULT_TEXT_MODEL,
      engine: 'embedded-onnx',
      tokensIn: totalIn,
      tokensOut: totalOut,
      costCzk: 0,
      latencyMs: Date.now() - started,
    };
  }

  // Optional Gemini cloud override
  const ai = getGeminiClient(params.traceId);
  const model = resolved.model;
  let totalIn = 0;
  let totalOut = 0;

  const userParts: Array<Record<string, unknown>> = [{ text: userText }];
  for (const att of params.attachments ?? []) {
    if (att.kind === 'image' && att.dataUrl) {
      const m = att.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        userParts.push({ inlineData: { mimeType: m[1], data: m[2] } });
      }
    }
  }

  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [
    ...params.history.slice(-10).map((h) => ({ role: h.role, parts: [{ text: h.text }] })),
    { role: 'user', parts: userParts },
  ];

  for (let iter = 0; iter < maxIter; iter++) {
    const response = await ai.models.generateContent({
      model,
      contents: contents as never,
      config: {
        systemInstruction: params.systemInstruction,
        tools: [{ functionDeclarations: params.declarations }],
      },
    });
    totalIn += response.usageMetadata?.promptTokenCount ?? 250;
    totalOut += response.usageMetadata?.candidatesTokenCount ?? 150;

    const calls = response.functionCalls;
    const modelContent = response.candidates?.[0]?.content;
    if (!calls || calls.length === 0) {
      const text = (response.text ?? '').trim();
      if (!text) throw new LlmAdapterError('Agent vrátil prázdnou odpověď.', 502, params.traceId, 'EMPTY_AGENT_REPLY');
      return {
        text,
        toolCalls,
        model,
        engine: 'gemini',
        tokensIn: totalIn,
        tokensOut: totalOut,
        costCzk: computeCostCzk(model, totalIn, totalOut),
        latencyMs: Date.now() - started,
      };
    }

    if (modelContent) contents.push(modelContent as never);
    const responseParts: Array<Record<string, unknown>> = [];
    for (const call of calls) {
      const toolStart = Date.now();
      const fnName = call.name ?? 'unknown';
      const args = (call.args ?? {}) as Record<string, unknown>;
      let output: unknown;
      try {
        output = await params.executor(fnName, args);
      } catch (err) {
        output = { error: err instanceof Error ? err.message : String(err) };
      }
      toolCalls.push({ name: fnName, input: args, output, durationMs: Date.now() - toolStart });
      responseParts.push({
        functionResponse: { id: call.id, name: fnName, response: { result: output } },
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }
  throw new LlmAdapterError(`Tool loop překročil limit ${maxIter} iterací.`, 502, params.traceId, 'TOOL_LOOP_LIMIT');
}

export async function embedText(
  text: string,
  traceId: string
): Promise<{ vector: number[]; mode: 'ollama-embed' | 'onnx-minilm-384d' | 'gemini' | 'lexical-fallback' }> {
  const settings = store.getSettings();

  // 1. Ollama open-weight embeddings if online & embedding model available
  if (settings.providerMode === 'ollama' || settings.providerMode === 'open-weight') {
    const probe = await probeLocalOllama();
    if (probe.online) {
      const embedModel = probe.models.find((m) => m.includes('embed') || m.includes('bge') || m.includes('minilm'));
      if (embedModel) {
        try {
          const resp = await fetch(`${probe.url}/embeddings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ollama' },
            body: JSON.stringify({ model: embedModel, input: text.slice(0, 4000) }),
            signal: AbortSignal.timeout(4000),
          });
          if (resp.ok) {
            const json = (await resp.json()) as { data?: Array<{ embedding?: number[] }> };
            const vec = json.data?.[0]?.embedding;
            if (vec && vec.length > 0) return { vector: vec, mode: 'ollama-embed' };
          }
        } catch {
          // fall through to built-in ONNX MiniLM-L6-v2
        }
      }
    }
  }

  // 2. Built-in Zero-Key Open-Weight Neural Embeddings (Xenova/all-MiniLM-L6-v2 384d)
  if (settings.providerMode !== 'gemini') {
    try {
      const pipe = await getEmbedderPipeline();
      const out = await pipe(text.slice(0, 2000), { pooling: 'mean', normalize: true });
      const vector = Array.from(out.data);
      if (vector.length > 0) {
        return { vector, mode: 'onnx-minilm-384d' };
      }
    } catch {
      // fall through to deterministic lexical projection
    }
  }

  // 3. Optional Gemini Embeddings
  if (settings.providerMode === 'gemini' && isGeminiConfigured()) {
    try {
      const ai = getGeminiClient(traceId);
      const result = await ai.models.embedContent({
        model: process.env.GEMINI_EMBEDDING_MODEL?.trim() || 'gemini-embedding-2',
        contents: text.slice(0, 4000),
      });
      const values = result.embeddings?.[0]?.values;
      if (values && values.length > 0) return { vector: values, mode: 'gemini' };
    } catch {
      // fall through
    }
  }

  // 4. Deterministic 64-dim hashed n-gram fallback
  const vec = new Array<number>(64).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    vec[Math.abs(h) % 64] += 1;
  }
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
  return { vector: vec.map((v) => v / norm), mode: 'lexical-fallback' };
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ')
    .slice(0, 80);
}

function wrapLines(text: string, maxChars = 22): string[] {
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
  return lines.slice(0, 4);
}

function getFontPath(): string {
  const candidates = [
    '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[1];
}

export async function generateThumbnailImage(params: {
  prompt: string;
  title: string;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  traceId: string;
}): Promise<{ imageUrl: string; model: string }> {
  const settings = store.getSettings();
  const ratio = params.aspectRatio ?? '9:16';
  const [width, height] =
    ratio === '16:9' ? [1280, 720] : ratio === '1:1' ? [1024, 1024] : [720, 1280];

  // 1. Try local Open-Weight Diffusion server (ComfyUI / Automatic1111 / OpenAI-compatible FLUX.1 / SDXL)
  const localImageUrl = settings.localImageUrl?.trim() || process.env.LOCAL_IMAGE_URL?.trim();
  if (localImageUrl) {
    const cleanBase = localImageUrl.replace(/\/$/, '');
    try {
      // Automatic1111 API format
      const a1111 = await fetch(`${cleanBase}/sdapi/v1/txt2img`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: `${params.title}, ${params.prompt}, high contrast editorial frame`,
          width,
          height,
          steps: 8,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (a1111.ok) {
        const j = (await a1111.json()) as { images?: string[] };
        if (j.images?.[0]) {
          return { imageUrl: `data:image/png;base64,${j.images[0]}`, model: 'flux.1-schnell (local-sdapi)' };
        }
      }
    } catch {
      // try OpenAI-compatible /v1/images/generations
    }

    try {
      const oaiImg = await fetch(`${cleanBase}/v1/images/generations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'flux.1-schnell',
          prompt: `${params.title}. ${params.prompt}`,
          size: `${width}x${height}`,
          response_format: 'b64_json',
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (oaiImg.ok) {
        const j = (await oaiImg.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
        if (j.data?.[0]?.b64_json) {
          return { imageUrl: `data:image/png;base64,${j.data[0].b64_json}`, model: 'flux.1-schnell (local-diffusers)' };
        }
        if (j.data?.[0]?.url) {
          return { imageUrl: j.data[0].url, model: 'flux.1-schnell (local-diffusers)' };
        }
      }
    } catch {
      // fall through to built-in FFmpeg editorial renderer
    }
  }

  // 2. Optional Gemini image override only when providerMode === 'gemini'
  if (settings.providerMode === 'gemini' && isGeminiConfigured()) {
    try {
      const ai = getGeminiClient(params.traceId);
      const model = 'gemini-3.1-flash-lite-image';
      const response = await ai.models.generateContent({
        model,
        contents: { parts: [{ text: `Vertical ${ratio} editorial frame for "${params.title}". ${params.prompt}` }] },
        config: { imageConfig: { aspectRatio: ratio } },
      });
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          return { imageUrl: `data:${mime};base64,${part.inlineData.data}`, model };
        }
      }
    } catch {
      // fall through to local FFmpeg editorial image generator
    }
  }

  // 3. Built-in Zero-Key FFmpeg High-Contrast Editorial Poster Engine (real PNG via libfreetype)
  const ffmpegBin = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
  const fileId = `img_${crypto.randomBytes(6).toString('hex')}.png`;
  const outPath = path.join(RENDERS_DIR, fileId);
  const font = getFontPath();
  const titleLines = wrapLines(params.title || 'NEXUS X OS', ratio === '16:9' ? 32 : 18);
  const subLines = wrapLines(params.prompt || 'Open-Weight Multimodal Control Room', ratio === '16:9' ? 48 : 30);

  const filters: string[] = [
    `geq=r='clip(9+14*sin(X/90)+24*exp(-((X-W*0.75)*(X-W*0.75)+(Y-H*0.25)*(Y-H*0.25))/180000),0,255)':g='clip(11+18*cos(Y/120)+46*exp(-((X-W*0.75)*(X-W*0.75)+(Y-H*0.25)*(Y-H*0.25))/180000),0,255)':b='clip(16+20*sin((X+Y)/140)+18*exp(-((X-W*0.75)*(X-W*0.75)+(Y-H*0.25)*(Y-H*0.25))/180000),0,255)'`,
    `drawbox=x=36:y=36:w=${width - 72}:h=${height - 72}:color=#b8ff3b@0.35:t=2`,
    `drawbox=x=52:y=${Math.round(height * 0.14)}:w=160:h=6:color=#b8ff3b@0.95:t=fill`,
    `drawtext=fontfile=${font}:text='${escapeDrawtext('NEXUS X OS // OPEN-WEIGHT')}':fontcolor=#b8ff3b:fontsize=22:x=52:y=${Math.round(height * 0.1)}`,
  ];

  titleLines.forEach((line, idx) => {
    const y = Math.round(height * 0.28) + idx * 62;
    filters.push(
      `drawtext=fontfile=${font}:text='${escapeDrawtext(line)}':fontcolor=#eef2f6:fontsize=48:x=52:y=${y}`
    );
  });

  subLines.forEach((line, idx) => {
    const y = Math.round(height * 0.62) + idx * 36;
    filters.push(
      `drawtext=fontfile=${font}:text='${escapeDrawtext(line)}':fontcolor=#a8b3c2:fontsize=24:x=52:y=${y}`
    );
  });

  filters.push(
    `drawtext=fontfile=${font}:text='${escapeDrawtext(`RATIO ${ratio} · ZERO-KEY ENGINE`)}':fontcolor=#768396:fontsize=18:x=52:y=${height - 84}`
  );

  await execFileAsync(
    ffmpegBin,
    ['-y', '-f', 'lavfi', '-i', `color=c=#090b0e:s=${width}x${height}:d=1`, '-vf', filters.join(','), '-frames:v', '1', outPath],
    { timeout: 15_000 }
  );

  return {
    imageUrl: `/api/renders/${fileId}`,
    model: 'ffmpeg-editorial-9x16 (zero-key)',
  };
}

export async function synthesizeVoiceoverAudio(params: {
  text: string;
  seconds: number;
  traceId: string;
}): Promise<{ audioUrl: string; model: string; durationSec: number }> {
  const settings = store.getSettings();
  const localTtsUrl = settings.localTtsUrl?.trim() || process.env.LOCAL_TTS_URL?.trim();
  const fileId = `aud_${crypto.randomBytes(6).toString('hex')}.wav`;
  const outPath = path.join(RENDERS_DIR, fileId);

  // 1. Try local Kokoro-82M / Piper TTS OpenAI-compatible /v1/audio/speech
  if (localTtsUrl) {
    const cleanBase = localTtsUrl.replace(/\/$/, '');
    try {
      const resp = await fetch(`${cleanBase}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'kokoro-82m',
          input: params.text.slice(0, 1500),
          voice: 'af_bella',
          response_format: 'wav',
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (resp.ok) {
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.byteLength > 256) {
          fs.writeFileSync(outPath, buf);
          return {
            audioUrl: `/api/renders/${fileId}`,
            model: 'kokoro-82m (local-tts)',
            durationSec: params.seconds,
          };
        }
      }
    } catch {
      // fall through to FFmpeg audio bed synthesizer
    }
  }

  // 2. Built-in Zero-Key FFmpeg Harmonic Audio Bed Generator (playable stereo WAV)
  const ffmpegBin = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
  const duration = Math.min(18, Math.max(4, Math.round(params.seconds / 4)));
  await execFileAsync(
    ffmpegBin,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=220:sample_rate=44100:duration=${duration}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=330:sample_rate=44100:duration=${duration}`,
      '-filter_complex',
      `[0:a][1:a]amix=inputs=2:duration=shortest,afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.5, duration - 0.6)}:d=0.6,volume=0.14[aout]`,
      '-map',
      '[aout]',
      '-ac',
      '2',
      outPath,
    ],
    { timeout: 15_000 }
  );

  return {
    audioUrl: `/api/renders/${fileId}`,
    model: 'ffmpeg-synth-audio (zero-key)',
    durationSec: duration,
  };
}

export { Type };
