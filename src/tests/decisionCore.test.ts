/**
 * اختبارات نواة «القرارات»: النموذج، المحلّل، تقييم المتطلبات، والقوالب.
 *
 * القاعدة هنا: كل اختبار يحمل رقمًا متوقّعًا معروفًا مسبقًا (حلّ يدوي)، لا
 * مجرّد «رجع 200». المحلّل عددي، فأي انحراف في الترجمة أو الإشارة يجب أن يسقط
 * اختبارًا لا أن يظهر كقرار خاطئ للمستخدم.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { compileModel, validateDecisionModel, type DecisionModel } from '../../server/decisions/model';
import { shutdownSolver, solveCompiled, solverHealth } from '../../server/decisions/solver';
import { evaluateDecision, findConflict, relaxationImpact } from '../../server/decisions/compare';
import { explainDecision } from '../../server/decisions/explain';
import { previewTemplate } from '../../server/decisions/templates';
import { decisionHash } from '../../server/decisions/store';
import type { DatasetSource } from '../../server/analyst/sources';

afterAll(async () => {
  await shutdownSolver();
});

/** مسألة معروفة الحلّ يدويًا: max 3x+2y، x+y≤4، x+3y≤6 ⇒ x=4, y=0, هدف 12. */
function lpModel(): DecisionModel {
  return {
    name: 'LP اختبار',
    direction: 'max',
    objectiveLabel: 'أقصى ربح',
    objectiveTerms: [
      { variable: 'x', coefficient: 3 },
      { variable: 'y', coefficient: 2 },
    ],
    variables: [
      { key: 'x', label: 'المنتج س', lower: 0, upper: Number.POSITIVE_INFINITY },
      { key: 'y', label: 'المنتج ص', lower: 0, upper: Number.POSITIVE_INFINITY },
    ],
    requirements: [
      {
        id: 'c1',
        label: 'نجارة',
        op: '<=',
        rhs: 4,
        priority: 'hard',
        terms: [
          { variable: 'x', coefficient: 1 },
          { variable: 'y', coefficient: 1 },
        ],
      },
      {
        id: 'c2',
        label: 'تشطيب',
        op: '<=',
        rhs: 6,
        priority: 'hard',
        terms: [
          { variable: 'x', coefficient: 1 },
          { variable: 'y', coefficient: 3 },
        ],
      },
    ],
  };
}

function knapsack(): DecisionModel {
  return {
    name: 'حقيبة',
    direction: 'max',
    objectiveLabel: 'أقصى قيمة',
    objectiveTerms: [
      { variable: 'a', coefficient: 6 },
      { variable: 'b', coefficient: 5 },
      { variable: 'c', coefficient: 4 },
    ],
    variables: [
      { key: 'a', label: 'أ', integer: true, lower: 0, upper: 1 },
      { key: 'b', label: 'ب', integer: true, lower: 0, upper: 1 },
      { key: 'c', label: 'ج', integer: true, lower: 0, upper: 1 },
    ],
    requirements: [
      {
        id: 'weight',
        label: 'وزن',
        op: '<=',
        rhs: 2,
        priority: 'hard',
        terms: [
          { variable: 'a', coefficient: 1 },
          { variable: 'b', coefficient: 1 },
          { variable: 'c', coefficient: 1 },
        ],
      },
    ],
  };
}

const source: DatasetSource = {
  id: 'ds-test',
  name: 'مصنع تجريبي',
  rowCount: 3,
  truncated: false,
  updatedAt: null,
  columns: [
    { name: 'product', type: 'string' },
    { name: 'profit', type: 'number' },
    { name: 'hours', type: 'number' },
    { name: 'steel', type: 'number' },
  ],
  rows: [
    { product: 'كرسي', profit: 30, hours: 1, steel: 2 },
    { product: 'طاولة', profit: 50, hours: 2, steel: 3 },
    { product: 'خزانة', profit: 20, hours: 1, steel: 4 },
  ],
};

