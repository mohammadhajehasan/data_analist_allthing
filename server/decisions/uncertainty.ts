/**
 * يقين القرار: قياس عدم اليقين بالمحلّل نفسه لا بالحدس.
 *
 * ثلاث أدوات هنا، كلها تُثبت أو تُكذّب «أمثلية» الحلّ المعروض:
 *  1) bootstrap: إعادة بناء النموذج على نسخ معاينة من صفوف المستخدم ثم حلّه،
 *     فيظهر توزيع الهدف وثبات القيود الملزِمة — هل القرار قرار أم صدفة عيّنة؟
 *  2) ranging: كم يمكن أن يتحرّك معامل هدف أو طرف أيمن قبل أن يتغيّر القرار
 *     نفسه؛ الرقم الذي يخبرك أي افتراض يستحق القياس أولًا.
 *  3) elasticRepair: عندما يتعارض النموذج، لا «لا حلّ» بل أقل إخلال مسعّر
 *     (نسبةً من قيمة كل متطلب) مع هدف القرار عند قبول الإصلاح.
 *
 * كل رقم هنا خارج عن المحلّل: لا يوجد سقف مخترع أو نسبة مئوية منسوخة.
 */

import { compileModel, validateDecisionModel, type DecisionModel, type RequirementTerm } from './model';
import { solveCompiled, type DecisionStatus, type SolveOptions, type SolveResult } from './solver';
import { evaluateDecision } from './compare';

const FEASIBLE: DecisionStatus[] = ['optimal', 'feasible', 'time_limit'];
const isFeasible = (status: DecisionStatus): boolean => FEASIBLE.includes(status);

/** نتيجة حلّ مجرّدة تُقارن بها النسخ: الحالة، القيود الملزِمة، بنية القرار. */
/**
 * قرار «متساوٍ» = نفس الحالة والقيود الملزِمة وتداخل ≥60% في أعلى 5 بنود.
 * التطابق التام غير صالح لمسائل النقل ذات الحلول البديلة المتعددة: بندان
 * متعادلان في القيمة يتبادلان المرتبة فيُنعت القرار بالهشاشة وهو ثابت.
 */
export const TOP_K = 5;
export const OVERLAP_THRESHOLD = 0.6;

export interface Outcome {
  status: DecisionStatus;
  ok: boolean;
  objective: number | null;
  binding: string;
  /** أكبر 5 بنود في القرار — بصمة القرار العملية. */
  topK: string[];
  /** أكبر بند واحد. */
  top: string;
}

/** تداخل قائمتين بنسبة أكبر حجم — بنود مفقودة تُحتسب نقصًا لا تطابقًا. */
export function overlapRatio(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 1;
  const setB = new Set(b);
  const shared = a.filter((label) => setB.has(label)).length;
  return shared / Math.max(1, a.length, b.length);
}

export function outcomeOf(model: DecisionModel, result: SolveResult): Outcome {
  const summary = evaluateDecision(model, result);
  const binding = summary.requirements
    .filter((r) => r.priority === 'hard' && r.binding)
    .map((r) => r.label)
    .sort()
    .join('|');
  const topK = summary.decision
    .slice()
    .sort((a, b) => b.value - a.value)
    .slice(0, TOP_K)
    .map((line) => line.label);
  const top = topK[0] || '';
  return {
    status: result.status,
    ok: isFeasible(result.status),
    objective: result.objective,
    binding,
    topK,
    top,
  };
}

// ---------------------------------------------------------------------------
// 1) bootstrap
// ---------------------------------------------------------------------------

export interface BootstrapInput {
  /** النموذج المرجعي كما عدّله المستخدم (بما فيه قيم متطلباته). */
  model: DecisionModel;
  samples: number;
  timeLimitSec?: number;
  /** إعادة بناء النموذج من نسخة معاينة من الصفوف. `null` = نسخة غير صالحة. */
  rebuild: (replicate: number) => DecisionModel | null;
}

