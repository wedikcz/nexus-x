import { v } from 'convex/values';
import { action } from './_generated/server';
import { api } from './_generated/api';
import { SYSTEM_PROMPTS } from '../src/shared/prompts';
import { generateWithRetry } from './llm';

export const send = action({
  args: { taskId: v.id('tasks'), text: v.string(), preset: v.string() },
  handler: async (ctx, args) => {
    const msgId = await ctx.runMutation(api.workspace.beginTurn, {
      taskId: args.taskId,
      text: args.text,
    });
    try {
      const res = await generateWithRetry({
        prompt: `[Preset: ${args.preset}] ${args.text}`,
        systemInstruction: SYSTEM_PROMPTS.workspaceAssistant,
      });
      await ctx.runMutation(api.workspace.finishTurn, {
        taskId: args.taskId,
        messageId: msgId,
        content: res.text,
        steps: [{ label: 'Agentní odpověď', detail: `${res.latencyMs} ms`, tag: args.preset }],
        toolCalls: [],
      });
      return { ok: true, latencyMs: res.latencyMs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.runMutation(api.workspace.failTurn, {
        taskId: args.taskId,
        messageId: msgId,
        error: msg,
      });
      throw err;
    }
  },
});
