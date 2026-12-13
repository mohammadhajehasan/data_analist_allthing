/**
 * الانحدار اللوجستي الثنائي مع تقدير تلقائي للأوزان.
 *
 * لا يُطلب من المستخدم إدخال أي وزن: الأوزان تُقدَّر بطريقة Newton/IRLS
 * (تكرارات قليلة وحتمية) بعد تطبيع الميزات، ويُختار التنظيم L2 وموازنة
 * الفئات والعتبة تلقائيًا عبر تحقق تبادلي طبقي.
 *
 * كل الدوال نقية بلا اعتماديات خارجية، لتعمل في المتصفح وتُختبر وحدها.
 */

export const MAX_CATEGORY_LEVELS = 8;
const MIN_PROB = 1e-9;
const MAX_ABS_COEF = 40;

export type EncodedFeatureKind = 'numeric' | 'categorical';

export interface EncodedFeature {
  /** اسم العمود بعد الترميز، كما يظهر في المعادلة */
  name: string;
  /** العمود الأصلي في البيانات */
  source: string;
  kind: EncodedFeatureKind;
  /** مستوى الفئة (للميزات الفئوية فقط) */
  level?: string;
}

export interface NumericFeatureStats {
  median: number;
  missing: number;
}

export interface FeatureEncoder {
  columns: string[];
  features: EncodedFeature[];
  numeric: Record<string, NumericFeatureStats>;
  /** المستويات المشمولة في الترميز، بعد استبعاد المستوى المرجعي */
  levels: Record<string, string[]>;
  reference: Record<string, string>;
  /** عدد القيم الناقصة التي عُوّضت، لكل عمود */
  imputed: Record<string, number>;
}

export interface Standardizer {
  means: number[];
  stds: number[];
}

export interface FittedLogistic {
  coefficients: number[];
  intercept: number;
  standardizer: Standardizer;
  iterations: number;
  converged: boolean;
  /** يشير إلى أوزان كبيرة جدًا: غالبًا فصل تام أو شبه تام */
  separationSuspected: boolean;
}

export interface ConfusionMatrix {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}

export interface ClassificationMetrics {
  n: number;
  accuracy: number;
  precision: number;
  recall: number;
  specificity: number;
  f1: number;
  auc: number;
  logLoss: number;
  brier: number;
  positives: number;
  negatives: number;
  prevalence: number;
}

export interface RocPoint {
  threshold: number;
  fpr: number;
  tpr: number;
}

export interface BinaryTargetInfo {
  labels: [string, string];
  negativeLabel: string;
  positiveLabel: string;
  positives: number;
  negatives: number;
  numeric01: boolean;
}

export interface LogisticThreshold {
  threshold: number;
  f1: number;
  accuracy: number;
  precision: number;
  recall: number;
}

export interface LogisticCandidate {
  lambda: number;
  balanced: boolean;
  logLoss: number;
  auc: number;
  accuracy: number;
  f1: number;
  threshold: number;
}

export interface LogisticTuningResult {
  candidates: LogisticCandidate[];
  best: LogisticCandidate;
  folds: number;
  /** عدد الصفوف التي دخلت التحقق */
  n: number;
  /** عدد الصفوف المستخدمة فعليًا في التحقق بعد أخذ عينة عند البيانات الكبيرة */
  cvRows?: number;
  reasonAr: string;
  reasonEn: string;
}

export interface FitOptions {
  lambda: number;
  balanced: boolean;
  maxIter?: number;
}

const clampProbability = (p: number): number => Math.min(1 - MIN_PROB, Math.max(MIN_PROB, p));

export function sigmoid(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

const toNumber = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').trim();
    if (cleaned === '') return NaN;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
};

const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

/** الوسيط لقيم رقمية؛ يعيد 0 عند غياب أي قيمة صالحة. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * يقرّر كيف يُرمَّز كل عمود: رقمي (مع تعويض النقص بالوسيط) أو فئوي
 * (One-Hot مع استبعاد المستوى الأكثر شيوعًا كمرجع لتفادي التلازم الخطي).
 */
export function buildFeatureEncoder(
  rows: Record<string, unknown>[],
  columns: string[],
): FeatureEncoder {
  const encoder: FeatureEncoder = {
    columns: [...columns],
    features: [],
    numeric: {},
    levels: {},
    reference: {},
    imputed: {},
  };

  columns.forEach((column) => {
    const rawValues = rows.map((row) => row[column]);
    const present = rawValues.filter((value) => !isBlank(value));
    const numericValues = present.map(toNumber).filter((value) => Number.isFinite(value));
    const isNumeric = present.length > 0 && numericValues.length / present.length >= 0.8;

    if (isNumeric) {
      const fill = median(numericValues);
      const missing = rawValues.reduce<number>((count, value) => {
        return Number.isFinite(toNumber(value)) ? count : count + 1;
      }, 0);
      encoder.numeric[column] = { median: fill, missing };
      encoder.imputed[column] = missing;
      encoder.features.push({ name: column, source: column, kind: 'numeric' });
      return;
    }

    const counts = new Map<string, number>();
    rawValues.forEach((value) => {
      if (isBlank(value)) return;
      const key = String(value).trim();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const ordered = [...counts.entries()]
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], 'ar'))
      .map(([label]) => label);
    const reference = ordered[0] || '';
    const levels = ordered.slice(1, MAX_CATEGORY_LEVELS + 1);
    encoder.reference[column] = reference;
    encoder.levels[column] = levels;
    levels.forEach((level) => {
      encoder.features.push({
        name: `${column} = ${level}`,
        source: column,
        kind: 'categorical',
        level,
      });
    });
  });

  return encoder;
}

