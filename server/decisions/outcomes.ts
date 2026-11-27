/**
 * الحلقة المغلقة: القرار لا ينتهي عند الحلّ.
 *
 * نُسجّل ما خطّط له النموذج وما حدث فعلًا، ونقيس الفرق بالنسبة لا بالشعور.
 * هذا هو الفرق بين «لوحة قرار» و«نظام قرار»: الأول يعرض خطة، والثاني يعرف
 * أن خطته أخطأت بمقدار 8% ويقول أي معامل يحتاج تصحيحًا.
 *
 * كل المقاييس هنا محسوبة من الصفوف المدخلة؛ لا عتبة تُخفى: 5% انحراف مقبول
 * و15% انحراف يحتاج تصحيحًا، وهي عتبات عمل معلنة قابلة للتعديل.
 */

import type { DecisionModel } from './model';

export interface OutcomeLine {
  key: string;
  label: string;
  planned: number;
  actual: number;
  delta: number;
  /** نسبة الانحراف من المخطّط (سالبة = أقل من الخطة). */
  pct: number | null;
}

export interface OutcomeReport {
  lines: OutcomeLine[];
  matched: number;
  missingActual: string[];
  totalPlanned: number;
  totalActual: number;
  totalDeltaPct: number | null;
  /** متوسط الخطأ المطلق كنسبة من المخطّط (MAPE على البنود الموجبة). */
  mape: number | null;
  /** الانحراف الموجّه: موجب = تجاوزنا الخطة عامةً. */
  biasPct: number | null;
  verdict: 'on_plan' | 'drift' | 'off_plan' | 'insufficient';
  tolerance: { onPlan: number; offPlan: number };
  notes: string[];
}

export interface OutcomeInput {
  planned: Array<{ key: string; label: string; value: number }>;
  actual: Array<{ key: string; label: string; value: number }>;
  /** عتبات نسبية معلنة بدل أرقام مخفية. */
  onPlanPct?: number;
  offPlanPct?: number;
}

const round = (value: number, digits = 4): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function compareOutcome(input: OutcomeInput): OutcomeReport {
  const onPlan = Number.isFinite(input.onPlanPct) ? Math.abs(Number(input.onPlanPct)) : 5;
  const offPlan = Number.isFinite(input.offPlanPct) ? Math.abs(Number(input.offPlanPct)) : 15;
  const actualByKey = new Map<string, number>();
  for (const line of input.actual) {
    const value = Number(line.value);
    if (Number.isFinite(value)) actualByKey.set(line.key, value);
  }

  const lines: OutcomeLine[] = [];
  const missingActual: string[] = [];
  for (const line of input.planned) {
    const planned = Number(line.value);
    if (!Number.isFinite(planned)) continue;
    const actual = actualByKey.get(line.key);
    if (actual === undefined) {
      missingActual.push(line.label);
      continue;
    }
    const delta = actual - planned;
    lines.push({
      key: line.key,
      label: line.label,
      planned: round(planned),
      actual: round(actual),
      delta: round(delta),
      pct: Math.abs(planned) > 1e-9 ? round((delta / Math.abs(planned)) * 100, 2) : null,
    });
  }

  const totalPlanned = round(lines.reduce((sum, line) => sum + line.planned, 0));
  const totalActual = round(lines.reduce((sum, line) => sum + line.actual, 0));
  const totalDeltaPct = Math.abs(totalPlanned) > 1e-9 ? round(((totalActual - totalPlanned) / Math.abs(totalPlanned)) * 100, 2) : null;

  const pctLines = lines.filter((line) => line.pct !== null) as Array<OutcomeLine & { pct: number }>;
  const mape = pctLines.length ? round(pctLines.reduce((sum, line) => sum + Math.abs(line.pct), 0) / pctLines.length, 2) : null;
  const biasPct = lines.length ? round((lines.reduce((sum, line) => sum + line.delta, 0) / Math.max(1e-9, Math.abs(totalPlanned))) * 100, 2) : null;

  const notes: string[] = [
    'المقارنة تجري على البنود المشتركة فقط؛ البند الذي لم يُسجَّل له فعلي لا يُحتسب صفرًا.',
    `العتبات المعلنة: ضمن ±${onPlan}% «على الخطة»، وحتى ±${offPlan}% «انحراف»، وما فوقها «خارج الخطة».`,
  ];

  let verdict: OutcomeReport['verdict'];
  if (lines.length < 2) verdict = 'insufficient';
  else if (mape !== null && mape <= onPlan) verdict = 'on_plan';
  else if (mape !== null && mape <= offPlan) verdict = 'drift';
  else verdict = 'off_plan';

  if (missingActual.length) {
    notes.push(`${missingActual.length} بندًا مخططًا بلا قيمة فعلية: ${missingActual.slice(0, 5).join('، ')}${missingActual.length > 5 ? '…' : ''}.`);
  }
  if (verdict === 'off_plan') {
    notes.push('الانحراف يتجاوز الحد: راجع المعاملات قبل إعادة الحلّ — لا تُكرّر الخطة نفسها وتتوقع نتيجة مختلفة.');
  }
  if (biasPct !== null && Math.abs(biasPct) > onPlan && lines.length >= 2) {
    notes.push(
      biasPct > 0
        ? 'الانحراف موجّه: النتائج الفعلية أعلى من الخطة عمومًا — المعاملات المقدّرة أقل من الواقع.'
        : 'الانحراف موجّه: النتائج الفعلية أقل من الخطة عمومًا — المعاملات المقدّرة أعلى من الواقع.'
    );
  }

  return {
    lines: lines.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)),
    matched: lines.length,
    missingActual,
    totalPlanned,
    totalActual,
    totalDeltaPct,
    mape,
    biasPct,
    verdict,
    tolerance: { onPlan, offPlan },
    notes,
  };
}

