/**
 * نموذج القرار — الطبقة التي تحوّل «متطلبات المستخدم» إلى مسألة رياضية صريحة.
 *
 * لماذا كائن صريح: صفحة القرارات ليست محادثة. النموذج يُحفظ ويُعاد تشغيله
 * بنفس الأرقام، فتصبح النتيجة قابلة للتدقيق: أي متغيّر، أي قيد، وأي وحدة.
 * التحويل إلى HiGHS يجري هنا مرة واحدة (CSR بمصفوفات مكتوبة النوع) بدل بناء
 * كائنات لكل معامل — وهذا ما يبقي بناء 100 ألف معامل في نطاق المللي ثانية.
 */

export type ObjectiveDirection = 'max' | 'min';
export type RequirementOp = '<=' | '>=' | '=';
export type RequirementPriority = 'hard' | 'soft';

export interface DecisionVariable {
  /** مفتاح فريد — يُستخدم في الإخراج وفي ربط المعاملات. */
  key: string;
  label: string;
  unit?: string;
  /** متغيّر صحيح (MIP) — للكميات غير القابلة للتجزئة. */
  integer?: boolean;
  lower?: number;
  upper?: number;
}

export interface RequirementTerm {
  variable: string;
  coefficient: number;
}

export interface DecisionRequirement {
  id: string;
  label: string;
  op: RequirementOp;
  /** الطرف الأيمن: السعة أو الحد المطلوب. */
  rhs: number;
  unit?: string;
  /** hard = قيد يُلزم به الحلّ. soft = مرغوب يُقاس بعد الحلّ ولا يقيّد. */
  priority: RequirementPriority;
  terms: RequirementTerm[];
  /** من أين جاءت المعاملات: عمود بيانات، أو قالب، أو إدخال يدوي. */
  source?: string;
}

export interface DecisionModel {
  name: string;
  direction: ObjectiveDirection;
  objectiveLabel: string;
  objectiveTerms: RequirementTerm[];
  variables: DecisionVariable[];
  requirements: DecisionRequirement[];
  /** افتراضات تُعرض مع النتيجة (لا تُخفى). */
  notes?: string[];
}

/**
 * سقف HiGHS العملي بدل Infinity: تمرير Infinity إلى WASM يُجهض العملية
 * (Assertion داخل المحلّل)، فنستخدم القيمة الكبيرة المنتهية التي يتوقعها HiGHS.
 */
export const HIGHS_INFINITY = 1e30;

/** حدود معلنة قبل أي حلّ — تُعرض للمستخدم بدل أن يفشل الطلب بغموض. */
export const MAX_VARIABLES = 50_000;
export const MAX_HARD_REQUIREMENTS = 20_000;
/**
 * سقف المعاملات (غير الأصفار): مقاس فعليًا على بناء Wasm هذا — 4.5 مليون
 * معامل تُحلّ في ثوانٍ، و8 ملايين تُجهض العملية لنفاد ذاكرة Wasm. 4.0 مليون
 * يترك هامشًا آمنًا، وما فوقه يُطلب تجميع البيانات بدل إسقاط العامل.
 */
export const MAX_TERMS = 4_000_000;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

class ModelError extends Error {}

function fail(message: string): never {
  throw new ModelError(message);
}

