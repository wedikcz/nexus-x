import { v } from 'convex/values';
import { action, mutation, query } from './_generated/server';
import { api } from './_generated/api';
import { SYSTEM_PROMPTS } from '../src/shared/prompts';
import { requireIdentity } from './auth';
import { Type, generateWithRetry } from './llm';

export const getMission = query({
  args: { missionId: v.id('missions') },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const m = await ctx.db.get(args.missionId);
    if (!m || m.userId !== userId) return null;
    return m;
  },
});

export const listMissions = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const items = await ctx.db
      .query('missions')
      .withIndex('by_created')
      .order('desc')
      .take(Math.min(50, args.limit ?? 25));
    return items.filter((m) => m.userId === userId);
  },
});

export const removeMission = mutation({
  args: { missionId: v.id('missions') },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    const m = await ctx.db.get(args.missionId);
    if (!m || (m.userId !== userId && role !== 'owner')) throw new Error('Oprávnění odepřeno.');
    await ctx.db.delete(args.missionId);
  },
});

export const insertMission = mutation({
  args: { objective: v.string() },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže zakládat mise.');
    return ctx.db.insert('missions', {
      userId,
      objective: args.objective,
      status: 'running',
      stage: 'contract',
      steps: [],
      artifactIds: [],
      createdAt: Date.now(),
    });
  },
});

export const completeMission = mutation({
  args: {
    missionId: v.id('missions'),
    contract: v.any(),
    steps: v.array(v.any()),
    gate: v.object({ decision: v.string(), score: v.number(), notes: v.array(v.string()) }),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.missionId, {
      status: 'done',
      stage: 'settled',
      contract: args.contract as never,
      steps: args.steps as never,
      gate: args.gate,
      finishedAt: Date.now(),
    });
  },
});

export const start = action({
  args: { objective: v.string() },
  handler: async (ctx, args) => {
    const missionId = await ctx.runMutation(api.mission.insertMission, { objective: args.objective });
    const contractRes = await generateWithRetry({
      prompt: `Cíl: ${args.objective}`,
      systemInstruction: SYSTEM_PROMPTS.contractOrchestrator,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          summary: { type: Type.STRING },
          acceptanceCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: { agentId: { type: Type.STRING }, action: { type: Type.STRING } },
            },
          },
        },
      },
    });
    const parsed = JSON.parse(contractRes.text) as {
      title: string;
      summary: string;
      acceptanceCriteria: string[];
      steps: Array<{ agentId: string; action: string }>;
    };

    const steps = [];
    for (const s of (parsed.steps ?? []).slice(0, 5)) {
      const started = Date.now();
      const out = await generateWithRetry({
        prompt: `Kontrakt: ${parsed.title}\nKrok: ${s.action}`,
        systemInstruction: SYSTEM_PROMPTS.missionStepAgent({
          agentName: s.agentId,
          layer: 'execution',
          action: s.action,
        }),
      });
      steps.push({
        id: s.agentId,
        agentId: s.agentId,
        agentName: s.agentId,
        layer: 'execution',
        action: s.action,
        output: out.text,
        status: 'done',
        chars: out.text.length,
        latencyMs: Date.now() - started,
      });
    }

    const gateRes = await generateWithRetry({
      prompt: `Kritéria:\n${(parsed.acceptanceCriteria ?? []).join('\n')}\n\nVýstupy:\n${steps.map((s) => s.output).join('\n')}`,
      systemInstruction: SYSTEM_PROMPTS.qualityGate,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          decision: { type: Type.STRING },
          score: { type: Type.INTEGER },
          notes: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
      },
    });
    const gate = JSON.parse(gateRes.text) as { decision: string; score: number; notes: string[] };

    await ctx.runMutation(api.mission.completeMission, {
      missionId,
      contract: {
        title: parsed.title,
        summary: parsed.summary,
        deliverables: [],
        acceptanceCriteria: parsed.acceptanceCriteria ?? [],
        agents: steps.map((s) => s.agentId),
      },
      steps,
      gate,
    });
    return missionId;
  },
});
