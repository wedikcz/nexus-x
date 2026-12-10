import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  MANUS_CONTRACT,
  MEMORY_COLLECTIONS_SPEC,
  MODEL_PRICING,
  PROTOCOL_REGISTRY,
  TOOL_REGISTRY,
  WORKFLOW_SPECS,
} from './src/shared/registry.ts';
import type { A2AEnvelope, UserRole } from './src/shared/types.ts';
import { analyzeIncidentLogs, runDefensivePostureAudit, scanSbomOsv } from './server/aiops.ts';
import { signEnvelopePayload, verifyA2AEnvelope } from './server/crypto.ts';
import { buildRegistriesCsv, buildWorkspaceZip, formatMissionMarkdown } from './server/exportService.ts';
import { invokePythonAgentService } from './server/grpcClient.ts';
import { LlmAdapterError, embedText, getDefaultModel, getRuntimeCapabilities, isLlmConfigured } from './server/llm.ts';
import { handleMcpRequest } from './server/mcp.ts';
import { buildOpenApiSpec } from './server/openapi.ts';
import {
  createTraceId,
  runBoardroomFlow,
  runMissionFlow,
  runOsintFlow,
  runStudioStoryboardFlow,
  runStudioThumbnailFlow,
  runStudioVoiceoverFlow,
  runWorkspaceChatTurn,
} from './server/orchestrator.ts';
import { crawlAllowlistedUrl } from './server/osint.ts';
import { RATE_LIMIT_RULES, globalRateLimiter } from './server/ratelimit.ts';
import { getRendersDir, renderStoryboardVideo } from './server/renderBridge.ts';
import { store } from './server/store.ts';
import { executeWorkflowDag } from './server/workflowEngine.ts';

interface RequestContext {
  traceId: string;
  userId: string;
  role: UserRole;
  keyId?: string;
}

declare global {
  namespace Express {
    interface Request {
      nexus?: RequestContext;
    }
  }
}

function structuredLog(level: 'info' | 'warn' | 'error', event: string, meta: Record<string, unknown>) {
  const safeMeta = { ...meta };
  delete safeMeta.apiKey;
  delete safeMeta.token;
  delete safeMeta.authorization;
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level,
      service: 'nexus-x-os',
      event,
      ...safeMeta,
    })
  );
}

function getBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL') return configured.replace(/\/$/, '');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function resolveRequestContext(req: Request): { ok: true; ctx: RequestContext } | { ok: false; status: number; error: string } {
  const traceId = createTraceId();
  const authHeader = req.get('authorization');

  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return { ok: false, status: 401, error: 'Neplatný formát Authorization hlavičky. Očekává se Bearer <token>.' };
    }
    const rawToken = match[1].trim();
    const apiKey = store.verifyBearerToken(rawToken);
    if (!apiKey) {
      return { ok: false, status: 401, error: 'Neplatný nebo revokovaný Bearer API klíč.' };
    }
    const role: UserRole = apiKey.scopes.includes('admin')
      ? 'owner'
      : apiKey.scopes.includes('write')
        ? 'member'
        : 'viewer';
    return { ok: true, ctx: { traceId, userId: apiKey.userId, role, keyId: apiKey._id } };
  }

  // Interactive Control Room session context (defaults to active configured role in store settings)
  const settings = store.getSettings();
  const headerRole = req.get('x-nexus-role');
  const role: UserRole =
    headerRole === 'owner' || headerRole === 'member' || headerRole === 'viewer'
      ? headerRole
      : settings.activeRole;

  return {
    ok: true,
    ctx: {
      traceId,
      userId: settings.activeUserId,
      role,
    },
  };
}

