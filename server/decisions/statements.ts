/**
 * قرارات المستخدم: صفوف صريحة (رافعة، اتجاه، نسبة، هدف) هي مصدر الحساب،
 * وجملة مكتوبة تُستخدم فقط لملء هذه الصفوف.
 *
 * القاعدة: لا رقم بلا مصدر. كل مرونة إمّا مقدّرة من صفوف المستخدم (log-log مع
 * R² وعدد الصفوف) أو افتراض معلن +0.25%؛ وكل هدف يعود بمصدره، وإن خالف
 * اتجاهُ البيانات الاتجاهَ المرغوب قيل ذلك صراحةً.
 */

export type StatementMetricId = 'staff' | 'productivity' | 'profit' | 'sales' | 'marketing' | 'cost' | 'hours';

interface MetricSpec {
  id: StatementMetricId;
  ar: string;
  /** ما يُذكر في الجملة. */
  mention: RegExp;
  /** العمود الذي يطابقه في بيانات المستخدم. */
  column: RegExp;
}

/** ترتيب القائمة مهم: الأدقّ أولًا (الإنتاجية قبل إنتاج). */
const METRICS: MetricSpec[] = [
  { id: 'productivity', ar: 'الإنتاجية', mention: /نتاجي|productiv/i, column: /productiv|output|انتاجي|نتاجي/i },
  { id: 'staff', ar: 'عدد الموظفين', mention: /موظف|عمال|عاملين|فريق|طاقم|staff|employ|headcount/i, column: /staff|employ|headcount|worker|موظف|عمال|طاقم/i },
  { id: 'marketing', ar: 'الحملات التسويقية', mention: /تسويق|حمل|اعلان|marketing|campaign|advert/i, column: /market|campaign|advert|spend|تسويق|حمل|اعلان/i },
  // «الأرباح» جمع لا يتضمن «ربح» متصلة: يجب مطابقة الجمع صراحةً.
  { id: 'profit', ar: 'الأرباح', mention: /ربح|ارباح|profit|margin/i, column: /profit|margin|ربح|ارباح|رباح|هامش/i },
  { id: 'sales', ar: 'المبيعات', mention: /مبيعات|ايراد|sales|revenue/i, column: /sales|revenue|مبيعات|ايراد/i },
  { id: 'cost', ar: 'التكاليف', mention: /تكلف|مصاريف|نفقات|cost|expense/i, column: /cost|expense|تكلف|مصروف/i },
  { id: 'hours', ar: 'ساعات العمل', mention: /ساعات|hours|attendance/i, column: /hours|ساعات/i },
];

const UP = /زياد|رفع|تحسين|تعزيز|نمو|increase|raise|boost|grow|improve|higher/;
const DOWN = /تقليل|تقليص|خفض|تخفيض|انقاص|انخفاض|يقلل|تقلل|ينخفض|تنخفض|reduce|decrease|cut|lower|drop/;
const DIRECTION = new RegExp(`(${UP.source})|(${DOWN.source})`, 'g');
/** فعل يربط الروافع بالأهداف: «تقليل الموظفين **يزيد** الإنتاجية». */
const LINK = /يزيد|تزيد|يقلل|تقلل|يرفع|ترفع|يحسن|تحسن|يعزز|تعزز|يؤدي|تؤدي|increase|raise|improve|boost/i;

