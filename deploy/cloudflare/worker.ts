export interface Env {
  AI: {
    run(model: string, input: Record<string, unknown>): Promise<unknown>;
  };
  TEXT_MODEL: string;
  IMAGE_MODEL: string;
  EMBED_MODEL: string;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return jsonResponse({ ok: true }, 204);
    }

    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/v1/models') {
      return jsonResponse({
        object: 'list',
        data: [
          { id: env.TEXT_MODEL, object: 'model', owned_by: 'cloudflare-workers-ai' },
          { id: env.IMAGE_MODEL, object: 'model', owned_by: 'cloudflare-workers-ai' },
          { id: env.EMBED_MODEL, object: 'model', owned_by: 'cloudflare-workers-ai' },
        ],
      });
    }

    if (request.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = (await request.json()) as {
        model?: string;
        messages?: Array<{ role: string; content: unknown }>;
        max_tokens?: number;
      };
      const result = (await env.AI.run(env.TEXT_MODEL, {
        messages: body.messages ?? [],
        max_tokens: body.max_tokens ?? 1200,
      })) as { response?: string };

      return jsonResponse({
        id: `cf_${crypto.randomUUID()}`,
        object: 'chat.completion',
        model: body.model || env.TEXT_MODEL,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: result.response ?? '' },
            finish_reason: 'stop',
          },
        ],
      });
    }

    if (request.method === 'POST' && url.pathname === '/v1/embeddings') {
      const body = (await request.json()) as { input?: string };
      const result = (await env.AI.run(env.EMBED_MODEL, {
        text: [String(body.input ?? '')],
      })) as { data?: number[][] };

      return jsonResponse({
        object: 'list',
        data: [{ object: 'embedding', index: 0, embedding: result.data?.[0] ?? [] }],
      });
    }

    if (request.method === 'POST' && url.pathname === '/v1/images/generations') {
      const body = (await request.json()) as { prompt?: string };
      const out = (await env.AI.run(env.IMAGE_MODEL, {
        prompt: String(body.prompt ?? 'NEXUS X OS Control Room'),
        num_steps: 4,
      })) as { image?: string };

      return jsonResponse({
        created: Math.floor(Date.now() / 1000),
        data: [{ b64_json: out.image ?? '' }],
      });
    }

    return jsonResponse({ error: 'Not found', routes: ['/v1/models', '/v1/chat/completions', '/v1/embeddings', '/v1/images/generations'] }, 404);
  },
};