function enforceRateLimit(
  bucket: 'mission' | 'boardroom' | 'thumbnail' | 'research' | 'api',
  key: string,
  res: Response,
  traceId: string
): boolean {
  const check = globalRateLimiter.checkAndConsume(bucket, key);
  res.setHeader('X-RateLimit-Limit', String(check.limit));
  res.setHeader('X-RateLimit-Remaining', String(check.remaining));
  if (!check.allowed) {
    res.setHeader('Retry-After', String(check.retryAfter));
    res.status(429).json({
      error: `Překročen rate limit (${RATE_LIMIT_RULES[bucket].label}). Zkuste to za ${check.retryAfter} s.`,
      retryAfter: check.retryAfter,
      traceId,
    });
    return false;
  }
  return true;
}

function sendError(res: Response, err: unknown, traceId: string) {
  if (err instanceof LlmAdapterError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code, traceId: err.traceId });
  }
  const msg = err instanceof Error ? err.message : String(err);
  const status = msg.includes('Oprávnění') || msg.includes('viewer') || msg.includes('owner') ? 403 : 500;
  return res.status(status).json({ error: msg, traceId });
}

export async function createNexusApp(options: { skipVite?: boolean } = {}) {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '6mb' }));

  // Origin-checked CORS (never wildcard '*' on authenticated requests)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    const host = req.get('x-forwarded-host') || req.get('host');
    const appUrl = process.env.APP_URL;
    if (origin && (origin.includes('localhost') || (host && origin.includes(host)) || (appUrl && origin === appUrl))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Nexus-Role, X-Requested-With');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // Request telemetry + context + API token rate limit
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const started = Date.now();
    const resolved = resolveRequestContext(req);
    if (!resolved.ok) {
      return res.status(resolved.status).json({ error: resolved.error, traceId: createTraceId() });
    }
    req.nexus = resolved.ctx;
    res.setHeader('X-Trace-Id', resolved.ctx.traceId);

    if (resolved.ctx.keyId) {
      if (!enforceRateLimit('api', resolved.ctx.keyId, res, resolved.ctx.traceId)) {
        return;
      }
    }

    res.on('finish', () => {
      const latencyMs = Date.now() - started;
      store.recordApiCall({
        keyId: resolved.ctx.keyId,
        traceId: resolved.ctx.traceId,
        route: req.path,
        method: req.method,
        status: res.statusCode,
        latencyMs,
      });
      structuredLog(res.statusCode >= 500 ? 'error' : 'info', 'http_request', {
        traceId: resolved.ctx.traceId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        latencyMs,
      });
    });

    next();
  });

  // Public Health & Live OpenAPI 3.1.0 Spec
  app.get('/api/health', async (req: Request, res: Response) => {
    const renderUrl = process.env.RENDER_SERVICE_URL?.trim();
    let pythonRenderOnline = false;
    if (renderUrl) {
      try {
        const r = await fetch(`${renderUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(1500) });
        pythonRenderOnline = r.ok;
      } catch {
        pythonRenderOnline = false;
      }
    }
    const runtime = await getRuntimeCapabilities();
    res.json({
      status: 'ok',
      service: 'NEXUS X OS',
      time: new Date().toISOString(),
      llmConfigured: isLlmConfigured(),
      zeroKeyReady: true,
      defaultModel: getDefaultModel(),
      ffmpegAvailable: fs.existsSync('/usr/bin/ffmpeg'),
      pythonRenderOnline,
      runtime,
      agentsCount: store.listAgents().length,
      budget: store.getBudgetStatus(),
      traceId: req.nexus!.traceId,
    });
  });

  app.get('/api/openapi.json', (req: Request, res: Response) => {
    res.json(buildOpenApiSpec(getBaseUrl(req)));
  });

  // Ecosystem Catalog & Registries
  app.get('/api/ecosystem', (req: Request, res: Response) => {
    res.json({
      agents: store.listAgents(),
      models: MODEL_PRICING,
      tools: TOOL_REGISTRY,
      workflows: WORKFLOW_SPECS,
      memoryCollections: MEMORY_COLLECTIONS_SPEC,
      protocols: PROTOCOL_REGISTRY,
      manusContract: MANUS_CONTRACT,
      rateLimits: RATE_LIMIT_RULES,
      traceId: req.nexus!.traceId,
    });
  });

  app.get('/api/agents', (_req, res) => {
    res.json({ items: store.listAgents(), total: store.listAgents().length });
  });

  app.get('/api/agents/:id', (req, res) => {
    const agent = store.getAgent(String(req.params.id));
    if (!agent) return res.status(404).json({ error: 'Agent nenalezen.', traceId: req.nexus!.traceId });
    res.json(agent);
  });

  app.post('/api/agents/:id/toggle', (req, res) => {
    try {
      const updated = store.toggleAgent(String(req.params.id), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      if (!updated) return res.status(404).json({ error: 'Agent nenalezen.', traceId: req.nexus!.traceId });
      res.json(updated);
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.get('/api/models', (_req, res) => {
    res.json({ items: MODEL_PRICING, defaultModel: getDefaultModel() });
  });

  app.get('/api/tools', (_req, res) => {
    res.json({ items: TOOL_REGISTRY, total: TOOL_REGISTRY.length });
  });

  app.get('/api/workflows', (_req, res) => {
    res.json({ items: WORKFLOW_SPECS });
  });

  app.get('/api/workflows/:id', (req, res) => {
    const wf = WORKFLOW_SPECS.find((w) => w.id === String(req.params.id));
    if (!wf) return res.status(404).json({ error: 'Workflow nenalezeno.', traceId: req.nexus!.traceId });
    res.json(wf);
  });

  app.post('/api/workflows/:id/execute', async (req, res) => {
    const wf = WORKFLOW_SPECS.find((w) => w.id === String(req.params.id));
    if (!wf) return res.status(404).json({ error: 'Workflow nenalezeno.', traceId: req.nexus!.traceId });
    if (req.nexus!.role === 'viewer') return res.status(403).json({ error: 'Role viewer nemůže spouštět workflow.', traceId: req.nexus!.traceId });
    try {
      const execResult = await executeWorkflowDag(wf, async (step, upstream) => ({
        stepId: step.id,
        agentId: step.agentId,
        expectedOutput: step.output,
        upstreamKeys: Object.keys(upstream),
        executedAt: new Date().toISOString(),
      }));
      store.addAudit(req.nexus!.userId, req.nexus!.role, 'workflow.execute', 'workflow', wf.id, req.nexus!.traceId, `DAG ${wf.id} (${execResult.waves.length} vln)`);
      res.json({ ...execResult, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  // Workspace Tasks, Chat, Artifacts, Runs, Memories
  app.get('/api/tasks', (req, res) => {
    const limit = Number(req.query.limit ?? 25);
    const offset = Number(req.query.offset ?? 0);
    res.json(store.listTasks(req.nexus!.userId, limit, offset));
  });

  app.post('/api/tasks', (req, res) => {
    const schema = z.object({
      goal: z.string().min(2).max(2000),
      preset: z.enum(['balanced', 'deep-research', 'delivery', 'security']).default('balanced'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    try {
      const task = store.createTask(req.nexus!.userId, req.nexus!.role, parsed.data.goal, parsed.data.preset, req.nexus!.traceId);
      res.status(201).json(task);
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.delete('/api/tasks/:id', (req, res) => {
    try {
      const ok = store.removeTask(String(req.params.id), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      if (!ok) return res.status(404).json({ error: 'Úloha nenalezena.', traceId: req.nexus!.traceId });
      res.json({ deleted: true });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.get('/api/tasks/:id/messages', (req, res) => {
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    res.json(store.listMessages(String(req.params.id), limit, offset));
  });

  app.post('/api/chat/send', async (req, res) => {
    const schema = z.object({
      taskId: z.string().min(1),
      text: z.string().min(1).max(4000),
      preset: z.enum(['balanced', 'deep-research', 'delivery', 'security']).default('balanced'),
      attachments: z
        .array(
          z.object({
            name: z.string().min(1).max(160),
            mime: z.string().min(1).max(120),
            kind: z.enum(['image', 'text']),
            dataUrl: z.string().max(3_000_000).optional(),
            textContent: z.string().max(25_000).optional(),
            sizeBytes: z.number().nonnegative(),
          })
        )
        .max(4)
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    try {
      const result = await runWorkspaceChatTurn({
        ...parsed.data,
        userId: req.nexus!.userId,
        role: req.nexus!.role,
        traceId: req.nexus!.traceId,
      });
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.get('/api/artifacts', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const taskId = typeof req.query.taskId === 'string' ? req.query.taskId : undefined;
    const mod = typeof req.query.module === 'string' ? req.query.module : undefined;
    const limit = Number(req.query.limit ?? 30);
    const offset = Number(req.query.offset ?? 0);

    if (q) {
      const emb = await embedText(q, req.nexus!.traceId);
      const matches = store.searchArtifactsRag(emb.vector, q, Math.min(20, limit));
      return res.json({
        items: matches.map((m) => ({ ...m.artifact, ragScore: m.score })),
        total: matches.length,
        ragMode: emb.mode,
      });
    }
    res.json(store.listArtifacts({ taskId, module: mod, limit, offset }));
  });

  app.delete('/api/artifacts/:id', (req, res) => {
    try {
      const ok = store.removeArtifact(String(req.params.id), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      if (!ok) return res.status(404).json({ error: 'Artefakt nenalezen.', traceId: req.nexus!.traceId });
      res.json({ deleted: true });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.get('/api/runs', (req, res) => {
    res.json(store.listRuns(Number(req.query.limit ?? 30), Number(req.query.offset ?? 0)));
  });

  app.get('/api/memory', (req, res) => {
    res.json({
      ...store.listMemories(Number(req.query.limit ?? 30), Number(req.query.offset ?? 0)),
      collections: MEMORY_COLLECTIONS_SPEC,
    });
  });

  // Missions (Async 202 + Sync UI option)
  app.get('/api/missions', (req, res) => {
    res.json(store.listMissions(Number(req.query.limit ?? 25), Number(req.query.offset ?? 0)));
  });

  app.get('/api/missions/:id', (req, res) => {
    const m = store.getMission(String(req.params.id));
    if (!m) return res.status(404).json({ error: 'Mise nenalezena.', traceId: req.nexus!.traceId });
    res.json(m);
  });

  app.get('/api/missions/:id/markdown', (req, res) => {
    const m = store.getMission(String(req.params.id));
    if (!m) return res.status(404).json({ error: 'Mise nenalezena.', traceId: req.nexus!.traceId });
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mission-${m._id}.md"`);
    res.send(formatMissionMarkdown(m));
  });

  app.post('/api/missions', async (req, res) => {
    const schema = z.object({
      objective: z.string().min(5).max(4000),
      async: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    if (!enforceRateLimit('mission', req.nexus!.userId, res, req.nexus!.traceId)) return;

    try {
      store.assertBudgetNotExceeded();
      // Public OpenAPI contract: POST /api/missions returns 202 + missionId asynchronously by default when async !== false
      if (parsed.data.async === false) {
        const mission = await runMissionFlow(parsed.data.objective, req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
        return res.status(200).json(mission);
      }

      if (req.nexus!.role === 'viewer') return res.status(403).json({ error: 'Role viewer nemůže spouštět mise.', traceId: req.nexus!.traceId });
      const stub = store.createMission({
        userId: req.nexus!.userId,
        objective: parsed.data.objective,
        status: 'running',
        stage: 'contract',
        steps: [],
        artifactIds: [],
        traceId: req.nexus!.traceId,
      });

      void runMissionFlow(parsed.data.objective, req.nexus!.userId, req.nexus!.role, req.nexus!.traceId, stub._id).catch((err) => {
        structuredLog('error', 'mission_async_failed', { traceId: req.nexus!.traceId, missionId: stub._id, error: String(err) });
      });

      return res.status(202).json({ missionId: stub._id, status: stub.status, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.delete('/api/missions/:id', (req, res) => {
    try {
      const ok = store.removeMission(String(req.params.id), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      if (!ok) return res.status(404).json({ error: 'Mise nenalezena.', traceId: req.nexus!.traceId });
      res.json({ deleted: true });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  // Boardroom Debates (16 agents, 3 rounds, 0.66 consensus, veto)
  app.get('/api/debates', (req, res) => {
    res.json(store.listDebates(Number(req.query.limit ?? 25), Number(req.query.offset ?? 0)));
  });

  app.get('/api/debates/:id', (req, res) => {
    const d = store.getDebate(String(req.params.id));
    if (!d) return res.status(404).json({ error: 'Debata nenalezena.', traceId: req.nexus!.traceId });
    res.json(d);
  });

  app.post('/api/debates', async (req, res) => {
    const schema = z.object({
      question: z.string().min(5).max(2000),
      async: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    if (!enforceRateLimit('boardroom', req.nexus!.userId, res, req.nexus!.traceId)) return;

    try {
      store.assertBudgetNotExceeded();
      if (parsed.data.async === false) {
        const debate = await runBoardroomFlow(parsed.data.question, req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
        return res.status(200).json(debate);
      }

      if (req.nexus!.role === 'viewer') return res.status(403).json({ error: 'Role viewer nemůže svolávat Boardroom.', traceId: req.nexus!.traceId });
      const stub = store.createDebate({
        userId: req.nexus!.userId,
        question: parsed.data.question,
        status: 'running',
        stage: 'grounding',
        round: 1,
        stances: [],
        clusters: [],
        sources: [],
        consensus: { approve: 0, reject: 0, ratio: 0, reached: false, vetoedBy: [] },
        traceId: req.nexus!.traceId,
      });

      void runBoardroomFlow(parsed.data.question, req.nexus!.userId, req.nexus!.role, req.nexus!.traceId, stub._id).catch((err) => {
        structuredLog('error', 'boardroom_async_failed', { traceId: req.nexus!.traceId, debateId: stub._id, error: String(err) });
      });

      return res.status(202).json({ debateId: stub._id, status: stub.status, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.delete('/api/debates/:id', (req, res) => {
    try {
      const ok = store.removeDebate(String(req.params.id), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      if (!ok) return res.status(404).json({ error: 'Debata nenalezena.', traceId: req.nexus!.traceId });
      res.json({ deleted: true });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  // OSINT Research & Respectful Crawl
  app.get('/api/research', (req, res) => {
    res.json(store.listResearch(Number(req.query.limit ?? 25), Number(req.query.offset ?? 0)));
  });

  app.post('/api/research', async (req, res) => {
    const schema = z.object({ query: z.string().min(2).max(500) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    if (!enforceRateLimit('research', req.nexus!.userId, res, req.nexus!.traceId)) return;

    try {
      const rec = await runOsintFlow(parsed.data.query, req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      res.json(rec);
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/research/crawl', async (req, res) => {
    const schema = z.object({ url: z.string().url() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: 'Neplatná URL.', traceId: req.nexus!.traceId });
    if (!enforceRateLimit('research', req.nexus!.userId, res, req.nexus!.traceId)) return;

    try {
      const crawled = await crawlAllowlistedUrl(parsed.data.url);
      res.json(crawled);
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : String(err), traceId: req.nexus!.traceId });
    }
  });

  app.delete('/api/research/:id', (req, res) => {
    try {
      const ok = store.removeResearch(String(req.params.id), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      if (!ok) return res.status(404).json({ error: 'Rešerše nenalezena.', traceId: req.nexus!.traceId });
      res.json({ deleted: true });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  // Defensive AIOps / ITAIOps / Blue-Team SecOps
  app.post('/api/aiops/posture', async (req, res) => {
    const schema = z.object({ url: z.string().url() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: 'Zadejte platnou veřejnou URL.', traceId: req.nexus!.traceId });
    if (!enforceRateLimit('research', req.nexus!.userId, res, req.nexus!.traceId)) return;
    try {
      const result = await runDefensivePostureAudit(parsed.data.url, req.nexus!);
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/aiops/sbom', async (req, res) => {
    const schema = z.object({
      packages: z
        .array(z.object({ name: z.string().min(1), version: z.string().min(1), ecosystem: z.string().optional() }))
        .optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    try {
      const result = await scanSbomOsv(parsed.data.packages, req.nexus!);
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/aiops/triage', (req, res) => {
    const schema = z.object({ logs: z.string().min(3).max(50000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    try {
      const result = analyzeIncidentLogs(parsed.data.logs, req.nexus!);
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  // Video Studio & Render Service
  app.post('/api/studio/storyboard', async (req, res) => {
    const schema = z.object({
      topic: z.string().min(3).max(500),
      format: z.enum(['Shorts', 'TikTok', 'Reels']),
      seconds: z.union([z.literal(30), z.literal(45), z.literal(60)]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });

    try {
      const result = await runStudioStoryboardFlow({
        ...parsed.data,
        userId: req.nexus!.userId,
        role: req.nexus!.role,
        traceId: req.nexus!.traceId,
      });
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/studio/thumbnail', async (req, res) => {
    const schema = z.object({
      prompt: z.string().min(3).max(1000),
      title: z.string().min(2).max(200),
      aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    if (!enforceRateLimit('thumbnail', req.nexus!.userId, res, req.nexus!.traceId)) return;

    try {
      const result = await runStudioThumbnailFlow({
        ...parsed.data,
        userId: req.nexus!.userId,
        role: req.nexus!.role,
        traceId: req.nexus!.traceId,
      });
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/studio/voiceover', async (req, res) => {
    const schema = z.object({
      text: z.string().min(3).max(2500),
      title: z.string().min(2).max(200),
      seconds: z.union([z.literal(30), z.literal(45), z.literal(60)]).default(30),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    if (!enforceRateLimit('thumbnail', req.nexus!.userId, res, req.nexus!.traceId)) return;

    try {
      const result = await runStudioVoiceoverFlow({
        ...parsed.data,
        userId: req.nexus!.userId,
        role: req.nexus!.role,
        traceId: req.nexus!.traceId,
      });
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/studio/render', async (req, res) => {
    const schema = z.object({
      title: z.string().min(2),
      seconds: z.union([z.literal(30), z.literal(45), z.literal(60)]),
      hook: z.string().min(1),
      cta: z.string().min(1),
      imageUrl: z.string().optional(),
      audioUrl: z.string().optional(),
      scenes: z.array(
        z.object({
          index: z.number(),
          timeRange: z.string(),
          visual: z.string(),
          caption: z.string(),
          voiceover: z.string(),
        })
      ),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    if (req.nexus!.role === 'viewer') return res.status(403).json({ error: 'Role viewer nemůže renderovat videa.', traceId: req.nexus!.traceId });

    try {
      const job = await renderStoryboardVideo(parsed.data);
      if (job.videoUrl) {
        store.createArtifact(
          {
            userId: req.nexus!.userId,
            module: 'studio',
            kind: 'video',
            title: `Render MP4: ${parsed.data.title}`,
            body: `Vyrenderované video (${job.engine}, ${job.durationSec} s): ${job.videoUrl}`,
            videoUrl: job.videoUrl,
          },
          req.nexus!.role,
          req.nexus!.traceId
        );
      }
      res.json({ ...job, traceId: req.nexus!.traceId });
    } catch (err) {
      res.status(501).json({
        error: err instanceof Error ? err.message : String(err),
        traceId: req.nexus!.traceId,
      });
    }
  });

  app.get('/api/renders/:file', (req, res) => {
    const file = String(req.params.file);
    if (!/^(rnd|img|aud)_[a-f0-9]+\.(mp4|png|jpg|wav|mp3)$/.test(file)) {
      return res.status(400).json({ error: 'Neplatný identifikátor renderu.' });
    }
    const rendersDir = getRendersDir();
    const resolved = path.resolve(rendersDir, file);
    if (!resolved.startsWith(rendersDir + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'Render soubor nenalezen.' });
    }
    const ext = path.extname(file).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.jpg'
          ? 'image/jpeg'
          : ext === '.wav'
            ? 'audio/wav'
            : ext === '.mp3'
              ? 'audio/mpeg'
              : 'video/mp4';
    res.setHeader('Content-Type', mime);
    res.sendFile(resolved);
  });

  // A2A Bridge (Ed25519 Signed Envelopes) + Key Signing helper for UI Bridge Tester
  app.post('/api/bridge', (req, res) => {
    const envelope = req.body as Partial<A2AEnvelope>;
    const registeredIds = new Set(store.listAgents().map((a) => a.key));
    const senderKey = envelope.from ? store.getActiveAgentKey(envelope.from) : null;
    const verification = verifyA2AEnvelope(envelope, registeredIds, senderKey?.publicKeyPem);

    if (!verification.valid) {
      store.addAudit(
        req.nexus!.userId,
        req.nexus!.role,
        'bridge.reject',
        'a2a_envelope',
        String(envelope?.id ?? 'unknown'),
        req.nexus!.traceId,
        verification.reason || 'Neplatná obálka'
      );
      return res.status(422).json({
        accepted: false,
        error: verification.reason,
        traceId: req.nexus!.traceId,
      });
    }

    store.addAudit(
      req.nexus!.userId,
      req.nexus!.role,
      'bridge.accept',
      'a2a_envelope',
      envelope.id!,
      req.nexus!.traceId,
      `${envelope.from} -> ${envelope.to} (${envelope.intent})`
    );
    return res.status(202).json({
      accepted: true,
      envelopeId: envelope.id,
      from: envelope.from,
      to: envelope.to,
      intent: envelope.intent,
      verifiedWithKeyId: senderKey!.keyId,
      traceId: req.nexus!.traceId,
    });
  });

  app.post('/api/bridge/sign-sample', (req, res) => {
    const schema = z.object({
      from: z.string(),
      to: z.string(),
      intent: z.enum(['delegate', 'critique', 'vote', 'escalate', 'result']),
      payload: z.record(z.string(), z.unknown()),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: 'Neplatný vstup pro podpis obálky.', traceId: req.nexus!.traceId });
    const senderKey = store.getActiveAgentKey(parsed.data.from);
    if (!senderKey || !senderKey.privateKeyPem) {
      return res.status(404).json({ error: `Klíč pro agenta "${parsed.data.from}" nenalezen.`, traceId: req.nexus!.traceId });
    }
    const base = {
      id: `env_${Date.now()}`,
      from: parsed.data.from,
      to: parsed.data.to,
      intent: parsed.data.intent,
      payload: parsed.data.payload,
      createdAt: new Date().toISOString(),
    };
    const signature = signEnvelopePayload(base, senderKey.privateKeyPem);
    res.json({ ...base, signature, keyId: senderKey.keyId });
  });

  // gRPC Bridge
  app.post('/api/grpc/:method', async (req, res) => {
    const methodParam = String(req.params.method);
    const method = methodParam === 'run' ? 'Run' : methodParam === 'stream' ? 'Stream' : methodParam === 'health' ? 'Health' : null;
    if (!method) return res.status(404).json({ error: 'Neznámá gRPC metoda.', traceId: req.nexus!.traceId });
    try {
      const result = await invokePythonAgentService(method, (req.body ?? {}) as Record<string, unknown>);
      res.json({ ...result, traceId: req.nexus!.traceId });
    } catch (err) {
      res.status(501).json({ error: err instanceof Error ? err.message : String(err), traceId: req.nexus!.traceId });
    }
  });

  // MCP JSON-RPC 2.0 Server
  app.post('/api/mcp', async (req, res) => {
    try {
      const rpcRes = await handleMcpRequest(req.body, req.nexus!);
      res.json(rpcRes);
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  // Settings, Keys, Quotas, Audit, Exports
  app.get('/api/settings', (req, res) => {
    res.json({
      settings: store.getSettings(),
      budget: store.getBudgetStatus(),
      rateLimits: RATE_LIMIT_RULES,
      apiKeys: store.listApiKeys(),
      agentKeys: store.listAgentKeys(false),
      apiCalls: store.listApiCalls(30, 0).items,
      auditLogs: store.listAuditLogs(30, 0).items,
      traceId: req.nexus!.traceId,
    });
  });

  app.post('/api/settings', (req, res) => {
    const schema = z.object({
      monthlyBudgetCzk: z.number().min(10).max(100000).optional(),
      locale: z.enum(['cs', 'en']).optional(),
      activeRole: z.enum(['owner', 'member', 'viewer']).optional(),
      providerMode: z.enum(['open-weight', 'ollama', 'embedded-onnx', 'gemini']).optional(),
      localLlmUrl: z.string().max(300).optional(),
      openWeightModel: z.string().min(1).max(120).optional(),
      visionModel: z.string().min(1).max(120).optional(),
      localImageUrl: z.string().max(300).optional(),
      localTtsUrl: z.string().max(300).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    try {
      const updated = store.updateSettings(parsed.data, req.nexus!);
      res.json({ settings: updated, budget: store.getBudgetStatus(), traceId: req.nexus!.traceId });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/keys', (req, res) => {
    const schema = z.object({
      name: z.string().min(2).max(80),
      scopes: z.array(z.enum(['read', 'write', 'admin'])).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ error: parsed.error.issues[0]?.message, traceId: req.nexus!.traceId });
    try {
      const created = store.createApiKey(parsed.data.name, parsed.data.scopes, req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      res.status(201).json({
        _id: created.record._id,
        name: created.record.name,
        prefix: created.record.prefix,
        scopes: created.record.scopes,
        rawKeyOnce: created.rawKey,
      });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.delete('/api/keys/:id', (req, res) => {
    try {
      const ok = store.revokeApiKey(String(req.params.id), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      if (!ok) return res.status(404).json({ error: 'Klíč nenalezen.', traceId: req.nexus!.traceId });
      res.json({ revoked: true });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.post('/api/agent-keys/:agentId/rotate', (req, res) => {
    try {
      const rotated = store.rotateAgentKey(String(req.params.agentId), req.nexus!.userId, req.nexus!.role, req.nexus!.traceId);
      res.json({ ...rotated, privateKeyPem: undefined });
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.get('/api/export/zip', async (req, res) => {
    try {
      const zipBuf = await buildWorkspaceZip(getBaseUrl(req));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="nexus-x-os-export.zip"');
      res.send(zipBuf);
    } catch (err) {
      sendError(res, err, req.nexus!.traceId);
    }
  });

  app.get('/api/export/json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="nexus-x-os-data.json"');
    res.send(JSON.stringify(store.exportSnapshot(), null, 2));
  });

  app.get('/api/export/csv', (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="nexus-x-os-registries.csv"');
    res.send(buildRegistriesCsv());
  });

  // Strict 405 Method Not Allowed for unsupported POSTs on /api/* (per spec Section 4)
  app.post('/api/*', (req, res) => {
    res.status(405).json({
      error: `Metoda POST není na endpointu ${req.path} podporována. Použijte dokumentované endpointy v /api/openapi.json.`,
      traceId: req.nexus!.traceId,
    });
  });

  // Catch-all 404 for unknown /api/* GET routes
  app.use('/api/*', (req, res) => {
    res.status(404).json({
      error: `API endpoint ${req.originalUrl} neexistuje.`,
      traceId: req.nexus!.traceId,
    });
  });

  // Vite Dev Middleware or Static Production Build
  if (!options.skipVite && process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (!options.skipVite) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMainModule) {
  const port = Number(process.env.PORT || 3000);
  createNexusApp()
    .then((app) => {
      app.listen(port, '0.0.0.0', () => {
        structuredLog('info', 'server_started', { port, model: getDefaultModel() });
      });
    })
    .catch((err) => {
      console.error('Failed to start NEXUS X OS server:', err);
      process.exit(1);
    });
}
