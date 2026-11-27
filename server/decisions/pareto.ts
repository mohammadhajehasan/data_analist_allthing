/**
 * حدود باريتو: لا «قرار واحد أمثل» حين يوجد هدفان.
 *
 * الطريقة (ε-constraint) لا وزن مرجّح مخترع: نحلّ الهدف الثاني وحده لنعرف مداه
 * الممكن، ثم نفرض عليه عتبات متدرّجة ونحلّ الهدف الأول عند كل عتبة. الناتج
 * نقاط حقيقية من المحلّل — كل نقطة خطة كاملة، لا تقدير خطّي.
 *
 * والفرق عن جمع الهدفين بأوزان: الوزن يخفي المقايضة، أما الحدّ فيُظهرها:
 * «كم أربح إذا قبلت خسارة وحدة من الهدف الثاني؟» برقم من الحلّ نفسه.
 */

import { compileModel, type DecisionModel, type RequirementTerm } from './model';
import { solveCompiled, type DecisionStatus, type SolveOptions } from './solver';

export interface ParetoPoint {
  primary: number;
  secondary: number;
  /** نقطة على الحدّ غير المهيمَن. */
  onFrontier: boolean;
}

export interface ParetoReport {
  primaryLabel: string;
  secondaryLabel: string;
  primaryDirection: 'max' | 'min';
  secondaryDirection: 'max' | 'min';
  points: ParetoPoint[];
  frontier: ParetoPoint[];
  knee: ParetoPoint | null;
  /** وحدات الهدف الثاني المكتسبة مقابل وحدة واحدة من الهدف الأول (بين الطرفين). */
  tradeoffPerUnit: number | null;
  endpoints: { primaryBest: ParetoPoint | null; secondaryBest: ParetoPoint | null };
  dominated: number;
  steps: number;
  status: DecisionStatus;
  notes: string[];
  ms: number;
}

export interface ParetoInput {
  model: DecisionModel;
  /** معاملات الهدف الثاني على نفس متغيّرات النموذج. */
  secondaryTerms: RequirementTerm[];
  secondaryLabel: string;
  secondaryDirection?: 'max' | 'min';
  /** عدد العتبات بين أدنى وأعلى قيمة ممكنة للهدف الثاني. */
  steps?: number;
  options?: SolveOptions;
}

const round = (value: number, digits = 4): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const feasible = (status: DecisionStatus) => status !== 'infeasible' && status !== 'error';

function valueOf(model: DecisionModel, colValue: number[] | null, terms: RequirementTerm[]): number {
  if (!colValue) return 0;
  const index = new Map<string, number>();
  model.variables.forEach((variable, i) => index.set(variable.key, i));
  let total = 0;
  for (const term of terms) {
    total += term.coefficient * Number(colValue[index.get(term.variable) ?? -1] || 0);
  }
  return total;
}

/** نقطة A تهيمن على B إذا لم تكن أسوأ في أي هدف وكانت أفضل في أحدهما. */
function dominates(a: ParetoPoint, b: ParetoPoint, primary: 'max' | 'min', secondary: 'max' | 'min'): boolean {
  const primaryBetter = primary === 'max' ? a.primary >= b.primary : a.primary <= b.primary;
  const secondaryBetter = secondary === 'max' ? a.secondary >= b.secondary : a.secondary <= b.secondary;
  const primaryStrict = primary === 'max' ? a.primary > b.primary : a.primary < b.primary;
  const secondaryStrict = secondary === 'max' ? a.secondary > b.secondary : a.secondary < b.secondary;
  return primaryBetter && secondaryBetter && (primaryStrict || secondaryStrict);
}

