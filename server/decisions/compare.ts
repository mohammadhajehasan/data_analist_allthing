/**
 * تقييم القرار: تحويل حلّ المحلّل إلى جدول متطلبات يقول أيّها يحكم القرار.
 *
 * لماذا هنا: الحلّ الخام أرقام متغيّرات و duals بترتيب تقني. ما يحتاجه المستخدم
 * هو: هل تحقّق كل متطلب؟ بأي فائض؟ وهل هو ملزِم؟ وبكم يساوي تخفيفه وحدة واحدة؟
 * هذا هو «الإثبات بالأرقام» الذي يجعل الجواب قرارًا لا رأيًا.
 */

import type { DecisionModel, DecisionRequirement } from './model';
import type { DecisionStatus, SolveResult } from './solver';

export interface RequirementOutcome {
  id: string;
  label: string;
  op: DecisionRequirement['op'];
  rhs: number;
  unit?: string;
  priority: DecisionRequirement['priority'];
  source?: string;
  required: number;
  achieved: number;
  /** الفائض (موجب) أو العجز (سالب) مقابل الطرف الأيمن. */
  slack: number;
  binding: boolean;
  /** تغيّر الهدف مقابل إرخاء المتطلب وحدة واحدة — من duals أو إعادة حلّ. */
  shadowPrice: number | null;
  /** مصدر قيمة الظل: محلّل LP، أو إعادة حلّ، أو غير متاح (MIP بلا duals). */
  shadowSource: 'dual' | 'resolve' | null;
  met: boolean;
  note?: string;
}

export interface DecisionLine {
  key: string;
  label: string;
  unit?: string;
  value: number;
  /** نسبة من إجمالي القيمة المطلقة للقرار — للمقارنة البصرية. */
  share: number;
}

export interface DecisionSummary {
  modelName: string;
  direction: DecisionModel['direction'];
  objectiveLabel: string;
  status: DecisionStatus;
  objective: number | null;
  gap: number | null;
  nodes: number | null;
  iterations: number | null;
  ms: number;
  solverVersion: string | null;
  requirements: RequirementOutcome[];
  /** المتطلبات الملزِمة مرتّبة تنازليًا بأثرها على الهدف. */
  ranked: RequirementOutcome[];
  /** متطلبات ملزِمة بلا أثر رقمي (ظل صفر) — تكلفتها مخفية لا صفرية. */
  zeroShadow: RequirementOutcome[];
  softMissed: RequirementOutcome[];
  decision: DecisionLine[];
  bindingCount: number;
  hardCount: number;
  notes: string[];
  warnings: string[];
  /** عند عدم الجدوى: المتطلبات المتعارضة (من IIS). */
  conflict: { requirements: string[]; text: string } | null;
  /** إعادة الحلّ بعد إرخاء كل متطلب — تُملأ عند طلب المقارنة العميقة. */
  relaxations?: Array<{ id: string; label: string; deltaObjective: number | null; status: DecisionStatus }>;
}

const tol = (value: number) => 1e-6 * Math.max(1, Math.abs(value));

function evaluateRequirement(
  req: DecisionRequirement,
  value: Map<string, number>,
  dual: number | null
): RequirementOutcome {
  let achieved = 0;
  for (const term of req.terms) achieved += term.coefficient * (value.get(term.variable) || 0);
  achieved = Math.round(achieved * 1e6) / 1e6;

  const slack =
    req.op === '<=' ? req.rhs - achieved : req.op === '>=' ? achieved - req.rhs : -Math.abs(achieved - req.rhs);
  const binding =
    req.op === '='
      ? Math.abs(achieved - req.rhs) <= tol(req.rhs)
      : Math.abs(slack) <= tol(req.rhs);
  const met = req.op === '=' ? Math.abs(achieved - req.rhs) <= tol(req.rhs) : slack >= -tol(req.rhs);

  return {
    id: req.id,
    label: req.label,
    op: req.op,
    rhs: req.rhs,
    unit: req.unit,
    priority: req.priority,
    source: req.source,
    required: req.rhs,
    achieved,
    slack: Math.round(slack * 1e6) / 1e6,
    binding,
    shadowPrice: dual,
    shadowSource: dual === null ? null : 'dual',
    met,
  };
}