export interface BootstrapReport {
  samples: number;
  used: number;
  skipped: number;
  infeasible: number;
  baseStatus: DecisionStatus;
  feasibleRate: number;
  objective: {
    base: number | null;
    mean: number | null;
    sd: number | null;
    p05: number | null;
    p50: number | null;
    p95: number | null;
    worst: number | null;
    best: number | null;
  };
  /** نسبة النسخ التي بقيت فيها نفس القيود ملزِمة (بأسمائها، لا بترتيبها). */
  bindingStability: number;
  /** نسبة النسخ التي بقي فيها تداخل ≥60% مع أعلى 5 بنود في القرار المرجعي. */
  structureStability: number;
  /** متوسط التداخل نفسه (0..1) — يظهر ما إذا كانت المسألة متعددة الحلول. */
  meanTopOverlap: number;
  /** نسبة النسخ التي بقي فيها أكبر بند في القرار هو نفسه. */
  topStability: number;
  /** متوسط انحراف الهدف عن الحلّ المرجعي (نسبة مئوية). */
  meanAbsDeviationPct: number | null;
  verdict: 'stable' | 'moderate' | 'fragile' | 'infeasible' | 'insufficient';
  notes: string[];
  ms: number;
}

/**
 * نمذجة عدم يقين البيانات: نُبقي قرارات المستخدم (القيم والأنواع والأولوية)
 * ونستبدل معاملات المتطلبات ومعاملات الهدف بالنسخة المعاد بناؤها من العيّنة،
 * لأنها هي التي تحمل تباين البيانات. المتغيّرات الغائبة في النسخة تُسقَط من
 * المتطلب بدل إسقاط النسخة كلها.
 */
export function rebaseModel(keep: DecisionModel, fresh: DecisionModel): DecisionModel {
  const keys = new Set(fresh.variables.map((v) => v.key));
  const freshById = new Map(fresh.requirements.map((r) => [r.id, r]));
  const requirements = keep.requirements
    .map((req) => {
      const rebuilt = freshById.get(req.id);
      const terms = (rebuilt ? rebuilt.terms : req.terms).filter((t) => keys.has(t.variable));
      return { ...req, terms };
    })
    // متطلب ملزم بلا معاملات لم يبقَ له متغيّر: إسقاطه أصدق من قيد 0 >= 5.
    .filter((req) => req.priority === 'soft' || req.terms.length > 0);
  return {
    ...fresh,
    direction: keep.direction,
    objectiveLabel: keep.objectiveLabel,
    requirements,
    notes: keep.notes?.length ? keep.notes : fresh.notes,
  };
}

const percentile = (sorted: number[], p: number): number | null => {
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[index];
};

