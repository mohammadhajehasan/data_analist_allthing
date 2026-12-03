import { describe, expect, it } from 'vitest';
import { buildLogisticCode } from '../logisticCodeExport';
import { LogisticOutcome } from '../logisticRegression';

const outcome = {
  labels: ['لا', 'نعم'],
  negativeLabel: 'لا',
  positiveLabel: 'نعم',
  encoder: {
    columns: ['age', 'region'],
    features: [
      { name: 'age', source: 'age', kind: 'numeric' },
      { name: 'region = غرب', source: 'region', kind: 'categorical', level: 'غرب' },
    ],
    numeric: { age: { median: 34.5, missing: 2 } },
    levels: { region: ['غرب'] },
    reference: { region: 'شمال' },
    imputed: {},
  },
  fit: {
    coefficients: [0.5, -1.25],
    intercept: -0.2,
    standardizer: { means: [40, 0.3], stds: [10, 0.45] },
    iterations: 6,
    converged: true,
    separationSuspected: false,
  },
  lambda: 0.5,
} as unknown as LogisticOutcome;

describe('buildLogisticCode', () => {
  it('يصدّر Python بمعاملات التطبيع وخريطة الفئات والعتبة', () => {
    const code = buildLogisticCode(outcome, 'python', 0.34);
    expect(code).toContain('MEANS = [40, 0.3]');
    expect(code).toContain('STDS = [10, 0.45]');
    expect(code).toContain('COEFFICIENTS = [0.5, -1.25]');
    expect(code).toContain('INTERCEPT = -0.2');
    expect(code).toContain('THRESHOLD = 0.34');
    expect(code).toContain('CATEGORY_MAP = {"region":{"reference":"شمال","levels":["غرب"]}}');
    expect(code).toContain('NUMERIC_MEDIANS = {"age":34.5}');
    expect(code).toContain('def predict_proba');
    expect(code).toContain('POSITIVE_LABEL = "نعم"');
  });

  it('يصدّر JavaScript بدالة تنبؤ كاملة', () => {
    const code = buildLogisticCode(outcome, 'javascript', 0.6);
    expect(code).toContain('const MEANS = [40, 0.3];');
    expect(code).toContain('const STDS = [10, 0.45];');
    expect(code).toContain('const THRESHOLD = 0.6;');
    expect(code).toContain('function predictProba');
    expect(code).toContain('region = غرب');
    expect(code).toContain('Math.exp');
  });

  it('يصدّر scikit-learn بمعاملات محقونة وتطبيع يدوي', () => {
    const code = buildLogisticCode(outcome, 'sklearn', 0.34);
    expect(code).toContain('from sklearn.linear_model import LogisticRegression');
    expect(code).toContain('model.coef_ = COEFFICIENTS.reshape(1, -1)');
    expect(code).toContain('model.intercept_ = np.array([INTERCEPT])');
    expect(code).toContain('MEANS');
    expect(code).toContain('THRESHOLD = 0.34');
    expect(code).toContain('CATEGORY_MAP');
  });

  it('يحافظ على دقة الأرقام ويشمل وسيط القيم الناقصة', () => {
    const code = buildLogisticCode(outcome, 'python', 0.123456789);
    expect(code).toContain('0.123456789');
    expect(code).toContain('"age":34.5');
  });
});
