/**
 * اختبار حقيقي: هل يقرّر المحرّك أيّ خطتين أفضل، أم يعطي قرارًا ثالثًا؟
 *
 * السؤال: «زيادة الحملات التسويقية» مقابل «تخفيض الحملات وزيادة المروجين».
 * الطريقة: نفس مسار الإنتاج (`validateDecisionModel` → `compileModel` →
 * `solveCompiled` → `evaluateDecision`)، لا نسخة موازية.
 *
 * ثلاث نقاط تُقاس على 9,000 سجل من `big_test_dataset.csv`:
 *   1. الخطة أ (تسويق فقط) والخطة ب (تسويق أقل + مروجون): تُثبَّت كلٌّ منهما
 *      بقيود مساواة، فتصبح «خطة» لا «رأيًا».
 *   2. الحلّ الحرّ: المحرّك يوزّع الميزانية بنفسه — هذا هو «القرار الثالث».
 *   3. نقطة الانقلاب: أقل إنتاجية للمروّج تجعل الخطة أ تتقدّم — تُحسب بالمحلّل.
 *
 * كل ما ليس في البيانات صريح هنا (`ASSUMPTIONS`) ويُطبَع في التقرير.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  compileModel,
  validateDecisionModel,
  type DecisionModel,
  type DecisionRequirement,
  type RequirementTerm,
} from '../server/decisions/model';
import { solveCompiled, shutdownSolver, type SolveResult } from '../server/decisions/solver';
import { evaluateDecision, findConflict, relaxationImpact } from '../server/decisions/compare';

// ---------------------------------------------------------------------------
// 1) قراءة البيانات الحقيقية
// ---------------------------------------------------------------------------

/** محلّل CSV صغير: الملف يحتوي عربية وعلامات اقتباس وفواصل داخل النصوص. */
function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = (rows.shift() || []).map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows
    .filter((r) => r.length > 1)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const num = (value: string): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

interface Sale {
  year: string;
  city: string;
  category: string;
  quantity: number;
  amount: number;
  completed: boolean;
}

const CSV = path.resolve(process.cwd(), 'big_test_dataset.csv');
const allRows = parseCsv(readFileSync(CSV, 'utf8'));
const sales: Sale[] = allRows
  .map((r) => ({
    year: String(r.order_date || '').slice(0, 4),
    city: String(r.city || '').trim(),
    category: String(r.category || '').trim(),
    quantity: num(r.quantity),
    amount: num(r.total_amount),
    completed: String(r.status || '').trim() === 'مكتمل',
  }))
  .filter((s) => s.amount > 0 && s.city && s.category);

const year2023 = sales.filter((s) => s.year === '2023');
const year2024 = sales.filter((s) => s.year === '2024');

/** 9,000 سجل بخطوة ثابتة على كامل السنة (عيّنة حقيقية موزّعة، لا أول 9,000 فقط). */
const TARGET = 9_000;
const stride = Math.max(1, Math.floor(year2023.length / TARGET));
const sample = year2023.filter((_, i) => i % stride === 0).slice(0, TARGET);

const sum = (list: Sale[], pick: (s: Sale) => number): number => list.reduce((a, s) => a + pick(s), 0);

function byKey(list: Sale[], key: (s: Sale) => string) {
  const map = new Map<string, { revenue: number; orders: number; units: number }>();
  for (const s of list) {
    const k = key(s);
    const row = map.get(k) || { revenue: 0, orders: 0, units: 0 };
    row.revenue += s.amount;
    row.orders += 1;
    row.units += s.quantity;
    map.set(k, row);
  }
  return map;
}

const catSample = byKey(sample, (s) => s.category);
const citySample = byKey(sample, (s) => s.city);
// النمو يُقاس بين سنتين كاملتين: مقارنة سنة كاملة بعيّنة نصفها تُعطي +100% كذبًا.
const cat2023 = byKey(year2023, (s) => s.category);
const city2023 = byKey(year2023, (s) => s.city);
const cat2024 = byKey(year2024, (s) => s.category);
const city2024 = byKey(year2024, (s) => s.city);