export async function bootstrapDecision(input: BootstrapInput): Promise<BootstrapReport> {
  const started = Date.now();
  const options: SolveOptions = { timeLimitSec: input.timeLimitSec ?? 3, mipGap: 1e-4 };
  const base = await solveCompiled(compileModel(input.model), options);
  const baseOutcome = outcomeOf(input.model, base);
  const samples = Math.max(1, Math.min(80, Math.floor(input.samples)));
  const notes: string[] = [
    'إعادة المعاينة تفترض أن الصفوف مستقلة وقابلة للتبادل (i.i.d) — إن كانت مرتبة زمنيًّا فالتباين الحقيقي قد يكون أكبر.',
    'ثبات القيود يعني بقاء نفس المتطلبات ملزِمة؛ تغيّره يعني أن القرار يعتمد على قيود مختلفة في عيّنات أخرى.',
  ];

  const objectives: number[] = [];
  let used = 0;
  let skipped = 0;
  let infeasible = 0;
  let bindingHits = 0;
  let structureHits = 0;
  let overlapSum = 0;
  let topHits = 0;

  for (let i = 0; i < samples; i += 1) {
    const rebuilt = input.rebuild(i);
    if (!rebuilt) {
      skipped += 1;
      continue;
    }
    let solved: SolveResult;
    let effective: DecisionModel;
    try {
      effective = validateDecisionModel(rebaseModel(input.model, rebuilt));
      solved = await solveCompiled(compileModel(effective), options);
    } catch {
      skipped += 1;
      continue;
    }
    used += 1;
    const outcome = outcomeOf(effective, solved);
    if (!outcome.ok) {
      infeasible += 1;
      continue;
    }
    if (outcome.objective !== null && Number.isFinite(outcome.objective)) objectives.push(outcome.objective);
    if (outcome.binding === baseOutcome.binding) bindingHits += 1;
    const overlap = overlapRatio(baseOutcome.topK, outcome.topK);
    overlapSum += overlap;
    if (overlap >= OVERLAP_THRESHOLD) structureHits += 1;
    if (outcome.top && outcome.top === baseOutcome.top) topHits += 1;
  }

  const sorted = [...objectives].sort((a, b) => a - b);
  const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : null;
  const sd =
    mean !== null && sorted.length > 1
      ? Math.sqrt(sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (sorted.length - 1))
      : null;
  const baseObjective = baseOutcome.objective;
  const deviations =
    baseObjective !== null && baseObjective !== 0 && sorted.length
      ? sorted.map((value) => Math.abs((value - baseObjective) / baseObjective) * 100)
      : [];
  const meanAbsDeviationPct = deviations.length
    ? deviations.reduce((a, b) => a + b, 0) / deviations.length
    : null;

  const feasibleRate = used ? 1 - infeasible / used : 0;
  const bindingStability = used ? bindingHits / used : 0;
  const structureStability = used ? structureHits / used : 0;
  const meanTopOverlap = used ? overlapSum / used : 0;
  const topStability = used ? topHits / used : 0;
  const cv = mean !== null && mean !== 0 && sd !== null ? Math.abs(sd / mean) : null;

  let verdict: BootstrapReport['verdict'];
  if (!isFeasible(base.status)) verdict = 'infeasible';
  else if (used < Math.max(5, Math.floor(samples * 0.5))) verdict = 'insufficient';
  else if (feasibleRate >= 0.95 && bindingStability >= 0.8 && structureStability >= 0.8 && topStability >= 0.8 && (cv ?? 0) <= 0.2)
    verdict = 'stable';
  else if (feasibleRate >= 0.8 && bindingStability >= 0.5 && structureStability >= 0.5 && topStability >= 0.5)
    verdict = 'moderate';
  else verdict = 'fragile';

  if (skipped) {
    notes.push(
      `${skipped} نسخة لم تُبنَ (قالب غير صالح أو متغيّرات غائبة) — نُسبت إلى خارج الحساب ولم تُخفَ.`
    );
  }
  if (meanTopOverlap < 0.5) {
    notes.push(
      'تداخل البنود منخفض: المسألة على الأرجح متعددة الحلول (بنود متعادلة في الربح/الكلفة). القرار ليس وحيدًا — أضف قيدًا تفصيليًّا أو اقرأه كمساحة قرار لا كخطة واحدة.'
    );
  }
  if (base.status === 'feasible' || base.status === 'time_limit') {
    notes.push('الحلّ المرجعي نفسه غير مُثبت الأمثلية، فالتوزيع أدناه يخصّ أفضل حلّ وُجد لا أفضل حلّ ممكن.');
  }

  return {
    samples,
    used,
    skipped,
    infeasible,
    baseStatus: base.status,
    feasibleRate: Number(feasibleRate.toFixed(3)),
    objective: {
      base: baseObjective,
      mean: mean === null ? null : Number(mean.toFixed(4)),
      sd: sd === null ? null : Number(sd.toFixed(4)),
      p05: sorted.length ? Number((percentile(sorted, 0.05) as number).toFixed(4)) : null,
      p50: sorted.length ? Number((percentile(sorted, 0.5) as number).toFixed(4)) : null,
      p95: sorted.length ? Number((percentile(sorted, 0.95) as number).toFixed(4)) : null,
      worst: sorted.length ? Number(sorted[0].toFixed(4)) : null,
      best: sorted.length ? Number(sorted[sorted.length - 1].toFixed(4)) : null,
    },
    bindingStability: Number(bindingStability.toFixed(3)),
    structureStability: Number(structureStability.toFixed(3)),
    meanTopOverlap: Number(meanTopOverlap.toFixed(3)),
    topStability: Number(topStability.toFixed(3)),
    meanAbsDeviationPct: meanAbsDeviationPct === null ? null : Number(meanAbsDeviationPct.toFixed(2)),
    verdict,
    notes,
    ms: Date.now() - started,
  };
}