/** تحقّق مسمّى: كل رسالة تقول ما الخطأ وأين، لا «طلب غير صالح». */
export function validateDecisionModel(raw: unknown): DecisionModel {
  if (!raw || typeof raw !== 'object') fail('النموذج مفقود — أرسل متغيّرات وهدفًا ومتطلبات.');
  const input = raw as Partial<DecisionModel>;

  const direction: ObjectiveDirection = input.direction === 'min' ? 'min' : 'max';
  const variablesIn = Array.isArray(input.variables) ? input.variables : [];
  if (!variablesIn.length) fail('لا توجد متغيّرات — اختر عمود الأصناف أو الموردين أولًا.');
  if (variablesIn.length > MAX_VARIABLES) {
    fail(`عدد المتغيّرات ${variablesIn.length} يتجاوز الحد ${MAX_VARIABLES}. جمّع البيانات (مثلًا شهرًا بدل يوم) ثم أعد المحاولة.`);
  }

  const seen = new Set<string>();
  const variables: DecisionVariable[] = variablesIn.map((rawVar, index) => {
    const v = (rawVar || {}) as Partial<DecisionVariable>;
    const key = String(v.key ?? '').trim();
    if (!key) fail(`المتغيّر رقم ${index + 1} بلا مفتاح.`);
    if (seen.has(key)) fail(`المفتاح «${key}» مكرّر — كل متغيّر يحتاج مفتاحًا فريدًا.`);
    seen.add(key);
    const lower = finite(v.lower) ? Number(v.lower) : 0;
    const upper = finite(v.upper) ? Number(v.upper) : Number.POSITIVE_INFINITY;
    if (lower > upper) fail(`المتغيّر «${v.label || key}»: الحد الأدنى أكبر من الأعلى.`);
    // السقف غير المحدود (Infinity) مسموح؛ يُترجم لاحقًا إلى سقف HiGHS المنتهي.
    if (lower < -1e12 || (Number.isFinite(upper) && upper > 1e12)) {
      fail(`المتغيّر «${v.label || key}»: حدّ خارج النطاق المسموح (±1e12).`);
    }
    return {
      key,
      label: String(v.label ?? key).slice(0, 200),
      unit: v.unit ? String(v.unit).slice(0, 40) : undefined,
      integer: v.integer === true,
      lower,
      upper,
    };
  });

  const terms = (list: unknown, where: string): RequirementTerm[] => {
    const arr = Array.isArray(list) ? list : [];
    const out: RequirementTerm[] = [];
    for (const item of arr) {
      const t = (item || {}) as Partial<RequirementTerm>;
      const variable = String(t.variable ?? '').trim();
      if (!variable) fail(`${where}: معامل بلا متغيّر.`);
      if (!seen.has(variable)) fail(`${where}: المتغيّر «${variable}» غير معرَّف.`);
      if (!finite(t.coefficient)) fail(`${where}: معامل «${variable}» ليس رقمًا منتهيًا.`);
      if (t.coefficient === 0) continue;
      out.push({ variable, coefficient: Number(t.coefficient) });
    }
    return out;
  };

  const objectiveTerms = terms(input.objectiveTerms, 'الهدف');
  if (!objectiveTerms.length) fail('الهدف فارغ — لا معاملات في دالة الربح أو التكلفة.');

  const requirementsIn = Array.isArray(input.requirements) ? input.requirements : [];
  const reqIds = new Set<string>();
  const requirements: DecisionRequirement[] = [];
  let termCount = objectiveTerms.length;
  for (const [index, rawReq] of requirementsIn.entries()) {
    const r = (rawReq || {}) as Partial<DecisionRequirement>;
    const id = String(r.id ?? `r${index + 1}`).trim() || `r${index + 1}`;
    if (reqIds.has(id)) fail(`المتطلب «${id}» مكرّر.`);
    reqIds.add(id);
    const op: RequirementOp = r.op === '>=' || r.op === '=' ? r.op : '<=';
    if (!finite(r.rhs)) fail(`المتطلب «${r.label || id}»: القيمة المطلوبة ليست رقمًا.`);
    const priority: RequirementPriority = r.priority === 'soft' ? 'soft' : 'hard';
    const reqTerms = terms(r.terms, `المتطلب «${r.label || id}»`);
    if (priority === 'hard' && !reqTerms.length) {
      fail(`المتطلب «${r.label || id}» ملزِم بلا معاملات — احذفه أو أضف متغيّرات.`);
    }
    termCount += reqTerms.length;
    requirements.push({
      id,
      label: String(r.label ?? id).slice(0, 200),
      op,
      rhs: Number(r.rhs),
      unit: r.unit ? String(r.unit).slice(0, 40) : undefined,
      priority,
      terms: reqTerms,
      source: r.source ? String(r.source).slice(0, 120) : undefined,
    });
  }

  const hardCount = requirements.filter((r) => r.priority === 'hard').length;
  if (hardCount > MAX_HARD_REQUIREMENTS) fail(`عدد المتطلبات الملزِمة ${hardCount} يتجاوز الحد ${MAX_HARD_REQUIREMENTS}.`);
  if (termCount > MAX_TERMS) fail(`حجم النموذج ${termCount} معاملًا يتجاوز الحد ${MAX_TERMS}.`);

  return {
    name: String(input.name ?? 'نموذج قرار').slice(0, 200),
    direction,
    objectiveLabel: String(input.objectiveLabel ?? (direction === 'max' ? 'أقصى قيمة' : 'أدنى تكلفة')).slice(0, 200),
    objectiveTerms,
    variables,
    requirements,
    notes: Array.isArray(input.notes) ? input.notes.map((n) => String(n).slice(0, 300)).slice(0, 20) : [],
  };
}