/** يحوّل صفًا خامًا إلى متجه أرقام وفق المرمِّز (نفس الترتيب دائمًا). */
export function encodeFeatureRow(
  row: Record<string, unknown>,
  encoder: FeatureEncoder,
): number[] {
  return encoder.features.map((feature) => {
    if (feature.kind === 'numeric') {
      const value = toNumber(row[feature.source]);
      return Number.isFinite(value) ? value : encoder.numeric[feature.source]?.median ?? 0;
    }
    const raw = isBlank(row[feature.source]) ? '' : String(row[feature.source]).trim();
    return raw === feature.level ? 1 : 0;
  });
}

export function encodeFeatureRows(
  rows: Record<string, unknown>[],
  encoder: FeatureEncoder,
): number[][] {
  return rows.map((row) => encodeFeatureRow(row, encoder));
}

/** يحسب معاملات تطبيع z-score على مصفوفة الميزات. */
export function computeStandardizer(X: number[][]): Standardizer {
  const width = X[0]?.length ?? 0;
  const means = new Array(width).fill(0);
  const stds = new Array(width).fill(1);
  if (X.length === 0) return { means, stds };

  for (let j = 0; j < width; j += 1) {
    let sum = 0;
    for (let i = 0; i < X.length; i += 1) sum += X[i][j];
    means[j] = sum / X.length;
  }
  for (let j = 0; j < width; j += 1) {
    let variance = 0;
    for (let i = 0; i < X.length; i += 1) {
      const diff = X[i][j] - means[j];
      variance += diff * diff;
    }
    const sd = Math.sqrt(variance / X.length);
    stds[j] = sd > 1e-12 ? sd : 1;
  }
  return { means, stds };
}

const standardize = (X: number[][], standardizer: Standardizer): number[][] =>
  X.map((row) =>
    row.map((value, j) => (value - standardizer.means[j]) / standardizer.stds[j]),
  );

/** حلّ نظام خطي بطريقة غاوس مع اختيار جزئي للمحور. */
function solveLinearSystem(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length;
  const A = matrix.map((row, i) => [...row, vector[i]]);

  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    if (Math.abs(A[pivot][col]) < 1e-12) return null;
    if (pivot !== col) {
      const temp = A[pivot];
      A[pivot] = A[col];
      A[col] = temp;
    }
    const divisor = A[col][col];
    for (let j = col; j <= n; j += 1) A[col][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = A[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j += 1) A[row][j] -= factor * A[col][j];
    }
  }

  return A.map((row) => row[n]);
}

/**
 * يقدّر الأوزان بـIRLS/Newton مع تنظيم L2. الأوزان تُعاد على مقياس موحّد
 * مع معاملات التطبيع، فيمكن تطبيقها على أي صف خام لاحقًا.
 */
export function fitLogistic(
  X: number[][],
  y: number[],
  options: FitOptions,
): FittedLogistic {
  if (X.length !== y.length || X.length === 0) {
    throw new Error('بيانات التدريب غير متطابقة أو فارغة.');
  }
  const width = X[0].length;
  const standardizer = computeStandardizer(X);
  const Z = standardize(X, standardizer);

  const positives = y.reduce((sum, value) => sum + (value === 1 ? 1 : 0), 0);
  const negatives = y.length - positives;
  if (positives === 0 || negatives === 0) {
    throw new Error('يتطلب الانحدار اللوجستي فئتين اثنتين في بيانات التدريب.');
  }

  const positiveWeight = options.balanced ? y.length / (2 * positives) : 1;
  const negativeWeight = options.balanced ? y.length / (2 * negatives) : 1;
  const sampleWeights = y.map((value) => (value === 1 ? positiveWeight : negativeWeight));

  const lambda = Math.max(0, options.lambda);
  const maxIter = options.maxIter ?? 100;
  const dim = width + 1; // + التقاطع
  let weights = new Array(dim).fill(0);
  let iterations = 0;
  let converged = false;

  for (let iter = 0; iter < maxIter; iter += 1) {
    const gradient = new Array(dim).fill(0);
    const hessian = Array.from({ length: dim }, () => new Array(dim).fill(0));

    for (let i = 0; i < Z.length; i += 1) {
      const row = Z[i];
      let eta = weights[0];
      for (let j = 0; j < width; j += 1) eta += weights[j + 1] * row[j];
      const p = sigmoid(eta);
      const error = p - y[i];
      const sw = sampleWeights[i];
      const curvature = Math.max(1e-6, p * (1 - p)) * sw;

      gradient[0] += sw * error;
      hessian[0][0] += curvature;
      for (let j = 0; j < width; j += 1) {
        gradient[j + 1] += sw * error * row[j];
        hessian[0][j + 1] += curvature * row[j];
        hessian[j + 1][0] += curvature * row[j];
        for (let k = 0; k <= j; k += 1) {
          const value = curvature * row[j] * row[k];
          hessian[j + 1][k + 1] += value;
          if (j !== k) hessian[k + 1][j + 1] += value;
        }
      }
    }

    for (let j = 1; j < dim; j += 1) {
      gradient[j] += lambda * weights[j];
      hessian[j][j] += lambda;
    }
    // مهلة صغيرة تمنع تفرد المصفوفة عند الفصل التام مع λ=0
    for (let j = 0; j < dim; j += 1) hessian[j][j] += 1e-8;

    const delta = solveLinearSystem(hessian, gradient);
    if (!delta) break;

    let maxStep = 0;
    for (let j = 0; j < dim; j += 1) {
      weights[j] -= delta[j];
      maxStep = Math.max(maxStep, Math.abs(delta[j]));
    }
    iterations = iter + 1;
    if (maxStep < 1e-8) {
      converged = true;
      break;
    }
  }

  const coefficients = weights.slice(1);
  const separationSuspected = coefficients.some((value) => Math.abs(value) > MAX_ABS_COEF);
  if (separationSuspected) {
    // سقف صريح: أوزان أكبر من ذلك تعني فصلًا تامًا لا علاقة حقيقية
    for (let j = 0; j < coefficients.length; j += 1) {
      coefficients[j] = Math.max(-MAX_ABS_COEF, Math.min(MAX_ABS_COEF, coefficients[j]));
    }
  }

  return {
    coefficients,
    intercept: weights[0],
    standardizer,
    iterations,
    converged,
    separationSuspected,
  };
}