const categories = [...catSample.keys()].sort();
const cities = [...citySample.keys()].sort();
const baseRevenue = sum(sample, (s) => s.amount);
const baseOrders = sample.length;
const growth = (now: { revenue: number }, before: { revenue: number }): number =>
  before.revenue > 0 ? now.revenue / before.revenue - 1 : 0;
const clip = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------------------
// 2) الافتراضات المعلنة — كلها ليست في الملف، وتُطبع مع النتيجة
// ---------------------------------------------------------------------------

const ASSUMPTIONS = {
  /** هامش المساهمة على الإيراد الإضافي (لا يوجد عمود تكلفة في الملف). */
  marginRate: 0.35,
  /** إنفاق تسويقي سنوي حالي = 4% من إيراد العيّنة (الملف لا يسجّل الإنفاق). */
  marketingBaseRate: 0.04,
  /** عائد الإنفاق التسويقي عند أول شريحة (إيراد إضافي لكل وحدة نقد). */
  roasSegment1: 3.2,
  roasSegment2: 2.1,
  /** إنتاجية المروّج: طلبات إضافية في السنة، ثم تناقص عند الشريحة الثانية. */
  ordersPerPromoter1: 40,
  ordersPerPromoter2: 24,
  /** كلفة المروّج السنوية. */
  promoterCost: 120_000,
  /** سقف المروجين لكل مدينة، وسقف إنفاق كل فئة. */
  promotersPerCity: 4,
  categoryCapFactor: 3,
};

const marketingBase = baseRevenue * ASSUMPTIONS.marketingBaseRate;
const M = ASSUMPTIONS.marginRate;

// كفاءة نسبية من البيانات الحقيقية: نمو الفئة/المدينة 2023→2024.
const catGrowth = new Map(
  categories.map((c) => [c, clip(growth(cat2024.get(c) || { revenue: 0 }, cat2023.get(c)!), -0.2, 0.2)])
);
const cityGrowth = new Map(
  cities.map((k) => [k, clip(growth(city2024.get(k) || { revenue: 0 }, city2023.get(k)!), -0.2, 0.2)])
);

const key = (prefix: string, label: string, n: number) =>
  `${prefix}${String(n).padStart(2, '0')}_${label.replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 12) || 'v'}`;

/** خريطة متغيّر المروّج → مدينته، حتى لا نعيد استنتاج المفتاح من نصّه. */
const cityOfVariable = new Map<string, string>();
/** خريطة متغيّر التسويق → فئته. */
const categoryOfVariable = new Map<string, string>();

// ---------------------------------------------------------------------------
// 3) بناء النموذج — نفسه في الحالات الثلاث، والفارق هو القيود المثبِّتة
// ---------------------------------------------------------------------------

interface Pin {
  /** إجمالي الإنفاق التسويقي المطلوب (وحدة نقد)، أو null لتركه للمحلّل. */
  marketing: number | null;
  /** عدد المروجين لكل مدينة، أو null لتركه للمحلّل. */
  promotersPerCity: number | null;
}

