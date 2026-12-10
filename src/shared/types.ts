export type UserRole = 'owner' | 'member' | 'viewer';
export type Locale = 'cs' | 'en';
export type ProviderMode = 'open-weight' | 'ollama' | 'embedded-onnx' | 'gemini';
export type AgentLayer = 'strategy' | 'architecture' | 'execution' | 'governance';
export type TaskStatus = 'running' | 'ready' | 'failed';
export type MessageStatus = 'thinking' | 'done' | 'error';
export type GateDecision = 'approve' | 'revise' | 'block';
export type BoardVote = 'ship' | 'revise' | 'block';
export type MemoryScope = 'project' | 'org' | 'agent';
export type MemoryCollection = 'episodic' | 'semantic' | 'procedural' | 'governance';
export type ToolTransport = 'mcp' | 'grpc' | 'webhook' | 'a2a' | 'event-bus';
export type A2AIntent = 'delegate' | 'critique' | 'vote' | 'escalate' | 'result';

export interface ChatAttachment {
  name: string;
  mime: string;
  kind: 'image' | 'text';
  dataUrl?: string;
  textContent?: string;
  sizeBytes: number;
}

export interface WorkspaceTask {
  _id: string;
  userId: string;
  title: string;
  goal: string;
  preset: 'balanced' | 'deep-research' | 'delivery' | 'security';
  status: TaskStatus;
  createdAt: number;
  updatedAt: number;
}

export interface MessageStep {
  label: string;
  detail: string;
  tag: string;
}

export interface ToolCallTrace {
  name: string;
  input: unknown;
  output: unknown;
  durationMs: number;
}

export interface WorkspaceMessage {
  _id: string;
  userId: string;
  taskId: string;
  role: 'user' | 'assistant';
  content: string;
  status: MessageStatus;
  agent: string;
  steps: MessageStep[];
  toolCalls: ToolCallTrace[];
  attachments?: Array<{ name: string; mime: string; kind: 'image' | 'text'; previewUrl?: string }>;
  traceId?: string;
  createdAt: number;
}

export interface ArtifactItem {
  _id: string;
  userId: string;
  taskId?: string;
  missionId?: string;
  module?: string;
  kind: 'markdown' | 'contract' | 'report' | 'storyboard' | 'image' | 'audio' | 'video' | 'json';
  title: string;
  body: string;
  imageUrl?: string;
  audioUrl?: string;
  videoUrl?: string;
  storageId?: string;
  embedding?: number[];
  createdAt: number;
}

export interface AgentRecord {
  _id: string;
  key: string;
  name: string;
  role: string;
  mission: string;
  layer: AgentLayer;
  lens: string;
  model: string;
  weight: number;
  veto: boolean;
  temperature: number;
  maxTokens: number;
  tools: string[];
  status: 'active' | 'paused';
  confidence: number;
  queue: number;
}

export interface RunTelemetry {
  _id: string;
  userId: string;
  taskId?: string;
  missionId?: string;
  traceId: string;
  agent: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costCzk: number;
  latencyMs: number;
  toolCalls: number;
  status: 'ok' | 'error';
  errorMessage?: string;
  createdAt: number;
}

export interface MemoryRecord {
  _id: string;
  userId: string;
  taskId?: string;
  scope: MemoryScope;
  collection: MemoryCollection;
  text: string;
  tags: string[];
  embedding?: number[];
  source: string;
  provenance: {
    agentId: string;
    runId: string;
    source: string;
  };
  confidence: number;
  retentionDays: number;
  createdAt: number;
}

export interface OsintSource {
  title: string;
  url: string;
  snippet: string;
  provider: 'wikipedia-cs' | 'wikipedia-en' | 'hackernews' | 'arxiv' | 'github' | 'crawl';
  fetchedAt: string;
}

export interface ResearchRecord {
  _id: string;
  userId: string;
  query: string;
  report: string;
  sources: OsintSource[];
  traceId: string;
  createdAt: number;
}

export interface BoardStance {
  agentId: string;
  name: string;
  layer: AgentLayer;
  model: string;
  weight: number;
  veto: boolean;
  vote: BoardVote;
  confidence: number;
  position: string;
  risk: string;
  latencyMs: number;
}

export interface BoardCluster {
  layer: string;
  headline: string;
  consensus: string;
  conflict: string;
}