// ---------------------------------------------------------------------------
// 2) ranging
// ---------------------------------------------------------------------------

export interface RangeRow {
  key: string;
  label: string;
  /** نسبة التغيّر المسموحة قبل أن يتغيّر القرار (سلبية للانخفاض). */
  lowPct: number | null;
  highPct: number | null;
  /** وصل البحث حدّه الأعلى/الأدنى دون تغيّر — يُعرض بصراحة. */
  atLimit: 'low' | 'high' | null;
}

const sameOutcome = (a: Outcome, b: Outcome) =>
  a.ok === b.ok &&
  a.status === b.status &&
  a.binding === b.binding &&
  overlapRatio(a.topK, b.topK) >= OVERLAP_THRESHOLD;

/**
 * حدود التغيّر: نبحث ثنائيًّا عن أول معامل يُغيّر *القرار* (لا الهدف فقط).
 * «القرار» = الحالة + القيود الملزِمة + المتغيّرات الموجبة.
 */
async function edgeOf(
  solveAt: (factor: number) => Promise<Outcome>,
  base: Outcome,
  direction: 'low' | 'high',
  limit = 3
): Promise<{ factor: number; atLimit: boolean }> {
  const bound = direction === 'high' ? limit : 1 / limit;
  let good = 1;
  let probe = direction === 'high' ? 1.25 : 0.8;
  let bad: number | null = null;

  for (let step = 0; step < 12; step += 1) {
    if (direction === 'high' ? probe > bound * 1.0001 : probe < bound * 0.9999) {
      probe = bound;
    }
    const outcome = await solveAt(probe);
    if (sameOutcome(outcome, base)) {
      good = probe;
      if (Math.abs(probe - bound) < 1e-9) return { factor: bound, atLimit: true };
      probe = direction === 'high' ? Math.min(bound, probe * 1.3) : Math.max(bound, probe * 0.77);
      continue;
    }
    bad = probe;
    break;
  }
  if (bad === null) return { factor: good, atLimit: true };
  for (let i = 0; i < 8; i += 1) {
    const mid = (good + bad) / 2;
    const outcome = await solveAt(mid);
    if (sameOutcome(outcome, base)) good = mid;
    else bad = mid;
  }
  return { factor: good, atLimit: false };
}

/** حدود معاملات الهدف: كم يمكن أن يتغيّر ربح/تكلفة الوحدة قبل أن يتغيّر القرار. */
export async function coefficientRanges(
  model: DecisionModel,
  baseResult: SolveResult,
  options: SolveOptions = {},
  limit = 6
): Promise<RangeRow[]> {
  const base = outcomeOf(model, baseResult);
  if (!base.ok) return [];
  const solveAt = async (factor: number, variableKey: string) => {
    const scaled: DecisionModel = {
      ...model,
      objectiveTerms: model.objectiveTerms.map((term) =>
        term.variable === variableKey ? { ...term, coefficient: term.coefficient * factor } : term
      ),
    };
    return outcomeOf(scaled, await solveCompiled(compileModel(scaled), options));
  };

  const valueByKey = new Map<string, number>();
  model.variables.forEach((variable, index) => valueByKey.set(variable.key, Number(baseResult.colValue?.[index] || 0)));
  const coefficientByKey = new Map<string, number>();
  for (const term of model.objectiveTerms) {
    coefficientByKey.set(term.variable, (coefficientByKey.get(term.variable) || 0) + term.coefficient);
  }

  const ranked = model.variables
    .map((variable) => ({
      variable,
      impact: Math.abs((coefficientByKey.get(variable.key) || 0) * (valueByKey.get(variable.key) || 0)),
    }))
    .filter((row) => row.impact > 0)
    .sort((a, b) => b.impact - a.impact)
    .slice(0, limit);

  const out: RangeRow[] = [];
  for (const row of ranked) {
    const low = await edgeOf((factor) => solveAt(factor, row.variable.key), base, 'low');
    const high = await edgeOf((factor) => solveAt(factor, row.variable.key), base, 'high');
    out.push({
      key: row.variable.key,
      label: row.variable.label,
      lowPct: Number(((low.factor - 1) * 100).toFixed(1)),
      highPct: Number(((high.factor - 1) * 100).toFixed(1)),
      atLimit: low.atLimit ? 'low' : high.atLimit ? 'high' : null,
    });
  }
  return out;
}

