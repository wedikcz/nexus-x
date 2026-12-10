import { v } from 'convex/values';
import { action, mutation, query } from './_generated/server';
import { api } from './_generated/api';
import { SYSTEM_PROMPTS } from '../src/shared/prompts';
import { requireIdentity } from './auth';
import { Type, generateWithRetry } from './llm';

export const getDebate = query({
  args: { debateId: v.id('debates') },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const d = await ctx.db.get(args.debateId);
    if (!d || d.userId !== userId) return null;
    return d;
  },
});

export const listDebates = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const items = await ctx.db
      .query('debates')
      .withIndex('by_created')
      .order('desc')
      .take(Math.min(50, args.limit ?? 25));
    return items.filter((d) => d.userId === userId);
  },
});

export const removeDebate = mutation({
  args: { debateId: v.id('debates') },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    const d = await ctx.db.get(args.debateId);
    if (!d || (d.userId !== userId && role !== 'owner')) throw new Error('Oprávnění odepřeno.');
    await ctx.db.delete(args.debateId);
  },
});

export const insertDebate = mutation({
  args: { question: v.string() },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže zakládat debaty.');
    return ctx.db.insert('debates', {
      userId,
      question: args.question,
      status: 'running',
      stage: 'round_1',
      round: 1,
      stances: [],
      clusters: [],
      sources: [],
      consensus: { approve: 0, reject: 0, ratio: 0, reached: false, vetoedBy: [] },
      createdAt: Date.now(),
    });
  },
});

export const settleDebate = mutation({
  args: {
    debateId: v.id('debates'),
    stances: v.array(v.any()),
    clusters: v.array(v.any()),
    consensus: v.object({
      approve: v.number(),
      reject: v.number(),
      ratio: v.number(),
      reached: v.boolean(),
      vetoedBy: v.array(v.string()),
    }),
    verdict: v.object({
      decision: v.string(),
      headline: v.string(),
      rationale: v.string(),
      conditions: v.array(v.string()),
      nextSteps: v.array(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.debateId, {
      status: 'done',
      stage: 'settled',
      round: 3,
      stances: args.stances as never,
      clusters: args.clusters as never,
      consensus: args.consensus,
      verdict: args.verdict,
      finishedAt: Date.now(),
    });
  },
});

export const run = action({
  args: { question: v.string() },
  handler: async (ctx, args) => {
    await ctx.runMutation(api.agents.ensureSeeded, {});
    const agents = await ctx.runQuery(api.agents.list, {});
    const debateId = await ctx.runMutation(api.boardroom.insertDebate, { question: args.question });

    const stances = [];
    for (let i = 0; i < agents.length; i += 4) {
      const wave = agents.slice(i, i + 4);
      const resWave = await Promise.all(
        wave.map(async (ag) => {
          const started = Date.now();
          const out = await generateWithRetry({
            prompt: `Otázka: ${args.question}`,
            systemInstruction: SYSTEM_PROMPTS.boardMember({
              name: ag.name,
              id: ag.key,
              layer: ag.layer,
              lens: ag.role,
            }),
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                vote: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                position: { type: Type.STRING },
                risk: { type: Type.STRING },
              },
            },
          });
          const parsed = JSON.parse(out.text) as { vote: string; confidence: number; position: string; risk: string };
          return {
            agentId: ag.key,
            name: ag.name,
            layer: ag.layer,
            model: ag.model,
            weight: ag.weight,
            veto: ag.veto,
            vote: parsed.vote,
            confidence: parsed.confidence,
            position: parsed.position,
            risk: parsed.risk,
            latencyMs: Date.now() - started,
          };
        })
      );
      stances.push(...resWave);
    }

    let approve = 0;
    let reject = 0;
    const vetoedBy: string[] = [];
    for (const s of stances) {
      if (s.vote === 'ship') approve += s.weight;
      else {
        reject += s.weight;
        if (s.veto && s.vote === 'block') vetoedBy.push(s.name);
      }
    }
    const ratio = approve + reject > 0 ? approve / (approve + reject) : 0;
    const consensus = { approve, reject, ratio, reached: ratio >= 0.66 && vetoedBy.length === 0, vetoedBy };
    const decision = vetoedBy.length > 0 ? 'block' : consensus.reached ? 'ship' : 'revise';

    await ctx.runMutation(api.boardroom.settleDebate, {
      debateId,
      stances,
      clusters: [],
      consensus,
      verdict: {
        decision,
        headline: `Verdikt rady: ${decision}`,
        rationale: `Vážený poměr ${Math.round(ratio * 100)} % (práh 66 %).`,
        conditions: [],
        nextSteps: [],
      },
    });
    return debateId;
  },
});