const normalize = (value: string): string =>
  String(value || '')
    .replace(/[\u064B-\u0652\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    // أرقام هندية ونسبة عربية: «٣٠٪» تعني 30%.
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/٪/g, '%')
    .replace(/\s+/g, ' ')
    .trim();

export interface StatementLever {
  metric: StatementMetricId;
  label: string;
  column: string | null;
  direction: 'up' | 'down';
  changePct: number;
}

export interface StatementTarget {
  metric: StatementMetricId;
  label: string;
  column: string | null;
  /** الاتجاه الذي تدّعيه الجملة (فرضية تُختبر على البيانات). */
  direction: 'up' | 'down';
}

export interface ParsedStatement {
  text: string;
  levers: StatementLever[];
  targets: StatementTarget[];
  notes: string[];
}

/** آخر كلمة اتجاه بين موضعين — اتجاه الرافعة لا يُنسب إلى الهدف بعد فعل الربط. */
function directionBetween(text: string, from: number, at: number): 'up' | 'down' | null {
  let result: 'up' | 'down' | null = null;
  for (const match of text.matchAll(DIRECTION)) {
    const index = match.index ?? 0;
    if (index < from) continue;
    if (index >= at) break;
    result = match[2] ? 'down' : 'up';
  }
  return result;
}

/**
 * النسبة التي تخص هذا المقياس: أول نسبة **بعده** قبل فعل الربط (‏«الحملات
 * التسويقية 25%»)، وإلا أقرب نسبة قبله (‏«خفض 15% من الموظفين»).
 * قراءة النسبة من نافذة حول المقياس نسبت 15% إلى التسويق لأنها سبقته.
 */
function percentFor(text: string, at: number): number | null {
  const forward = text.slice(at, Math.min(text.length, at + 45));
  const link = forward.search(LINK);
  const head = link >= 0 ? forward.slice(0, link) : forward;
  const after = head.match(/(\d+(?:[.,]\d+)?)\s*%/);
  const before = text.slice(Math.max(0, at - 30), at).match(/(\d+(?:[.,]\d+)?)\s*%/g);
  const raw = after ? after[1] : before ? before[before.length - 1].replace(/[^\d.,]/g, '') : null;
  if (raw === null) return null;
  const value = Number(raw.replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? Math.min(90, value) : null;
}

interface Mention {
  metric: MetricSpec;
  index: number;
  direction: 'up' | 'down' | null;
  pct: number | null;
  column: string | null;
}

/** ذكر واحد لكل مقياس: الصفوف تُراجع يدويًا، فلا حاجة لتكرار الذكر. */
function mentionsIn(text: string, columns: string[]): Mention[] {
  const found: Mention[] = [];
  for (const metric of METRICS) {
    const match = new RegExp(metric.mention.source, 'i').exec(text);
    if (!match) continue;
    found.push({
      metric,
      index: match.index,
      direction: directionBetween(text, 0, match.index),
      pct: percentFor(text, match.index),
      column: columns.find((column) => metric.column.test(normalizeColumn(column))) || null,
    });
  }
  return found.sort((a, b) => a.index - b.index);
}

/**
 * قراءة جملة قرار — مدخل مساعد يملأ الصفوف، لا حكم نهائي.
 * ما قبل فعل الربط = روافع، وما بعده = أهداف. وبلا فعل ربط: أول مقياس رافعة
 * والباقي أهداف، مع ملاحظة صريحة لأن هذا تخمين.
 */
export function parseDecisionStatement(raw: string, columns: string[], defaultChangePct = 20): ParsedStatement {
  const text = normalize(raw);
  const notes: string[] = [];
  const mentions = mentionsIn(text, columns);
  if (!mentions.length) {
    return { text: raw, levers: [], targets: [], notes: ['لم أتعرّف على أي مقياس معروف (موظفين، إنتاجية، أرباح، مبيعات، تسويق، تكاليف، ساعات).'] };
  }

  const link = LINK.exec(text);
  const splitAt = link ? link.index : null;
  const linkDirection: 'up' | 'down' = link && DOWN.test(link[0]) ? 'down' : 'up';
  const leverMentions = splitAt === null ? mentions.slice(0, 1) : mentions.filter((item) => item.index < splitAt);
  const targetMentions = splitAt === null ? mentions.slice(1) : mentions.filter((item) => item.index >= splitAt);
  if (splitAt === null) {
    notes.push('لم أجد فعل ربط (يزيد/يقلل…) — أخذت أول مقياس رافعة والباقي أهدافًا؛ راجع الصفوف.');
  }

  const levers: StatementLever[] = leverMentions.map((item) => {
    if (!item.column) notes.push(`لا عمود يطابق «${item.metric.ar}» — أثره افتراض معلن، لا قياس.`);
    return {
      metric: item.metric.id,
      label: item.metric.ar,
      column: item.column,
      direction: item.direction || 'up',
      changePct: item.pct ?? defaultChangePct,
    };
  });

  const targets: StatementTarget[] = targetMentions.map((item) => {
    if (!item.column) notes.push(`لا عمود يطابق الهدف «${item.metric.ar}» — اختر هدفًا في الصفوف.`);
    return {
      metric: item.metric.id,
      label: item.metric.ar,
      column: item.column,
      // من فعل الربط إلى الهدف فقط: «تقليل» قبل الربط تصف الرافعة لا الهدف.
      direction: directionBetween(text, splitAt ?? 0, item.index) || linkDirection,
    };
  });

  if (!levers.length) notes.push('لم أجد رافعة قبل فعل الربط؛ اكتب مثلًا: «زيادة الموظفين تزيد الإنتاجية».');
  if (!targets.length) notes.push('لم أجد هدفًا بعد فعل الربط؛ اكتب مثلًا: «… تزيد الإنتاجية والأرباح».');

  return { text: raw, levers, targets, notes };
}

// ---------------------------------------------------------------------------
// تقدير المرونة من بيانات المستخدم
// ---------------------------------------------------------------------------
export interface ElasticityEstimateRow {
  lever: string;
  target: string;
  /** % تغيّر الهدف لكل 1% تغيّر الرافعة. */
  value: number;
  r2: number;
  n: number;
  source: 'measured' | 'assumed';
  note: string;
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
};
const mean = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const round = (value: number, digits = 4): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/** مرونة log-log مع R²؛ تُرفض إن لم يتغيّر المحرّك أو قلّت الصفوف. */
function logElasticity(rows: Array<Record<string, unknown>>, lever: string, target: string): { value: number; r2: number; n: number } | null {
  const pairs: Array<{ x: number; y: number }> = [];
  for (const row of rows) {
    const x = num(row[lever]);
    const y = num(row[target]);
    if (Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0) pairs.push({ x: Math.log(x), y: Math.log(y) });
  }
  if (pairs.length < 8) return null;
  const xs = pairs.map((pair) => pair.x);
  const ys = pairs.map((pair) => pair.y);
  const mx = mean(xs);
  const my = mean(ys);
  const sxx = xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  if (sxx < 1e-12) return null;
  const slope = xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0) / sxx;
  const intercept = my - slope * mx;
  const sse = xs.reduce((sum, x, i) => sum + (ys[i] - (intercept + slope * x)) ** 2, 0);
  const sst = ys.reduce((sum, x) => sum + (x - my) ** 2, 0);
  return { value: slope, r2: sst > 1e-12 ? 1 - sse / sst : 0, n: pairs.length };
}

export function estimateLeverElasticity(
  rows: Array<Record<string, unknown>>,
  leverColumn: string | null,
  targetColumn: string
): ElasticityEstimateRow {
  if (!leverColumn) {
    return {
      lever: leverColumn || '—', target: targetColumn,
      value: 0.25, r2: 0, n: 0, source: 'assumed',
      note: 'لا عمود للرافعة في بياناتك: افتراض +0.25% لكل 1% (معلن، غير مقدَّر).',
    };
  }
  const measured = logElasticity(rows, leverColumn, targetColumn);
  if (!measured) {
    return {
      lever: leverColumn, target: targetColumn,
      value: 0.25, r2: 0, n: 0, source: 'assumed',
      note: 'تعذّر التقدير (أقل من 8 صفوف صالحة أو الرافعة ثابتة): افتراض +0.25% معلن.',
    };
  }
  return {
    lever: leverColumn, target: targetColumn,
    value: round(measured.value, 4), r2: round(measured.r2, 4), n: measured.n,
    source: 'measured',
    note: measured.r2 < 0.1
      ? 'العلاقة ضعيفة التفسير (R²<0.1): الرقم قياس لكنه لا يكفي للتنبؤ وحده.'
      : 'مرونة مقدّرة من صفوفك (log-log).',
  };
}

// ---------------------------------------------------------------------------
// التقييم: محرّك واحد للصفوف الصريحة وللجمل
// ---------------------------------------------------------------------------
export type TargetSource = 'measured' | 'partial' | 'assumed';

export interface ScenarioTargetEffect {
  metric: string;
  label: string;
  direction: 'up' | 'down';
  /** الاتجاه المرغوب: انخفاض التكاليف أفضل، وارتفاع الأرباح أفضل. */
  desired: 'up' | 'down';
  changePct: number;
  /** التغيّر بالاتجاه المرغوب — هو ما تدخل به الدرجة. */
  alignedPct: number;
  /** مصدر الرقم: مقيس من صفوفك أم افتراض معلن. */
  source: TargetSource;
  /** هل اتجاه البيانات يوافق ما ادّعاه المستخدم/الجملة؟ */
  matchesClaim: boolean;
  column: string | null;
}

export interface ScenarioLeverEffect {
  metric: string;
  label: string;
  direction: 'up' | 'down';
  changePct: number;
  column: string | null;
  contributionPct: number;
  source: 'measured' | 'assumed';
}

export interface ScenarioResult {
  index: number;
  text: string;
  levers: ScenarioLeverEffect[];
  targets: ScenarioTargetEffect[];
  /** متوسط موزون للتغيّر بالاتجاه المرغوب (الأرباح والمبيعات بوزن 2). */
  scorePct: number;
  confidence: TargetSource;
  feasible: boolean;
  notes: string[];
  forecast: Array<{ period: number; baseline: number; expected: number; low: number; high: number }>;
  forecastTarget: { metric: string; label: string; column: string } | null;
}

export interface StatementsReport {
  winnerIndex: number | null;
  scenarios: ScenarioResult[];
  proof: string[];
  elasticity: ElasticityEstimateRow[];
  basis: { rows: number; columns: string[]; horizon: number; changePct: number };
  notes: string[];
}

/**
 * أسماء الأعمدة العربية تحمل همزات (إيراد/أعطال/إنتاجية): بلا تطبيعها يسقط
 * وزن ×2 عن «الإيراد» وتُقرأ «الأعطال» كأن ارتفاعها مكسب.
 */
const normalizeColumn = (name: string): string =>
  String(name || '')
    .replace(/[\u064B-\u0652\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .toLowerCase();

const TARGET_WEIGHT: Partial<Record<StatementMetricId, number>> = { profit: 2, sales: 2 };
// يشمل الجموع العربية («الأرباح» ليست «ربح» متصلة) وإلا سقط وزن ×2 بصمت.
const PROFIT_LIKE_COLUMN = /profit|margin|revenue|sales|ربح|ارباح|رباح|هامش|مبيعات|ايراد/i;
const weightOfTarget = (metric: string, column: string | null): number =>
  TARGET_WEIGHT[metric as StatementMetricId] ?? (PROFIT_LIKE_COLUMN.test(normalizeColumn(column || metric)) ? 2 : 1);

// الفاقد والتسرّب والأعطال والشكاوى في بيانات المياه كلفة: انخفاضها تحسين.
const DOWN_IS_BETTER = /cost|expense|spend|waste|defect|churn|leak|loss|complaint|breakdown|outage|تكلف|مصاريف|نفقات|مصروف|هدر|تالف|مخزون|فاقد|مفقود|تسرب|تسريب|ضائعة|شكوى|شكاوى|اعطال|عطل|انقطاع|خسار/i;
const desiredDirectionOf = (metric: string, column: string | null): 'up' | 'down' =>
  DOWN_IS_BETTER.test(normalizeColumn(column || metric)) ? 'down' : 'up';

interface ScenarioRowInput {
  leverColumn: string | null;
  leverLabel: string;
  leverMetric: string;
  leverDirection: 'up' | 'down';
  changePct: number;
  targetColumn: string | null;
  targetLabel: string;
  targetMetric: string;
  targetDirection: 'up' | 'down';
}

interface ScenarioDraft {
  index: number;
  text: string;
  rows: ScenarioRowInput[];
  notes: string[];
  claim: 'statement' | 'expectation';
  horizon: number;
  /** عمود غير موجود في بيانات المستخدم: غير قابل للحساب، لا استبدال صامت. */
  invalid?: boolean;
}

const signedChange = (row: ScenarioRowInput): number => (row.leverDirection === 'up' ? row.changePct : -row.changePct);
const targetKey = (label: string, column: string | null) => `${label}|${column || '—'}`;
const combineSource = (current: TargetSource | undefined, next: 'measured' | 'assumed'): TargetSource =>
  !current ? next : current === next ? current : 'partial';

/** مجمّع واحد: الصفوف ← أثر على الأهداف ← درجة ← توقّع. */
function assembleScenario(
  draft: ScenarioDraft,
  dataRows: Array<Record<string, unknown>>,
  estimates: ElasticityEstimateRow[]
): ScenarioResult {
  const notes = [...draft.notes];
  const targets: Array<{ metric: string; label: string; column: string | null; direction: 'up' | 'down' }> = [];
  for (const row of draft.rows) {
    if (targets.some((target) => targetKey(target.label, target.column) === targetKey(row.targetLabel, row.targetColumn))) continue;
    targets.push({ metric: row.targetMetric, label: row.targetLabel, column: row.targetColumn, direction: row.targetDirection });
  }
  if (!targets.length) notes.push('لا هدف في هذا القرار — اختر هدفًا في الصفوف، فلن يُخمَّن بدلًا منك.');

  const totalWeight = targets.reduce((sum, target) => sum + weightOfTarget(target.metric, target.column), 0) || 1;
  const estimatesByKey = new Map<string, ElasticityEstimateRow>();
  const estimateFor = (leverColumn: string | null, targetColumn: string | null): ElasticityEstimateRow => {
    const key = `${leverColumn || '—'}|${targetColumn || '—'}`;
    const cached = estimatesByKey.get(key);
    if (cached) return cached;
    const next = estimateLeverElasticity(dataRows, leverColumn, targetColumn || '');
    estimatesByKey.set(key, next);
    if (!estimates.some((row) => row.lever === next.lever && row.target === next.target)) estimates.push(next);
    return next;
  };

  const leverEffects = new Map<string, ScenarioLeverEffect>();
  const targetTotals = new Map<string, number>();
  const alignedTotals = new Map<string, number>();
  const targetSources = new Map<string, TargetSource>();
  let totalWeighted = 0;

  for (const row of draft.rows) {
    const targetColumn = row.targetColumn;
    const estimate = estimateFor(row.leverColumn, targetColumn);
    const change = estimate.value * signedChange(row);
    const weight = weightOfTarget(row.targetMetric, targetColumn);
    // التحسّن = التغيّر في الاتجاه المرغوب، لا مجرد ارتفاع.
    const aligned = change * (desiredDirectionOf(row.targetMetric, targetColumn) === 'up' ? 1 : -1);
    const key = targetKey(row.targetLabel, targetColumn);
    totalWeighted += aligned * weight;
    targetTotals.set(key, (targetTotals.get(key) || 0) + change);
    alignedTotals.set(key, (alignedTotals.get(key) || 0) + aligned);
    targetSources.set(key, combineSource(targetSources.get(key), estimate.source));

    const leverKey = `${row.leverLabel}|${row.leverColumn || '—'}|${row.leverDirection}|${row.changePct}`;
    const existing = leverEffects.get(leverKey);
    if (existing) {
      existing.contributionPct = round(existing.contributionPct + (aligned * weight) / totalWeight, 2);
      if (estimate.source === 'measured') existing.source = 'measured';
    } else {
      leverEffects.set(leverKey, {
        metric: row.leverMetric,
        label: row.leverLabel,
        direction: row.leverDirection,
        changePct: row.changePct,
        column: row.leverColumn,
        contributionPct: round((aligned * weight) / totalWeight, 2),
        source: estimate.source,
      });
    }
  }

  const targetEffects: ScenarioTargetEffect[] = targets.map((target) => {
    const key = targetKey(target.label, target.column);
    const changePct = round(targetTotals.get(key) || 0, 2);
    const desired = desiredDirectionOf(target.metric, target.column);
    const matchesClaim = target.direction === 'up' ? changePct >= 0 : changePct <= 0;
    if (target.direction !== desired) {
      notes.push(`«${target.label}» يُفضّل ${desired === 'up' ? 'ارتفاعه' : 'انخفاضه'} — الدرجة تُحسب على الاتجاه المرغوب لا على اتجاه الادّعاء.`);
    }
    if (!matchesClaim) {
      notes.push(
        `بياناتك تقول عكس ${draft.claim === 'statement' ? 'ادّعاء الجملة' : 'توقّعك'} في «${target.label}»: ${changePct > 0 ? '+' : ''}${changePct}% بينما ${draft.claim === 'statement' ? 'الجملة تدّعي' : 'توقّعتَ'} ${target.direction === 'up' ? 'زيادة' : 'انخفاضًا'}.`
      );
    }
    return {
      metric: target.metric,
      label: target.label,
      direction: target.direction,
      desired,
      changePct,
      alignedPct: round(alignedTotals.get(key) || 0, 2),
      source: targetSources.get(key) || 'assumed',
      matchesClaim,
      column: target.column,
    };
  });

  const infeasible = draft.invalid === true || draft.rows.some((row) => row.leverDirection === 'down' && row.changePct > 50);
  if (draft.rows.some((row) => row.leverDirection === 'down' && row.changePct > 50)) {
    notes.push('خفض أكثر من 50% في رافعة واحدة يُعدّ غير قابل للتنفيذ (حدّ أدنى معلن).');
  }

  const usedEstimates = [...estimatesByKey.values()];
  const measured = usedEstimates.filter((row) => row.source === 'measured').length;
  const confidence: TargetSource = !usedEstimates.length || measured === 0 ? 'assumed' : measured === usedEstimates.length ? 'measured' : 'partial';

  // التوقّع: أول هدف له عمود، وأثره موزّع خطيًّا بالتساوي على الفترات.
  const forecastTarget = targets.find((target) => target.column) || null;
  let forecast: ScenarioResult['forecast'] = [];
  let forecastMeta: ScenarioResult['forecastTarget'] = null;
  if (forecastTarget?.column) {
    const column = forecastTarget.column;
    const values = dataRows.map((row) => num(row[column])).filter(Number.isFinite);
    const baseline = values.length ? mean(values) : 0;
    const effect = targetEffects.find((item) => targetKey(item.label, item.column) === targetKey(forecastTarget.label, column))?.changePct ?? 0;
    const band = confidence === 'measured' ? 0.3 : 0.6;
    forecast = Array.from({ length: draft.horizon }, (_, i) => {
      const applied = (effect * (i + 1)) / draft.horizon;
      // الأثر قد يكون سالبًا: الحدّان يُرتّبان بالحدّ الأدنى والأعلى لا بمعامل التوسيع.
      const a = applied * (1 - band);
      const b = applied * (1 + band);
      return {
        period: i + 1,
        baseline: round(baseline, 2),
        expected: round(baseline * (1 + applied / 100), 2),
        low: round(baseline * (1 + Math.min(a, b) / 100), 2),
        high: round(baseline * (1 + Math.max(a, b) / 100), 2),
      };
    });
    forecastMeta = { metric: forecastTarget.metric, label: forecastTarget.label, column };
  }

  return {
    index: draft.index,
    text: draft.text,
    levers: [...leverEffects.values()],
    targets: targetEffects,
    scorePct: round(totalWeighted / totalWeight, 2),
    confidence,
    feasible: !infeasible && draft.rows.length > 0 && targets.length > 0,
    notes,
    forecast,
    forecastTarget: forecastMeta,
  };
}

function buildProof(report: Omit<StatementsReport, 'proof'>, claim: 'statement' | 'expectation'): string[] {
  const winner = report.winnerIndex === null ? null : report.scenarios.find((scenario) => scenario.index === report.winnerIndex) || null;
  if (!winner) {
    return [
      claim === 'statement'
        ? 'لا قرار قابل للمقارنة: كل الجمل تحتاج رافعة وهدفًا معروفين (% خفض ≤ 50%).'
        : 'لا قرار قابل للمقارنة: يحتاج كل قرار صفًا صالحًا (رافعة، اتجاه، نسبة، هدف) بحدّ خفض ≤ 50%.',
    ];
  }
  const proof = [
    `القرار الأنسب رقم ${winner.index + 1}: درجة ${winner.scorePct > 0 ? '+' : ''}${winner.scorePct}% باتجاه التحسّن، بمصدر «${
      winner.confidence === 'measured' ? 'مقيس من بياناتك' : winner.confidence === 'partial' ? 'جزئي القياس' : 'افتراض معلن'
    }».`,
  ];
  const top = [...winner.levers].sort((a, b) => Math.abs(b.contributionPct) - Math.abs(a.contributionPct))[0];
  if (top) {
    proof.push(
      `الرافعة الأكثر أثرًا: «${top.label}» ${top.direction === 'up' ? '+' : '−'}${top.changePct}% بإسهام ${top.contributionPct > 0 ? '+' : ''}${top.contributionPct}% في الدرجة (${top.source === 'measured' ? 'مقيسة' : 'افتراض معلن'}).`
    );
  }
  for (const target of winner.targets) {
    proof.push(
      `«${target.label}»: ${target.changePct > 0 ? '+' : ''}${target.changePct}% — المطلوب ${target.desired === 'up' ? 'ارتفاعه' : 'انخفاضه'}، فيُحسب ${target.alignedPct > 0 ? '+' : ''}${target.alignedPct}% (${target.source === 'measured' ? 'مقيس' : target.source === 'partial' ? 'قياس جزئي' : 'افتراض معلن'}) ${
        target.matchesClaim ? `— يوافق ما ${claim === 'statement' ? 'ادّعته الجملة' : 'توقّعته'}` : '— يخالف ما ادّعيته (البيانات تسبق الرأي)'
      }.`
    );
  }
  proof.push(
    winner.confidence === 'measured'
      ? `مقيسة على ${report.basis.rows.toLocaleString('en-US')} صفًا، والأوزان: الأرباح والمبيعات ×2.`
      : 'بعض المرونات افتراض معلن — لا تُقرأ النتيجة كقياس كامل.'
  );
  return proof;
}

const numericColumnList = (rows: Array<Record<string, unknown>>, columns: string[]): string[] =>
  columns.filter((column) => {
    const values = rows.map((row) => num(row[column])).filter(Number.isFinite);
    return values.length >= Math.max(3, Math.floor(rows.length * 0.5));
  });

export interface EvaluateInput {
  rows: Array<Record<string, unknown>>;
  columns: string[];
  statements: string[];
  horizon?: number;
  changePct?: number;
}

/** مسار الجمل: يقرأ ثم يملأ صفوفًا — نفس المحرّك ونفس الصدق. */
export function evaluateStatements(input: EvaluateInput): StatementsReport {
  const rows = Array.isArray(input.rows) ? input.rows : [];
  const allColumns = input.columns || [];
  const columns = numericColumnList(rows, allColumns);
  const horizon = Math.max(2, Math.min(24, Number(input.horizon) || 6));
  const defaultChange = Math.max(1, Math.min(50, Number(input.changePct) || 20));

  const notes = [
    'كل مرونة هنا مقدّرة من صفوفك حين يوجد عمود مطابق؛ وإلا فهي افتراض +0.25% معلن.',
    'الدرجة باتجاه التحسّن لا باتجاه الارتفاع: انخفاض التكاليف إيجابي، وارتفاع الأرباح إيجابي.',
    'قراءة الجملة مدخل مساعد فقط: تُعرض كصفوف لتراجعها وتصحّحها قبل الاعتماد عليها.',
  ];
  const scenarios: ScenarioResult[] = [];
  const elasticity: ElasticityEstimateRow[] = [];

  input.statements.slice(0, 6).forEach((statement, index) => {
    const parsed = parseDecisionStatement(statement, columns, defaultChange);
    const draftRows: ScenarioRowInput[] = [];
    for (const lever of parsed.levers) {
      for (const target of parsed.targets) {
        draftRows.push({
          leverColumn: lever.column,
          leverLabel: lever.label,
          leverMetric: lever.metric,
          leverDirection: lever.direction,
          changePct: lever.changePct,
          targetColumn: target.column,
          targetLabel: target.label,
          targetMetric: target.metric,
          targetDirection: target.direction,
        });
      }
    }
    scenarios.push(
      assembleScenario({ index, text: statement, rows: draftRows, notes: [...parsed.notes], claim: 'statement', horizon }, rows, elasticity)
    );
  });

  const feasible = scenarios.filter((scenario) => scenario.feasible);
  const winner = feasible.length ? feasible.reduce((best, current) => (current.scorePct > best.scorePct ? current : best)) : null;
  const report = {
    winnerIndex: winner ? winner.index : null,
    scenarios,
    elasticity,
    basis: { rows: rows.length, columns: allColumns, horizon, changePct: defaultChange },
    notes,
  };
  return { ...report, proof: buildProof(report, 'statement') };
}

// ---------------------------------------------------------------------------
// مسار الصفوف الصريحة
// ---------------------------------------------------------------------------
export interface DecisionRowSpec {
  leverColumn: string;
  direction: 'up' | 'down';
  changePct: number;
  targetColumn: string;
}

export interface DecisionSpec {
  /** وصف للعرض فقط — لا يُقرأ منه أي رقم. */
  label?: string;
  rows: DecisionRowSpec[];
}

export interface EvaluateSpecsInput {
  rows: Array<Record<string, unknown>>;
  columns: string[];
  decisions: DecisionSpec[];
  horizon?: number;
  changePct?: number;
}

export function evaluateDecisionSpecs(input: EvaluateSpecsInput): StatementsReport {
  const dataRows = Array.isArray(input.rows) ? input.rows : [];
  const columns = input.columns || [];
  const horizon = Math.max(2, Math.min(24, Number(input.horizon) || 6));
  const defaultChange = Math.max(1, Math.min(50, Number(input.changePct) || 20));

  const notes = [
    'كل صف هنا صريح: الرافعة والاتجاه والنسبة والهدف كما اخترتها — لا قراءة جملة ولا تخمين هدف.',
    'كل مرونة مقدّرة من صفوفك على العمودين المختارين؛ وإن تعذّر التقدير فهي افتراض +0.25% معلن.',
    'الدرجة باتجاه التحسّن: انخفاض التكاليف والمخزون إيجابي، وارتفاع الأرباح والمبيعات إيجابي.',
  ];
  const scenarios: ScenarioResult[] = [];
  const elasticity: ElasticityEstimateRow[] = [];

  input.decisions.slice(0, 6).forEach((decision, index) => {
    const draftNotes: string[] = [];
    const draftRows: ScenarioRowInput[] = [];
    let invalid = false;

    for (const row of (decision.rows || []).slice(0, 8)) {
      const leverColumn = columns.includes(row.leverColumn) ? row.leverColumn : null;
      const targetColumn = columns.includes(row.targetColumn) ? row.targetColumn : null;
      if (!leverColumn || !targetColumn) {
        draftNotes.push(
          `عمود غير موجود في بياناتك (${!leverColumn ? `«${row.leverColumn || '—'}»` : `«${row.targetColumn || '—'}»`}) — القرار غير قابل للحساب.`
        );
        invalid = true;
      }
      draftRows.push({
        leverColumn,
        leverLabel: leverColumn || row.leverColumn || '—',
        leverMetric: leverColumn || 'custom',
        leverDirection: row.direction === 'down' ? 'down' : 'up',
        changePct: Math.max(1, Math.min(50, Number(row.changePct) || defaultChange)),
        targetColumn,
        targetLabel: targetColumn || row.targetColumn || '—',
        targetMetric: targetColumn || 'custom',
        // «تحسين الهدف» = اتجاهه المرغوب: انخفاض التكلفة تحسّن، وارتفاع الربح تحسّن.
        targetDirection: desiredDirectionOf(targetColumn || row.targetColumn || '', targetColumn),
      });
    }

    scenarios.push(
      assembleScenario(
        { index, text: (decision.label || '').trim() || `قرار ${index + 1}`, rows: draftRows, notes: draftNotes, claim: 'expectation', horizon, invalid },
        dataRows,
        elasticity
      )
    );
  });

  const feasible = scenarios.filter((scenario) => scenario.feasible);
  const winner = feasible.length ? feasible.reduce((best, current) => (current.scorePct > best.scorePct ? current : best)) : null;
  const report = {
    winnerIndex: winner ? winner.index : null,
    scenarios,
    elasticity,
    basis: { rows: dataRows.length, columns, horizon, changePct: defaultChange },
    notes,
  };
  return { ...report, proof: buildProof(report, 'expectation') };
}