export function logisticProbability(
  features: number[],
  model: FittedLogistic,
): number {
  let eta = model.intercept;
  for (let j = 0; j < model.coefficients.length; j += 1) {
    const scaled = (features[j] - model.standardizer.means[j]) / model.standardizer.stds[j];
    eta += model.coefficients[j] * scaled;
  }
  return sigmoid(eta);
}

export function predictProbabilities(X: number[][], model: FittedLogistic): number[] {
  return X.map((row) => logisticProbability(row, model));
}

export function confusionAt(actual: number[], probabilities: number[], threshold: number): ConfusionMatrix {
  const matrix: ConfusionMatrix = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (let i = 0; i < actual.length; i += 1) {
    const predicted = probabilities[i] >= threshold ? 1 : 0;
    if (actual[i] === 1 && predicted === 1) matrix.tp += 1;
    else if (actual[i] === 1) matrix.fn += 1;
    else if (predicted === 1) matrix.fp += 1;
    else matrix.tn += 1;
  }
  return matrix;
}

export function rocCurve(actual: number[], probabilities: number[]): { points: RocPoint[]; auc: number } {
  const pairs = actual.map((label, index) => ({ label, probability: probabilities[index] }))
    .sort((a, b) => b.probability - a.probability);
  const positives = actual.filter((value) => value === 1).length;
  const negatives = actual.length - positives;

  if (positives === 0 || negatives === 0) {
    return { points: [{ threshold: 1, fpr: 0, tpr: 0 }, { threshold: 0, fpr: 1, tpr: 1 }], auc: 0.5 };
  }

  const points: RocPoint[] = [{ threshold: 1, fpr: 0, tpr: 0 }];
  let tp = 0;
  let fp = 0;
  let index = 0;
  while (index < pairs.length) {
    const score = pairs[index].probability;
    while (index < pairs.length && pairs[index].probability === score) {
      if (pairs[index].label === 1) tp += 1;
      else fp += 1;
      index += 1;
    }
    points.push({ threshold: score, fpr: fp / negatives, tpr: tp / positives });
  }
  if (points[points.length - 1].fpr !== 1 || points[points.length - 1].tpr !== 1) {
    points.push({ threshold: 0, fpr: 1, tpr: 1 });
  }

  let auc = 0;
  for (let i = 1; i < points.length; i += 1) {
    auc += ((points[i].fpr - points[i - 1].fpr) * (points[i].tpr + points[i - 1].tpr)) / 2;
  }
  return { points, auc: Math.max(0, Math.min(1, auc)) };
}

export function evaluateClassification(
  actual: number[],
  probabilities: number[],
  threshold: number,
  /** ROC مكلف (فرز n سجل)؛ يُتخطى في المسارات التي لا تعرضه مثل بحث العتبة والتحقق التبادلي. */
  includeRoc: boolean = true,
): { metrics: ClassificationMetrics; confusion: ConfusionMatrix; roc: RocPoint[] } {
  const confusion = confusionAt(actual, probabilities, threshold);
  const n = actual.length;
  const positives = actual.filter((value) => value === 1).length;
  const negatives = n - positives;
  const accuracy = n > 0 ? (confusion.tp + confusion.tn) / n : 0;
  const precision = confusion.tp + confusion.fp > 0 ? confusion.tp / (confusion.tp + confusion.fp) : 0;
  const recall = confusion.tp + confusion.fn > 0 ? confusion.tp / (confusion.tp + confusion.fn) : 0;
  const specificity = confusion.tn + confusion.fp > 0 ? confusion.tn / (confusion.tn + confusion.fp) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  let logLoss = 0;
  let brier = 0;
  for (let i = 0; i < n; i += 1) {
    const p = clampProbability(probabilities[i]);
    logLoss += -(actual[i] * Math.log(p) + (1 - actual[i]) * Math.log(1 - p));
    const diff = probabilities[i] - actual[i];
    brier += diff * diff;
  }

  const roc = includeRoc ? rocCurve(actual, probabilities) : { points: [] as RocPoint[], auc: 0 };

  return {
    confusion,
    roc: roc.points,
    metrics: {
      n,
      accuracy,
      precision,
      recall,
      specificity,
      f1,
      auc: roc.auc,
      logLoss: n > 0 ? logLoss / n : 0,
      brier: n > 0 ? brier / n : 0,
      positives,
      negatives,
      prevalence: n > 0 ? positives / n : 0,
    },
  };
}

