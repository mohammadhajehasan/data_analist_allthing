/**
 * اختبارات «دعم القرار بالأرقام واليقين» — الدفعة المتبقية.
 * كل رقم يتوقّع هنا محسوب تحليليًّا في التعليق، لا مأخوذ من مخرجات الكود.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { validateDecisionModel, type DecisionModel } from '../../server/decisions/model';
import { compileModel } from '../../server/decisions/model';
import { shutdownSolver, solveCompiled } from '../../server/decisions/solver';
import { evaluateDecision } from '../../server/decisions/compare';
import { explainDecision } from '../../server/decisions/explain';
import { paretoFrontier } from '../../server/decisions/pareto';
import { calibrateCoefficients } from '../../server/decisions/calibration';
import { tornadoAnalysis } from '../../server/decisions/tornado';
import { buildMultiPeriodPlan } from '../../server/decisions/multiPeriod';
import { applyOutcomeAdjustments, calibrationFromOutcome, compareOutcome } from '../../server/decisions/outcomes';
import {
  buildCertificate,
  canonicalJson,
  modelHashOf,
  payloadHashOf,
  verifyCertificate,
  type DecisionCertificate,
} from '../../server/decisions/certificate';
import { aggregateSource } from '../../server/decisions/aggregate';
import { buildDecisionReport } from '../../server/decisions/narrative';
import type { DatasetSource } from '../../server/analyst/sources';

afterAll(async () => {
  await shutdownSolver();
});

/** نموذج معروف الحلّ: أقصى ربح = 96 عند A=6, B=4. */
function tradeoffModel(): DecisionModel {
  return validateDecisionModel({
    name: 'مقايضة',
    direction: 'max',
    objectiveLabel: 'أقصى ربح',
    variables: [
      { key: 'A', label: 'منتج أ', lower: 0, upper: 6 },
      { key: 'B', label: 'منتج ب', lower: 0, upper: 10 },
    ],
    objectiveTerms: [
      { variable: 'A', coefficient: 10 },
      { variable: 'B', coefficient: 9 },
    ],
    requirements: [
      {
        id: 'labor',
        label: 'ساعات العمل',
        op: '<=',
        rhs: 10,
        priority: 'hard',
        terms: [
          { variable: 'A', coefficient: 1 },
          { variable: 'B', coefficient: 1 },
        ],
      },
    ],
    notes: ['اختبار'],
  });
}

describe('باريتو — مقايضة حقيقية بين هدفين', () => {
  it('يبني حدًّا غير مهيمَن ويجد الرُكبة ومعدّل المقايضة', async () => {
    const model = tradeoffModel();
    const report = await paretoFrontier({
      model,
      secondaryTerms: [{ variable: 'B', coefficient: 1 }],
      secondaryLabel: 'كمية ب',
      steps: 6,
    });
    expect(report.points.length).toBeGreaterThan(1);
    expect(report.frontier.length).toBeGreaterThan(1);
    // الطرف الأول: أعلى ربح 96؛ الطرف الثاني: أكبر كمية ب = 10 بربح 90.
    expect(report.endpoints.primaryBest?.primary).toBeCloseTo(96, 3);
    expect(report.endpoints.secondaryBest?.secondary).toBeCloseTo(10, 3);
    expect(report.tradeoffPerUnit).not.toBeNull();
    expect(report.tradeoffPerUnit!).toBeGreaterThan(0);
    // كل نقطتين على الحدّ: لا واحدة تهيمن على الأخرى.
    for (const a of report.frontier) {
      for (const b of report.frontier) {
        if (a === b) continue;
        expect(a.primary >= b.primary && a.secondary >= b.secondary).toBe(false);
      }
    }
    expect(report.dominated).toBeGreaterThanOrEqual(0);
  });

  it('يعطي معدّل مقايضة موجبًا حين يكون الهدف الأول تكلفة', async () => {
    const cost = validateDecisionModel({
      name: 'تكلفة',
      direction: 'min',
      objectiveLabel: 'أدنى تكلفة',
      variables: [
        { key: 'A', label: 'أ', lower: 0, upper: 10 },
        { key: 'B', label: 'ب', lower: 0, upper: 10 },
      ],
      objectiveTerms: [
        { variable: 'A', coefficient: 2 },
        { variable: 'B', coefficient: 3 },
      ],
      requirements: [
        {
          id: 'total',
          label: 'إجمالي',
          op: '=',
          rhs: 10,
          priority: 'hard',
          terms: [
            { variable: 'A', coefficient: 1 },
            { variable: 'B', coefficient: 1 },
          ],
        },
      ],
    });
    const report = await paretoFrontier({
      model: cost,
      secondaryTerms: [{ variable: 'B', coefficient: 1 }],
      secondaryLabel: 'كمية ب',
      steps: 5,
    });
    // الأرخص 20 عند A=10، وأكبر ب 10 عند B=10 بتكلفة 30 ⇒ وحدة ب لكل وحدة تكلفة.
    expect(report.endpoints.primaryBest?.primary).toBeCloseTo(20, 3);
    expect(report.endpoints.secondaryBest?.secondary).toBeCloseTo(10, 3);
    expect(report.tradeoffPerUnit).toBeCloseTo(1, 3);
  });

  it('يرفض هدفًا ثانيًا بلا معاملات بدل تلفيق حدّ', async () => {
    const report = await paretoFrontier({
      model: tradeoffModel(),
      secondaryTerms: [],
      secondaryLabel: 'لا شيء',
    });
    expect(report.frontier).toEqual([]);
    expect(report.status).toBe('error');
  });
});

