/**
 * معايرة المعاملات: من أين جاء رقم «ربح الوحدة» أو «تكلفة الوحدة»؟
 *
 * القالب يأخذ متوسط الصفوف، وهذا رقم واحد يخفي تباينًا. هنا نقيس التباين نفسه:
 * لكل صنف/مسار متوسط، انحراف، فترة ثقة 95%، ومعامل تباين. ثم:
 *  - إن لم يكن هناك تباين (قيمة ثابتة في كل الصفوف) نقول «ثابت في بياناتك»
 *    ولا نلفّق فترة ثقة.
 *  - إن كان هناك اتجاه زمني (نصف أول مقابل نصف ثانٍ) نعلنه كنسبة انحراف،
 *    لأن متوسطًا واحدًا على سنة كاملة يخفي تغيّر السعر.
 *  - وإن وُجد عمود سعر/كمية صالح، نقدّر المرونة log-log بفترة ثقة، ونمتنع
 *    صراحةً حين لا يوجد تغيّر في السعر (لا يمكن تقدير مرونة من خط أفقي).
 *
 * كل هذا تقدير من بيانات المستخدم، لا افتراض من عندنا.
 */

export interface CoefficientEstimate {
  key: string;
  label: string;
  n: number;
  mean: number;
  sd: number;
  /** معامل التباين = الانحراف / المتوسط (نسبة). */
  cv: number;
  /** نصف عرض فترة الثقة 95% حول المتوسط. */
  ci95: number;
  low: number;
  high: number;
  /** الانحراف بين نصفَي الفترة الزمنية (نسبة مئوية) — null بلا عمود وقت. */
  driftPct: number | null;
  reliability: 'measured' | 'thin' | 'constant';
}

export interface ElasticityEstimate {
  driverColumn: string;
  responseColumn: string;
  /** ميل log-log: نسبة تغيّر الاستجابة لتغيّر 1% في المحرّك. */
  elasticity: number;
  ci95: number;
  r2: number;
  n: number;
  /** أقل/أعلى سعر في البيانات — يحدّ صلاحية المرونة خارج هذا النطاق. */
  driverRange: { min: number; max: number };
  notes: string[];
}

export interface CalibrationReport {
  rowCount: number;
  coefficients: CoefficientEstimate[];
  /** البنود المقيسة كلها مقابل المعروض منها — القصّ يُعلن لا يمرّ صامتًا. */
  groupsTotal: number;
  groupsShown: number;
  groupLimit: number;
  elasticity: ElasticityEstimate | null;
  verdict: 'measured' | 'partial' | 'assumed';
  notes: string[];
  ms: number;
}

export interface CalibrationInput {
  rows: Array<Record<string, unknown>>;
  labelColumn: string;
  objectiveColumn: string;
  periodColumn?: string;
  /** عمود المحرّك (سعر/كمية) لتقدير المرونة. */
  driverColumn?: string;
  limit?: number;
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

const mean = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const sd = (values: number[]): number => {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1));
};

const keyOf = (value: string): string =>
  value
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .slice(0, 60) || 'v';

