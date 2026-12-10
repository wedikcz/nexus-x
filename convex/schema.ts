import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export default defineSchema({
  tasks: defineTable({
    userId: v.string(),
    title: v.string(),
    goal: v.string(),
    preset: v.string(),
    status: v.union(v.literal('running'), v.literal('ready'), v.literal('failed')),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_updated', ['updatedAt'])
    .index('by_user_updated', ['userId', 'updatedAt']),

  messages: defineTable({
    userId: v.string(),
    taskId: v.id('tasks'),
    role: v.union(v.literal('user'), v.literal('assistant')),
    content: v.string(),
    status: v.union(v.literal('thinking'), v.literal('done'), v.literal('error')),
    agent: v.string(),
    steps: v.array(v.object({ label: v.string(), detail: v.string(), tag: v.string() })),
    toolCalls: v.array(
      v.object({
        name: v.string(),
        input: v.any(),
        output: v.any(),
        durationMs: v.number(),
      })
    ),
    createdAt: v.number(),
  }).index('by_task', ['taskId', 'createdAt']),

  artifacts: defineTable({
    userId: v.string(),
    taskId: v.optional(v.id('tasks')),
    module: v.optional(v.string()),
    kind: v.string(),
    title: v.string(),
    body: v.string(),
    imageUrl: v.optional(v.string()),
    videoUrl: v.optional(v.string()),
    storageId: v.optional(v.id('_storage')),
    embedding: v.optional(v.array(v.float64())),
    createdAt: v.number(),
  })
    .index('by_task', ['taskId', 'createdAt'])
    .index('by_created', ['createdAt'])
    .index('by_module', ['module', 'createdAt'])
    .vectorIndex('by_embedding', { vectorField: 'embedding', dimensions: 768 }),

  agents: defineTable({
    key: v.string(),
    name: v.string(),
    role: v.string(),
    mission: v.string(),
    layer: v.string(),
    model: v.string(),
    weight: v.number(),
    veto: v.boolean(),
    temperature: v.number(),
    maxTokens: v.number(),
    tools: v.array(v.string()),
    status: v.union(v.literal('active'), v.literal('paused')),
    confidence: v.number(),
    queue: v.number(),
  }).index('by_key', ['key']),

  runs: defineTable({
    userId: v.string(),
    taskId: v.optional(v.id('tasks')),
    missionId: v.optional(v.id('missions')),
    agent: v.string(),
    model: v.string(),
    tokensIn: v.number(),
    tokensOut: v.number(),
    costCzk: v.number(),
    latencyMs: v.number(),
    toolCalls: v.number(),
    createdAt: v.number(),
  })
    .index('by_task', ['taskId', 'createdAt'])
    .index('by_created', ['createdAt']),

  memories: defineTable({
    userId: v.string(),
    taskId: v.optional(v.id('tasks')),
    scope: v.union(v.literal('project'), v.literal('org'), v.literal('agent')),
    collection: v.optional(v.string()),
    text: v.string(),
    tags: v.array(v.string()),
    embedding: v.optional(v.array(v.float64())),
    source: v.string(),
    confidence: v.number(),
    createdAt: v.number(),
  }).index('by_created', ['createdAt']),

  research: defineTable({
    userId: v.string(),
    query: v.string(),
    report: v.string(),
    sources: v.array(
      v.object({
        title: v.string(),
        url: v.string(),
        snippet: v.string(),
        provider: v.string(),
      })
    ),
    createdAt: v.number(),
  }).index('by_created', ['createdAt']),

  debates: defineTable({
    userId: v.string(),
    question: v.string(),
    status: v.union(v.literal('running'), v.literal('done'), v.literal('failed')),
    stage: v.string(),
    round: v.number(),
    stances: v.array(
      v.object({
        agentId: v.string(),
        name: v.string(),
        layer: v.string(),
        model: v.string(),
        weight: v.number(),
        veto: v.boolean(),
        vote: v.string(),
        confidence: v.number(),
        position: v.string(),
        risk: v.string(),
        latencyMs: v.number(),
      })
    ),
    clusters: v.array(
      v.object({
        layer: v.string(),
        headline: v.string(),
        consensus: v.string(),
        conflict: v.string(),
      })
    ),
    sources: v.array(v.any()),
    verdict: v.optional(
      v.object({
        decision: v.string(),
        headline: v.string(),
        rationale: v.string(),
        conditions: v.array(v.string()),
        nextSteps: v.array(v.string()),
      })
    ),
    consensus: v.object({
      approve: v.number(),
      reject: v.number(),
      ratio: v.number(),
      reached: v.boolean(),
      vetoedBy: v.array(v.string()),
    }),
    error: v.optional(v.string()),
    createdAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index('by_created', ['createdAt']),

  missions: defineTable({
    userId: v.string(),
    objective: v.string(),
    status: v.union(v.literal('running'), v.literal('done'), v.literal('failed')),
    stage: v.string(),
    contract: v.optional(
      v.object({
        title: v.string(),
        summary: v.string(),
        deliverables: v.array(
          v.object({
            name: v.string(),
            format: v.string(),
            description: v.string(),
          })
        ),
        acceptanceCriteria: v.array(v.string()),
        agents: v.array(v.string()),
      })
    ),
    steps: v.array(
      v.object({
        id: v.string(),
        agentId: v.string(),
        agentName: v.string(),
        layer: v.string(),
        action: v.string(),
        output: v.string(),
        status: v.string(),
        chars: v.number(),
        latencyMs: v.number(),
      })
    ),
    gate: v.optional(
      v.object({
        decision: v.string(),
        score: v.number(),
        notes: v.array(v.string()),
      })
    ),
    artifactIds: v.array(v.id('artifacts')),
    error: v.optional(v.string()),
    createdAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index('by_created', ['createdAt']),

  apiKeys: defineTable({
    userId: v.string(),
    name: v.string(),
    hashedKey: v.string(),
    scopes: v.array(v.string()),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  }).index('by_hash', ['hashedKey']),

  apiCalls: defineTable({
    keyId: v.optional(v.id('apiKeys')),
    route: v.string(),
    method: v.string(),
    status: v.number(),
    latencyMs: v.number(),
    createdAt: v.number(),
  }).index('by_created', ['createdAt']),

  files: defineTable({
    artifactId: v.id('artifacts'),
    storageId: v.id('_storage'),
    mime: v.string(),
    size: v.number(),
    createdAt: v.number(),
  }).index('by_created', ['createdAt']),

  agentKeys: defineTable({
    agentId: v.string(),
    keyId: v.string(),
    publicKeyPem: v.string(),
    algorithm: v.literal('Ed25519'),
    version: v.number(),
    active: v.boolean(),
    createdAt: v.number(),
    rotatedAt: v.optional(v.number()),
  }).index('by_agent', ['agentId', 'active']),

  auditLogs: defineTable({
    actorId: v.string(),
    actorRole: v.string(),
    action: v.string(),
    resourceType: v.string(),
    resourceId: v.string(),
    traceId: v.string(),
    createdAt: v.number(),
  }).index('by_created', ['createdAt']),
});
