import { z } from 'zod';
import { store } from './store.ts';
import { runMissionFlow, runBoardroomFlow, runOsintFlow } from './orchestrator.ts';

export const MCP_TOOLS = [
  {
    name: 'list_agents',
    description: 'Vypíše registrovaných 16 agentů NEXUS X OS s vrstvou, vahou, vetem a stavem.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'run_mission',
    description: 'Spustí autonomní misi od cíle ke kontraktu, krokům a Quality Gate.',
    inputSchema: {
      type: 'object',
      required: ['objective'],
      properties: { objective: { type: 'string', minLength: 5 } },
    },
  },
  {
    name: 'research',
    description: 'Provede OSINT rešerši nad Wikipedií CZ/EN, HN, arXiv a GitHubem.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string', minLength: 2 } },
    },
  },
  {
    name: 'get_debate',
    description: 'Načte detail a verdikt zasedání Boardroomu podle ID.',
    inputSchema: {
      type: 'object',
      required: ['debateId'],
      properties: { debateId: { type: 'string' } },
    },
  },
];

const McpReqSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export async function handleMcpRequest(body: unknown, ctx: { userId: string; role: 'owner' | 'member' | 'viewer'; traceId: string }) {
  const parsed = McpReqSchema.safeParse(body);
  if (!parsed.success) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Neplatný JSON-RPC 2.0 požadavek.' },
    };
  }

  const { id, method, params } = parsed.data;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'nexus-x-os-mcp', version: '1.0.0' },
        capabilities: { tools: {} },
      },
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === 'tools/call') {
    const toolName = String(params?.name ?? '');
    const args = (params?.arguments ?? {}) as Record<string, unknown>;

    if (toolName === 'list_agents') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(store.listAgents(), null, 2) }],
        },
      };
    }

    if (toolName === 'get_debate') {
      const debateId = String(args.debateId ?? '');
      const deb = store.getDebate(debateId);
      if (!deb) {
        return { jsonrpc: '2.0', id, error: { code: -32004, message: 'Debata nenalezena.' } };
      }
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(deb, null, 2) }] },
      };
    }

    if (toolName === 'research') {
      const query = String(args.query ?? '').trim();
      if (query.length < 2) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Chybí parametr query.' } };
      }
      const res = await runOsintFlow(query, ctx.userId, ctx.role, ctx.traceId);
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: res.report }] },
      };
    }

    if (toolName === 'run_mission') {
      const objective = String(args.objective ?? '').trim();
      if (objective.length < 5) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Chybí parametr objective (min 5 znaků).' } };
      }
      const mission = await runMissionFlow(objective, ctx.userId, ctx.role, ctx.traceId);
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(mission, null, 2) }] },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Neznámý MCP nástroj "${toolName}".` },
    };
  }

  if (method === 'boardroom/run') {
    const q = String(params?.question ?? '').trim();
    const deb = await runBoardroomFlow(q, ctx.userId, ctx.role, ctx.traceId);
    return { jsonrpc: '2.0', id, result: deb };
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Nepodporovaná MCP metoda "${method}".` },
  };
}