describe('نموذج القرار: تحقّق مسمّى', () => {
  it('يرفض نموذجًا بلا متغيّرات برسالة عربية مفهومة', () => {
    expect(() => validateDecisionModel({ variables: [], objectiveTerms: [] })).toThrow(/لا توجد متغيّرات/);
  });

  it('يرفض مفتاحًا مكرّرًا ويسمّي القيمة', () => {
    expect(() =>
      validateDecisionModel({
        variables: [{ key: 'a' }, { key: 'a' }],
        objectiveTerms: [{ variable: 'a', coefficient: 1 }],
      })
    ).toThrow(/مكرّر/);
  });

  it('يرفض معاملًا لمتغيّر غير معرَّف', () => {
    expect(() =>
      validateDecisionModel({
        variables: [{ key: 'a' }],
        objectiveTerms: [{ variable: 'ghost', coefficient: 1 }],
      })
    ).toThrow(/غير معرَّف/);
  });

  it('يرفض هدفًا بلا معاملات غير صفرية', () => {
    expect(() =>
      validateDecisionModel({
        variables: [{ key: 'a' }],
        objectiveTerms: [{ variable: 'a', coefficient: 0 }],
      })
    ).toThrow(/الهدف فارغ/);
  });

  it('يسمح بمتطلب مرغوب بلا معاملات ويرفض الملزِم بلا معاملات', () => {
    const base = { variables: [{ key: 'a' }], objectiveTerms: [{ variable: 'a', coefficient: 1 }] };
    expect(() =>
      validateDecisionModel({ ...base, requirements: [{ id: 's', priority: 'soft', op: '>=', rhs: 5, terms: [] }] })
    ).not.toThrow();
    expect(() =>
      validateDecisionModel({ ...base, requirements: [{ id: 'h', priority: 'hard', op: '<=', rhs: 5, terms: [] }] })
    ).toThrow(/ملزِم بلا معاملات/);
  });
});

describe('الترجمة إلى HiGHS', () => {
  it('يبني CSR صحيحًا ويستبعد المتطلبات المرغوبة', () => {
    const model = lpModel();
    model.requirements.push({
      id: 'soft',
      label: 'مرغوب',
      op: '>=',
      rhs: 100,
      priority: 'soft',
      terms: [{ variable: 'x', coefficient: 1 }],
    });
    const compiled = compileModel(model);
    expect(compiled.numCols).toBe(2);
    expect(compiled.numRows).toBe(2);
    expect(Array.from(compiled.matrix.starts)).toEqual([0, 2, 4]);
    expect(Array.from(compiled.matrix.indices)).toEqual([0, 1, 0, 1]);
    expect(Array.from(compiled.matrix.values)).toEqual([1, 1, 1, 3]);
    expect(compiled.sense).toBe(-1);
  });

  it('يجمع المعاملات المكرّرة على نفس المتغيّر ويحذف الأصفار', () => {
    const model: DecisionModel = {
      ...lpModel(),
      requirements: [
        {
          id: 'r',
          label: 'قيد',
          op: '<=',
          rhs: 10,
          priority: 'hard',
          terms: [
            { variable: 'x', coefficient: 2 },
            { variable: 'x', coefficient: 3 },
            { variable: 'y', coefficient: 0 },
          ],
        },
      ],
    };
    const compiled = compileModel(model);
    expect(Array.from(compiled.matrix.values)).toEqual([5]);
    expect(compiled.matrix.values.length).toBe(1);
  });

  it('يحوّل ‎Infinity‎ إلى سقف HiGHS المنتهي بدل إجهاض Wasm', () => {
    const compiled = compileModel(lpModel());
    expect(compiled.colUpper[0]).toBe(1e30);
    expect(compiled.rowLower[0]).toBe(-1e30);
  });
});