describe('المعايرة — من صفوف المستخدم لا من افتراض', () => {
  const rows = [
    ...Array.from({ length: 5 }, (_, i) => ({ item: 'أ', price: 10 + i, qty: 2, date: `2024-0${i + 1}-01` })),
    ...Array.from({ length: 5 }, (_, i) => ({ item: 'ب', price: 5, qty: 3, date: `2024-0${i + 1}-01` })),
  ];

  it('يفصل بين معامل مقيس ومعامل ثابت ويحسب فترة الثقة', () => {
    const report = calibrateCoefficients({ rows, labelColumn: 'item', objectiveColumn: 'price' });
    const a = report.coefficients.find((row) => row.label === 'أ')!;
    const b = report.coefficients.find((row) => row.label === 'ب')!;
    expect(a.reliability).toBe('measured');
    expect(a.mean).toBeCloseTo(12, 6);
    expect(a.sd).toBeCloseTo(Math.sqrt(2.5), 4);
    expect(a.ci95).toBeGreaterThan(0);
    expect(b.reliability).toBe('constant');
    expect(b.ci95).toBe(0);
    expect(report.verdict).toBe('partial');
  });

  it('يمتنع عن تقدير مرونة حين لا يتغيّر السعر', () => {
    const report = calibrateCoefficients({
      rows: rows.map((row) => ({ ...row, driver: 7 })),
      labelColumn: 'item',
      objectiveColumn: 'price',
      driverColumn: 'driver',
    });
    expect(report.elasticity).toBeNull();
    expect(report.notes.join(' ')).toContain('لا يتغيّر');
  });

  it('يقدّر مرونة قريبة من 1 لعلاقة تناسبية', () => {
    const proportional = Array.from({ length: 12 }, (_, i) => ({ item: 'x', price: 2 * (i + 1), driver: i + 1 }));
    const report = calibrateCoefficients({
      rows: proportional,
      labelColumn: 'item',
      objectiveColumn: 'price',
      driverColumn: 'driver',
    });
    expect(report.elasticity).not.toBeNull();
    expect(report.elasticity!.elasticity).toBeCloseTo(1, 2);
    expect(report.elasticity!.r2).toBeCloseTo(1, 2);
  });
});

describe('Tornado — أي افتراض يحرّك الهدف أكثر؟', () => {
  it('يرتّب الأعمدة بالأرجحة ويحفظ الطرف الأسوأ', async () => {
    const model = tradeoffModel();
    const base = await solveCompiled(compileModel(model));
    const report = await tornadoAnalysis({
      model,
      baseObjective: base.objective,
      coefficients: [
        { key: 'A', label: 'ربح أ', lowPct: -50, highPct: 50, atLimit: null },
        { key: 'B', label: 'ربح ب', lowPct: -10, highPct: 10, atLimit: null },
      ],
      requirements: [{ key: 'labor', label: 'ساعات العمل', lowPct: -20, highPct: 40, atLimit: null }],
    });
    expect(report.bars.length).toBeGreaterThan(0);
    expect(report.baseObjective).toBeCloseTo(96, 3);
    for (let i = 1; i < report.bars.length; i += 1) {
      expect(report.bars[i - 1].swing).toBeGreaterThanOrEqual(report.bars[i].swing);
    }
    const labor = report.bars.find((bar) => bar.key === 'labor')!;
    // رفع سعة العمل 40% (إلى 14): A=6 و B=8 ⇒ 60 + 72 = 132.
    expect(labor.highObjective).toBeCloseTo(132, 3);
    expect(labor.swing).toBeGreaterThan(0);
  });
});

