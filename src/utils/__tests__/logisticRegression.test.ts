import { describe, expect, it } from 'vitest';
import {
  bestThreshold,
  buildFeatureEncoder,
  confusionAt,
  encodeFeatureRow,
  evaluateClassification,
  extractBinaryTarget,
  fitLogistic,
  logisticProbability,
  oddsRatios,
  predictProbabilities,
  sigmoid,
  stratifiedFolds,
  stratifiedSplit,
  tuneLogistic,
} from '../logisticRegression';

// مجموعـة اصطناعية: احتمال أعلى كلما ارتفع x1 وانخفض x2
const makeSynthetic = (n = 240) => {
  let seed = 7;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const X: number[][] = [];
  const y: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const x1 = random() * 10;
    const x2 = random() * 10;
    X.push([x1, x2]);
    const noise = (random() - 0.5) * 2;
    y.push(1.2 * x1 - 0.9 * x2 + noise > 2 ? 1 : 0);
  }
  return { X, y };
};

describe('sigmoid', () => {
  it('يعيد 0.5 عند الصفر ويبقى بين 0 و1', () => {
    expect(sigmoid(0)).toBeCloseTo(0.5);
    expect(sigmoid(50)).toBeGreaterThan(0.99);
    expect(sigmoid(-50)).toBeLessThan(0.01);
    expect(sigmoid(3)).toBeCloseTo(0.952574, 5);
  });
});

describe('استخراج الهدف الثنائي', () => {
  const rows = [
    { churn: 'نعم', price: 10 },
    { churn: 'لا', price: 20 },
    { churn: '', price: 30 },
    { churn: 'نعم', price: 40 },
    { churn: 'لا', price: 50 },
  ];

  it('يتجاهل الصفوف الفارغة ويحدد الفئة الموجبة', () => {
    const result = extractBinaryTarget(rows, 'churn');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.indices).toEqual([0, 1, 3, 4]);
    expect(result.info.positiveLabel).toBe('نعم');
    expect(result.info.positives).toBe(2);
    expect(result.info.negatives).toBe(2);
    expect(result.y).toEqual([1, 0, 1, 0]);
  });

  it('يجعل لافتة النفي هي الفئة السالبة حتى لو سبقت أبجديًا', () => {
    // «صالح» تسبق «غير صالح» في الترتيب العربي، فيجب ألا يصير الموجب هو «غير صالح».
    const water = [
      { potable: 'غير صالح' }, { potable: 'صالح' }, { potable: 'غير صالح' },
    ];
    const result = extractBinaryTarget(water, 'potable');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.info.negativeLabel).toBe('غير صالح');
    expect(result.info.positiveLabel).toBe('صالح');
    expect(result.y).toEqual([0, 1, 0]);
  });

  it('يفهم 0/1 كهدف ثنائي', () => {
    const numericRows = [{ y: 0 }, { y: 1 }, { y: '1' }, { y: '0' }];
    const result = extractBinaryTarget(numericRows, 'y');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.info.numeric01).toBe(true);
    expect(result.info.positiveLabel).toBe('1');
  });

  it('يرفض أكثر من فئتين أو فئة واحدة', () => {
    const multi = extractBinaryTarget([{ t: 'a' }, { t: 'b' }, { t: 'c' }], 't');
    expect(multi.ok).toBe(false);
    if (!multi.ok) expect(multi.distinct).toHaveLength(3);
    const single = extractBinaryTarget([{ t: 'a' }, { t: 'a' }], 't');
    expect(single.ok).toBe(false);
  });
});

describe('ترميز الميزات', () => {
  const rows = [
    { age: 20, region: 'شمال', revenue: '1,000' },
    { age: 30, region: 'جنوب', revenue: '2,000' },
    { age: '', region: 'شمال', revenue: '3,000' },
    { age: 40, region: 'شرق', revenue: '4,000' },
  ];

  it('يميّز الرقمي عن الفئوي ويستبعد المستوى المرجعي', () => {
    const encoder = buildFeatureEncoder(rows, ['age', 'region', 'revenue']);
    const age = encoder.features.filter((feature) => feature.source === 'age');
    expect(age).toHaveLength(1);
    const region = encoder.features.filter((feature) => feature.source === 'region');
    expect(region.map((feature) => feature.level)).toEqual(['جنوب', 'شرق']);
    expect(encoder.reference.region).toBe('شمال');
    expect(encoder.features.find((feature) => feature.source === 'revenue')?.kind).toBe('numeric');
  });

  it('يعوّض القيمة الناقصة بالوسيط ويحفظ ترتيب الأعمدة', () => {
    const encoder = buildFeatureEncoder(rows, ['age', 'region']);
    const missing = encodeFeatureRow(rows[2], encoder);
    expect(missing[0]).toBe(30); // وسيط 20,30,40
    expect(missing.slice(1)).toEqual([0, 0]); // شمال = المستوى المرجعي
    const south = encodeFeatureRow(rows[1], encoder);
    expect(south.slice(1)).toEqual([1, 0]); // جنوب أول مستوى غير مرجعي
  });
});