describe('المحلّل HiGHS', () => {
  it('يصل إلى الحلّ الأمثل المعروف (12)', async () => {
    const result = await solveCompiled(compileModel(lpModel()));
    expect(result.status).toBe('optimal');
    expect(result.objective).toBeCloseTo(12, 6);
    expect(result.colValue?.[0]).toBeCloseTo(4, 6);
    expect(result.colValue?.[1]).toBeCloseTo(0, 6);
    expect(result.solverVersion).toBeTruthy();
  });

  it('يعطي قيمة ظل صحيحة ومطابقة للحلّ اليدوي (3 على القيد الملزِم)', async () => {
    const result = await solveCompiled(compileModel(lpModel()));
    const summary = evaluateDecision(lpModel(), result);
    const c1 = summary.requirements.find((r) => r.id === 'c1')!;
    const c2 = summary.requirements.find((r) => r.id === 'c2')!;
    expect(c1.binding).toBe(true);
    expect(c1.shadowPrice).toBeCloseTo(3, 6);
    expect(c2.binding).toBe(false);
    expect(summary.ranked[0].id).toBe('c1');
  });

  it('يشرح الحلّ بجملة تحمل الرقم لا بوصف عام', async () => {
    const result = await solveCompiled(compileModel(lpModel()));
    const narrative = explainDecision(lpModel(), evaluateDecision(lpModel(), result));
    expect(narrative.headline).toMatch(/12/);
    expect(narrative.paragraphs.join(' ')).toMatch(/نجارة/);
    expect(narrative.status).toMatch(/أمثل/);
  });

  it('يكشف عدم الجدوى ويعزل المتطلب المسؤول بالتعطيل وإعادة الحلّ', async () => {
    const model = lpModel();
    model.requirements = [
      { id: 'lo', label: 'حد أدنى', op: '>=', rhs: 3, priority: 'hard', terms: [{ variable: 'x', coefficient: 1 }] },
      { id: 'hi', label: 'حد أعلى', op: '<=', rhs: 1, priority: 'hard', terms: [{ variable: 'x', coefficient: 1 }] },
    ];
    const result = await solveCompiled(compileModel(model));
    expect(result.status).toBe('infeasible');
    expect(evaluateDecision(model, result).conflict).not.toBeNull();

    const conflict = await findConflict(model, (next) => solveCompiled(compileModel(next), { timeLimitSec: 5 }));
    expect(conflict).not.toBeNull();
    expect(conflict!.requirements.length).toBeGreaterThan(0);
    expect(conflict!.text).toMatch(/حد أدنى|حد أعلى/);
  });

  it('يكشف الهدف غير المحدود', async () => {
    const model: DecisionModel = {
      name: 'غير محدود',
      direction: 'max',
      objectiveLabel: 'ربح',
      objectiveTerms: [{ variable: 'x', coefficient: 1 }],
      variables: [{ key: 'x', label: 'س', lower: 0, upper: Number.POSITIVE_INFINITY }],
      requirements: [],
    };
    const result = await solveCompiled(compileModel(model));
    expect(result.status).toBe('unbounded');
    const narrative = explainDecision(model, evaluateDecision(model, result));
    expect(narrative.headline).toMatch(/بلا سقف|مفتوح/);
  });

  it('يحلّ MIP بقيم صحيحة ويصرّح بغياب قيم الظل', async () => {
    const model = knapsack();
    const result = await solveCompiled(compileModel(model));
    expect(result.status).toBe('optimal');
    expect(result.objective).toBeCloseTo(11, 6); // a+b = 6+5
    for (const value of result.colValue || []) expect(Number.isInteger(value)).toBe(true);
    const summary = evaluateDecision(model, result);
    expect(summary.requirements[0].shadowPrice).toBeNull();
    expect(summary.notes.join(' ')).toMatch(/قيم الظل/);
  });

  it('لا يفرض المتطلب المرغوب ويبلّغ عن فجوته', async () => {
    const model = lpModel();
    model.requirements.push({
      id: 'aspiration',
      label: 'طموح',
      op: '>=',
      rhs: 100,
      priority: 'soft',
      terms: [{ variable: 'x', coefficient: 1 }],
    });
    const result = await solveCompiled(compileModel(model));
    const summary = evaluateDecision(model, result);
    expect(result.status).toBe('optimal');
    expect(summary.softMissed.map((r) => r.id)).toContain('aspiration');
  });

  it('يعيد المهلة كحالة صريحة لا كخطأ', async () => {
    const model = knapsack();
    const result = await solveCompiled(compileModel(model), { timeLimitSec: 1 });
    expect(['optimal', 'time_limit', 'feasible']).toContain(result.status);
  });

  it('يفحص صحته بحلّ فعلي لا بوجود الملف', async () => {
    const health = await solverHealth();
    expect(health.available).toBe(true);
    expect(health.solver).toBe('HiGHS');
    expect(health.version).toMatch(/^\d+\.\d+/);
  });
});