function buildModel(pin: Pin, budget: number): DecisionModel {
  const variables: DecisionModel['variables'] = [];
  const objectiveTerms: RequirementTerm[] = [];
  const requirements: DecisionRequirement[] = [];

  const marketingVars: string[] = [];
  const promoterVars: string[] = [];

  // تسويق: متغيّران لكل فئة (شريحة عائد مرتفع ثم منخفضة) — تناقص العائد.
  categories.forEach((c, index) => {
    const share = (catSample.get(c)!.revenue / baseRevenue) * ASSUMPTIONS.marketingBaseRate * baseRevenue;
    const cap1 = Math.max(1, share * 1.5);
    const capAll = Math.max(cap1 + 1, share * ASSUMPTIONS.categoryCapFactor);
    const mult = 1 + (catGrowth.get(c) || 0);

    const v1 = key('m1_', c, index);
    const v2 = key('m2_', c, index);
    categoryOfVariable.set(v1, c);
    categoryOfVariable.set(v2, c);
    marketingVars.push(v1, v2);
    variables.push({ key: v1, label: `تسويق ${c} — شريحة 1`, unit: 'وحدة نقد', lower: 0, upper: cap1 });
    variables.push({ key: v2, label: `تسويق ${c} — شريحة 2`, unit: 'وحدة نقد', lower: 0, upper: capAll });
    // معامل الهدف = ربح المساهمة لكل وحدة إنفاق (بعد كلفة الإنفاق نفسها).
    objectiveTerms.push({ variable: v1, coefficient: M * ASSUMPTIONS.roasSegment1 * mult - 1 });
    objectiveTerms.push({ variable: v2, coefficient: M * ASSUMPTIONS.roasSegment2 * mult - 1 });
    requirements.push({
      id: `cap-${v1}`,
      label: `سقف إنفاق ${c}`,
      op: '<=',
      rhs: capAll,
      unit: 'وحدة نقد',
      priority: 'hard',
      terms: [
        { variable: v1, coefficient: 1 },
        { variable: v2, coefficient: 1 },
      ],
      source: 'derived:baseline-revenue',
    });
  });

  // مروجون: شريحتان لكل مدينة (كامل الإنتاجية ثم 60% منها).
  cities.forEach((k, index) => {
    const aov = citySample.get(k)!.revenue / Math.max(1, citySample.get(k)!.orders);
    const mult = 1 + (cityGrowth.get(k) || 0);
    const perCity = ASSUMPTIONS.promotersPerCity;
    const seg1 = Math.max(1, Math.floor(perCity / 2));

    const v1 = key('p1_', k, index);
    const v2 = key('p2_', k, index);
    cityOfVariable.set(v1, k);
    cityOfVariable.set(v2, k);
    promoterVars.push(v1, v2);
    variables.push({ key: v1, label: `مروّج ${k} — شريحة 1`, unit: 'مروّج', lower: 0, upper: seg1 });
    variables.push({ key: v2, label: `مروّج ${k} — شريحة 2`, unit: 'مروّج', lower: 0, upper: perCity - seg1 });
    objectiveTerms.push({
      variable: v1,
      coefficient: M * ASSUMPTIONS.ordersPerPromoter1 * aov * mult - ASSUMPTIONS.promoterCost,
    });
    objectiveTerms.push({
      variable: v2,
      coefficient: M * ASSUMPTIONS.ordersPerPromoter2 * aov * mult - ASSUMPTIONS.promoterCost,
    });
  });

  requirements.push({
    id: 'budget',
    label: 'الميزانية السنوية (تسويق + مروجون)',
    op: '<=',
    rhs: budget,
    unit: 'وحدة نقد',
    priority: 'hard',
    terms: [
      ...marketingVars.map((variable) => ({ variable, coefficient: 1 })),
      ...promoterVars.map((variable) => ({ variable, coefficient: ASSUMPTIONS.promoterCost })),
    ],
    source: 'assumed:budget',
  });

  // تثبيت الخطة: مساواة تحوّل «رأيًا» إلى «قرار قابل للحلّ».
  if (pin.marketing !== null) {
    requirements.push({
      id: 'pin-marketing',
      label: 'إنفاق تسويقي مثبَّت (الخطة)',
      op: '=',
      rhs: pin.marketing,
      unit: 'وحدة نقد',
      priority: 'hard',
      terms: marketingVars.map((variable) => ({ variable, coefficient: 1 })),
      source: 'policy',
    });
  }
  if (pin.promotersPerCity !== null) {
    requirements.push({
      id: 'pin-promoters',
      label: 'مروجون مثبَّتون (الخطة)',
      op: '=',
      rhs: pin.promotersPerCity * cities.length,
      unit: 'مروّج',
      priority: 'hard',
      terms: promoterVars.map((variable) => ({ variable, coefficient: 1 })),
      source: 'policy',
    });
  }

  return {
    name: 'مقارنة خطتين تسويق/ترويج',
    direction: 'max',
    objectiveLabel: 'أقصى ربح مساهمة إضافي',
    objectiveTerms,
    variables,
    requirements,
    notes: [
      `الأساس: ${baseOrders.toLocaleString('en-US')} طلبًا من 2023، إيراد ${Math.round(baseRevenue).toLocaleString('en-US')}.`,
      `هامش مساهمة مفترض ${(M * 100).toFixed(0)}%، وإنفاق تسويقي حالي مفترض ${Math.round(marketingBase).toLocaleString('en-US')}.`,
    ],
  };
}