/**
 * ما الذي يجب معايرته؟ يأخذ أكبر انحرافات الحلقة المغلقة ويعيد لكل بند
 * نسبة التصحيح المقترحة على معامله (مضروبة في اتجاه الحلّ).
 */
export interface OutcomeAdjustment {
  key: string;
  label: string;
  ratio: number;
  direction: string;
}

export function calibrationFromOutcome(report: OutcomeReport): OutcomeAdjustment[] {
  return report.lines
    .filter((line) => line.pct !== null && Math.abs(line.pct) > report.tolerance.onPlan && Math.abs(line.planned) > 1e-9)
    .slice(0, 10)
    .map((line) => {
      const ratio = round(line.actual / line.planned, 4);
      return {
        key: line.key,
        label: line.label,
        ratio,
        direction:
          ratio > 1
            ? `ارفع المعامل بنسبة ${round((ratio - 1) * 100, 2)}%`
            : `اخفض المعامل بنسبة ${round((1 - ratio) * 100, 2)}%`,
      };
    });
}

export interface AppliedCorrection {
  key: string;
  label: string;
  /** معامل الهدف قبل التصحيح. */
  before: number;
  after: number;
  ratio: number;
  direction: string;
}

export interface OutcomeApplication {
  model: DecisionModel;
  changes: AppliedCorrection[];
  /** تصحيحات مقترحة بلا معامل هدف مطابق — تُعلن لا تُسقط. */
  skipped: Array<{ key: string; reason: string }>;
  source: {
    method: 'actual-vs-planned';
    verdict: OutcomeReport['verdict'];
    mape: number | null;
    biasPct: number | null;
    tolerance: { onPlan: number; offPlan: number };
    matched: number;
    appliedAt: string;
    statement: string;
  };
  notes: string[];
}

/**
 * إعادة تصحيح الفعلي إلى النموذج نفسه.
 *
 * المقترح السابق كان يبقى في الواجهة: يقول «ارفع المعامل 12%» ولا يرفعه.
 * هنا يُضرب معامل الهدف في (الفعلي/المخطط) لكل بند تجاوز العتبة، ويُعاد
 * قبل/بعد مع مصدر التصحيح. قيود السعة والطلب لا تُمسّ — التصحيح في دالة
 * الهدف فقط، ولا يُخترع معامل لمتغيّر غير موجود فيها.
 */
export function applyOutcomeAdjustments(
  model: DecisionModel,
  adjustments: OutcomeAdjustment[],
  report: OutcomeReport,
  appliedAt = new Date().toISOString()
): OutcomeApplication {
  const byKey = new Map(adjustments.map((adjustment) => [adjustment.key, adjustment]));
  const labelByKey = new Map(report.lines.map((line) => [line.key, line.label]));
  const changes: AppliedCorrection[] = [];
  const applied = new Set<string>();

  const objectiveTerms = model.objectiveTerms.map((term) => {
    const adjustment = byKey.get(term.variable);
    if (!adjustment) return term;
    applied.add(term.variable);
    const after = round(term.coefficient * adjustment.ratio, 6);
    changes.push({
      key: term.variable,
      label: labelByKey.get(term.variable) || term.variable,
      before: round(term.coefficient, 6),
      after,
      ratio: adjustment.ratio,
      direction: adjustment.direction,
    });
    return { variable: term.variable, coefficient: after };
  });

  const skipped = adjustments
    .filter((adjustment) => !applied.has(adjustment.key))
    .map((adjustment) => ({
      key: adjustment.key,
      reason: 'لا معامل لهذا المتغيّر في دالة الهدف — التصحيح المقترح لم يُطبَّق.',
    }));

  const statement = `معاملات الهدف مصحّحة من الحلقة المغلقة بمقارنة القيم الفعلية بالمخطّطة (${report.matched} بندًا، MAPE ${report.mape ?? '—'}%) في ${appliedAt}.`;
  const notes = [
    ...(adjustments.length ? [] : [`لا تصحيح: كل بند داخل عتبة ±${report.tolerance.onPlan}%، فلم يُمسّ أي معامل.`]),
    ...(skipped.length ? [`${skipped.length} تصحيحًا مقترحًا بلا معامل هدف مطابق — لم يُطبَّق.`] : []),
    ...(changes.some((change) => change.after === 0)
      ? ['معامل صار صفرًا: البند لا يؤثر في الهدف بعد التصحيح — راجع القيمة الفعلية المسجّلة.']
      : []),
    'التصحيح على معاملات الهدف فقط: قيود السعة والطلب والحدود كما هي.',
  ];

  return {
    model: { ...model, objectiveTerms, notes: [...(model.notes || []), statement, ...notes].slice(0, 20) },
    changes,
    skipped,
    source: {
      method: 'actual-vs-planned',
      verdict: report.verdict,
      mape: report.mape,
      biasPct: report.biasPct,
      tolerance: report.tolerance,
      matched: report.matched,
      appliedAt,
      statement,
    },
    notes,
  };
}