export function calibrateCoefficients(input: CalibrationInput): CalibrationReport {
  const started = Date.now();
  const rows = Array.isArray(input.rows) ? input.rows : [];
  const notes: string[] = [
    'المعايرة تقدّر من صفوفك فقط؛ لا تُضاف أي نسبة أو مرونة من خارج البيانات.',
    'فترة الثقة 95% تقريبية (توزيع طبيعي) وتصف دقّة المتوسط، لا مدى القيم الفردية.',
  ];
  if (!rows.length) {
    return {
      rowCount: 0,
      coefficients: [],
      groupsTotal: 0,
      groupsShown: 0,
      groupLimit: Math.max(1, Math.min(60, input.limit ?? 40)),
      elasticity: null,
      verdict: 'assumed',
      notes: [...notes, 'لا صفوف — لا معايرة ممكنة.'],
      ms: Date.now() - started,
    };
  }

  const groups = new Map<string, { label: string; values: Array<{ value: number; period: number | null }> }>();
  for (const row of rows) {
    const label = text(row[input.labelColumn]);
    const value = num(row[input.objectiveColumn]);
    if (!label || !Number.isFinite(value)) continue;
    if (!groups.has(label)) groups.set(label, { label, values: [] });
    const parsedPeriod = input.periodColumn ? Date.parse(text(row[input.periodColumn])) : NaN;
    groups.get(label)!.values.push({ value, period: Number.isFinite(parsedPeriod) ? parsedPeriod : null });
  }

  const coefficients: CoefficientEstimate[] = [];
  for (const group of groups.values()) {
    const values = group.values.map((v) => v.value);
    if (!values.length) continue;
    const m = mean(values);
    const s = sd(values);
    const se = values.length > 1 ? s / Math.sqrt(values.length) : 0;
    const ci95 = 1.96 * se;
    const cv = Math.abs(m) > 1e-12 ? Math.abs(s / m) : 0;

    let driftPct: number | null = null;
    const timed = group.values.filter((v) => v.period !== null);
    if (timed.length >= 4) {
      timed.sort((a, b) => (a.period as number) - (b.period as number));
      const half = Math.floor(timed.length / 2);
      const first = mean(timed.slice(0, half).map((v) => v.value));
      const second = mean(timed.slice(half).map((v) => v.value));
      if (Math.abs(first) > 1e-9) driftPct = round(((second - first) / Math.abs(first)) * 100, 2);
    }

    // القيمة نفسها في كل الصفوف ليست «تقديرًا ضعيفًا» بل ثابتًا في البيانات؛
    // تمييزه عن الصفوف القليلة مهم لأن الثاني قابل للتحسين بالأول لا هنا.
    const reliability: CoefficientEstimate['reliability'] =
      cv <= 1e-9 ? 'constant' : values.length >= 5 ? 'measured' : 'thin';

    coefficients.push({
      key: keyOf(group.label),
      label: group.label,
      n: values.length,
      mean: round(m, 4),
      sd: round(s, 4),
      cv: round(cv, 4),
      ci95: round(ci95, 4),
      low: round(Math.min(...values), 4),
      high: round(Math.max(...values), 4),
      driftPct,
      reliability,
    });
  }

  coefficients.sort((a, b) => b.cv - a.cv || b.n - a.n);
  const groupLimit = Math.max(1, Math.min(60, input.limit ?? 40));
  const limited = coefficients.slice(0, groupLimit);
  if (limited.length < coefficients.length) {
    notes.push(
      `عُرض ${limited.length} بندًا من ${coefficients.length} (الحد ${groupLimit}) مرتّبة بالتباين — الباقي محسوب وغير معروض، ارفع الحد لعرضه.`
    );
  }

  // المرونة: انحدار log-log بسيط. تُرفض صراحةً بلا تغيّر في المحرّك.
  let elasticity: ElasticityEstimate | null = null;
  if (input.driverColumn) {
    const pairs: Array<{ x: number; y: number }> = [];
    for (const row of rows) {
      const x = num(row[input.driverColumn]);
      const y = num(row[input.objectiveColumn]);
      if (Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0) pairs.push({ x: Math.log(x), y: Math.log(y) });
    }
    const xs = pairs.map((p) => p.x);
    const ys = pairs.map((p) => p.y);
    const xMean = mean(xs);
    const yMean = mean(ys);
    const sxx = xs.reduce((sum, x) => sum + (x - xMean) ** 2, 0);
    if (pairs.length < 8) {
      notes.push('المرونة لم تُقدَّر: أقل من 8 صفوف صالحة بعد استبعاد القيم غير الموجبة.');
    } else if (sxx < 1e-12) {
      notes.push(
        `المرونة لم تُقدَّر: العمود «${input.driverColumn}» لا يتغيّر (أو تغيّره ضئيل جدًّا) — لا يمكن قياس استجابة من خط أفقي.`
      );
    } else {
      const slope = xs.reduce((sum, x, i) => sum + (x - xMean) * (ys[i] - yMean), 0) / sxx;
      const intercept = yMean - slope * xMean;
      const sse = xs.reduce((sum, x, i) => sum + (ys[i] - (intercept + slope * x)) ** 2, 0);
      const sst = ys.reduce((sum, y) => sum + (y - yMean) ** 2, 0);
      const seSlope = Math.sqrt(sse / Math.max(1, pairs.length - 2) / sxx);
      const rawX = rows
        .map((row) => num(row[input.driverColumn]))
        .filter((v) => Number.isFinite(v) && v > 0);
      elasticity = {
        driverColumn: input.driverColumn,
        responseColumn: input.objectiveColumn,
        elasticity: round(slope, 4),
        ci95: round(1.96 * seSlope, 4),
        r2: round(sst > 1e-12 ? 1 - sse / sst : 0, 4),
        n: pairs.length,
        driverRange: { min: round(Math.min(...rawX), 4), max: round(Math.max(...rawX), 4) },
        notes: [
          'المرونة = نسبة تغيّر الهدف عند زيادة المحرّك 1%، مقدّرة على بياناتك (log-log).',
          'خارج نطاق المحرّك في بياناتك لا يصحّ استخدام هذه المرونة — الاستجابة قد تتغيّر.',
        ],
      };
      if (elasticity.r2 < 0.1) {
        notes.push(`تحذير: المرونة ضعيفة التفسير (R²=${elasticity.r2}) — العلاقة ليست خطّية بدرجة تكفي للتنبؤ.`);
      }
    }
  }

  const measured = limited.filter((c) => c.reliability === 'measured').length;
  const verdict: CalibrationReport['verdict'] =
    measured === 0 ? 'assumed' : measured === limited.length ? 'measured' : 'partial';

  if (verdict !== 'measured') {
    notes.push(
      `${limited.length - measured} بندًا بلا تباين كافٍ (قيمة واحدة أو صفوف قليلة): معاملها الحالي متوسط وصفي لا تقدير قابل للتعميم.`
    );
  }
  if (limited.some((c) => c.driftPct !== null && Math.abs(c.driftPct) >= 15)) {
    notes.push('بعض البنود تتحرّك ≥15% بين نصفَي الفترة: متوسط سنة كاملة يخفي اتجاهًا يستحق نموذجًا زمنيًّا.');
  }

  return {
    rowCount: rows.length,
    coefficients: limited,
    groupsTotal: coefficients.length,
    groupsShown: limited.length,
    groupLimit,
    elasticity,
    verdict,
    notes,
    ms: Date.now() - started,
  };
}

/** تصحيح مقترح لمعامل من نتيجة فعلية: النسبة بين ما تحقّق وما خُطّط. */
export function calibrationAdjustment(planned: number, actual: number): { ratio: number; direction: string } | null {
  if (!Number.isFinite(planned) || !Number.isFinite(actual) || Math.abs(planned) < 1e-9) return null;
  const ratio = actual / planned;
  const direction =
    ratio > 1.05 ? 'قدّرنا أقلّ من الواقع — ارفع المعامل' : ratio < 0.95 ? 'قدّرنا أكثر من الواقع — اخفض المعامل' : 'المعامل مطابق للواقع ضمن ±5%';
  return { ratio: round(ratio, 4), direction };
}