describe('مقارنة المتطلبات', () => {
  it('يعيد إرخاء المتطلب وحدة ويقيس أثر الهدف (LP)', async () => {
    const model = lpModel();
    const base = await solveCompiled(compileModel(model));
    const relaxations = await relaxationImpact(model, base.objective, (next) => solveCompiled(compileModel(next)));
    const c1 = relaxations.find((r) => r.id === 'c1')!;
    expect(c1.deltaObjective).toBeCloseTo(3, 6);
  });

  it('يعيد أثرًا رقميًا للـMIP عبر إعادة الحلّ', async () => {
    const model = knapsack();
    const base = await solveCompiled(compileModel(model));
    const relaxations = await relaxationImpact(model, base.objective, (next) => solveCompiled(compileModel(next)));
    expect(relaxations.length).toBe(1);
    expect(relaxations[0].deltaObjective).not.toBeNull();
    expect(relaxations[0].deltaObjective).toBeGreaterThanOrEqual(0);
  });

  it('يرتّب المتطلبات الملزِمة فقط ويترك غير الملزِم صفرًا', async () => {
    const result = await solveCompiled(compileModel(lpModel()));
    const summary = evaluateDecision(lpModel(), result);
    expect(summary.ranked.map((r) => r.id)).toEqual(['c1', 'c2']);
    expect(summary.requirements.find((r) => r.id === 'c2')!.slack).toBeCloseTo(2, 6);
  });
});