export async function paretoFrontier(input: ParetoInput): Promise<ParetoReport> {
  const started = Date.now();
  const steps = Math.max(3, Math.min(20, Math.floor(input.steps ?? 8)));
  const secondaryDirection = input.secondaryDirection === 'min' ? 'min' : 'max';
  const options: SolveOptions = { timeLimitSec: 6, mipGap: 1e-4, ...(input.options || {}) };
  const notes: string[] = [
    'كل نقطة على هذا الحدّ حلّ كامل من المحلّل، لا تقدير خطّي بين حلّين: المتطلبات كلها محقّقة في كل نقطة.',
    'الحدّ يفترض أن الهدف الثاني قابل للقياس على نفس القرار؛ إن كان تقديريًّا فالنتيجة خريطة مقايضة لا قرارًا نهائيًّا.',
  ];

  const secondaryTerms = input.secondaryTerms.filter((term) => term.coefficient !== 0);
  if (!secondaryTerms.length) {
    return {
      primaryLabel: input.model.objectiveLabel,
      secondaryLabel: input.secondaryLabel,
      primaryDirection: input.model.direction,
      secondaryDirection,
      points: [],
      frontier: [],
      knee: null,
      tradeoffPerUnit: null,
      endpoints: { primaryBest: null, secondaryBest: null },
      dominated: 0,
      steps,
      status: 'error',
      notes: [...notes, 'لا معاملات للهدف الثاني — لا يمكن حساب مقايضة بلا هدف ثانٍ.'],
      ms: Date.now() - started,
    };
  }

  const base: DecisionModel = { ...input.model, notes: [] };
  const withSecondary = (op: '<=' | '>=', rhs: number, id: string): DecisionModel => ({
    ...base,
    requirements: [
      ...base.requirements,
      {
        id,
        label: `${input.secondaryLabel} ${op === '>=' ? 'لا يقلّ عن' : 'لا يزيد عن'} ${round(rhs, 4)}`,
        op,
        rhs,
        priority: 'hard',
        terms: secondaryTerms,
        source: 'pareto',
      },
    ],
  });

  const solveSecondary = async (direction: 'max' | 'min') => {
    const objectiveModel: DecisionModel = {
      ...base,
      direction,
      objectiveLabel: `${direction === 'max' ? 'أقصى' : 'أدنى'} ${input.secondaryLabel}`,
      objectiveTerms: secondaryTerms,
    };
    const result = await solveCompiled(compileModel(objectiveModel), options);
    return { result, value: valueOf(base, result.colValue, secondaryTerms) };
  };

  const secondaryBestSolve = await solveSecondary(secondaryDirection);
  const secondaryWorstSolve = await solveSecondary(secondaryDirection === 'max' ? 'min' : 'max');
  if (!feasible(secondaryBestSolve.result.status) || !feasible(secondaryWorstSolve.result.status)) {
    return {
      primaryLabel: base.objectiveLabel,
      secondaryLabel: input.secondaryLabel,
      primaryDirection: base.direction,
      secondaryDirection,
      points: [],
      frontier: [],
      knee: null,
      tradeoffPerUnit: null,
      endpoints: { primaryBest: null, secondaryBest: null },
      dominated: 0,
      steps,
      status: secondaryBestSolve.result.status,
      notes: [
        ...notes,
        'تعذّر تحديد مدى الهدف الثاني: النموذج بلا حلّ ممكن عند تحسينه وحده، فلا مقايضة تُقاس قبل إصلاح المتطلبات.',
      ],
      ms: Date.now() - started,
    };
  }

  const best = secondaryBestSolve.value;
  const worst = secondaryWorstSolve.value;
  const span = best - worst;

  // عتبة واحدة على الأقل هي «بلا قيد» (أقصى قيمة)، لأن فرض ≥ أقصى قيمة قد
  // يزيل الحلّ بسبب تقريب عشري؛ نبدأ من 0.9995 من المدى بحسب الاتجاه.
  const thresholds: number[] = [];
  for (let k = 0; k < steps; k += 1) {
    const fraction = k / (steps - 1);
    thresholds.push(worst + (best - worst) * fraction);
  }

  const points: ParetoPoint[] = [];
  for (const [index, threshold] of thresholds.entries()) {
    const constrained =
      secondaryDirection === 'max'
        ? withSecondary('>=', threshold - Math.abs(span) * 1e-9 - 1e-9, `pareto-${index}`)
        : withSecondary('<=', threshold + Math.abs(span) * 1e-9 + 1e-9, `pareto-${index}`);
    const result = await solveCompiled(compileModel(constrained), options);
    if (!feasible(result.status) || result.objective === null) continue;
    const secondary = valueOf(base, result.colValue, secondaryTerms);
    points.push({
      primary: round(result.objective, 4),
      secondary: round(secondary, 4),
      onFrontier: false,
    });
  }

  const unique = new Map<string, ParetoPoint>();
  for (const point of points) unique.set(`${point.primary}|${point.secondary}`, point);
  const candidates = [...unique.values()];

  for (const point of candidates) {
    point.onFrontier = !candidates.some(
      (other) => other !== point && dominates(other, point, base.direction, secondaryDirection)
    );
  }

  const frontier = candidates
    .filter((point) => point.onFrontier)
    .sort((a, b) => a.secondary - b.secondary || a.primary - b.primary);

  const primaryBest = candidates.reduce<ParetoPoint | null>((bestPoint, point) => {
    if (!bestPoint) return point;
    return base.direction === 'max' ? (point.primary > bestPoint.primary ? point : bestPoint) : point.primary < bestPoint.primary ? point : bestPoint;
  }, null);
  const secondaryBest = candidates.reduce<ParetoPoint | null>((bestPoint, point) => {
    if (!bestPoint) return point;
    return secondaryDirection === 'max'
      ? point.secondary > bestPoint.secondary
        ? point
        : bestPoint
      : point.secondary < bestPoint.secondary
        ? point
        : bestPoint;
  }, null);

  let knee: ParetoPoint | null = null;
  if (frontier.length >= 3) {
    const primaryValues = frontier.map((p) => p.primary);
    const secondaryValues = frontier.map((p) => p.secondary);
    const pMin = Math.min(...primaryValues);
    const pMax = Math.max(...primaryValues);
    const sMin = Math.min(...secondaryValues);
    const sMax = Math.max(...secondaryValues);
    const pSpan = pMax - pMin || 1;
    const sSpan = sMax - sMin || 1;
    let bestDistance = -1;
    for (const point of frontier) {
      // إحداثيات طبيعية، والهدف الأول مقلوب الاتجاه إذا كان تصغيرًا حتى يكون
      // «أعلى = أفضل» في الرسم وفي حساب الرُكبة معًا.
      const x = (point.secondary - sMin) / sSpan;
      const y =
        base.direction === 'max' ? (point.primary - pMin) / pSpan : (pMax - point.primary) / pSpan;
      const distance = Math.abs(x + y - 1) / Math.SQRT2;
      if (distance > bestDistance) {
        bestDistance = distance;
        knee = point;
      }
    }
  }

  let tradeoffPerUnit: number | null = null;
  if (primaryBest && secondaryBest && primaryBest !== secondaryBest) {
    // «الخسارة» موجبة في الاتجاهين: عند التصغير هي فرق التكلفة، وعند التعظيم
    // فرق الربح. بدون هذا الاعتداد يظهر معدّل مقايضة سالب لهدف تكلفة.
    const primaryCost =
      base.direction === 'max'
        ? primaryBest.primary - secondaryBest.primary
        : secondaryBest.primary - primaryBest.primary;
    const secondaryGain =
      secondaryDirection === 'max'
        ? secondaryBest.secondary - primaryBest.secondary
        : primaryBest.secondary - secondaryBest.secondary;
    if (Math.abs(primaryCost) > 1e-9) tradeoffPerUnit = round(secondaryGain / primaryCost, 4);
  }

  if (frontier.length < 2) {
    notes.push('الحدّ بقي نقطة واحدة: الهدفان متوافقان تمامًا على هذه البيانات، أو عتبات الحلّ لم تُنتج خططًا مختلفة.');
  }
  if (candidates.length > frontier.length) {
    notes.push(`${candidates.length - frontier.length} نقطة حُلّت لكنها مهيمَن عليها — أُبقيت في الحساب وأُخرجت من الحدّ بصراحة.`);
  }

  return {
    primaryLabel: base.objectiveLabel,
    secondaryLabel: input.secondaryLabel,
    primaryDirection: base.direction,
    secondaryDirection,
    points: candidates.sort((a, b) => a.secondary - b.secondary),
    frontier,
    knee,
    tradeoffPerUnit,
    endpoints: { primaryBest, secondaryBest },
    dominated: candidates.length - frontier.length,
    steps,
    status: 'optimal',
    notes,
    ms: Date.now() - started,
  };
}
