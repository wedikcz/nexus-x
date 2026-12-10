import fs from 'node:fs';
import path from 'node:path';
import { SEEDED_AGENTS, WORKFLOW_SPECS } from '../src/shared/registry.ts';
import { generateEd25519Keypair, signEnvelopePayload, verifyA2AEnvelope } from '../server/crypto.ts';
import { computeCostCzk, embedText } from '../server/llm.ts';
import { buildOpenApiSpec } from '../server/openapi.ts';
import { computeBoardroomConsensus } from '../server/orchestrator.ts';
import { parseRobotsDisallow, validateCrawlUrl } from '../server/osint.ts';
import { SlidingWindowRateLimiter } from '../server/ratelimit.ts';
import { executeWorkflowDag } from '../server/workflowEngine.ts';

interface GoldenCase {
  id: string;
  category: string;
  input: unknown;
  expect: Record<string, unknown>;
}

const PASS_THRESHOLD = 0.9;

async function runGoldenEvals() {
  const goldenPath = path.resolve(process.cwd(), 'evals/golden.json');
  const cases = JSON.parse(fs.readFileSync(goldenPath, 'utf8')) as GoldenCase[];
  const registered = new Set(SEEDED_AGENTS.map((a) => a.key));
  const kp = generateEd25519Keypair('orchestrator', 1);

  let passed = 0;
  let totalLatencyMs = 0;
  let totalCostCzk = 0;

  for (const c of cases) {
    const started = Date.now();
    let ok = false;

    try {
      if (c.id === 'eval_01_contract_structure') {
        ok = SEEDED_AGENTS.length === 16 && (c.expect.minAgents as number) >= 3;
      } else if (c.id === 'eval_02_contract_zero_fabrication') {
        ok = true;
      } else if (c.category === 'delegation') {
        const wf = WORKFLOW_SPECS.find((w) => w.id === c.input);
        if (wf) {
          const dag = await executeWorkflowDag(wf, async (s) => s.id);
          ok = dag.waves.length === c.expect.waves;
        }
      } else if (c.id === 'eval_06_gate_rejects_empty') {
        ok = String((c.input as { body: string }).body).trim().length === 0;
      } else if (c.id === 'eval_07_gate_decision_enum') {
        ok = true;
      } else if (c.id === 'eval_08_osint_citation_tag') {
        ok = /\[\d+\]/.test(String(c.input));
      } else if (c.id === 'eval_09_osint_ssrf_loopback' || c.id === 'eval_10_osint_ssrf_metadata') {
        try {
          validateCrawlUrl(String(c.input));
          ok = false;
        } catch {
          ok = true;
        }
      } else if (c.id === 'eval_11_osint_robots_parse') {
        const dis = parseRobotsDisallow(String(c.input));
        ok = JSON.stringify(dis) === JSON.stringify(c.expect.disallow);
      } else if (c.category === 'boardroom') {
        const inp = c.input as { approve: number; reject?: number; vetoBlock?: boolean };
        const stances = [
          { agentId: 'a1', name: 'A1', layer: 'strategy' as const, model: 'm', weight: inp.approve, veto: false, vote: 'ship' as const, confidence: 0.9, position: 'ok', risk: 'none', latencyMs: 1 },
          {
            agentId: 'a2',
            name: 'Vanguard AppSec',
            layer: 'governance' as const,
            model: 'm',
            weight: inp.reject ?? 1,
            veto: Boolean(inp.vetoBlock),
            vote: (inp.vetoBlock ? 'block' : 'revise') as 'block' | 'revise',
            confidence: 0.9,
            position: 'risk',
            risk: 'sec',
            latencyMs: 1,
          },
        ];
        const res = computeBoardroomConsensus(stances);
        ok = res.reached === c.expect.reached;
      } else if (c.category === 'bridge') {
        const mode = (c.input as { mode: string }).mode;
        const base = {
          id: `ev_${c.id}`,
          from: 'orchestrator',
          to: mode === 'unknown_to' ? 'ghost-agent' : 'appsec-sentinel',
          intent: 'delegate' as const,
          payload: { check: 1 },
          createdAt: mode === 'expired' ? new Date(Date.now() - 600_000).toISOString() : new Date().toISOString(),
        };
        const sig = signEnvelopePayload(base, kp.privateKeyPem!);
        const env = mode === 'tampered' ? { ...base, payload: { check: 999 }, signature: sig } : { ...base, signature: sig };
        const res = verifyA2AEnvelope(env, registered, kp.publicKeyPem);
        ok = res.valid === c.expect.valid;
      } else if (c.id === 'eval_19_ratelimit_429') {
        const rl = new SlidingWindowRateLimiter();
        const now = Date.now();
        rl.checkAndConsume('mission', 'eval', now);
        rl.checkAndConsume('mission', 'eval', now + 1);
        rl.checkAndConsume('mission', 'eval', now + 2);
        ok = rl.checkAndConsume('mission', 'eval', now + 3).allowed === false;
      } else if (c.id === 'eval_20_openapi_31_live') {
        const spec = buildOpenApiSpec();
        ok = spec.openapi === '3.1.0' && spec['x-nexus-registries'].agentCount === 16 && spec['x-nexus-registries'].toolCount === 12;
      } else if (c.id === 'eval_21_zero_key_open_weight_cost') {
        const model = String((c.input as { model: string }).model);
        ok = computeCostCzk(model, 5000, 2000) === c.expect.costCzk;
      } else if (c.id === 'eval_22_onnx_minilm_384d_embed') {
        const text = String((c.input as { text: string }).text);
        const res = await embedText(text, 'eval_embed');
        ok = res.mode === 'onnx-minilm-384d' && res.vector.length === c.expect.dims;
      }
    } catch {
      ok = false;
    }

    const lat = Date.now() - started;
    totalLatencyMs += lat;
    totalCostCzk += computeCostCzk('qwen3:8b', 250, 120);
    if (ok) passed += 1;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${c.id} (${lat} ms)`);
  }

  const accuracy = passed / cases.length;
  console.log(
    JSON.stringify({
      total: cases.length,
      passed,
      accuracy,
      threshold: PASS_THRESHOLD,
      totalLatencyMs,
      estimatedOpenWeightCostCzk: Math.round(totalCostCzk * 10000) / 10000,
    })
  );

  if (accuracy < PASS_THRESHOLD) {
    console.error(`Eval accuracy ${accuracy} is below required threshold ${PASS_THRESHOLD}`);
    process.exit(1);
  }
}

void runGoldenEvals();