describe('قوالب القرار من البيانات', () => {
  it('يبني مزيج إنتاج بمتغيّرات من عمود الصنف وسعات من الأعمدة الرقمية', () => {
    const preview = previewTemplate(source, 'production-mix', {});
    expect(preview.model.variables.map((v) => v.label)).toEqual(['كرسي', 'طاولة', 'خزانة']);
    expect(preview.model.direction).toBe('max');
    expect(preview.model.requirements.map((r) => r.label)).toEqual(['سعة hours', 'سعة steel']);
    expect(preview.model.requirements[0].rhs).toBe(4); // 1+2+1
    expect(preview.model.objectiveTerms[0].coefficient).toBe(30);
  });

  it('يختار عمود الربح هدفًا ويستخدم كل الأعمدة الرقمية سعات', () => {
    const wideSource: DatasetSource = {
      id: 'ds-wide',
      name: 'خط إنتاج كامل',
      rowCount: 4,
      truncated: false,
      updatedAt: null,
      columns: [
        { name: 'product', type: 'string' },
        { name: 'quantity', type: 'number' },
        { name: 'profit', type: 'number' },
        { name: 'hours', type: 'number' },
        { name: 'steel', type: 'number' },
        { name: 'energy', type: 'number' },
      ],
      rows: [
        { product: 'أ', quantity: 5, profit: 40, hours: 1, steel: 2, energy: 3 },
        { product: 'ب', quantity: 3, profit: 25, hours: 1, steel: 3, energy: 1 },
      ],
    };
    const preview = previewTemplate(wideSource, 'production-mix', {});
    // أول عمود رقمي هو quantity، لكن الهدف الصحيح هو الربح.
    expect(preview.roles.objectiveColumn).toBe('profit');
    expect(preview.model.objectiveLabel).toContain('profit');
    expect(preview.model.requirements.map((r) => r.unit)).toEqual(['quantity', 'hours', 'steel', 'energy']);
    expect(preview.model.notes.join(' ')).toContain('الأعمدة المستخدمة');
  });

  it('يبني توزيعًا بمسارات وسعات وطلب متساوٍ', () => {
    const transportSource: DatasetSource = {
      id: 'ds-t',
      name: 'شحن',
      rowCount: 4,
      truncated: false,
      updatedAt: null,
      columns: [
        { name: 'plant', type: 'string' },
        { name: 'client', type: 'string' },
        { name: 'cost', type: 'number' },
        { name: 'demand', type: 'number' },
        { name: 'capacity', type: 'number' },
      ],
      rows: [
        { plant: 'A', client: 'ش١', cost: 2, demand: 10, capacity: 15 },
        { plant: 'A', client: 'ش٢', cost: 4, demand: 5, capacity: 15 },
        { plant: 'B', client: 'ش١', cost: 3, demand: 10, capacity: 12 },
        { plant: 'B', client: 'ش٢', cost: 1, demand: 5, capacity: 12 },
      ],
    };
    const preview = previewTemplate(transportSource, 'transport', {
      labelColumn: 'plant',
      secondaryColumn: 'client',
      objectiveColumn: 'cost',
      demandColumn: 'demand',
      capacityColumn: 'capacity',
    });
    expect(preview.model.variables.length).toBe(4);
    expect(preview.model.direction).toBe('min');
    expect(preview.model.requirements.filter((r) => r.op === '=').length).toBe(2);
    expect(preview.model.requirements.find((r) => r.label === 'سعة A')!.rhs).toBe(15);
  });

  it('يبني تكليفًا بمتغيّرات ثنائية وقيود مساواة', () => {
    const assignSource: DatasetSource = {
      id: 'ds-a',
      name: 'تكليف',
      rowCount: 4,
      truncated: false,
      updatedAt: null,
      columns: [
        { name: 'worker', type: 'string' },
        { name: 'task', type: 'string' },
        { name: 'cost', type: 'number' },
      ],
      rows: [
        { worker: 'علي', task: 'ت١', cost: 4 },
        { worker: 'علي', task: 'ت٢', cost: 6 },
        { worker: 'سما', task: 'ت١', cost: 5 },
        { worker: 'سما', task: 'ت٢', cost: 3 },
      ],
    };
    const preview = previewTemplate(assignSource, 'assignment', {
      labelColumn: 'worker',
      secondaryColumn: 'task',
      objectiveColumn: 'cost',
    });
    expect(preview.model.variables.every((v) => v.integer && v.upper === 1)).toBe(true);
    expect(preview.model.requirements.length).toBe(4);
  });

  it('يبني خلطًا بحدود مواصفات من متوسط الخلطة الحالية', () => {
    const blendSource: DatasetSource = {
      id: 'ds-b',
      name: 'خلط',
      rowCount: 2,
      truncated: false,
      updatedAt: null,
      columns: [
        { name: 'material', type: 'string' },
        { name: 'cost', type: 'number' },
        { name: 'protein', type: 'number' },
      ],
      rows: [
        { material: 'ذرة', cost: 2, protein: 8 },
        { material: 'صويا', cost: 5, protein: 44 },
      ],
    };
    const preview = previewTemplate(blendSource, 'blend', { labelColumn: 'material', objectiveColumn: 'cost' });
    const attribute = preview.model.requirements.find((r) => r.id === 'attribute-0')!;
    expect(attribute.op).toBe('>=');
    expect(attribute.rhs).toBe(52); // 8 + 44
    expect(preview.model.direction).toBe('min');
  });
});

describe('بصمة النتائج', () => {
  it('تعطي نفس البصمة للمدخل نفسه وتختلف عند تغيير خيار', () => {
    const a = decisionHash(lpModel(), { timeLimitSec: 10 });
    const b = decisionHash(lpModel(), { timeLimitSec: 10 });
    const c = decisionHash(lpModel(), { timeLimitSec: 20 });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