export function bestThreshold(
  actual: number[],
  probabilities: number[],
  candidateThresholds?: number[],
): LogisticThreshold {
  const candidates = candidateThresholds ?? Array.from({ length: 99 }, (_, i) => (i + 1) / 100);
  let best: LogisticThreshold = { threshold: 0.5, f1: -1, accuracy: 0, precision: 0, recall: 0 };
  if (actual.length !== probabilities.length || actual.length === 0) {
    return { ...best, f1: 0 };
  }

  // كان كل عتبة تُقيَّم بمرور كامل على الصفوف (وبفرز ROC داخله)، أي 99 فرزًا
  // لمجموعة كبيرة. الآن نرتب الاحتمالات مرة واحدة ونمرّ عليها تصاعديًا.
  const sorted = actual
    .map((label, index) => ({ label, probability: probabilities[index] }))
    .sort((a, b) => a.probability - b.probability);
  const n = sorted.length;
  const positives = sorted.reduce((count, item) => count + (item.label === 1 ? 1 : 0), 0);
  const negatives = n - positives;

  // العتبات تصاعدية: مع رفع العتبة تنتقل الصفوف من الموجب إلى السالب تدريجيًا.
  const orderedCandidates = [...candidates].sort((a, b) => a - b);
  let index = 0;
  let tp = positives; // عند عتبة أدنى من كل الاحتمالات: كل الصفوف موجبة
  let fp = negatives;
  orderedCandidates.forEach((threshold) => {
    while (index < n && sorted[index].probability < threshold) {
      if (sorted[index].label === 1) tp -= 1;
      else fp -= 1;
      index += 1;
    }
    const tn = negatives - fp;
    const fn = positives - tp;
    const accuracy = n > 0 ? (tp + tn) / n : 0;
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    const better =
      f1 > best.f1 + 1e-12 ||
      (Math.abs(f1 - best.f1) <= 1e-12 &&
        Math.abs(threshold - 0.5) < Math.abs(best.threshold - 0.5));
    if (better) best = { threshold, f1, accuracy, precision, recall };
  });
  if (best.f1 < 0) best.f1 = 0;
  return best;
}

/** توزيع الصفوف على طيّات مع الحفاظ على نسبة الفئات في كل طيّة. */
export function stratifiedFolds(y: number[], folds: number, seed: number = 42): number[][] {
  const k = Math.max(2, Math.min(folds, y.length));
  const buckets: number[][] = Array.from({ length: k }, () => []);
  let currentSeed = seed;
  const random = () => {
    currentSeed = (currentSeed * 1664525 + 1013904223) % 4294967296;
    return currentSeed / 4294967296;
  };

  [0, 1].forEach((label) => {
    const indices = y
      .map((value, index) => (value === label ? index : -1))
      .filter((index) => index >= 0);
    for (let i = indices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const temp = indices[i];
      indices[i] = indices[j];
      indices[j] = temp;
    }
    indices.forEach((index, position) => buckets[position % k].push(index));
  });

  return buckets;
}

export function stratifiedSplit(
  y: number[],
  trainRatio: number,
  seed: number = 42,
): { trainIndices: number[]; testIndices: number[] } {
  let currentSeed = seed;
  const random = () => {
    currentSeed = (currentSeed * 1103515245 + 12345) % 2147483648;
    return currentSeed / 2147483648;
  };
  const trainIndices: number[] = [];
  const testIndices: number[] = [];

  [0, 1].forEach((label) => {
    const indices = y
      .map((value, index) => (value === label ? index : -1))
      .filter((index) => index >= 0);
    for (let i = indices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const temp = indices[i];
      indices[i] = indices[j];
      indices[j] = temp;
    }
    const trainCount = Math.max(1, Math.min(indices.length - 1, Math.round(indices.length * trainRatio)));
    // `push(...arr)` يفكّك المصفوفة كوسائط، فينفجر المكدس حين تتجاوز الفئة
    // نحو مئة ألف صف (مجموعة 250 ألفًا). الحلقة آمنة على أي حجم.
    for (let k = 0; k < trainCount; k += 1) trainIndices.push(indices[k]);
    for (let k = trainCount; k < indices.length; k += 1) testIndices.push(indices[k]);
  });

  return {
    trainIndices: trainIndices.sort((a, b) => a - b),
    testIndices: testIndices.sort((a, b) => a - b),
  };
}

/** يعيد ترتيب مصفوفة الصفوف والأهداف حسب فهارس محددة. */
export function subsetByIndices<T>(values: T[], indices: number[]): T[] {
  return indices.map((index) => values[index]);
}

const LAMBDA_GRID = [0.0001, 0.001, 0.01, 0.1, 1, 10];

/**
 * يبحث تلقائيًا عن أفضل (تنظيم L2، موازنة فئات، عتبة) عبر تحقق تبادلي طبقي.
 * معيار الاختيار: أقل Log-Loss (جودة الاحتمالات)، ثم أعلى AUC عند التعادل.
 */
/** سقف صفوف التحقق التبادلي: 12 إعداد × 5 طيّات على مئات الآلاف تُجمّد الصفحة. */
export const MAX_CV_ROWS = 50000;

