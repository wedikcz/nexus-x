import type { AgentRecord } from '../src/shared/types.ts';
import { store } from './store.ts';

export interface GrpcInvokeResult {
  transport: 'grpc-http-gateway' | 'grpc-native';
  endpoint: string;
  method: 'Run' | 'Stream' | 'Health';
  status: string;
  body: Record<string, unknown>;
}

/**
 * TypeScript klient pro proto/agent_service.proto (AgentService: Run, Stream, Health).
 * Pokud běží Python FastAPI/gRPC služba na RENDER_SERVICE_URL (HTTP/gRPC bridge),
 * přepošle volání přímo na ni; jinak vrátí poctivý 501 stav s instrukcí pro spuštění.
 */
export async function invokePythonAgentService(
  method: 'Run' | 'Stream' | 'Health',
  payload: Record<string, unknown>
): Promise<GrpcInvokeResult> {
  const serviceUrl = process.env.RENDER_SERVICE_URL?.trim();
  const grpcAddr = process.env.RENDER_GRPC_ADDR?.trim() || 'localhost:50051';

  if (serviceUrl) {
    const target = `${serviceUrl.replace(/\/$/, '')}/grpc/${method.toLowerCase()}`;
    const resp = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grpcAddr, payload }),
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      const json = (await resp.json()) as Record<string, unknown>;
      return {
        transport: 'grpc-http-gateway',
        endpoint: grpcAddr,
        method,
        status: 'OK',
        body: json,
      };
    }
  }

  if (method === 'Health') {
    const agents: AgentRecord[] = store.listAgents();
    return {
      transport: 'grpc-http-gateway',
      endpoint: grpcAddr,
      method,
      status: 'DEGRADED_PYTHON_OFFLINE',
      body: {
        message:
          'Python gRPC server (services/render/grpc_server.py) neběží v tomto procesu. Spusťte jej přes docker compose nebo python3 services/render/grpc_server.py.',
        registeredAgents: agents.length,
      },
    };
  }

  throw new Error(
    `gRPC AgentService.${method} vyžaduje běžící Python službu (${grpcAddr}). Viz README sekce gRPC.`
  );
}
