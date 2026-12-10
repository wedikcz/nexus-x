import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { requireIdentity } from './auth';

const PAGE_SIZE = 30;

export const listTasks = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const take = Math.min(50, Math.max(1, args.limit ?? PAGE_SIZE));
    return ctx.db
      .query('tasks')
      .withIndex('by_user_updated', (q) => q.eq('userId', userId))
      .order('desc')
      .take(take);
  },
});

export const getTask = query({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || task.userId !== userId) return null;
    return task;
  },
});

export const listMessages = query({
  args: { taskId: v.id('tasks'), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || task.userId !== userId) return [];
    const take = Math.min(50, Math.max(1, args.limit ?? 50));
    return ctx.db
      .query('messages')
      .withIndex('by_task', (q) => q.eq('taskId', args.taskId))
      .order('asc')
      .take(take);
  },
});

export const listArtifacts = query({
  args: { taskId: v.id('tasks'), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const take = Math.min(50, Math.max(1, args.limit ?? PAGE_SIZE));
    const items = await ctx.db
      .query('artifacts')
      .withIndex('by_task', (q) => q.eq('taskId', args.taskId))
      .order('desc')
      .take(take);
    return items.filter((a) => a.userId === userId);
  },
});

export const listRecentArtifacts = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const take = Math.min(50, Math.max(1, args.limit ?? PAGE_SIZE));
    const items = await ctx.db.query('artifacts').withIndex('by_created').order('desc').take(take);
    return items.filter((a) => a.userId === userId);
  },
});

export const listByModule = query({
  args: { module: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const take = Math.min(50, Math.max(1, args.limit ?? PAGE_SIZE));
    const items = await ctx.db
      .query('artifacts')
      .withIndex('by_module', (q) => q.eq('module', args.module))
      .order('desc')
      .take(take);
    return items.filter((a) => a.userId === userId);
  },
});

export const listRuns = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const take = Math.min(50, Math.max(1, args.limit ?? PAGE_SIZE));
    const items = await ctx.db.query('runs').withIndex('by_created').order('desc').take(take);
    return items.filter((r) => r.userId === userId);
  },
});

export const listMemories = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const take = Math.min(50, Math.max(1, args.limit ?? PAGE_SIZE));
    const items = await ctx.db.query('memories').withIndex('by_created').order('desc').take(take);
    return items.filter((m) => m.userId === userId);
  },
});

export const createTask = mutation({
  args: { goal: v.string(), preset: v.string() },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže zakládat úlohy.');
    const now = Date.now();
    return ctx.db.insert('tasks', {
      userId,
      title: args.goal.slice(0, 72),
      goal: args.goal,
      preset: args.preset,
      status: 'ready',
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const removeTask = mutation({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže mazat úlohy.');
    const task = await ctx.db.get(args.taskId);
    if (!task || (task.userId !== userId && role !== 'owner')) {
      throw new Error('Oprávnění odepřeno.');
    }
    await ctx.db.delete(args.taskId);
  },
});

export const beginTurn = mutation({
  args: { taskId: v.id('tasks'), text: v.string() },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže odesílat zprávy.');
    const task = await ctx.db.get(args.taskId);
    if (!task || task.userId !== userId) throw new Error('Úloha nenalezena.');
    const now = Date.now();
    await ctx.db.insert('messages', {
      userId,
      taskId: args.taskId,
      role: 'user',
      content: args.text,
      status: 'done',
      agent: 'user',
      steps: [],
      toolCalls: [],
      createdAt: now,
    });
    const assistantMsgId = await ctx.db.insert('messages', {
      userId,
      taskId: args.taskId,
      role: 'assistant',
      content: '',
      status: 'thinking',
      agent: 'Atlas Orchestrator',
      steps: [],
      toolCalls: [],
      createdAt: now + 1,
    });
    await ctx.db.patch(args.taskId, { status: 'running', updatedAt: now });
    return assistantMsgId;
  },
});

export const finishTurn = mutation({
  args: {
    taskId: v.id('tasks'),
    messageId: v.id('messages'),
    content: v.string(),
    steps: v.array(v.object({ label: v.string(), detail: v.string(), tag: v.string() })),
    toolCalls: v.optional(
      v.array(v.object({ name: v.string(), input: v.any(), output: v.any(), durationMs: v.number() }))
    ),
  },
  handler: async (ctx, args) => {
    await requireIdentity(ctx);
    await ctx.db.patch(args.messageId, {
      content: args.content,
      status: 'done',
      steps: args.steps,
      toolCalls: args.toolCalls ?? [],
    });
    await ctx.db.patch(args.taskId, { status: 'ready', updatedAt: Date.now() });
  },
});

export const failTurn = mutation({
  args: { taskId: v.id('tasks'), messageId: v.id('messages'), error: v.string() },
  handler: async (ctx, args) => {
    await requireIdentity(ctx);
    await ctx.db.patch(args.messageId, { content: args.error, status: 'error' });
    await ctx.db.patch(args.taskId, { status: 'failed', updatedAt: Date.now() });
  },
});

export const removeArtifact = mutation({
  args: { artifactId: v.id('artifacts') },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže mazat artefakty.');
    const art = await ctx.db.get(args.artifactId);
    if (!art || (art.userId !== userId && role !== 'owner')) throw new Error('Oprávnění odepřeno.');
    await ctx.db.delete(args.artifactId);
  },
});