/** صيغة HiGHS المضغوطة: كل شيء مصفوفات مكتوبة النوع وجاهزة للنقل إلى العامل. */
export interface CompiledModel {
  numCols: number;
  numRows: number;
  /** 1 = تصغير، -1 = تكبير (اتفاق HiGHS). */
  sense: 1 | -1;
  colCost: Float64Array;
  colLower: Float64Array;
  colUpper: Float64Array;
  rowLower: Float64Array;
  rowUpper: Float64Array;
  matrix: {
    format: 'csr';
    numRows: number;
    numCols: number;
    starts: Int32Array;
    indices: Int32Array;
    values: Float64Array;
  };
  integrality: Int32Array;
  colNames: string[];
  rowNames: string[];
  /** ترتيب الصفوف = ترتيب المتطلبات الملزِمة فقط. */
  requirementIds: string[];
}

/**
 * تحويل النموذج إلى صيغة HiGHS:
 * - المتطلبات المرغوبة (soft) لا تدخل المصفوفة، لأنها لا تقيّد الحلّ.
 * - المعاملات المكرّرة على نفس (صف، عمود) تُجمع، والصفوف تُرتَّب تصاعديًا.
 */
export function compileModel(model: DecisionModel): CompiledModel {
  const numCols = model.variables.length;
  const index = new Map<string, number>();
  model.variables.forEach((v, i) => index.set(v.key, i));

  const colCost = new Float64Array(numCols);
  for (const term of model.objectiveTerms) {
    const i = index.get(term.variable)!;
    colCost[i] += term.coefficient;
  }

  const colLower = new Float64Array(numCols);
  const colUpper = new Float64Array(numCols);
  const integrality = new Int32Array(numCols);
  model.variables.forEach((v, i) => {
    colLower[i] = Number.isFinite(v.lower) ? Number(v.lower) : -HIGHS_INFINITY;
    colUpper[i] = Number.isFinite(v.upper) ? Number(v.upper) : HIGHS_INFINITY;
    integrality[i] = v.integer ? 1 : 0;
  });

  const hard = model.requirements.filter((r) => r.priority === 'hard');
  const numRows = hard.length;
  const rowLower = new Float64Array(numRows);
  const rowUpper = new Float64Array(numRows);
  const rowNames: string[] = [];
  const starts = new Int32Array(numRows + 1);
  const indices: number[] = [];
  const values: number[] = [];

  hard.forEach((req, row) => {
    rowNames.push(req.label || req.id);
    if (req.op === '<=') {
      rowLower[row] = -HIGHS_INFINITY;
      rowUpper[row] = req.rhs;
    } else if (req.op === '>=') {
      rowLower[row] = req.rhs;
      rowUpper[row] = HIGHS_INFINITY;
    } else {
      rowLower[row] = req.rhs;
      rowUpper[row] = req.rhs;
    }
    // جمع المعاملات المكرّرة في خريطة صغيرة لكل صف
    const dense = new Map<number, number>();
    for (const term of req.terms) {
      const col = index.get(term.variable);
      if (col === undefined) continue;
      dense.set(col, (dense.get(col) || 0) + term.coefficient);
    }
    const cols = [...dense.keys()].sort((a, b) => a - b);
    for (const col of cols) {
      const value = dense.get(col)!;
      if (value === 0) continue;
      indices.push(col);
      values.push(value);
    }
    starts[row + 1] = indices.length;
  });

  return {
    numCols,
    numRows,
    sense: model.direction === 'max' ? -1 : 1,
    colCost,
    colLower,
    colUpper,
    rowLower,
    rowUpper,
    matrix: {
      format: 'csr',
      numRows,
      numCols,
      starts,
      indices: Int32Array.from(indices),
      values: Float64Array.from(values),
    },
    integrality,
    // أسماء ASCII فقط داخل HiGHS: الأسماء العربية تُرفض على مستوى WASM،
    // والتسمية المقروءة تبقى في طبقتنا ونربطها بالفهرس.
    colNames: model.variables.map((_, i) => `x${i}`),
    rowNames: hard.map((_, i) => `r${i}`),
    requirementIds: hard.map((r) => r.id),
  };
}

/** هل النموذج يحتوي متغيّرات صحيحة؟ (يحدّد مسار المقارنة: duals أم إعادة حلّ). */
export function hasIntegers(model: DecisionModel): boolean {
  return model.variables.some((v) => v.integer);
}