/**
 * طيّ حلّ المحلّل إلى ملخّص قرار.
 * القاعدة: لا duals على MIP (لا معنى اقتصادي لها)، فتُترك قيمة الظل فارغة
 * وتُحسب عند الطلب بإعادة حلّ واحدة لكل متطلب (relaxations).
 */
export function evaluateDecision(model: DecisionModel, result: SolveResult): DecisionSummary {
  const values = new Map<string, number>();
  model.variables.forEach((variable, index) => {
    values.set(variable.key, result.colValue ? Number(result.colValue[index] || 0) : 0);
  });

  const hasIntegers = model.variables.some((v) => v.integer);
  const hard = model.requirements.filter((r) => r.priority === 'hard');
  const dualsUsable = !hasIntegers && Array.isArray(result.rowDual);
  const hardDual = new Map<string, number>();
  if (dualsUsable) {
    hard.forEach((req, index) => {
      const raw = result.rowDual?.[index];
      if (typeof raw === 'number' && Number.isFinite(raw)) hardDual.set(req.id, Math.round(raw * 1e6) / 1e6);
    });
  }

  const requirements = model.requirements.map((req) =>
    evaluateRequirement(req, values, req.priority === 'hard' ? hardDual.get(req.id) ?? null : null)
  );

  const ranked = requirements
    .filter((r) => r.priority === 'hard')
    .sort((a, b) => Math.abs(b.shadowPrice ?? 0) - Math.abs(a.shadowPrice ?? 0));
  const zeroShadow = ranked.filter((r) => r.binding && !r.shadowPrice);
  const softMissed = requirements.filter((r) => r.priority === 'soft' && !r.met);

  const total = [...values.values()].reduce((sum, v) => sum + Math.abs(v), 0) || 1;
  const decision: DecisionLine[] = model.variables
    .map((variable) => {
      const value = values.get(variable.key) || 0;
      return {
        key: variable.key,
        label: variable.label,
        unit: variable.unit,
        value: Math.round(value * 1e4) / 1e4,
        share: Math.round((Math.abs(value) / total) * 1000) / 1000,
      };
    })
    .filter((line) => Math.abs(line.value) > 1e-9);

  const notes = [...(model.notes || [])];
  const warnings: string[] = [];
  if (result.status === 'feasible' && result.mipGap !== null) {
    warnings.push(
      `الحلّ ليس مُثبَت الأمثلية: الفجوة ${(result.mipGap * 100).toFixed(2)}%. النتيجة أفضل حلّ تم إثباته حتى الآن، وقد يوجد أفضل منه.`
    );
  }
  if (result.status === 'time_limit') {
    warnings.push('انتهت المهلة قبل إغلاق الفجوة — النتيجة المعلنة هي أفضل حلّ ممكن حتى لحظة الإيقاف.');
  }
  if (hasIntegers && result.status === 'optimal') {
    notes.push('متغيّرات صحيحة: الأمثلية مثبتة على كامل شجرة البحث، وقيم الظل غير معرّفة لهذا النوع من المسائل.');
  }
  if (dualsUsable && ranked.length) {
    notes.push('قيمة الظل = تغيّر الهدف إذا أُرخي المتطلب وحدة واحدة (أو تشدّد وحدة واحدة بإشارة معاكسة).');
  }

  const conflict: DecisionSummary['conflict'] =
    result.status === 'infeasible'
      ? {
          requirements: [],
          text: 'المتطلبات لا تجتمع معًا. جرّب إرخاء أحدها ثم أعد الحلّ لترى أيّها كان يمنع الحلّ.',
        }
      : null;

  return {
    modelName: model.name,
    direction: model.direction,
    objectiveLabel: model.objectiveLabel,
    status: result.status,
    objective: result.objective === null ? null : Math.round(result.objective * 1e4) / 1e4,
    gap: result.mipGap,
    nodes: result.nodes,
    iterations: result.iterations,
    ms: result.ms,
    solverVersion: result.solverVersion,
    requirements,
    ranked,
    zeroShadow,
    softMissed,
    decision,
    bindingCount: ranked.filter((r) => r.binding).length,
    hardCount: hard.length,
    notes,
    warnings,
    conflict,
  };
}