export function tuneLogistic(
  X: number[][],
  y: number[],
  options: { folds?: number; seed?: number; lambdas?: number[]; maxRows?: number } = {},
): LogisticTuningResult {
  const n = y.length;
  const positives = y.filter((value) => value === 1).length;
  const negatives = n - positives;
  if (positives < 2 || negatives < 2) {
    throw new Error('يحتاج الضبط التلقائي إلى فئتين في كل منهما صفّان على الأقل.');
  }

  // عينة منتظمة تغطي الملف كله: نفس الترتيب الحتمي، ونتيجة قريبة من الكامل
  // لكن بجزء من الزمن على المجموعات الكبيرة.
  const cvLimit = Math.max(30, Math.min(MAX_CV_ROWS, options.maxRows ?? MAX_CV_ROWS));
  const stride = n > cvLimit ? n / cvLimit : 1;
  const cvX: number[][] = [];
  const cvY: number[] = [];
  for (let i = 0; i < n; i += stride) {
    const index = Math.floor(i);
    cvX.push(X[index]);
    cvY.push(y[index]);
  }
  const cvPositives = cvY.filter((value) => value === 1).length;
  const cvNegatives = cvY.length - cvPositives;
  if (cvPositives < 2 || cvNegatives < 2) {
    // العينة ضيّقة جدًا (فئة نادرة): نكمل على كامل الصفوف.
    cvX.length = 0;
    cvY.length = 0;
    for (let i = 0; i < n; i += 1) { cvX.push(X[i]); cvY.push(y[i]); }
  }
  const nCv = cvY.length;
  const cvPos = cvY.filter((value) => value === 1).length;
  const cvNeg = nCv - cvPos;

  const requestedFolds = options.folds ?? 5;
  const folds = Math.max(2, Math.min(requestedFolds, cvPos, cvNeg));
  const foldAssignments = stratifiedFolds(cvY, folds, options.seed ?? 42);
  const lambdas = options.lambdas ?? LAMBDA_GRID;
  const candidates: LogisticCandidate[] = [];

  lambdas.forEach((lambda) => {
    [false, true].forEach((balanced) => {
      const oof = new Array<number>(nCv).fill(Number.NaN);
      let failed = false;

      for (let fold = 0; fold < folds && !failed; fold += 1) {
        const validation = foldAssignments[fold];
        const validationSet = new Set(validation);
        const trainIndex: number[] = [];
        for (let i = 0; i < nCv; i += 1) if (!validationSet.has(i)) trainIndex.push(i);
        const trainLabels = trainIndex.map((index) => cvY[index]);
        if (!trainLabels.includes(0) || !trainLabels.includes(1)) {
          failed = true;
          break;
        }
        try {
          const model = fitLogistic(
            trainIndex.map((index) => cvX[index]),
            trainLabels,
            { lambda, balanced },
          );
          validation.forEach((index) => {
            oof[index] = logisticProbability(cvX[index], model);
          });
        } catch {
          failed = true;
        }
      }

      if (failed || oof.some((value) => !Number.isFinite(value))) return;

      const evaluation = evaluateClassification(cvY, oof, 0.5);
      const threshold = bestThreshold(cvY, oof);
      const atThreshold = evaluateClassification(cvY, oof, threshold.threshold, false).metrics;
      candidates.push({
        lambda,
        balanced,
        logLoss: evaluation.metrics.logLoss,
        auc: evaluation.metrics.auc,
        accuracy: atThreshold.accuracy,
        f1: atThreshold.f1,
        threshold: threshold.threshold,
      });
    });
  });

  if (candidates.length === 0) {
    throw new Error('لم ينجح أي إعداد في التحقق التبادلي؛ تحقق من البيانات.');
  }

  const best = [...candidates].sort((a, b) => {
    if (Math.abs(a.logLoss - b.logLoss) > 1e-9) return a.logLoss - b.logLoss;
    return b.auc - a.auc;
  })[0];

  const sampleNoteAr = nCv < n ? ` على عينة ${nCv.toLocaleString('en-US')} صف من ${n.toLocaleString('en-US')}` : '';
  const sampleNoteEn = nCv < n ? ` on a ${nCv.toLocaleString('en-US')}-row sample of ${n.toLocaleString('en-US')}` : '';
  const reasonAr =
    `أقل Log-Loss (${best.logLoss.toFixed(4)}) عبر ${folds} طيّات${sampleNoteAr}، ` +
    `مع AUC ${best.auc.toFixed(3)} وعتبة ${best.threshold.toFixed(2)}` +
    (best.balanced ? ' وموازنة الفئات.' : ' دون موازنة الفئات.');
  const reasonEn =
    `Lowest CV log-loss (${best.logLoss.toFixed(4)}) across ${folds} folds${sampleNoteEn}, ` +
    `AUC ${best.auc.toFixed(3)}, threshold ${best.threshold.toFixed(2)}` +
    (best.balanced ? ' with class balancing.' : ' without class balancing.');

  return { candidates, best, folds, n, cvRows: nCv, reasonAr, reasonEn };
}

/** تفكيك القيم الخام إلى فئتين مع إبقاء فهارس الصفوف الصالحة. */
export interface BinaryTargetExtraction {
  ok: boolean;
  y?: number[];
  rows?: Record<string, unknown>[];
  indices?: number[];
  info?: BinaryTargetInfo;
  reasonAr?: string;
  reasonEn?: string;
  distinct?: string[];
}

