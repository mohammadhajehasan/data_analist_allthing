/**
 * قياس أداء محلّل القرارات (HiGHS) — أرقام لا وعود.
 *
 * يُشغَّل يدويًا: npx tsx scripts/decisions-benchmark.ts
 * يطبع JSON: حجم النموذج، زمن البناء، زمن الحلّ، التكرارات، الذاكرة، ومسار التنفيذ.
 */

import { compileModel, type DecisionModel } from '../server/decisions/model';
import { solveCompiled, shutdownSolver } from '../server/decisions/solver';

function productionModel(items: number, resources: number): DecisionModel {
  const variables = Array.from({ length: items }, (_, i) => ({
    key: `item-${i}`,
    label: `صنف ${i}`,
    integer: false,
    lower: 0,
    upper: Number.POSITIVE_INFINITY,
  }));
  const objectiveTerms = variables.map((v, i) => ({ variable: v.key, coefficient: 20 + (i % 7) * 3 }));
  const requirements = Array.from({ length: resources }, (_, r) => ({
    id: `r${r}`,
    label: `مورد ${r}`,
    op: '<=' as const,
    rhs: items * (2 + (r % 5)),
    unit: 'ساعة',
    priority: 'hard' as const,
    terms: variables.map((v, i) => ({ variable: v.key, coefficient: ((i + r) % 9) + 1 })),
  }));
  return {
    name: `production-${items}x${resources}`,
    direction: 'max',
    objectiveLabel: 'أقصى ربح',
    objectiveTerms,
    variables,
    requirements,
  };
}

function knapsackModel(size: number): DecisionModel {
  const variables = Array.from({ length: size }, (_, i) => ({
    key: `bin-${i}`,
    label: `قرار ${i}`,
    integer: true,
    lower: 0,
    upper: 1,
  }));
  return {
    name: `knapsack-${size}`,
    direction: 'max',
    objectiveLabel: 'أقصى قيمة',
    objectiveTerms: variables.map((v, i) => ({ variable: v.key, coefficient: 10 + (i % 13) })),
    variables,
    requirements: [
      {
        id: 'weight',
        label: 'الوزن',
        op: '<=',
        rhs: Math.floor(size * 0.4),
        priority: 'hard',
        terms: variables.map((v, i) => ({ variable: v.key, coefficient: 1 + (i % 3) })),
      },
    ],
  };
}

async function time(label: string, model: DecisionModel) {
  const buildStart = Date.now();
  const compiled = compileModel(model);
  const buildMs = Date.now() - buildStart;
  const result = await solveCompiled(compiled, { timeLimitSec: 20 });
  const memoryMb = Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10;
  return {
    label,
    vars: compiled.numCols,
    rows: compiled.numRows,
    nonzeros: compiled.matrix.values.length,
    buildMs,
    solveMs: result.ms,
    wallMs: buildMs + result.ms,
    status: result.status,
    objective: result.objective,
    iterations: result.iterations,
    nodes: result.nodes,
    mipGap: result.mipGap,
    via: result.via,
    rssMb: memoryMb,
  };
}

async function main() {
  const rows: unknown[] = [];
  // أحجام داخل سقف المعاملات (4 ملايين غير صفر) — القياس على ما يخدمه المحلّل فعلًا.
  rows.push(await time('LP 200×100', productionModel(200, 100)));
  rows.push(await time('LP 1,000×1,000', productionModel(1_000, 1_000)));
  rows.push(await time('LP 2,000×1,000', productionModel(2_000, 1_000)));
  rows.push(await time('MIP 200 binaries', knapsackModel(200)));
  rows.push(await time('MIP 1,000 binaries', knapsackModel(1_000)));
  console.log(JSON.stringify(rows, null, 2));
  await shutdownSolver();
}

main().catch(async (error) => {
  console.error('benchmark failed:', error);
  await shutdownSolver();
  process.exit(1);
});