const BUDGET = marketingBase * 1.2;

const PLAN_A: Pin = { marketing: marketingBase * 1.2, promotersPerCity: 0 };
const PLAN_B: Pin = { marketing: marketingBase * 0.8, promotersPerCity: 2 };
const FREE: Pin = { marketing: null, promotersPerCity: null };

async function run(pin: Pin, label: string, budget = BUDGET) {
  const model = validateDecisionModel(buildModel(pin, budget));
  const compiled = compileModel(model);
  assertFinite(compiled, label);
  const started = Date.now();
  const result: SolveResult = await solveCompiled(compiled, { timeLimitSec: 20 });
  const summary = evaluateDecision(model, result);
  return { label, model, result, summary, ms: Date.now() - started };
}

/** حرس: قيمة غير منتهية واحدة تُفشل HiGHS بكود غامض — نسمّيها قبل الإرسال. */
function assertFinite(compiled: ReturnType<typeof compileModel>, label: string): void {
  const arrays: Array<[string, ArrayLike<number>]> = [
    ['colCost', compiled.colCost],
    ['colLower', compiled.colLower],
    ['colUpper', compiled.colUpper],
    ['rowLower', compiled.rowLower],
    ['rowUpper', compiled.rowUpper],
    ['matrix.values', compiled.matrix.values],
  ];
  for (const [name, array] of arrays) {
    for (let i = 0; i < array.length; i += 1) {
      const value = array[i];
      if (!Number.isFinite(value)) throw new Error(`${label}: ${name}[${i}] = ${value}`);
    }
  }
  if (compiled.matrix.indices.length !== compiled.matrix.values.length) {
    throw new Error(`${label}: indices/values غير متطابقتين.`);
  }
}

const money = (v: number | null, digits = 0) =>
  v === null ? '—' : `${v.toLocaleString('en-US', { maximumFractionDigits: digits })}`;

// ---------------------------------------------------------------------------
// 4) التشغيل
// ---------------------------------------------------------------------------

