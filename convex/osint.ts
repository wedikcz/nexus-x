import { v } from 'convex/values';
import { action, mutation, query } from './_generated/server';
import { api } from './_generated/api';
import { PROMPT_INJECTION_BOUNDARY, SYSTEM_PROMPTS } from '../src/shared/prompts';
import { requireIdentity } from './auth';
import { generateWithRetry } from './llm';

export const list = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const items = await ctx.db
      .query('research')
      .withIndex('by_created')
      .order('desc')
      .take(Math.min(50, args.limit ?? 25));
    return items.filter((r) => r.userId === userId);
  },
});

export const saveResearch = mutation({
  args: {
    query: v.string(),
    report: v.string(),
    sources: v.array(v.object({ title: v.string(), url: v.string(), snippet: v.string(), provider: v.string() })),
  },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže ukládat rešerše.');
    return ctx.db.insert('research', {
      userId,
      query: args.query,
      report: args.report,
      sources: args.sources,
      createdAt: Date.now(),
    });
  },
});

export const remove = mutation({
  args: { id: v.id('research') },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    const rec = await ctx.db.get(args.id);
    if (!rec || (rec.userId !== userId && role !== 'owner')) throw new Error('Oprávnění odepřeno.');
    await ctx.db.delete(args.id);
  },
});

export const research = action({
  args: { query: v.string() },
  handler: async (ctx, args) => {
    const [csResp, hnResp] = await Promise.all([
      fetch(`https://cs.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=${encodeURIComponent(args.query)}`),
      fetch(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(args.query)}&hitsPerPage=3`),
    ]);
    const sources: Array<{ title: string; url: string; snippet: string; provider: string }> = [];
    if (csResp.ok) {
      const json = (await csResp.json()) as { query?: { search?: Array<{ title: string; pageid: number; snippet: string }> } };
      for (const s of json.query?.search ?? []) {
        sources.push({
          title: s.title,
          url: `https://cs.wikipedia.org/?curid=${s.pageid}`,
          snippet: s.snippet.replace(/<[^>]+>/g, ''),
          provider: 'wikipedia-cs',
        });
      }
    }
    if (hnResp.ok) {
      const json = (await hnResp.json()) as { hits?: Array<{ title?: string; url?: string; objectID: string }> };
      for (const h of json.hits ?? []) {
        if (h.title) {
          sources.push({
            title: h.title,
            url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
            snippet: 'Hacker News',
            provider: 'hackernews',
          });
        }
      }
    }
    const boundary = PROMPT_INJECTION_BOUNDARY(
      sources.map((s, i) => `[${i + 1}] ${s.title} (${s.url}): ${s.snippet}`).join('\n')
    );
    const reportRes = await generateWithRetry({
      prompt: `Dotaz: ${args.query}\n\n${boundary}`,
      systemInstruction: `${SYSTEM_PROMPTS.researchAgent}\n${SYSTEM_PROMPTS.osintReport}`,
    });
    const id = await ctx.runMutation(api.osint.saveResearch, {
      query: args.query,
      report: reportRes.text,
      sources,
    });
    return { id, report: reportRes.text, sources };
  },
});