export function extractBinaryTarget(
  rows: Record<string, unknown>[],
  column: string,
): BinaryTargetExtraction {
  const values: string[] = [];
  const keptRows: Record<string, unknown>[] = [];
  const keptIndices: number[] = [];

  rows.forEach((row, index) => {
    const raw = row[column];
    if (isBlank(raw)) return;
    values.push(String(raw).trim());
    keptRows.push(row);
    keptIndices.push(index);
  });

  const counts = new Map<string, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
  const distinct = [...counts.keys()];

  if (distinct.length !== 2) {
    return {
      ok: false,
      distinct,
      reasonAr:
        distinct.length < 2
          ? 'عمود الهدف يحوي فئة واحدة فقط؛ يلزم عمود ثنائي (0/1 أو نعم/لا).'
          : `عمود الهدف يحوي ${distinct.length} فئات؛ هذا النموذج للتصنيف الثنائي فقط.`,
      reasonEn:
        distinct.length < 2
          ? 'Target has a single class; a binary target is required.'
          : `Target has ${distinct.length} classes; this model supports binary classification only.`,
    };
  }

  const numeric01 = distinct.every((value) => value === '0' || value === '1');
  const ordered = [...distinct].sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.localeCompare(b, 'ar');
  });
  // الترتيب الأبجدي العربي يضع «صالح» قبل «غير صالح»، فيصير الحدث الموجب هو
  // «غير صالح» — عكس ما يتوقّعه القارئ. لذلك نُعطي لافتة النفي/FALSE الأولوية
  // لتكون هي الفئة السالبة، فيبقى الموجب هو الحالة المرغوبة/الحدث المقصود.
  const isNegativeLabel = (label: string): boolean =>
    /^(غير|لا\s|ليس|بدون|مرفوض|فاشل|سيئ|ضعيف|ناقص|not\b|non[-\s]?|no$|false|negative|fail|bad|invalid|unsafe|dead|closed|churn)/i
      .test(label.trim());
  const negated = ordered.filter(isNegativeLabel);
  const plain = ordered.filter((label) => !isNegativeLabel(label));
  const polarityAdjusted = !numeric01 && negated.length === 1 && plain.length === 1;

  const negativeLabel = numeric01 ? '0' : (polarityAdjusted ? negated[0] : ordered[0]);
  const positiveLabel = numeric01 ? '1' : (polarityAdjusted ? plain[0] : ordered[1]);
  const y = values.map((value) => (value === positiveLabel ? 1 : 0));
  const positives = y.filter((value) => value === 1).length;

  return {
    ok: true,
    y,
    rows: keptRows,
    indices: keptIndices,
    info: {
      labels: [negativeLabel, positiveLabel],
      negativeLabel,
      positiveLabel,
      positives,
      negatives: y.length - positives,
      numeric01,
    },
  };
}

/** نسب الأرجحية (e^w): كم تتغيّر أرجحية الفئة الموجبة عند زيادة ميزة بانحراف معياري واحد. */
export function oddsRatios(coefficients: number[]): number[] {
  return coefficients.map((value) => Math.exp(value));
}

export interface ClassificationEvaluation {
  actual: number[];
  probabilities: number[];
  metrics: ClassificationMetrics;
  confusion: ConfusionMatrix;
  roc: RocPoint[];
}

export interface ForecastPeriod {
  label: string;
  order: number;
  count: number;
  meanFeatures: number[];
  meanProbability: number;
  observedRate: number;
}

export interface LogisticOutcome {
  labels: [string, string];
  negativeLabel: string;
  positiveLabel: string;
  encoder: FeatureEncoder;
  fit: FittedLogistic;
  /** التنظيم والموازنة المستخدمان فعليًا (تلقائيًا أو يدويًا) */
  lambda: number;
  balanced: boolean;
  threshold: number;
  autoThreshold: boolean;
  train: ClassificationEvaluation;
  test?: ClassificationEvaluation;
  tuning: LogisticTuningResult | null;
  warnings: string[];
  counts: { rows: number; positives: number; negatives: number };
  split: { enabled: boolean; ratio: number; trainCount: number; testCount: number };
  droppedRows: number;
  /** فترات زمنية مجمّعة لبناء التوقع المستقبلي، أو مجموعات ترتيب الصفوف عند غياب عمود وقت */
  series: ForecastPeriod[];
  timeColumn: string | null;
}

/**
 * يجمّع الصفوف في فترات (عمود وقت إن وُجد، وإلا مجموعات ترتيب متساوية)
 * ليُبنى عليها التوقع المستقبلي: متوسط الميزات ومتوسط الاحتمال ومعدل الحدوث.
 */