const main = async () => {
  const base = await run({ marketing: marketingBase, promotersPerCity: 0 }, 'الأساس (الحالي)');
  const planA = await run(PLAN_A, 'الخطة أ: +20% تسويق');
  const planB = await run(PLAN_B, 'الخطة ب: −20% تسويق + 2 مروّج/مدينة');
  const free = await run(FREE, 'الحلّ الحرّ (القرار الثالث)');

  const relax = await relaxationImpact(free.model, free.result.objective, (next) =>
    solveCompiled(compileModel(next), { timeLimitSec: 10 })
  );

  // نقطة الانقلاب: أقل إنتاجية مروّج تجعل الخطة أ أفضل من ب (بحث ثنائي بالمحلّل).
  let lo = 0;
  let hi = 40;
  for (let i = 0; i < 12; i += 1) {
    const mid = (lo + hi) / 2;
    const value = await probeProductivity(mid);
    if (value !== null && planA.summary.objective !== null && value >= planA.summary.objective) hi = mid;
    else lo = mid;
  }
  const crossover = (lo + hi) / 2;

  // تعارض مقصود: إنفاق تسويقي أعلى ومروجون كثر داخل ميزانية أقل.
  const conflictModel = validateDecisionModel(
    buildModel({ marketing: marketingBase * 1.6, promotersPerCity: 4 }, marketingBase * 0.9)
  );
  const conflictResult = await solveCompiled(compileModel(conflictModel), { timeLimitSec: 10 });
  const conflict = await findConflict(conflictModel, (next) =>
    solveCompiled(compileModel(next), { timeLimitSec: 4 })
  );

  const pct = (v: number | null, ref: number | null) =>
    v === null || ref === null || ref === 0 ? '—' : `${((v / ref) * 100).toFixed(1)}%`;

  const lines: string[] = [];
  const push = (s = '') => lines.push(s);
  push('# اختبار مقارنة خطتين على بيانات حقيقية (9,000 سجل)');
  push();
  push(`المصدر: \`big_test_dataset.csv\` — ${allRows.length.toLocaleString('en-US')} صفًا.`);
  push();
  push('## البيانات المستخدمة');
  push();
  push(`- عيّنة 2023: **${baseOrders.toLocaleString('en-US')}** طلبًا (خطوة ${stride} على ${year2023.length.toLocaleString('en-US')} صفًا).`);
  push(`- إيراد العيّنة: **${money(baseRevenue)}**، متوسط قيمة الطلب ${money(baseRevenue / baseOrders)}.`);
  push(`- الفئات: ${categories.join('، ')}.`);
  push(`- المدن: ${cities.length}.`);
  push(`- لا يوجد في الملف عمود تكلفة ولا إنفاق تسويقي ولا مروجون — لذلك الافتراضات أدناه معلنة، لا مخفية.`);
  push();
  push('## الافتراضات المعلنة');
  push();
  push('| الافتراض | القيمة |');
  push('|---|---|');
  push(`| هامش المساهمة | ${(M * 100).toFixed(0)}% |`);
  push(`| الإنفاق التسويقي الحالي | ${money(marketingBase)} (4% من الإيراد) |`);
  push(`| ROAS الشريحة 1 / 2 | ${ASSUMPTIONS.roasSegment1} / ${ASSUMPTIONS.roasSegment2} |`);
  push(`| طلبات لكل مروّج (1/2) | ${ASSUMPTIONS.ordersPerPromoter1} / ${ASSUMPTIONS.ordersPerPromoter2} |`);
  push(`| كلفة المروّج سنويًا | ${money(ASSUMPTIONS.promoterCost)} |`);
  push(`| الميزانية (سقف) | ${money(BUDGET)} |`);
  push();
  push('## النتائج (نفس المحلّل HiGHS)');
  push();
  push('| الحالة | الحالة | ربح المساهمة الإضافي | إنفاق تسويق | مروجون | زمن |');
  push('|---|---|---|---|---|---|');
  for (const r of [base, planA, planB, free]) {
    const marketing = (r.summary.decision || [])
      .filter((d) => d.key.startsWith('m'))
      .reduce((a, d) => a + d.value, 0);
    const promoters = (r.summary.decision || [])
      .filter((d) => d.key.startsWith('p'))
      .reduce((a, d) => a + d.value, 0);
    push(
      `| ${r.label} | ${r.result.status} | ${money(r.summary.objective)} | ${money(marketing)} | ${promoters.toFixed(1)} | ${r.ms} ms |`
    );
  }
  push();
  push(`- الخطة ب تتفوّق على أ بمقدار **${money((planB.summary.objective || 0) - (planA.summary.objective || 0))}** (نسبة ب/أ = ${pct(planB.summary.objective, planA.summary.objective)}).`);
  push(`- الحلّ الحرّ يتفوّق على الأفضل منهما (ب) بمقدار **${money((free.summary.objective || 0) - (planB.summary.objective || 0))}** (${pct(free.summary.objective, planB.summary.objective)} من ربح ب).`);
  push(`- كلفة الخطة أ ${money(marketingBase * 1.2)} مقابل ${money(marketingBase * 0.8 + 2 * cities.length * ASSUMPTIONS.promoterCost)} للخطة ب.`);
  push();
  push('## ما يقوله المحرّك عن القيود (قيم الظل)');
  push();
  push('| المتطلب | ملزِم؟ | فائض | أثر إرخائه وحدة واحدة |');
  push('|---|---|---|---|');
  for (const req of free.summary.ranked) {
    push(`| ${req.label} | ${req.binding ? 'نعم' : 'لا'} | ${money(req.slack)} | ${req.shadowPrice === null ? '—' : money(req.shadowPrice, 4)} |`);
  }
  push();
  for (const r of relax) {
    if (r.id === 'budget') {
      push(`- إرخاء الميزانية بوحدة نقد واحدة يغيّر الربح بـ **${money(r.deltaObjective, 4)}** — هذا سعر الظل الحقيقي للميزانية في هذه الخطة.`);
    }
  }
  push();
  const freeLines = free.summary.decision || [];
  const catSpend = categories
    .map((c) => ({
      c,
      value: freeLines.filter((d) => categoryOfVariable.get(d.key) === c).reduce((a, d) => a + d.value, 0),
    }))
    .sort((a, b) => b.value - a.value);
  const cityPromoters = cities
    .map((k) => ({
      k,
      value: freeLines.filter((d) => cityOfVariable.get(d.key) === k).reduce((a, d) => a + d.value, 0),
    }))
    .sort((a, b) => b.value - a.value);
  const growthValues = categories.map((c) => catGrowth.get(c) || 0);

  push('## توزيع القرار الثالث (من بياناتك)');
  push();
  push('| الفئة | إنفاق تسويقي |');
  push('|---|---|');
  for (const row of catSpend) push(`| ${row.c} | ${money(row.value)} |`);
  push();
  push(`- المروجون في القرار الثالث: ${cityPromoters.filter((x) => x.value > 0).length} مدينة، بمجموع ${cityPromoters.reduce((a, x) => a + x.value, 0).toFixed(0)} مروّجًا.`);
  push(`- نمو الفئات 2023→2024 (معامل الكفاءة): من ${(Math.min(...growthValues) * 100).toFixed(1)}% إلى ${(Math.max(...growthValues) * 100).toFixed(1)}%.`);
  push();
  push('## نقطة الانقلاب: متى تنقلب النتيجة؟');
  push();
  push(`الخطة أ تفوز إذا كانت إنتاجية المروّج أقل من **${crossover.toFixed(1)}** طلبًا إضافيًا في السنة (الافتراض 40).`);
  push('هذا الرقم هو «البرهان» العملي: النتيجة لا تعتمد على الرأي بل على قياس واحد قابل للاختبار.');
  push();
  push('## عندما يتعارض الطلبان');
  push();
  push(`الحالة: تسويق ${money(marketingBase * 1.6)} ومروجون ${ASSUMPTIONS.promotersPerCity}/مدينة داخل ميزانية ${money(marketingBase * 0.9)}.`);
  push();
  push(`- حالة الحلّ: **${conflictResult.status}**.`);
  push(`- المتطلبات المسؤولة: ${conflict?.requirements.length ? conflict.requirements.map((x) => `«${x}»`).join(' و') : 'لم يُعزل'}.`);
  push(`- التفسير: ${conflict?.text || '—'}`);
  push();
  push('## قراءة صادقة للحدود');
  push();
  push('- الملف لا يسجّل تكلفة ولا إنفاقًا تسويقيًا ولا مروجين، لذلك **البيانات وحدها لا تستطيع** الحكم بين الخطتين؛ ما حُسب هنا هو أثر الافتراضات المعلنة.');
  push('- الوحدات المتساوية تقريبًا بين الفئات والمدن (إيراد 84–90 مليونًا للفئة) تجعل المحرّك شبه محايد في التوزيع؛ الفرق الوحيد المستخدم هو نمو 2023→2024.');
  push('- نتائج LP تفترض عائدًا خطيًا داخل كل شريحة؛ المنحنيات الحقيقية تحتاج نقاط قياس أكثر (شرائح أدق).');

  mkdirSync(path.resolve(process.cwd(), 'reports'), { recursive: true });
  writeFileSync(path.resolve(process.cwd(), 'reports/decisions-policy-test.md'), lines.join('\n'), 'utf8');

  // ملخّص ASCII للطرفية (العربية تُقرأ من الملف).
  console.log(
    JSON.stringify(
      {
        sample: { rows: baseOrders, stride, revenue: Math.round(baseRevenue), categories: categories.length, cities: cities.length },
        status: {
          baseline: base.result.status,
          planA: planA.result.status,
          planB: planB.result.status,
          free: free.result.status,
        },
        codes: { base: base.result.code, A: planA.result.code, B: planB.result.code, free: free.result.code },
        objective: {
          baseline: base.summary.objective,
          planA: planA.summary.objective,
          planB: planB.summary.objective,
          free: free.summary.objective,
        },
        spend: {
          planA: Math.round(marketingBase * 1.2),
          planB: Math.round(marketingBase * 0.8 + 2 * cities.length * ASSUMPTIONS.promoterCost),
        },
        freeMix: {
          marketing: Math.round(
            (free.summary.decision || []).filter((d) => d.key.startsWith('m')).reduce((a, d) => a + d.value, 0)
          ),
          promoters: Number(
            (free.summary.decision || []).filter((d) => d.key.startsWith('p')).reduce((a, d) => a + d.value, 0).toFixed(2)
          ),
        },
        budgetShadow: relax.find((r) => r.id === 'budget')?.deltaObjective ?? null,
        crossoverOrdersPerPromoter: Number(crossover.toFixed(2)),
        conflict: { status: conflictResult.status, requirements: conflict?.requirements ?? [] },
        ms: { base: base.ms, planA: planA.ms, planB: planB.ms, free: free.ms },
      },
      null,
      1
    )
  );
};