/** حدود الأطراف اليمنى: كم يمكن أن تزيد/تنقص سعة أو حد أدنى قبل تغيّر القرار. */
export async function requirementRanges(
  model: DecisionModel,
  baseResult: SolveResult,
  options: SolveOptions = {},
  limit = 5
): Promise<RangeRow[]> {
  const base = outcomeOf(model, baseResult);
  if (!base.ok) return [];
  const solveAt = async (factor: number, id: string) => {
    const scaled: DecisionModel = {
      ...model,
      requirements: model.requirements.map((req) =>
        req.id === id ? { ...req, rhs: req.rhs * factor } : req
      ),
    };
    return outcomeOf(scaled, await solveCompiled(compileModel(scaled), options));
  };

  const ranked = model.requirements
    .filter((req) => req.priority === 'hard' && Math.abs(req.rhs) > 1e-9)
    .slice(0, limit);

  const out: RangeRow[] = [];
  for (const req of ranked) {
    const low = await edgeOf((factor) => solveAt(factor, req.id), base, 'low');
    const high = await edgeOf((factor) => solveAt(factor, req.id), base, 'high');
    out.push({
      key: req.id,
      label: req.label,
      lowPct: Number(((low.factor - 1) * 100).toFixed(1)),
      highPct: Number(((high.factor - 1) * 100).toFixed(1)),
      atLimit: low.atLimit ? 'low' : high.atLimit ? 'high' : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3) الإصلاح المسعّر للتعارض
// ---------------------------------------------------------------------------

export interface RepairViolation {
  id: string;
  label: string;
  amount: number;
  /** نسبة الإخلال من قيمة المتطلب نفسها — وحدة موحّدة بين الوحدات. */
  pctOfRhs: number;
  penalty: number;
}

export interface RepairReport {
  feasible: boolean;
  status: DecisionStatus;
  violations: RepairViolation[];
  penaltyTotal: number;
  /** قيمة هدف القرار الأصلي عند نقطة الإصلاح. */
  objectiveAtRepair: number | null;
  notes: string[];
  ms: number;
}

/**
 * الإصلاح المسعّر: كل متطلب ملزم يُمنح متغيّر إخلال، وسعر الإخلال = 1/|rhs|
 * أي أن الوحدة المقارنة هي «نسبة من قيمة المتطلب». الحلّ يختار أرخص مجموعة
 * إرخاء، فتصبح «لا حلّ» جوابًا: أرخص إصلاح ممكن وثمنه.
 */
export async function elasticRepair(model: DecisionModel, options: SolveOptions = {}): Promise<RepairReport> {
  const started = Date.now();
  const hard = model.requirements.filter((req) => req.priority === 'hard');
  const variables = [...model.variables];
  const terms: RequirementTerm[] = [];
  const weightById = new Map<string, number>();

  const requirements = model.requirements.map((req) => {
    if (req.priority !== 'hard') return req;
    const weight = 1 / Math.max(1, Math.abs(req.rhs));
    weightById.set(req.id, weight);
    const plusKey = `relax-plus-${req.id}`;
    const minusKey = `relax-minus-${req.id}`;
    variables.push({ key: plusKey, label: `إخلال زائد — ${req.label}`, unit: req.unit, lower: 0, upper: Number.POSITIVE_INFINITY });
    variables.push({ key: minusKey, label: `إخلال ناقص — ${req.label}`, unit: req.unit, lower: 0, upper: Number.POSITIVE_INFINITY });
    terms.push({ variable: plusKey, coefficient: weight });
    terms.push({ variable: minusKey, coefficient: weight });
    // الإشارة هي جوهر الإصلاح: لتجاوز `≤` نطرح الإخلال من الطرف الأيسر،
    // ولتغطية نقص في `≥` نجمعه. عكسها يجعل النموذج غير جدير أبدًا.
    const relaxed = [...req.terms];
    if (req.op === '<=') relaxed.push({ variable: plusKey, coefficient: -1 });
    else if (req.op === '>=') relaxed.push({ variable: minusKey, coefficient: 1 });
    else {
      relaxed.push({ variable: plusKey, coefficient: -1 });
      relaxed.push({ variable: minusKey, coefficient: 1 });
    }
    return { ...req, terms: relaxed };
  });

  const relaxedModel: DecisionModel = {
    ...model,
    name: `${model.name} — إصلاح مسعّر`,
    direction: 'min',
    objectiveLabel: 'أقل إخلال مسعّر (نسبة من قيمة كل متطلب)',
    objectiveTerms: terms,
    variables,
    requirements,
  };

  const validated = validateDecisionModel(relaxedModel);
  const result = await solveCompiled(compileModel(validated), { timeLimitSec: 5, presolve: 'on' });
  const notes = [
    'سعر الإخلال = 1/|قيمة المتطلب|، أي أن المقارنة بين متطلبات بوحدات مختلفة تجري بنسبة الإخلال لا برقمها الخام.',
    'الإصلاح لا يعدّل نموذجك: يعطيك أقل تغيير مطلوب وثمنه، ثم تقرر أنت أي متطلب تُرخي.',
  ];

  if (!isFeasible(result.status)) {
    return {
      feasible: false,
      status: result.status,
      violations: [],
      penaltyTotal: 0,
      objectiveAtRepair: null,
      notes: [...notes, 'لم يُوجد إصلاح ممكن — تحقّق من حدود المتغيّرات نفسها.'],
      ms: Date.now() - started,
    };
  }

  const index = new Map(validated.variables.map((variable, i) => [variable.key, i]));
  const valueOf = (key: string) => Number(result.colValue?.[index.get(key) ?? -1] || 0);
  const originalValueByKey = new Map<string, number>();
  for (const variable of model.variables) originalValueByKey.set(variable.key, valueOf(variable.key));

  let objectiveAtRepair = 0;
  for (const term of model.objectiveTerms) {
    objectiveAtRepair += term.coefficient * (originalValueByKey.get(term.variable) || 0);
  }

  let penaltyTotal = 0;
  const violations: RepairViolation[] = [];
  for (const req of hard) {
    const amount = valueOf(`relax-plus-${req.id}`) + valueOf(`relax-minus-${req.id}`);
    const weight = weightById.get(req.id) || 0;
    if (amount <= 1e-6) continue;
    const penalty = amount * weight;
    penaltyTotal += penalty;
    violations.push({
      id: req.id,
      label: req.label,
      amount: Math.round(amount * 1e4) / 1e4,
      pctOfRhs: Math.round((amount / Math.max(1, Math.abs(req.rhs))) * 1000) / 10,
      penalty: Math.round(penalty * 1e4) / 1e4,
    });
  }
  violations.sort((a, b) => b.penalty - a.penalty);

  return {
    feasible: true,
    status: result.status,
    violations,
    penaltyTotal: Math.round(penaltyTotal * 1e4) / 1e4,
    objectiveAtRepair: Math.round(objectiveAtRepair * 1e4) / 1e4,
    notes,
    ms: Date.now() - started,
  };
}

// ---------------------------------------------------------------------------
// أخذ العيّنات
// ---------------------------------------------------------------------------

/** مولّد أرقام مبذور: نفس النموذج يعطي نفس القياس (قابلية تكرار). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** إعادة معاينة بأحجام مساوية وبإرجاع — الطريقة القياسية لتقدير تباين المعاينة. */
export function resampleRows<T>(rows: T[], random: () => number): T[] {
  if (!rows.length) return [];
  const out = new Array<T>(rows.length);
  for (let i = 0; i < rows.length; i += 1) {
    out[i] = rows[Math.min(rows.length - 1, Math.floor(random() * rows.length))];
  }
  return out;
}
