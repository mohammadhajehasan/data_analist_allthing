/**
 * اختبارات يقين القرار: هل تُقاس الاستقرارية والحدود والإصلاح من المحلّل فعلًا؟
 */
import { afterAll, describe, expect, it } from 'vitest';
import { validateDecisionModel, type DecisionModel } from '../../server/decisions/model';
import { shutdownSolver } from '../../server/decisions/solver';
import {
  bootstrapDecision,
  coefficientRanges,
  elasticRepair,
  requirementRanges,
  resampleRows,
  seededRandom,
} from '../../server/decisions/uncertainty';

/** نموذج مرجعي معروف الحلّ تحليليًّا: A=6, B=4 بإجمالي ربح 96. */
function baseModel(overrides: Partial<DecisionModel> = {}): DecisionModel {
  return validateDecisionModel({
    name: 'اختبار اليقين',
    direction: 'max',
    objectiveLabel: 'أقصى ربح',
    variables: [
      { key: 'A', label: 'منتج أ', lower: 0 },
      { key: 'B', label: 'منتج ب', lower: 0 },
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
      {
        id: 'material-a',
        label: 'مادة أ',
        op: '<=',
        rhs: 6,
        priority: 'hard',
        terms: [{ variable: 'A', coefficient: 1 }],
      },
    ],
    ...overrides,
  });
}

afterAll(async () => {
  await shutdownSolver();
});

describe('bootstrap — هل يصمد القرار على العيّنة؟', () => {
  it('يعطي استقرارًا كاملًا حين لا يتغيّر النموذج', async () => {
    const model = baseModel();
    const report = await bootstrapDecision({
      model,
      samples: 8,
      rebuild: () => baseModel(),
    });
    expect(report.used).toBe(8);
    expect(report.feasibleRate).toBe(1);
    expect(report.bindingStability).toBe(1);
    expect(report.structureStability).toBe(1);
    expect(report.objective.mean).toBeCloseTo(96, 4);
    expect(report.verdict).toBe('stable');
  });

  it('يكشف الهشاشة حين يقود تباين البيانات إلى قرار آخر', async () => {
    const model = baseModel();
    let flip = 0;
    const report = await bootstrapDecision({
      model,
      samples: 8,
      rebuild: () => {
        flip += 1;
        // في نصف النسخ يصبح المنتج ب أعلى ربحًا للوحدة، فيتغيّر الحلّ كليًّا.
        return baseModel({
          objectiveTerms: [
            { variable: 'A', coefficient: 10 },
            { variable: 'B', coefficient: flip % 2 === 0 ? 30 : 9 },
          ],
        });
      },
    });
    expect(report.structureStability).toBeLessThan(1);
    expect(report.verdict).not.toBe('stable');
  });

  it('يحذف نسخة غير قابلة للبناء بدل تلفيقها', async () => {
    const report = await bootstrapDecision({
      model: baseModel(),
      samples: 4,
      rebuild: (i) => (i === 0 ? null : baseModel()),
    });
    expect(report.skipped).toBe(1);
    expect(report.used).toBe(3);
  });
});

describe('ranging — أين تنقلب الخطة؟', () => {
  it('يحدّ مدى معامل الهدف قبل تغيّر القرار', async () => {
    const model = baseModel();
    const { solveCompiled } = await import('../../server/decisions/solver');
    const { compileModel } = await import('../../server/decisions/model');
    const base = await solveCompiled(compileModel(model));
    const rows = await coefficientRanges(model, base);
    const b = rows.find((row) => row.key === 'B');
    expect(b).toBeTruthy();
    // رفع ربح ب فوق 10 (أي +11%) يقلب الحلّ إلى ب فقط.
    expect(b!.highPct).not.toBeNull();
    expect(b!.highPct!).toBeGreaterThan(5);
    expect(b!.highPct!).toBeLessThan(20);
    expect(b!.lowPct!).toBeLessThan(0);
  });

  it('يحدّ مدى سعة المادة قبل أن يتغيّر القرار', async () => {
    const model = baseModel();
    const { solveCompiled } = await import('../../server/decisions/solver');
    const { compileModel } = await import('../../server/decisions/model');
    const base = await solveCompiled(compileModel(model));
    const rows = await requirementRanges(model, base);
    const material = rows.find((row) => row.key === 'material-a');
    expect(material).toBeTruthy();
    // عند سعة 10 تصبح الخطة «أ فقط» — أي +66.7%.
    expect(material!.highPct!).toBeGreaterThan(55);
    expect(material!.highPct!).toBeLessThan(75);
  });
});

describe('الإصلاح المسعّر — من «لا حلّ» إلى ثمن', () => {
  it('يختار أرخص إخلال ويسمّيه بالنسبة والثمن', async () => {
    const infeasible = validateDecisionModel({
      name: 'متطلب متناقض',
      direction: 'max',
      objectiveLabel: 'أقصى قيمة',
      variables: [{ key: 'x', label: 'كمية', lower: 0 }],
      objectiveTerms: [{ variable: 'x', coefficient: 1 }],
      requirements: [
        { id: 'at-least', label: 'حد أدنى', op: '>=', rhs: 10, priority: 'hard', terms: [{ variable: 'x', coefficient: 1 }] },
        { id: 'at-most', label: 'حد أعلى', op: '<=', rhs: 5, priority: 'hard', terms: [{ variable: 'x', coefficient: 1 }] },
      ],
    });
    const report = await elasticRepair(infeasible);
    expect(report.feasible).toBe(true);
    expect(report.violations).toHaveLength(1);
    // إرخاء «حد أدنى» 5 وحدات أرخص (0.1/وحدة) من إرخاء «حد أعلى» (0.2/وحدة).
    expect(report.violations[0].id).toBe('at-least');
    expect(report.violations[0].amount).toBeCloseTo(5, 3);
    expect(report.violations[0].pctOfRhs).toBeCloseTo(50, 1);
    expect(report.penaltyTotal).toBeCloseTo(0.5, 3);
    expect(report.objectiveAtRepair).toBeCloseTo(5, 3);
  });
});

describe('إعادة المعاينة', () => {
  it('تحافظ على الحجم وتكون قابلة للتكرار بنفس البذرة', () => {
    const rows = Array.from({ length: 50 }, (_, i) => i);
    const first = resampleRows(rows, seededRandom(7));
    const second = resampleRows(rows, seededRandom(7));
    expect(first).toHaveLength(50);
    expect(first).toEqual(second);
    expect(new Set(first).size).toBeLessThan(50);
  });
});