export interface BoardVerdict {
  decision: BoardVote;
  headline: string;
  rationale: string;
  conditions: string[];
  nextSteps: string[];
}

export interface BoardConsensus {
  approve: number;
  reject: number;
  ratio: number;
  reached: boolean;
  vetoedBy: string[];
}

export interface DebateRecord {
  _id: string;
  userId: string;
  question: string;
  status: 'running' | 'done' | 'failed';
  stage: string;
  round: number;
  stances: BoardStance[];
  clusters: BoardCluster[];
  sources: OsintSource[];
  verdict?: BoardVerdict;
  consensus: BoardConsensus;
  error?: string;
  traceId: string;
  createdAt: number;
  finishedAt?: number;
}

export interface MissionDeliverable {
  name: string;
  format: string;
  description: string;
}

export interface MissionContract {
  title: string;
  summary: string;
  deliverables: MissionDeliverable[];
  acceptanceCriteria: string[];
  agents: string[];
}

export interface MissionStep {
  id: string;
  agentId: string;
  agentName: string;
  layer: AgentLayer;
  action: string;
  output: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  chars: number;
  latencyMs: number;
}

export interface MissionGate {
  decision: GateDecision;
  score: number;
  notes: string[];
}

export interface MissionRecord {
  _id: string;
  userId: string;
  objective: string;
  status: 'running' | 'done' | 'failed';
  stage: string;
  contract?: MissionContract;
  steps: MissionStep[];
  gate?: MissionGate;
  artifactIds: string[];
  error?: string;
  traceId: string;
  createdAt: number;
  finishedAt?: number;
}

export interface ApiKeyRecord {
  _id: string;
  userId: string;
  name: string;
  prefix: string;
  hashedKey: string;
  scopes: Array<'read' | 'write' | 'admin'>;
  createdAt: number;
  lastUsedAt?: number;
  revokedAt?: number;
}

export interface ApiCallRecord {
  _id: string;
  keyId?: string;
  traceId: string;
  route: string;
  method: string;
  status: number;
  latencyMs: number;
  createdAt: number;
}

export interface AgentKeyRecord {
  _id: string;
  agentId: string;
  keyId: string;
  publicKeyPem: string;
  privateKeyPem?: string;
  algorithm: 'Ed25519';
  version: number;
  active: boolean;
  createdAt: number;
  rotatedAt?: number;
}

export interface AuditLogRecord {
  _id: string;
  actorId: string;
  actorRole: UserRole;
  action: string;
  resourceType: string;
  resourceId: string;
  traceId: string;
  summary: string;
  createdAt: number;
}

export interface StoryboardScene {
  index: number;
  timeRange: string;
  visual: string;
  caption: string;
  voiceover: string;
}

export interface StudioStoryboard {
  title: string;
  topic: string;
  format: 'Shorts' | 'TikTok' | 'Reels';
  seconds: 30 | 45 | 60;
  hook: string;
  scenes: StoryboardScene[];
  cta: string;
  thumbnailPrompt: string;
}

export interface RenderJob {
  jobId: string;
  status: 'queued' | 'rendering' | 'done' | 'failed';
  videoUrl?: string;
  engine: 'fastapi' | 'local-ffmpeg';
  durationSec: number;
  error?: string;
  createdAt: number;
}

export interface ModelPricingSpec {
  id: string;
  provider: string;
  label: string;
  inputCzkPer1k: number;
  outputCzkPer1k: number;
  pricingStatus: 'verified' | 'odhad k potvrzení';
  contextWindow: number;
  capabilities: string[];
}

export interface ToolRegistrySpec {
  id: string;
  name: string;
  description: string;
  transport: ToolTransport;
  auth: 'workspace token' | 'mTLS' | 'HMAC-SHA256' | 'service identity' | 'agent keypair';
  tier: 'T0' | 'T1' | 'T2' | 'T3';
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

export interface WorkflowStepSpec {
  id: string;
  agentId: string;
  action: string;
  dependsOn: string[];
  slaMs: number;
  output: string;
}

export interface WorkflowSpec {
  id: 'feature-delivery' | 'security-incident' | 'model-onboarding';
  name: string;
  description: string;
  steps: WorkflowStepSpec[];
}

export interface A2AEnvelope {
  id: string;
  from: string;
  to: string;
  intent: A2AIntent;
  payload: Record<string, unknown>;
  createdAt: string;
  signature: string;
  keyId?: string;
}