/**
 * عزل التعارض: نعطّل متطلبًا واحدًا في كل مرة ونعيد الحلّ — المتطلب الذي
 * بإزاحته يصبح النموذج قابلًا للحلّ هو «المسؤول» عن التعارض. إن لم يكفِ
 * متطلب واحد، نجرّب الأزواج. هذه طريقة صريحة قابلة للتحقق، ولا تعتمد على داخليات
 * المحلّل. التكلفة: حلّ واحد لكل متطلب (حد 20) بزمن محدود.
 */
export async function findConflict(
  model: DecisionModel,
  solve: (model: DecisionModel) => Promise<SolveResult>,
  limit = 20
): Promise<{ requirements: string[]; text: string } | null> {
  const hard = model.requirements.filter((r) => r.priority === 'hard').slice(0, limit);
  if (!hard.length) return null;

  const without = (ids: Set<string>): DecisionModel => ({
    ...model,
    requirements: model.requirements.filter((r) => !ids.has(r.id)),
  });
  // المطلوب هنا هو *وجود منطقة ممكنة* لا وجود أمثلية: النموذج غير المحدود
  // ممكن (له حلول) لكن بلا قيمة مثلى، فيُعدّ إزالة القيد ناجحة في كشف التعارض.
  const feasible = (result: SolveResult) => result.status !== 'infeasible' && result.status !== 'error';

  const single: string[] = [];
  for (const req of hard) {
    try {
      if (feasible(await solve(without(new Set([req.id]))))) single.push(req.id);
    } catch {
      /* تخطّي: المحاولة التالية قد تنجح */
    }
  }
  if (single.length) return describeConflict(model, single);

  for (let i = 0; i < hard.length; i += 1) {
    for (let j = i + 1; j < hard.length; j += 1) {
      try {
        if (feasible(await solve(without(new Set([hard[i].id, hard[j].id]))))) {
          return describeConflict(model, [hard[i].id, hard[j].id]);
        }
      } catch {
        /* تخطّي الزوج */
      }
    }
  }
  return {
    requirements: [],
    text: 'المتطلبات متعارضة، ولم يكفِ عزل متطلب أو متطلبين لتحديد السبب. ابدأ بإرخاء أصغر قيد سعة أو أكبر حد أدنى.',
  };
}

/** نص التعارض: يسمّي المتطلبات ويقول ماذا نفعل بها. */
export function describeConflict(model: DecisionModel, ids: string[]): { requirements: string[]; text: string } {
  const labels = ids
    .map((id) => model.requirements.find((r) => r.id === id)?.label || id)
    .filter(Boolean);
  return {
    requirements: labels,
    text:
      labels.length === 1
        ? `المتطلب «${labels[0]}» هو ما يمنع الحلّ: بإرخائه أو تحويله إلى «مرغوب» يصبح النموذج قابلًا للحلّ.`
        : `المتطلبات «${labels.join('» و«')}» لا تجتمع معًا: إرخاء أيّ منها يكفي للحصول على حلّ.`,
  };
}

/**
 * المقارنة العميقة: إرخاء كل متطلب وحدة واحدة وإعادة الحلّ.
 * تُستخدم مع MIP حيث لا duals، ومع LP للتحقق منsign الظل. الحد 12 متطلبًا
 * حتى لا يتحول الطلب إلى عشرات الحلول.
 */
export async function relaxationImpact(
  model: DecisionModel,
  baseObjective: number | null,
  solve: (model: DecisionModel) => Promise<SolveResult>,
  limit = 12
): Promise<Array<{ id: string; label: string; deltaObjective: number | null; status: DecisionStatus }>> {
  const hard = model.requirements.filter((r) => r.priority === 'hard').slice(0, limit);
  const out: Array<{ id: string; label: string; deltaObjective: number | null; status: DecisionStatus }> = [];
  for (const req of hard) {
    const relaxed: DecisionRequirement = {
      ...req,
      rhs: req.op === '>=' ? req.rhs - 1 : req.rhs + 1,
    };
    const next: DecisionModel = {
      ...model,
      requirements: model.requirements.map((r) => (r.id === req.id ? relaxed : r)),
    };
    try {
      const result = await solve(next);
      out.push({
        id: req.id,
        label: req.label,
        status: result.status,
        deltaObjective:
          result.objective !== null && baseObjective !== null
            ? Math.round((result.objective - baseObjective) * 1e4) / 1e4
            : null,
      });
    } catch {
      out.push({ id: req.id, label: req.label, status: 'error', deltaObjective: null });
    }
  }
  return out;
}