describe('تقدير الأوزان تلقائيًا', () => {
  it('يعطي إشارة صحيحة ويقارب احتمالات معقولة', () => {
    const { X, y } = makeSynthetic();
    const model = fitLogistic(X, y, { lambda: 0.01, balanced: false });
    expect(model.coefficients[0]).toBeGreaterThan(0.5);
    expect(model.coefficients[1]).toBeLessThan(-0.2);
    expect(model.converged).toBe(true);
    const probabilities = predictProbabilities(X, model);
    expect(probabilities.every((value) => value >= 0 && value <= 1)).toBe(true);
    const metrics = evaluateClassification(y, probabilities, 0.5).metrics;
    expect(metrics.accuracy).toBeGreaterThan(0.85);
    expect(metrics.auc).toBeGreaterThan(0.9);
  });

  it('يبقى مستقرًا مع بيانات قابلة للفصل تمامًا', () => {
    const X = Array.from({ length: 30 }, (_, i) => [i, i % 2]);
    const y = X.map((row) => (row[0] > 20 ? 1 : 0));
    const model = fitLogistic(X, y, { lambda: 0.001, balanced: false });
    expect(Number.isFinite(model.intercept)).toBe(true);
    expect(model.coefficients.every((value) => Number.isFinite(value))).toBe(true);
    const probabilities = predictProbabilities(X, model);
    expect(probabilities.every((value) => value >= 0 && value <= 1)).toBe(true);
  });

  it('يرفض فئة واحدة', () => {
    expect(() => fitLogistic([[1], [2], [3]], [1, 1, 1], { lambda: 0.1, balanced: false }))
      .toThrow(/فئتين/);
  });

  it('يدعم عددًا كبيرًا من الميزات (متعدد المتغيرات)', () => {
    let seed = 21;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const X: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 260; i += 1) {
      const row = Array.from({ length: 10 }, () => random() * 4);
      X.push(row);
      y.push(0.9 * row[0] - 0.7 * row[3] + 0.5 * row[7] + (random() - 0.5) > 0.4 ? 1 : 0);
    }
    const model = fitLogistic(X, y, { lambda: 0.05, balanced: false });
    expect(model.coefficients).toHaveLength(10);
    const metrics = evaluateClassification(y, predictProbabilities(X, model), 0.5).metrics;
    expect(metrics.accuracy).toBeGreaterThan(0.8);
    expect(metrics.auc).toBeGreaterThan(0.88);
  });

  it('نسب الأرجحية تعكس إشارة المعامل', () => {
    expect(oddsRatios([Math.log(2), -Math.log(4)])[0]).toBeCloseTo(2, 6);
    expect(oddsRatios([Math.log(2), -Math.log(4)])[1]).toBeCloseTo(0.25, 6);
  });
});

describe('مقاييس التصنيف والعتبة', () => {
  it('يحسب مصفوفة الالتباس بدقة', () => {
    const actual = [1, 1, 0, 0];
    const probabilities = [0.9, 0.2, 0.8, 0.1];
    expect(confusionAt(actual, probabilities, 0.5)).toEqual({ tp: 1, fp: 1, tn: 1, fn: 1 });
  });

  it('منحنى ROC يعطي AUC=1 عند فصل تام', () => {
    const result = evaluateClassification([0, 0, 1, 1], [0.1, 0.2, 0.8, 0.9], 0.5);
    expect(result.metrics.auc).toBeCloseTo(1, 6);
    expect(result.metrics.f1).toBeCloseTo(1, 6);
    expect(result.metrics.logLoss).toBeGreaterThan(0);
  });

  it('يخفض العتبة كفاية لالتقاط الحالة الموجبة النادرة', () => {
    const actual = [1, ...new Array(19).fill(0)];
    const probabilities = [0.4, ...new Array(19).fill(0.2)];
    const threshold = bestThreshold(actual, probabilities);
    // العتبة 0.4 تفصل الحالة الموجبة وحدها: التوقّع المثالي هنا F1=1
    expect(threshold.threshold).toBeCloseTo(0.4, 2);
    expect(threshold.recall).toBe(1);
    expect(threshold.precision).toBe(1);
    expect(threshold.f1).toBe(1);
  });
});

describe('التحقق التبادلي الطبقي والضبط التلقائي', () => {
  it('يحافظ على الفئتين في كل طيّة', () => {
    const y = [...new Array(60).fill(0), ...new Array(20).fill(1)];
    const folds = stratifiedFolds(y, 5, 42);
    expect(folds).toHaveLength(5);
    folds.forEach((fold) => {
      const labels = fold.map((index) => y[index]);
      expect(labels).toContain(0);
      expect(labels).toContain(1);
    });
  });

  it('التقسيم الطبقي يحفظ نسبة الفئات', () => {
    const y = [...new Array(70).fill(0), ...new Array(30).fill(1)];
    const { trainIndices, testIndices } = stratifiedSplit(y, 0.7, 42);
    const trainPositive = trainIndices.filter((index) => y[index] === 1).length;
    expect(trainIndices).toHaveLength(70);
    expect(testIndices).toHaveLength(30);
    expect(trainPositive / trainIndices.length).toBeGreaterThan(0.2);
  });

  it('يختار إعدادًا ويبرّره ويحدد عتبة صالحة', () => {
    const { X, y } = makeSynthetic(200);
    const tuning = tuneLogistic(X, y, { folds: 5, seed: 42 });
    expect(tuning.candidates.length).toBeGreaterThan(5);
    expect(tuning.best.logLoss).toBeGreaterThan(0);
    expect(tuning.best.auc).toBeGreaterThan(0.85);
    expect(tuning.best.threshold).toBeGreaterThan(0);
    expect(tuning.best.threshold).toBeLessThan(1);
    expect(tuning.reasonAr.length).toBeGreaterThan(10);
    expect(tuning.folds).toBe(5);
  });

  it('حتمي مع نفس البذرة', () => {
    const { X, y } = makeSynthetic(120);
    const first = tuneLogistic(X, y, { folds: 4, seed: 11 });
    const second = tuneLogistic(X, y, { folds: 4, seed: 11 });
    expect(second.best).toEqual(first.best);
  });
});
