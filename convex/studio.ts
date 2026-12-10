import { v } from 'convex/values';
import { action, mutation, query } from './_generated/server';
import { api } from './_generated/api';
import { SYSTEM_PROMPTS } from '../src/shared/prompts';
import { requireIdentity } from './auth';
import { Type, generateWithRetry, getConvexGeminiClient } from './llm';

export const listByModule = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { userId } = await requireIdentity(ctx);
    const items = await ctx.db
      .query('artifacts')
      .withIndex('by_module', (q) => q.eq('module', 'studio'))
      .order('desc')
      .take(Math.min(50, args.limit ?? 25));
    return items.filter((a) => a.userId === userId);
  },
});

export const saveStudioArtifacts = mutation({
  args: {
    kind: v.string(),
    title: v.string(),
    body: v.string(),
    imageUrl: v.optional(v.string()),
    videoUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { userId, role } = await requireIdentity(ctx);
    if (role === 'viewer') throw new Error('Role viewer nemůže ukládat artefakty studia.');
    return ctx.db.insert('artifacts', {
      userId,
      module: 'studio',
      kind: args.kind,
      title: args.title,
      body: args.body,
      imageUrl: args.imageUrl,
      videoUrl: args.videoUrl,
      createdAt: Date.now(),
    });
  },
});

export const generateStoryboard = action({
  args: { topic: v.string(), format: v.string(), seconds: v.number() },
  handler: async (ctx, args) => {
    const res = await generateWithRetry({
      prompt: `Téma: ${args.topic}. Formát: ${args.format}. Délka: ${args.seconds} s.`,
      systemInstruction: SYSTEM_PROMPTS.studioDirector({ format: args.format, seconds: args.seconds }),
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          hook: { type: Type.STRING },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                timeRange: { type: Type.STRING },
                visual: { type: Type.STRING },
                caption: { type: Type.STRING },
                voiceover: { type: Type.STRING },
              },
            },
          },
          cta: { type: Type.STRING },
          thumbnailPrompt: { type: Type.STRING },
        },
      },
    });
    await ctx.runMutation(api.studio.saveStudioArtifacts, {
      kind: 'storyboard',
      title: `Storyboard: ${args.topic}`,
      body: res.text,
    });
    return JSON.parse(res.text);
  },
});

export const generateThumbnail = action({
  args: { prompt: v.string(), title: v.string() },
  handler: async (ctx, args) => {
    const ai = getConvexGeminiClient();
    const resp = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite-image',
      contents: `Vertical 9:16 video thumbnail for ${args.title}: ${args.prompt}`,
      config: { imageConfig: { aspectRatio: '9:16' } },
    });
    for (const part of resp.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const imageUrl = `data:${part.inlineData.mimeType ?? 'image/png'};base64,${part.inlineData.data}`;
        await ctx.runMutation(api.studio.saveStudioArtifacts, {
          kind: 'image',
          title: `Thumbnail: ${args.title}`,
          body: args.prompt,
          imageUrl,
        });
        return { imageUrl };
      }
    }
    throw new Error('Model nevrátil obrázek.');
  },
});

export const renderVideo = action({
  args: {
    title: v.string(),
    seconds: v.number(),
    hook: v.string(),
    cta: v.string(),
    scenes: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    const renderUrl = process.env.RENDER_SERVICE_URL;
    if (!renderUrl) {
      throw new Error('RENDER_SERVICE_URL není nastaven.');
    }
    const resp = await fetch(`${renderUrl.replace(/\/$/, '')}/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!resp.ok) throw new Error(`Render service HTTP ${resp.status}`);
    const data = (await resp.json()) as { jobId: string; videoUrl?: string };
    const videoUrl = data.videoUrl ? `${renderUrl.replace(/\/$/, '')}${data.videoUrl}` : undefined;
    if (videoUrl) {
      await ctx.runMutation(api.studio.saveStudioArtifacts, {
        kind: 'video',
        title: `Video: ${args.title}`,
        body: `Render ${data.jobId}`,
        videoUrl,
      });
    }
    return { ...data, videoUrl };
  },
});
