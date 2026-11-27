/**
 * التخطيط متعدد الفترات: القرار ليس «كم ننتج؟» بل «كم ننتج هذا الشهر ونخزّن
 * للشهر القادم؟». هذا ليس تحسينًا لكل فترة على حدة — القرارات مترابطة عبر
 * المخزون، ولذلك يُبنى نموذج MIP واحد برصيد مخزون بين الفترات.
 *
 * النموذج:
 *   produce_p + inventory_{p-1} - inventory_p = demand_p
 *   produce_p ≤ capacity_p (إن وُجد عمود سعة)
 *   الهدف: أدنى تكلفة إنتاج + تكلفة تخزين
 * وتكلفة التخزين = نسبة معلنة × تكلفة الوحدة في الفترة، لا رقم مخترع مطلق.
 */

import type { DecisionModel, DecisionRequirement, DecisionVariable, RequirementTerm } from './model';

export interface PeriodRow {
  period: string;
  demand: number;
  capacity: number | null;
  unitCost: number;
  holdingCost: number;
}

export interface MultiPeriodPlan {
  model: DecisionModel;
  periods: PeriodRow[];
  totalDemand: number;
  assumptions: string[];
  warnings: string[];
}

export interface MultiPeriodInput {
  rows: Array<Record<string, unknown>>;
  periodColumn: string;
  demandColumn: string;
  costColumn?: string;
  capacityColumn?: string;
  /** نسبة تكلفة التخزين من تكلفة الوحدة (افتراض معلن، 2% شهريًّا افتراضيًّا). */
  holdingRate?: number;
  integer?: boolean;
  name?: string;
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
};
const text = (value: unknown): string => String(value ?? '').trim();
const round = (value: number, digits = 4): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const keyOf = (value: string): string =>
  value
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .slice(0, 40) || 'p';

/** ترتيب الفترات: بالتاريخ إن أمكن، وإلا نصًّا — الترتيب جزء من معنى السلسلة. */
function periodOrder(values: string[]): string[] {
  const unique = [...new Set(values)];
  const timestamps = unique.map((value) => Date.parse(value));
  if (timestamps.every((value) => Number.isFinite(value))) {
    return unique.slice().sort((a, b) => Date.parse(a) - Date.parse(b));
  }
  return unique.slice().sort();
}