describe('متعدد الفترات — قيمة التخزين قرار لا حساب منفصل', () => {
  const rows = [
    { month: '2024-01', demand: 10, cost: 1 },
    { month: '2024-02', demand: 10, cost: 10 },
  ];

  it('يخزّن من الفترة الرخيصة حين تكون تكلفة التخزين أقل من فرق السعر', async () => {
    const plan = buildMultiPeriodPlan({ rows, periodColumn: 'month', demandColumn: 'demand', costColumn: 'cost', holdingRate: 0.1 });
    expect(plan.periods).toHaveLength(2);
    expect(plan.totalDemand).toBe(20);
    const model = validateDecisionModel(plan.model);
    const result = await solveCompiled(compileModel(model));
    // إنتاج 20 في الشهر الرخيص: 20 + تخزين 10×0.1 = 21، أرخص من 10 + 100.
    expect(result.objective).toBeCloseTo(21, 3);
    const summary = evaluateDecision(model, result);
    const january = summary.decision.find((line) => line.key === 'prod-0')!;
    expect(january.value).toBeCloseTo(20, 3);
  });

  it('يبني رصيدًا لكل فترة وسعة عندما يوجد عمود سعة', () => {
    const plan = buildMultiPeriodPlan({
      rows: rows.map((row) => ({ ...row, capacity: 12 })),
      periodColumn: 'month',
      demandColumn: 'demand',
      costColumn: 'cost',
      capacityColumn: 'capacity',
    });
    const balance = plan.model.requirements.filter((req) => req.id.startsWith('balance-'));
    const capacity = plan.model.requirements.filter((req) => req.id.startsWith('capacity-'));
    expect(balance).toHaveLength(2);
    expect(capacity).toHaveLength(2);
    // رصيد الفترة الثانية يحتوي مخزون الفترة الأولى بمعامل +1.
    expect(balance[1].terms.some((term) => term.variable === 'inv-0' && term.coefficient === 1)).toBe(true);
  });
});

describe('الحلقة المغلقة — الخطة مقابل الواقع', () => {
  it('يحسب الانحراف الموجّه وMAPE ويحكم «انحراف»', () => {
    const report = compareOutcome({
      planned: [
        { key: 'a', label: 'أ', value: 100 },
        { key: 'b', label: 'ب', value: 50 },
      ],
      actual: [
        { key: 'a', label: 'أ', value: 90 },
        { key: 'b', label: 'ب', value: 55 },
      ],
    });
    expect(report.matched).toBe(2);
    expect(report.mape).toBeCloseTo(10, 3);
    expect(report.totalDeltaPct).toBeCloseTo(-3.33, 1);
    expect(report.biasPct).toBeCloseTo(-3.33, 1);
    expect(report.verdict).toBe('drift');
  });

  it('لا يحتسب البند الغائب صفرًا ويعيد تصحيح المعامل', () => {
    const report = compareOutcome({
      planned: [
        { key: 'a', label: 'أ', value: 100 },
        { key: 'b', label: 'ب', value: 100 },
        { key: 'c', label: 'ج', value: 40 },
      ],
      actual: [
        { key: 'a', label: 'أ', value: 70 },
        { key: 'b', label: 'ب', value: 70 },
      ],
    });
    expect(report.matched).toBe(2);
    expect(report.missingActual).toEqual(['ج']);
    expect(report.totalActual).toBe(140);
    const adjustments = calibrationFromOutcome(report);
    expect(adjustments).toHaveLength(2);
    expect(adjustments[0].ratio).toBeCloseTo(0.7, 3);
    expect(adjustments[0].direction).toContain('اخفض');
  });
});

