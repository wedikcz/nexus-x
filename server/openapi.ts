import {
  MANUS_CONTRACT,
  MEMORY_COLLECTIONS_SPEC,
  MODEL_PRICING,
  PROTOCOL_REGISTRY,
  SEEDED_AGENTS,
  TOOL_REGISTRY,
  WORKFLOW_SPECS,
} from '../src/shared/registry.ts';

export function buildOpenApiSpec(baseUrl = 'http://localhost:3000') {
  const agentIds = SEEDED_AGENTS.map((a) => a.key);
  const workflowIds = WORKFLOW_SPECS.map((w) => w.id);
  const toolIds = TOOL_REGISTRY.map((t) => t.id);

  return {
    openapi: '3.1.0',
    info: {
      title: 'NEXUS X OS Gateway API',
      version: '1.0.0',
      summary: 'Veřejné API multi-agentního operačního systému NEXUS X OS',
      description:
        'Dynamicky generovaná OpenAPI 3.1.0 specifikace ze živých registrů agentů, modelů, nástrojů, DAG workflows, paměti a Manus kontraktu.',
    },
    servers: [{ url: baseUrl, description: 'NEXUS X OS Control Room Gateway' }],
    'x-manus-contract': MANUS_CONTRACT,
    'x-nexus-registries': {
      agentCount: SEEDED_AGENTS.length,
      agentIds,
      modelCount: MODEL_PRICING.length,
      toolCount: TOOL_REGISTRY.length,
      toolIds,
      workflowIds,
      memoryCollections: MEMORY_COLLECTIONS_SPEC.map((m) => m.id),
      protocols: PROTOCOL_REGISTRY.map((p) => p.id),
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'NEXUS API Key (SHA-256 hashed in DB)',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          required: ['error', 'traceId'],
          properties: {
            error: { type: 'string' },
            traceId: { type: 'string' },
            retryAfter: { type: 'integer' },
          },
        },
        A2AEnvelope: {
          type: 'object',
          required: ['id', 'from', 'to', 'intent', 'payload', 'createdAt', 'signature'],
          properties: {
            id: { type: 'string' },
            from: { type: 'string', enum: agentIds },
            to: { type: 'string', enum: agentIds },
            intent: { type: 'string', enum: ['delegate', 'critique', 'vote', 'escalate', 'result'] },
            payload: { type: 'object', additionalProperties: true },
            createdAt: { type: 'string', format: 'date-time' },
            signature: { type: 'string', description: 'Base64 Ed25519 signature over canonical sorted JSON' },
          },
        },
        MissionRequest: {
          type: 'object',
          required: ['objective'],
          properties: {
            objective: { type: 'string', minLength: 5, maxLength: 4000 },
          },
        },
        DebateRequest: {
          type: 'object',
          required: ['question'],
          properties: {
            question: { type: 'string', minLength: 5, maxLength: 2000 },
          },
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      '/api/health': {
        get: {
          summary: 'Stav systému a napojených služeb',
          security: [],
          responses: {
            '200': { description: 'Služba běží' },
          },
        },
      },
      '/api/agents': {
        get: {
          summary: `Seznam všech ${SEEDED_AGENTS.length} registrovaných agentů`,
          responses: {
            '200': { description: 'Pole agentů s vrstvou, váhou, vetem a nástroji' },
            '429': { description: 'Rate limit překročen (retryAfter)' },
          },
        },
      },
      '/api/agents/{id}': {
        get: {
          summary: 'Detail konkrétního agenta podle id nebo key',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', enum: agentIds } }],
          responses: {
            '200': { description: 'Detail agenta' },
            '404': { description: 'Agent nenalezen' },
          },
        },
      },
      '/api/models': {
        get: {
          summary: 'Živý registr modelů a ceníku v CZK',
          responses: { '200': { description: 'Seznam modelů a cen za 1k tokenů' } },
        },
      },
      '/api/tools': {
        get: {
          summary: `Registr ${TOOL_REGISTRY.length} nástrojů s transporty a JSON schématy`,
          responses: { '200': { description: 'Seznam nástrojů' } },
        },
      },
      '/api/workflows': {
        get: {
          summary: 'Registr DAG workflow šablon (feature-delivery, security-incident, model-onboarding)',
          responses: { '200': { description: 'Seznam workflow šablon' } },
        },
      },
      '/api/workflows/{id}': {
        get: {
          summary: 'Detail konkrétního workflow včetně DAG kroků a SLA',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', enum: workflowIds } }],
          responses: {
            '200': { description: 'Workflow definice' },
            '404': { description: 'Workflow nenalezeno' },
          },
        },
      },
      '/api/memory': {
        get: {
          summary: 'Stránkovaný výpis paměťových záznamů a kolekcí (episodic, semantic, procedural, governance)',
          parameters: [
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 } },
            { name: 'offset', in: 'query', required: false, schema: { type: 'integer', minimum: 0 } },
          ],
          responses: { '200': { description: 'Stránkovaná kolekce pamětí' } },
        },
      },
      '/api/debates': {
        get: {
          summary: 'Stránkovaný seznam zasedání Boardroomu',
          responses: { '200': { description: 'Seznam debat' } },
        },
        post: {
          summary: 'Asynchronní spuštění 16členného Boardroomu (vrací 202 + debateId)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/DebateRequest' } } },
          },
          responses: {
            '202': { description: 'Debata přijata ke zpracování' },
            '422': { description: 'Neplatný vstup' },
            '429': { description: 'Překročen limit 8 debat / hod' },
          },
        },
      },
      '/api/debates/{id}': {
        get: {
          summary: 'Detail a výsledek debaty Boardroomu',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Detail debaty včetně 16 hlasů a verdiktu' },
            '404': { description: 'Debata nenalezena' },
          },
        },
      },
      '/api/missions': {
        get: {
          summary: 'Stránkovaný seznam autonomních misí',
          responses: { '200': { description: 'Seznam misí' } },
        },
        post: {
          summary: 'Asynchronní spuštění mise od cíle ke kontraktu a Quality Gate (vrací 202 + missionId)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/MissionRequest' } } },
          },
          responses: {
            '202': { description: 'Mise přijata ke zpracování' },
            '422': { description: 'Neplatný vstup' },
            '429': { description: 'Překročen limit 3 misí / hod' },
          },
        },
      },
      '/api/missions/{id}': {
        get: {
          summary: 'Detail mise včetně kontraktu, kroků, artefaktů a Quality Gate',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Detail mise' },
            '404': { description: 'Mise nenalezena' },
          },
        },
      },
      '/api/bridge': {
        post: {
          summary: 'Přijímá podepsanou Ed25519 A2A obálku, ověřuje intent, příjemce a podpis',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/A2AEnvelope' } } },
          },
          responses: {
            '202': { description: 'Obálka kryptograficky ověřena a přijata' },
            '422': { description: 'Chyba validace obálky nebo neplatný Ed25519 podpis' },
          },
        },
      },
      '/api/studio/thumbnail': {
        post: {
          summary: 'Generuje obrázek / thumbnail (FLUX.1-Schnell / FFmpeg Editorial bez API klíčů)',
          responses: { '200': { description: 'Obrázek vygenerován a uložen do knihovny' } },
        },
      },
      '/api/studio/voiceover': {
        post: {
          summary: 'Syntetizuje hlasovou/zvukovou stopu (Kokoro-82M / Piper / FFmpeg Audio bez API klíčů)',
          responses: { '200': { description: 'Audio stopa uložena jako artefakt' } },
        },
      },
      '/api/studio/render': {
        post: {
          summary: 'Multi-scene MP4 video render pro Shorts/TikTok/Reels přes FastAPI nebo lokální FFmpeg',
          responses: { '200': { description: 'MP4 video vyrenderováno' } },
        },
      },
      '/api/aiops/posture': {
        post: {
          summary: 'Obranný audit veřejné DNS, TLS certifikátu a HTTP security hlaviček se SSRF blokací',
          responses: { '200': { description: 'Auditní report vygenerován' } },
        },
      },
      '/api/aiops/sbom': {
        post: {
          summary: 'Bezklíčový CVE/SBOM sken závislostí proti otevřené databázi OSV.dev',
          responses: { '200': { description: 'Výsledek kontroly CVE' } },
        },
      },
      '/api/aiops/triage': {
        post: {
          summary: 'Triage incidentových logů s Ed25519 podepsanou eskalační obálkou',
          responses: { '200': { description: 'Triage report a playbook' } },
        },
      },
    },
  };
}
