import { query } from './_generated/server';
import {
  MANUS_CONTRACT,
  MEMORY_COLLECTIONS_SPEC,
  MODEL_PRICING,
  PROTOCOL_REGISTRY,
  SEEDED_AGENTS,
  TOOL_REGISTRY,
  WORKFLOW_SPECS,
} from '../src/shared/registry';

export const catalog = query({
  args: {},
  handler: async () => {
    return {
      agents: SEEDED_AGENTS,
      models: MODEL_PRICING,
      tools: TOOL_REGISTRY,
      workflows: WORKFLOW_SPECS,
      protocols: PROTOCOL_REGISTRY,
      memory: MEMORY_COLLECTIONS_SPEC,
      scheduler: {
        algorithm: 'topological-dag-wave',
        maxParallelBranches: 4,
      },
      manusContract: MANUS_CONTRACT,
    };
  },
});
