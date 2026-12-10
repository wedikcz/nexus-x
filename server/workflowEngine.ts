import type { WorkflowSpec, WorkflowStepSpec } from '../src/shared/types.ts';

export interface DagStepExecutionResult {
  stepId: string;
  agentId: string;
  status: 'done' | 'failed';
  output: unknown;
  durationMs: number;
  wave: number;
}

export async function executeWorkflowDag(
  workflow: WorkflowSpec,
  runner: (step: WorkflowStepSpec, upstream: Record<string, unknown>) => Promise<unknown>
): Promise<{
  workflowId: string;
  results: DagStepExecutionResult[];
  waves: string[][];
}> {
  const remaining = new Map(workflow.steps.map((s) => [s.id, s]));
  const completed = new Map<string, unknown>();
  const results: DagStepExecutionResult[] = [];
  const waves: string[][] = [];
  let waveIdx = 0;

  while (remaining.size > 0) {
    const ready: WorkflowStepSpec[] = [];
    for (const step of remaining.values()) {
      if (step.dependsOn.every((dep) => completed.has(dep))) {
        ready.push(step);
      }
    }

    if (ready.length === 0) {
      throw new Error(`Detekován cyklus nebo nesplnitelná závislost ve workflow "${workflow.id}".`);
    }

    waveIdx += 1;
    waves.push(ready.map((s) => s.id));

    const waveResults = await Promise.all(
      ready.map(async (step) => {
        const started = Date.now();
        const upstream: Record<string, unknown> = {};
        for (const dep of step.dependsOn) {
          upstream[dep] = completed.get(dep);
        }
        try {
          const out = await Promise.race([
            runner(step, upstream),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error(`SLA timeout ${step.slaMs}ms`)), step.slaMs)
            ),
          ]);
          return {
            stepId: step.id,
            agentId: step.agentId,
            status: 'done' as const,
            output: out,
            durationMs: Date.now() - started,
            wave: waveIdx,
          };
        } catch (err) {
          return {
            stepId: step.id,
            agentId: step.agentId,
            status: 'failed' as const,
            output: { error: err instanceof Error ? err.message : String(err) },
            durationMs: Date.now() - started,
            wave: waveIdx,
          };
        }
      })
    );

    for (const r of waveResults) {
      results.push(r);
      completed.set(r.stepId, r.output);
      remaining.delete(r.stepId);
    }
  }

  return { workflowId: workflow.id, results, waves };
}