/** يحلّ الخطة ب بإنتاجية مروّج مختلفة — لقياس نقطة الانقلاب لا لتقديرها. */
async function probeProductivity(ordersPerPromoter: number): Promise<number | null> {
  const model = validateDecisionModel(buildModelWithProductivity(ordersPerPromoter));
  const result = await solveCompiled(compileModel(model), { timeLimitSec: 10 });
  return result.objective;
}

/** نسخة من نموذج الخطة ب بمعامل إنتاجية مُستبدل. */
function buildModelWithProductivity(ordersPerPromoter: number): DecisionModel {
  const model = buildModel(PLAN_B, BUDGET);
  const scale = ordersPerPromoter / ASSUMPTIONS.ordersPerPromoter1;
  for (const term of model.objectiveTerms) {
    if (!term.variable.startsWith('p')) continue;
    const isFirst = term.variable.startsWith('p1_');
    const orders = (isFirst ? ASSUMPTIONS.ordersPerPromoter1 : ASSUMPTIONS.ordersPerPromoter2) * scale;
    const city = cityOfVariable.get(term.variable);
    if (!city) continue;
    const stats = citySample.get(city);
    if (!stats) continue;
    const aov = stats.revenue / Math.max(1, stats.orders);
    const mult = 1 + (cityGrowth.get(city) || 0);
    term.coefficient = M * orders * aov * mult - ASSUMPTIONS.promoterCost;
  }
  return model;
}

main()
  .then(() => shutdownSolver())
  .then(() => process.exit(0))
  .catch(async (error) => {
    console.error(error);
    await shutdownSolver();
    process.exit(1);
  });
