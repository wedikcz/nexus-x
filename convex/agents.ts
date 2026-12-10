import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { SEEDED_AGENTS } from '../src/shared/registry';
import { requireIdentity } from './auth';

export const list = query({
  args: {},
  handler: async (ctx) => {
    return ctx.db.query('agents').withIndex('by_key').take(20);
  },
});

export const ensureSeeded = mutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query('agents').withIndex('by_key').take(20);
    if (existing.length >= 16) return existing.length;
    for (const ag of SEEDED_AGENTS) {
      const found = await ctx.db
        .query('agents')
        .withIndex('by_key', (q) => q.eq('key', ag.key))
        .first();
      if (!found) {
        await ctx.db.insert('agents', {
          key: ag.key,
          name: ag.name,
          role: ag.role,
          mission: ag.mission,
          layer: ag.layer,
          model: ag.model,
          weight: ag.weight,
          veto: ag.veto,
          temperature: ag.temperature,
          maxTokens: ag.maxTokens,
          tools: ag.tools,
          status: ag.status,
          confidence: ag.confidence,
          queue: ag.queue,
        });
      }
    }
    return 16;
  },
});

export const toggle = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const { role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže přepínat stav agenta.');
    const agent = await ctx.db
      .query('agents')
      .withIndex('by_key', (q) => q.eq('key', args.key))
      .first();
    if (!agent) throw new Error('Agent nenalezen.');
    const next = agent.status === 'active' ? 'paused' : 'active';
    await ctx.db.patch(agent._id, { status: next });
    return next;
  },
});
