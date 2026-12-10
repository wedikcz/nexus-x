import { GoogleGenAI, Type } from '@google/genai';

export function getLocalOpenWeightUrl(): string {
  return (process.env.LOCAL_LLM_BASE_URL || 'http://127.0.0.1:11434/v1').trim().replace(/\/$/, '');
}

export function getConvexGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function generateWithRetry(params: {
  prompt: string;
  systemInstruction: string;
  model?: string;
  responseSchema?: unknown;
}): Promise<{ text: string; tokensIn: number; tokensOut: number; latencyMs: number }> {
  const started = Date.now();
  const mode = (process.env.NEXUS_PROVIDER_MODE || 'open-weight').trim().toLowerCase();

  // 1. Primary Zero-Key Open-Weight Server (Ollama / vLLM / llama.cpp OpenAI-compatible)
  if (mode !== 'gemini') {
    const baseUrl = getLocalOpenWeightUrl();
    const chosenModel =
      params.model && !params.model.startsWith('gemini-') && !params.model.startsWith('onnx-')
        ? params.model
        : process.env.OPEN_WEIGHT_TEXT_MODEL || 'qwen3:8b';

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ollama' },
          body: JSON.stringify({
            model: chosenModel,
            messages: [
              { role: 'system', content: params.systemInstruction },
              { role: 'user', content: params.prompt },
            ],
            temperature: 0.2,
            max_tokens: 1600,
            ...(params.responseSchema && attempt === 0 ? { response_format: { type: 'json_object' } } : {}),
          }),
          signal: AbortSignal.timeout(45_000),
        });
        if (resp.ok) {
          const json = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          const raw = (json.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
          if (raw) {
            return {
              text: raw,
              tokensIn: json.usage?.prompt_tokens ?? Math.ceil(params.prompt.length / 4),
              tokensOut: json.usage?.completion_tokens ?? Math.ceil(raw.length / 4),
              latencyMs: Date.now() - started,
            };
          }
        }
      } catch {
        // retry or fall through to optional Gemini override
      }
    }
  }

  // 2. Optional Gemini cloud override when explicitly configured
  const ai = getConvexGeminiClient();
  if (!ai) {
    throw new Error(
      `Lokální open-weight runtime (${getLocalOpenWeightUrl()}) neodpovídá a GEMINI_API_KEY není nastaven.`
    );
  }
  const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  let lastErr: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: params.prompt,
        config: {
          systemInstruction: params.systemInstruction,
          seed: attempt === 0 ? 42 : 97,
          ...(params.responseSchema
            ? { responseMimeType: 'application/json', responseSchema: params.responseSchema as never }
            : {}),
        },
      });
      const text = (resp.text ?? '').trim();
      if (!text) throw new Error('Prázdná odpověď modelu.');
      return {
        text,
        tokensIn: resp.usageMetadata?.promptTokenCount ?? Math.ceil(params.prompt.length / 4),
        tokensOut: resp.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4),
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`LLM volání selhalo: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

export { Type };
