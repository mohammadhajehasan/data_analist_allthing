/**
 * قياس حقيقي على `big_test_dataset.csv` (60 ألف صف) للدفعة المتبقية:
 * إعادة معاينة بكامل البيانات، معايرة، tornado، باريتو، فترات، شهادة، تقرير.
 *
 * الغرض ليس «إثبات أن الكود يعمل» بل قياس الزمن والأرقام على حجم البيانات
 * الفعلي، لأن سقف 5,000 صف السابق كان يقيس على عيّنة ويسمّيها الكل.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { compileModel, validateDecisionModel, type DecisionModel } from '../server/decisions/model';
import { shutdownSolver, solveCompiled } from '../server/decisions/solver';
import { evaluateDecision } from '../server/decisions/compare';
import { explainDecision } from '../server/decisions/explain';
import { previewTemplate } from '../server/decisions/templates';
import {
  bootstrapDecision,
  coefficientRanges,
  requirementRanges,
  resampleRows,
  seededRandom,
} from '../server/decisions/uncertainty';
import { tornadoAnalysis } from '../server/decisions/tornado';
import { calibrationFromOutcome, compareOutcome } from '../server/decisions/outcomes';
import { buildCertificate, verifyCertificate } from '../server/decisions/certificate';
import { calibrateCoefficients } from '../server/decisions/calibration';
import { buildMultiPeriodPlan } from '../server/decisions/multiPeriod';
import { paretoFrontier } from '../server/decisions/pareto';
import { buildDecisionReport } from '../server/decisions/narrative';
import type { DatasetSource } from '../server/analyst/sources';

function parseCsv(input: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = (rows.shift() || []).map((name) => name.replace(/^\uFEFF/, '').trim());
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(header.map((name, i) => [name, r[i] ?? ''])));
}

async function main() {
  const csv = readFileSync(path.resolve('big_test_dataset.csv'), 'utf8');
  const rows = parseCsv(csv);
  const source: DatasetSource = {
    id: 'csv:big_test_dataset',
    name: 'big_test_dataset.csv',
    rows,
    columns: [
      { name: 'order_id', type: 'number' },
      { name: 'customer_name', type: 'string' },
      { name: 'city', type: 'string' },
      { name: 'category', type: 'string' },
      { name: 'quantity', type: 'number' },
      { name: 'unit_price', type: 'number' },
      { name: 'total_amount', type: 'number' },
      { name: 'order_date', type: 'date' },
      { name: 'status', type: 'string' },
      { name: 'notes', type: 'string' },
      { name: 'rating', type: 'number' },
    ],
    rowCount: rows.length,
    truncated: false,
    updatedAt: new Date().toISOString(),
  };

  const roles = { labelColumn: 'city', secondaryColumn: 'category', objectiveColumn: 'unit_price', quantityColumn: 'quantity' };
  const startedBuild = Date.now();
  const preview = previewTemplate(source, 'transport', roles);
  const buildMs = Date.now() - startedBuild;
  const model = validateDecisionModel(preview.model);

  const startedSolve = Date.now();
  const base = await solveCompiled(compileModel(model), { timeLimitSec: 15, mipGap: 1e-4 });
  const solveMs = Date.now() - startedSolve;
  const summary = evaluateDecision(model, base);
  const narrative = explainDecision(model, summary);

  const startedBootstrap = Date.now();
  const random = seededRandom(20231123);
  const bootstrap = await bootstrapDecision({
    model,
    samples: 8,
    timeLimitSec: 3,
    rebuild: () => {
      const sample = resampleRows(rows, random);
      try {
        return previewTemplate({ ...source, rows: sample, rowCount: sample.length, truncated: false }, 'transport', roles).model;
      } catch {
        return null;
      }
    },
  });
  const bootstrapMs = Date.now() - startedBootstrap;

  const coefficients = await coefficientRanges(model, base, { timeLimitSec: 2 }, 4);
  const requirements = await requirementRanges(model, base, { timeLimitSec: 2 }, 4);
  const tornado = await tornadoAnalysis({
    model,
    baseObjective: base.objective,
    coefficients,
    requirements,
    options: { timeLimitSec: 2 },
    limit: 6,
  });

  const calibration = calibrateCoefficients({
    rows,
    labelColumn: 'category',
    objectiveColumn: 'unit_price',
    periodColumn: 'order_date',
    driverColumn: 'quantity',
    limit: 20,
  });

  const lane = model.variables.find((variable) => variable.label.includes('Amsterdam'));
  const pareto = lane
    ? await paretoFrontier({
        model,
        secondaryTerms: [{ variable: lane.key, coefficient: 1 }],
        secondaryLabel: `شحنات ${lane.label}`,
        steps: 6,
        options: { timeLimitSec: 6 },
      })
    : null;

  const startedPeriods = Date.now();
  const plan = buildMultiPeriodPlan({
    rows,
    periodColumn: 'order_date',
    demandColumn: 'quantity',
    costColumn: 'unit_price',
    holdingRate: 0.02,
  });
  const periodModel: DecisionModel = validateDecisionModel(plan.model);
  const periodResult = await solveCompiled(compileModel(periodModel), { timeLimitSec: 20, mipGap: 1e-4 });
  const periodsMs = Date.now() - startedPeriods;

  const outcome = compareOutcome({
    planned: summary.decision.slice(0, 10).map((line) => ({ key: line.key, label: line.label, value: line.value })),
    actual: summary.decision.slice(0, 10).map((line, index) => ({
      key: line.key,
      label: line.label,
      value: index % 3 === 0 ? line.value * 0.94 : line.value * 1.02,
    })),
  });

  const certificate = buildCertificate({
    model,
    summary,
    dataset: { id: source.id, name: source.name, rowCount: source.rowCount, analysedRows: rows.length, truncated: source.truncated },
    certainty: bootstrap,
    calibration,
  });
  const verification = verifyCertificate(certificate);
  const report = buildDecisionReport({ model, summary, narrative, certainty: bootstrap, tornado, pareto, calibration, outcome, certificate, dataset: { name: source.name, rowCount: rows.length, analysedRows: rows.length, truncated: false } });

  const measurement = {
    dataset: { rows: rows.length, columns: source.columns.length },
    model: { variables: model.variables.length, requirements: model.requirements.length, buildMs },
    solve: { status: base.status, objective: base.objective, ms: solveMs, solver: base.solverVersion },
    bootstrap: {
      samples: bootstrap.samples,
      used: bootstrap.used,
      verdict: bootstrap.verdict,
      objectiveMean: bootstrap.objective.mean,
      p05: bootstrap.objective.p05,
      p95: bootstrap.objective.p95,
      bindingStability: bootstrap.bindingStability,
      structureStability: bootstrap.structureStability,
      deviationPct: bootstrap.meanAbsDeviationPct,
      ms: bootstrapMs,
    },
    tornado: {
      base: tornado.baseObjective,
      totalSwing: tornado.totalSwing,
      bars: tornado.bars.map((bar) => ({ label: bar.label, kind: bar.kind, swing: bar.swing, swingPct: bar.swingPct })),
    },
    pareto: pareto
      ? {
          points: pareto.points.length,
          frontier: pareto.frontier.length,
          knee: pareto.knee,
          tradeoff: pareto.tradeoffPerUnit,
          endpoints: pareto.endpoints,
        }
      : null,
    calibration: {
      verdict: calibration.verdict,
      coefficients: calibration.coefficients.slice(0, 6),
      elasticity: calibration.elasticity,
    },
    multiPeriod: {
      periods: plan.periods.length,
      variables: plan.model.variables.length,
      totalDemand: plan.totalDemand,
      status: periodResult.status,
      objective: periodResult.objective,
      ms: periodsMs,
    },
    outcome: { verdict: outcome.verdict, mape: outcome.mape, biasPct: outcome.biasPct, adjustments: calibrationFromOutcome(outcome) },
    certificate: {
      id: certificate.id,
      valid: verification.valid,
      gates: certificate.payload.gates.map((gate) => ({ id: gate.id, pass: gate.pass, detail: gate.detail })),
    },
    report: { citations: report.citations, sections: report.sections.map((section) => section.id), missing: report.missing },
  };

  mkdirSync('reports', { recursive: true });
  writeFileSync(path.resolve('reports/decisions-lab-measure.json'), JSON.stringify(measurement, null, 2), 'utf8');
  console.log(
    JSON.stringify(
      {
        rows: rows.length,
        variables: model.variables.length,
        requirements: model.requirements.length,
        buildMs,
        solveMs,
        objective: base.objective,
        bootstrapMs,
        verdict: bootstrap.verdict,
        stability: bootstrap.structureStability,
        calibration: calibration.verdict,
        elasticity: calibration.elasticity?.elasticity ?? null,
        tornadoBars: tornado.bars.length,
        totalSwing: tornado.totalSwing,
        paretoFrontier: pareto?.frontier.length ?? 0,
        periods: plan.model.variables.length,
        periodStatus: periodResult.status,
        periodObjective: periodResult.objective,
        certificateValid: verification.valid,
        reportCitations: report.citations,
      },
      null,
      2
    )
  );
  await shutdownSolver();
}

main().catch(async (error) => {
  console.error(error);
  await shutdownSolver();
  process.exit(1);
});