export function buildForecastPeriods(
  rows: Record<string, unknown>[],
  X: number[][],
  probabilities: number[],
  actual: number[],
  timeColumn: string | null,
  maxPeriods: number = 60,
): ForecastPeriod[] {
  const n = rows.length;
  if (n === 0) return [];

  const parseOrder = (raw: string, fallback: number): number => {
    const numeric = Number(String(raw).replace(/,/g, ''));
    if (Number.isFinite(numeric)) return numeric;
    const timestamp = Date.parse(String(raw));
    return Number.isFinite(timestamp) ? timestamp : fallback;
  };

  let keyOf: (index: number) => string;
  let orderOf: (index: number) => number;

  if (timeColumn) {
    const keys = rows.map((row) => String(row[timeColumn] ?? '').trim());
    const valid = keys.filter(Boolean).length;
    if (valid >= Math.ceil(n * 0.8)) {
      keyOf = (index) => keys[index] || '—';
      orderOf = (index) => parseOrder(keys[index], index);
    } else {
      const buckets = Math.max(2, Math.min(20, Math.ceil(n / 6)));
      keyOf = (index) => String(Math.min(buckets, Math.floor((index * buckets) / n) + 1));
      orderOf = (index) => Number(keyOf(index));
    }
  } else {
    const buckets = Math.max(2, Math.min(20, Math.ceil(n / 6)));
    keyOf = (index) => String(Math.min(buckets, Math.floor((index * buckets) / n) + 1));
    orderOf = (index) => Number(keyOf(index));
  }

  const width = X[0]?.length ?? 0;
  const groups = new Map<string, {
    label: string;
    order: number;
    count: number;
    sums: number[];
    probabilitySum: number;
    actualSum: number;
  }>();

  for (let index = 0; index < n; index += 1) {
    const label = keyOf(index);
    let group = groups.get(label);
    if (!group) {
      group = {
        label,
        order: orderOf(index),
        count: 0,
        sums: new Array(width).fill(0),
        probabilitySum: 0,
        actualSum: 0,
      };
      groups.set(label, group);
    }
    group.count += 1;
    group.probabilitySum += probabilities[index];
    group.actualSum += actual[index];
    for (let j = 0; j < width; j += 1) group.sums[j] += X[index][j];
  }

  const ordered = [...groups.values()].sort((a, b) => a.order - b.order);
  const kept = ordered.length > maxPeriods ? ordered.slice(ordered.length - maxPeriods) : ordered;

  return kept.map((group) => ({
    label: group.label,
    order: group.order,
    count: group.count,
    meanFeatures: group.sums.map((sum) => sum / group.count),
    meanProbability: group.probabilitySum / group.count,
    observedRate: group.actualSum / group.count,
  }));
}

export interface LogisticBuildResult {
  ok: boolean;
  outcome?: LogisticOutcome;
  reasonAr?: string;
  reasonEn?: string;
}

export interface BuildLogisticOptions {
  rows: Record<string, unknown>[];
  targetColumn: string;
  featureColumns: string[];
  autoTune: boolean;
  lambda: number;
  balanced: boolean;
  autoThreshold: boolean;
  threshold: number;
  splitEnabled: boolean;
  trainRatio: number;
  seed?: number;
  folds?: number;
  language?: 'ar' | 'en';
  timeColumn?: string | null;
}

const evaluate = (actual: number[], probabilities: number[], threshold: number): ClassificationEvaluation => {
  const result = evaluateClassification(actual, probabilities, threshold);
  return {
    actual,
    probabilities,
    metrics: result.metrics,
    confusion: result.confusion,
    roc: result.roc,
  };
};

/**
 * يبني نتيجة تدريب كاملة: ترميز، تقسيم طبقي، ضبط تلقائي، ثم ملاءمة نهائية.
 * تُستخدم من الواجهة مباشرة، وتبقى قابلة للاختبار وحدها.
 */