export function buildMultiPeriodPlan(input: MultiPeriodInput): MultiPeriodPlan {
  const assumptions: string[] = [];
  const warnings: string[] = [];
  const holdingRate = Number.isFinite(input.holdingRate) ? Math.max(0, Number(input.holdingRate)) : 0.02;
  assumptions.push(`تكلفة تخزين الوحدة = ${(holdingRate * 100).toFixed(2)}% من تكلفة إنتاج وحدتها في الفترة نفسها (نسبة معلنة، عدّلها).`);
  assumptions.push('مخزون بداية الفترة الأولى صفر، ولا تخزين سالب (لا طلب مؤجّل) — إن كان لديك مخزون افتتاحي أضفه كمتغيّر ثابت.');

  const rows = Array.isArray(input.rows) ? input.rows : [];
  // قواعد التجميع جزء من معنى الأرقام: بلا إعلانها يصير «الطلب» و«السعة» تخمينًا.
  assumptions.push(`الطلب في كل فترة = مجموع «${input.demandColumn}» في صفوفها (${rows.length.toLocaleString('en-US')} صفًا قبل التجميع).`);
  if (input.capacityColumn) {
    assumptions.push(`السعة في كل فترة = أكبر قيمة في «${input.capacityColumn}» بين صفوفها، لا مجموعها — وهي سعة للفترة كلها لا لكل صف.`);
  }
  if (input.costColumn) {
    assumptions.push(`تكلفة الوحدة = متوسط «${input.costColumn}» على صفوف الفترة (غير موزون بالكمية) — إن كان العمود تكلفة كلية للصف فليست تكلفة وحدة.`);
  }
  const buckets = new Map<string, { demand: number; costs: number[]; capacities: number[] }>();
  for (const row of rows) {
    const period = text(row[input.periodColumn]);
    const demand = num(row[input.demandColumn]);
    if (!period || !Number.isFinite(demand) || demand < 0) continue;
    if (!buckets.has(period)) buckets.set(period, { demand: 0, costs: [], capacities: [] });
    const bucket = buckets.get(period)!;
    bucket.demand += demand;
    if (input.costColumn) {
      const cost = num(row[input.costColumn]);
      if (Number.isFinite(cost) && cost >= 0) bucket.costs.push(cost);
    }
    if (input.capacityColumn) {
      const capacity = num(row[input.capacityColumn]);
      if (Number.isFinite(capacity) && capacity >= 0) bucket.capacities.push(capacity);
    }
  }

  if (!buckets.size) {
    throw new Error(`لا فترات صالحة: تحقّق من «${input.periodColumn}» و«${input.demandColumn}» (طلب رقمي غير سالب).`);
  }

  const ordered = periodOrder([...buckets.keys()]);
  const average = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  const overallCost = average(ordered.flatMap((period) => buckets.get(period)!.costs));
  if (!Number.isFinite(overallCost) || overallCost === 0) {
    warnings.push('لا عمود تكلفة صالح: استُخدمت تكلفة 1 لكل وحدة، فالحلّ يصغّر الكمية والتخزين لا المال.');
  }

  const periods: PeriodRow[] = ordered.map((period) => {
    const bucket = buckets.get(period)!;
    const unitCost = bucket.costs.length ? average(bucket.costs) : Number.isFinite(overallCost) && overallCost > 0 ? overallCost : 1;
    const capacity = bucket.capacities.length ? Math.max(...bucket.capacities) : null;
    return {
      period,
      demand: round(bucket.demand, 4),
      capacity: capacity === null ? null : round(capacity, 4),
      unitCost: round(unitCost, 4),
      holdingCost: round(unitCost * holdingRate, 4),
    };
  });

  // تشخيص التعارض قبل أن يصل للمحلّل: طلب أكبر من السعة لا حلّ له بهذه القيود.
  const demandTotal = periods.reduce((sum, period) => sum + period.demand, 0);
  if (periods.every((period) => period.capacity !== null)) {
    const capacityTotal = periods.reduce((sum, period) => sum + (period.capacity as number), 0);
    if (capacityTotal < demandTotal) {
      warnings.push(
        `مجموع السعة (${capacityTotal.toLocaleString('en-US')}) أقل من إجمالي الطلب (${demandTotal.toLocaleString('en-US')}) — لا خطة تغطّي الطلب كله بهذه القيود. ارفع السعة أو اسمح بتأجيل الطلب، وتأكّد أن عمود السعة بنفس وحدة عمود الطلب.`
      );
    }
  }

  const variables: DecisionVariable[] = [];
  const objectiveTerms: RequirementTerm[] = [];
  const requirements: DecisionRequirement[] = [];
  const produceKey = (index: number) => `prod-${index}`;
  const inventoryKey = (index: number) => `inv-${index}`;

  periods.forEach((period, index) => {
    const pKey = produceKey(index);
    const iKey = inventoryKey(index);
    const label = period.period;
    variables.push({
      key: pKey,
      label: `إنتاج ${label}`,
      unit: 'وحدة',
      integer: input.integer === true,
      lower: 0,
      upper: period.capacity === null ? Number.POSITIVE_INFINITY : period.capacity,
    });
    variables.push({
      key: iKey,
      label: `مخزون نهاية ${label}`,
      unit: 'وحدة',
      integer: input.integer === true,
      lower: 0,
      upper: Number.POSITIVE_INFINITY,
    });
    objectiveTerms.push({ variable: pKey, coefficient: period.unitCost });
    objectiveTerms.push({ variable: iKey, coefficient: period.holdingCost });

    const terms: RequirementTerm[] = [
      { variable: pKey, coefficient: 1 },
      { variable: iKey, coefficient: -1 },
    ];
    if (index > 0) terms.push({ variable: inventoryKey(index - 1), coefficient: 1 });
    requirements.push({
      id: `balance-${keyOf(label)}-${index}`,
      label: `رصيد ${label}`,
      op: '=',
      rhs: period.demand,
      unit: 'وحدة',
      priority: 'hard',
      terms,
      source: `column:${input.periodColumn}/${input.demandColumn}`,
    });

    if (period.capacity !== null) {
      requirements.push({
        id: `capacity-${keyOf(label)}-${index}`,
        label: `سعة إنتاج ${label}`,
        op: '<=',
        rhs: period.capacity,
        unit: 'وحدة',
        priority: 'hard',
        terms: [{ variable: pKey, coefficient: 1 }],
        source: `column:${input.capacityColumn}`,
      });
    }
  });

  if (periods.some((period) => period.capacity === null)) {
    assumptions.push('بعض الفترات بلا عمود سعة: الإنتاج فيها غير مقيّد إلا بالطلب والمخزون.');
  }
  const totalDemand = round(periods.reduce((sum, period) => sum + period.demand, 0), 4);

  const model: DecisionModel = {
    name: input.name || `خطة متعددة الفترات — ${periods.length} فترة`,
    direction: 'min',
    objectiveLabel: 'أدنى تكلفة إنتاج وتخزين',
    objectiveTerms,
    variables,
    requirements,
    notes: assumptions,
  };

  return { model, periods, totalDemand, assumptions, warnings };
}
