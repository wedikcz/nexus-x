import { v } from 'convex/values';
import { action, query } from './_generated/server';
import { api } from './_generated/api';
import {
  MANUS_CONTRACT,
  MODEL_PRICING,
  SEEDED_AGENTS,
  TOOL_REGISTRY,
  WORKFLOW_SPECS,
} from '../src/shared/registry';

/**
 * Vrací OpenAPI 3.1.0 specifikaci jako JSON string,
 * protože Convex neumožňuje klíče objektů začínající znakem `$` (např. `$ref`).
 */
export const spec = query({
  args: {},
  handler: async () => {
    const openapi = {
      openapi: '3.1.0',
      info: { title: 'NEXUS X OS Convex Gateway', version: '1.0.0' },
      'x-manus-contract': MANUS_CONTRACT,
      paths: {
        '/api/health': { get: { summary: 'Health check' } },
        '/api/agents': { get: { summary: 'Seznam 16 agentů' } },
        '/api/models': { get: { summary: 'Modely a ceník' } },
        '/api/tools': { get: { summary: '12 nástrojů' } },
        '/api/workflows': { get: { summary: 'DAG workflows' } },
        '/api/missions': { get: { summary: 'Mise' }, post: { summary: 'Asynchronní start mise (202)' } },
        '/api/debates': { get: { summary: 'Boardroom' }, post: { summary: 'Asynchronní debata (202)' } },
        '/api/bridge': { post: { summary: 'A2A Ed25519 bridge' } },
      },
      components: {
        schemas: {
          Error: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    };
    return JSON.stringify(openapi, null, 2);
  },
});

export const invoke = action({
  args: { method: v.string(), path: v.string() },
  handler: async (ctx, args) => {
    if (args.method !== 'GET') {
      return { status: 405, body: { error: 'Metoda není povolena.' } };
    }
    if (args.path === '/api/health') return { status: 200, body: { status: 'ok' } };
    if (args.path === '/api/agents') return { status: 200, body: { items: SEEDED_AGENTS } };
    if (args.path === '/api/models') return { status: 200, body: { items: MODEL_PRICING } };
    if (args.path === '/api/tools') return { status: 200, body: { items: TOOL_REGISTRY } };
    if (args.path === '/api/workflows') return { status: 200, body: { items: WORKFLOW_SPECS } };
    if (args.path === '/api/missions') {
      const items = await ctx.runQuery(api.mission.listMissions, { limit: 25 });
      return { status: 200, body: { items } };
    }
    if (args.path === '/api/debates') {
      const items = await ctx.runQuery(api.boardroom.listDebates, { limit: 25 });
      return { status: 200, body: { items } };
    }
    return { status: 404, body: { error: `Neznámá cesta ${args.path}` } };
  },
});

export const bridge = action({
  args: { envelope: v.any() },
  handler: async (ctx, args) => {
    const env = args.envelope as Record<string, unknown>;
    const validIntents = ['delegate', 'critique', 'vote', 'escalate', 'result'];
    if (!env || !validIntents.includes(String(env.intent))) {
      return { status: 422, body: { error: 'Neplatný intent A2A obálky.' } };
    }
    const target = SEEDED_AGENTS.find((a) => a.key === env.to);
    if (!target) {
      return { status: 422, body: { error: 'Příjemce není v registru agentů.' } };
    }
    const renderUrl = process.env.RENDER_SERVICE_URL;
    if (!renderUrl) {
      return { status: 501, body: { error: 'Ed25519 verifikační služba (RENDER_SERVICE_URL) není nakonfigurována.' } };
    }
    const resp = await fetch(`${renderUrl.replace(/\/$/, '')}/crypto/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope: env }),
    });
    const body = await resp.json();
    return { status: resp.ok ? 202 : 422, body };
  },
});