export function buildLogisticOutcome(
  options: BuildLogisticOptions,
): LogisticBuildResult {
  const language = options.language ?? 'ar';
  const features = options.featureColumns.filter((column) => column !== options.targetColumn);
  if (features.length === 0) {
    return {
      ok: false,
      reasonAr: 'اختر ميزة واحدة على الأقل غير عمود الهدف.',
      reasonEn: 'Select at least one feature that is not the target column.',
    };
  }

  const target = extractBinaryTarget(options.rows, options.targetColumn);
  if (!target.ok || !target.info) {
    return {
      ok: false,
      reasonAr: target.reasonAr ?? 'تعذّر تحويل عمود الهدف إلى فئتين.',
      reasonEn: target.reasonEn ?? 'Could not convert the target column to two classes.',
    };
  }

  const y = target.y as number[];
  const keptRows = target.rows as Record<string, unknown>[];
  const info = target.info;
  const total = y.length;
  if (total < 30) {
    return {
      ok: false,
      reasonAr: `عدد الصفوف الصالحة ${total} فقط؛ يلزم 30 صفًا على الأقل لتدريب موثوق.`,
      reasonEn: `Only ${total} valid rows; at least 30 are required.`,
    };
  }
  if (Math.min(info.positives, info.negatives) < 3) {
    return {
      ok: false,
      reasonAr: 'إحدى الفئتين فيها أقل من 3 صفوف؛ اجمع بيانات أكثر قبل التدريب.',
      reasonEn: 'One class has fewer than 3 rows; collect more data before training.',
    };
  }

  const encoder = buildFeatureEncoder(keptRows, features);
  if (encoder.features.length === 0) {
    return {
      ok: false,
      reasonAr: 'لم تُنتج الميزات المختارة أي عمود صالح للتدريب.',
      reasonEn: 'The selected features produced no usable columns.',
    };
  }
  const X = encodeFeatureRows(keptRows, encoder);

  let trainX = X;
  let trainY = y;
  let testX: number[][] | null = null;
  let testY: number[] | null = null;
  let splitInfo = { enabled: false, ratio: 100, trainCount: total, testCount: 0 };

  if (options.splitEnabled) {
    const split = stratifiedSplit(y, options.trainRatio, options.seed ?? 42);
    trainX = subsetByIndices(X, split.trainIndices);
    trainY = subsetByIndices(y, split.trainIndices);
    testX = subsetByIndices(X, split.testIndices);
    testY = subsetByIndices(y, split.testIndices);

    if (new Set(testY).size < 2) {
      return {
        ok: false,
        reasonAr: 'عينة الاختبار وقعت في فئة واحدة؛ عطّل التقسيم أو ارفع عدد الصفوف.',
        reasonEn: 'The test split fell into a single class; disable the split or add more rows.',
      };
    }
    splitInfo = {
      enabled: true,
      ratio: Math.round(options.trainRatio * 100),
      trainCount: trainY.length,
      testCount: testY.length,
    };
  }

  let tuning: LogisticTuningResult | null = null;
  let lambda = Math.max(0, options.lambda);
  let balanced = options.balanced;

  if (new Set(trainY).size < 2) {
    return {
      ok: false,
      reasonAr: 'عينة التدريب وقعت في فئة واحدة؛ عطّل التقسيم أو أضف صفوفًا.',
      reasonEn: 'The training split fell into a single class; disable the split or add rows.',
    };
  }

  // فشل الضبط التلقائي (فئة نادرة، طيّة بفئة واحدة، انفصال تام…) كان يُسقط
  // التدريب كله. الآن نكمل بالتنظيم اليدوي ونشرح سبب التعطيل في التحذيرات.
  let tuningWarning: string | null = null;
  if (options.autoTune) {
    try {
      tuning = tuneLogistic(trainX, trainY, { folds: options.folds, seed: options.seed });
      lambda = tuning.best.lambda;
      balanced = tuning.best.balanced;
    } catch (err: any) {
      tuning = null;
      tuningWarning = language === 'ar'
        ? `تعذّر الضبط التلقائي (${err?.message || 'سبب غير معروف'}); دُرِّب النموذج بالتنظيم اليدوي λ=${lambda.toFixed(4)}${balanced ? ' مع موازنة الفئات' : ''}.`
        : `Automatic tuning failed (${err?.message || 'unknown reason'}); trained with manual λ=${lambda.toFixed(4)}${balanced ? ' and class weighting' : ''}.`;
    }
  }

  let fit: FittedLogistic;
  try {
    fit = fitLogistic(trainX, trainY, { lambda, balanced });
  } catch (err: any) {
    return {
      ok: false,
      reasonAr: `تعذّر تقدير الأوزان: ${err?.message || 'خطأ في الملاءمة'} — جرّب تنظيمًا أعلى أو ميزات أقل.`,
      reasonEn: `Could not fit weights: ${err?.message || 'fitting error'} — try stronger regularization or fewer features.`,
    };
  }

  const trainProbabilities = predictProbabilities(trainX, fit);
  const threshold = options.autoThreshold && tuning
    ? tuning.best.threshold
    : Math.min(0.99, Math.max(0.01, options.threshold));

  const train = evaluate(trainY, trainProbabilities, threshold);
  const test = testX && testY
    ? evaluate(testY, predictProbabilities(testX, fit), threshold)
    : undefined;

  const warnings = describeFitWarnings(fit, info, encoder, language);
  if (tuningWarning) warnings.unshift(tuningWarning);

  const series = buildForecastPeriods(
    keptRows,
    X,
    predictProbabilities(X, fit),
    y,
    options.timeColumn ?? null,
  );

  return {
    ok: true,
    outcome: {
      series,
      timeColumn: options.timeColumn ?? null,
      labels: info.labels,
      negativeLabel: info.negativeLabel,
      positiveLabel: info.positiveLabel,
      encoder,
      fit,
      lambda,
      balanced,
      threshold,
      autoThreshold: options.autoThreshold && !!tuning,
      train,
      test,
      tuning,
      warnings,
      counts: { rows: total, positives: info.positives, negatives: info.negatives },
      split: splitInfo,
      droppedRows: options.rows.length - keptRows.length,
    },
  };
}

export function describeFitWarnings(
  fit: FittedLogistic,
  info: BinaryTargetInfo,
  encoder: FeatureEncoder,
  language: 'ar' | 'en',
): string[] {
  const warnings: string[] = [];
  const total = info.positives + info.negatives;
  const minority = Math.min(info.positives, info.negatives);
  if (total > 0 && minority / total < 0.15) {
    warnings.push(
      language === 'ar'
        ? `الفئة الأقل لا تمثّل سوى ${(100 * minority / total).toFixed(1)}% من الصفوف؛ راقب Recall لا Accuracy، والضبط التلقائي يختبر موازنة الفئات.`
        : `Minority class is only ${(100 * minority / total).toFixed(1)}% of rows; watch recall rather than accuracy.`,
    );
  }
  if (fit.separationSuspected) {
    warnings.push(
      language === 'ar'
        ? 'أوزان كبيرة جدًا: قد توجد ميزة تفصل الفئتين تمامًا. راجع الميزات أو ارفع التنظيم.'
        : 'Very large weights: a feature may separate classes perfectly. Review features or raise regularization.',
    );
  }
  if (!fit.converged && fit.iterations >= 50) {
    warnings.push(
      language === 'ar'
        ? 'لم يتقارب الحل تمامًا؛ جرّب رفع التنظيم أو إزالة ميزات متلازمة.'
        : 'The solver did not fully converge; try more regularization or remove collinear features.',
    );
  }
  const missing = Object.values(encoder.imputed).reduce((sum, value) => sum + value, 0);
  if (missing > 0) {
    warnings.push(
      language === 'ar'
        ? `عُوّضت ${missing} قيمة ناقصة تلقائيًا (وسيط للأرقام، والمستوى المرجعي للفئات).`
        : `${missing} missing cells were imputed automatically.`,
    );
  }
  return warnings;
}