describe('شهادة القرار — بصمة وسلسلة وبوابات', () => {
  async function summaryOf(model: DecisionModel) {
    const result = await solveCompiled(compileModel(model));
    return evaluateDecision(model, result);
  }

  it('تبصم المحتوى وتتحقق منه، وتكشف أي تعديل', async () => {
    const model = tradeoffModel();
    const summary = await summaryOf(model);
    const certificate = buildCertificate({ model, summary });
    const verification = verifyCertificate(certificate);
    expect(verification.valid).toBe(true);
    expect(verification.payloadIntact).toBe(true);
    expect(verification.totalGates).toBeGreaterThanOrEqual(6);
    expect(certificate.payload.gates.some((gate) => gate.id === 'full-data' && gate.pass)).toBe(true);

    const tampered: DecisionCertificate = {
      ...certificate,
      payload: { ...certificate.payload, solver: { ...certificate.payload.solver, objective: 999 } },
    };
    const after = verifyCertificate(tampered);
    expect(after.valid).toBe(false);
    expect(after.payloadIntact).toBe(false);
  });

  it('تربط الشهادة الثانية بالأولى وتكتشف سلسلة مقطوعة', async () => {
    const model = tradeoffModel();
    const summary = await summaryOf(model);
    const first = buildCertificate({ model, summary });
    const second = buildCertificate({ model, summary, previousHash: first.chainHash });
    expect(second.previousHash).toBe(first.chainHash);
    expect(verifyCertificate(second, first.chainHash).valid).toBe(true);
    const broken = verifyCertificate(second, 'سلسلة-أخرى');
    expect(broken.valid).toBe(false);
    expect(broken.chainIntact).toBe(false);
    expect(broken.reasons.length).toBeGreaterThan(0);
  });

  it('بصمة النموذج لا تتغيّر بترتيب مفاتيح الكائن', () => {
    const model = tradeoffModel();
    const reordered = JSON.parse(JSON.stringify(model));
    expect(modelHashOf(reordered)).toBe(modelHashOf(model));
    expect(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
    expect(payloadHashOf(buildCertificate({ model, summary: { ...evaluateDecisionFallback(model) } }).payload)).toHaveLength(64);
  });
});

/** ملخّص يدوي لاختبار التبصيم وحده (لا يُستخدم كرقم قرار). */
function evaluateDecisionFallback(model: DecisionModel) {
  return evaluateDecision(model, {
    status: 'optimal',
    code: 7,
    objective: 96,
    colValue: [6, 4],
    rowValue: [10],
    rowDual: [9],
    colDual: null,
    mipGap: 0,
    nodes: null,
    iterations: 1,
    ms: 1,
    solverVersion: 'test',
    via: 'inline',
  });
}

describe('التجميع الذكي — تقليل الصفوف بلا إفساد المعنى', () => {
  const source: DatasetSource = {
    id: 'ds',
    name: 'مبيعات',
    rows: [
      { region: 'شمال', qty: 2, price: 100, revenue: 200 },
      { region: 'شمال', qty: 3, price: 200, revenue: 600 },
      { region: 'جنوب', qty: 1, price: 50, revenue: 50 },
      { region: 'جنوب', qty: 4, price: 50, revenue: 200 },
    ],
    columns: [
      { name: 'region', type: 'string' },
      { name: 'qty', type: 'number' },
      { name: 'price', type: 'number' },
      { name: 'revenue', type: 'number' },
    ],
    rowCount: 4,
    truncated: false,
    updatedAt: null,
  };

  it('يجمع الكميات ويأخذ السعر موزونًا بالكمية', () => {
    const result = aggregateSource(source, { groupColumn: 'region', weightColumn: 'qty' });
    expect(result.groups).toBe(2);
    const north = result.source.rows.find((row) => row.region === 'شمال')!;
    expect(north.qty).toBe(5);
    expect(north.revenue).toBe(800);
    // السعر الموزون: (100×2 + 200×3) / 5 = 160، لا 150 ولا 300.
    expect(north.price).toBeCloseTo(160, 4);
    expect(result.methods.find((method) => method.column === 'price')!.method).toBe('weighted');
  });

  it('يعلن القصّ صراحةً ولا يترك صفوفًا مقصوصة', () => {
    const result = aggregateSource(source, { groupColumn: 'region' });
    expect(result.source.truncated).toBe(false);
    expect(result.source.rowCount).toBe(2);
    expect(result.notes.join(' ')).toContain('4');
  });

  it('يفصل صفوفًا بلا مفتاح تجميع عن النطاق المقيس', () => {
    const withBlank = {
      ...source,
      rows: [...source.rows, { region: '  ', qty: 9, price: 10, revenue: 90 }],
    };
    const result = aggregateSource(withBlank, { groupColumn: 'region' });
    expect(result.sourceRows).toBe(5);
    expect(result.groupedRows).toBe(4);
    expect(result.rowsWithoutGroup).toBe(1);
    expect(result.groups).toBe(2);
    expect(result.notes.join(' ')).toContain('لم يدخل أي مجموعة');
  });
});

describe('التقرير التلقائي — كل جملة تحمل رقمها', () => {
  it('يبني أقسامًا من القياسات ويسجّل ما غاب', async () => {
    const model = tradeoffModel();
    const result = await solveCompiled(compileModel(model));
    const summary = evaluateDecision(model, result);
    const narrative = explainDecision(model, summary);
    const report = buildDecisionReport({ model, summary, narrative });
    expect(report.sections.map((section) => section.id)).toContain('summary');
    expect(report.sections.map((section) => section.id)).toContain('drivers');
    expect(report.markdown).toContain('96');
    expect(report.citations).toBeGreaterThan(3);
    expect(report.missing.length).toBeGreaterThan(0);
    expect(report.markdown).toContain('الافتراضات والحدود');
  });
});

describe('الحلقة المغلقة — إعادة التصحيح إلى معاملات النموذج', () => {
  /** أُنتج 6 من أ، و4 من ب؛ الفعلي 3 من أ (‑50%) و4.1 من ب (+2.5%، داخل العتبة). */
  const planned = [
    { key: 'A', label: 'منتج أ', value: 6 },
    { key: 'B', label: 'منتج ب', value: 4 },
  ];
  const actual = [
    { key: 'A', label: 'منتج أ', value: 3 },
    { key: 'B', label: 'منتج ب', value: 4.1 },
  ];

  it('يضرب معامل الهدف في الفعلي/المخطط ويعرض القيمة قبل وبعد', () => {
    const model = tradeoffModel();
    const outcome = compareOutcome({ planned, actual });
    const application = applyOutcomeAdjustments(model, calibrationFromOutcome(outcome), outcome);

    // A: 3/6 = 0.5 → 10×0.5 = 5. B داخل ±5% فلا تصحيح (يبقى 9).
    expect(application.changes).toHaveLength(1);
    expect(application.changes[0]).toMatchObject({ key: 'A', before: 10, after: 5, ratio: 0.5 });
    expect(application.model.objectiveTerms).toEqual([
      { variable: 'A', coefficient: 5 },
      { variable: 'B', coefficient: 9 },
    ]);
    expect(application.model.variables).toEqual(model.variables);
    expect(application.model.requirements).toEqual(model.requirements);
  });

  it('يعلن المصدر ويحفظه في ملاحظات النموذج لا في الواجهة فقط', () => {
    const model = tradeoffModel();
    const outcome = compareOutcome({ planned, actual });
    const application = applyOutcomeAdjustments(model, calibrationFromOutcome(outcome), outcome);

    expect(application.source.method).toBe('actual-vs-planned');
    expect(application.source.matched).toBe(2);
    expect(application.source.verdict).toBe('off_plan');
    expect(application.source.statement).toContain('مقارنة القيم الفعلية بالمخطّطة');
    // يُضاف بعد ملاحظات النموذج القائمة، لا يستبدلها.
    expect(application.model.notes).toContain(application.source.statement);
    expect(application.notes.join(' ')).toContain('معاملات الهدف');
    expect(application.notes.join(' ')).toContain('قيود السعة');
  });

  it('يعلن التصحيح بلا معامل هدف بدل إسقاطه صامتًا', () => {
    const model = tradeoffModel();
    const outcome = compareOutcome({ planned, actual });
    const application = applyOutcomeAdjustments(
      model,
      [{ key: 'C', label: 'منتج ج', ratio: 1.2, direction: 'ارفع المعامل بنسبة 20%' }],
      outcome
    );
    expect(application.changes).toHaveLength(0);
    expect(application.skipped).toHaveLength(1);
    expect(application.skipped[0].key).toBe('C');
    expect(application.model.objectiveTerms).toEqual(model.objectiveTerms);
    expect(application.notes.join(' ')).toContain('لم يُطبَّق');
  });

  it('لا يعدّل معاملًا حين تكون كل البنود داخل عتبة الانحراف', () => {
    const model = tradeoffModel();
    const outcome = compareOutcome({
      planned,
      actual: [
        { key: 'A', label: 'منتج أ', value: 6.1 },
        { key: 'B', label: 'منتج ب', value: 4 },
      ],
    });
    const application = applyOutcomeAdjustments(model, calibrationFromOutcome(outcome), outcome);
    expect(application.changes).toHaveLength(0);
    expect(application.model.objectiveTerms).toEqual(model.objectiveTerms);
    expect(application.notes.join(' ')).toContain('لا تصحيح');
  });
});
