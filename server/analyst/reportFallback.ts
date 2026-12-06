/**
 * ضمان توليد التقرير عندما يطلبه المستخدم.
 *
 * المشكلة الحيّة: المساعد كان يسأل سؤالًا توضيحيًا أو يَعِد بأداة بدل إخراج
 * بلوك CREATE_REPORT، فلا يصل للتقرير شيء. الحل هنا ثلاث طبقات:
 * 1) كشف نيّة صريحة لطلب تقرير من نصّ المستخدم.
 * 2) تعليمات إعادة محاولة واحدة صريحة (بلا أسئلة) إن غاب البلوك.
 * 3) تقرير حتمي يُحسب من الصفوف والأدلة — لا يعتمد على النموذج إطلاقًا.
 *
 * كذلك: النموذج كثيرًا ما يُخرج فصولًا بلا نقاط رسم، فتظهر «لا توجد نقاط
 * بيانات محسوبة». هنا تُحقن نقاط محسوبة من نفس الصفوف في أي فصل بلا chartData.
 */

import { buildStoryBaseline } from '../../src/utils/reportLiveDiff';

type Rows = Array<Record<string, unknown>>;

export type ReportLanguage = 'ar' | 'en';

const REPORT_NOUN = /(تقرير|تقريرا|تقريراً|تقارير|قصة|قصص|\breport\b|\bstory\b)/i;
/** أفعال الطلب — تُشترط مع كلمة «تقرير» حتى لا يُعامل الوصف كطلب. */
const REPORT_VERB = /(أنشئ|انشئ|اعمل|أعمل|اعمل\s+لي|ولّد|ولد|جهّز|أعدّ|اعد|اكتب|أخرج|اخرج|سوّ|اصنع|بناء|إنشاء|انشاء|توليد|عمل|\bcreate\b|\bgenerate\b|\bmake\b|\bwrite\b|\bbuild\b|\bproduce\b|\bdraft\b)/i;
/** أسئلة شرح لا طلبات إنشاء — لا يجوز قلبها إلى تقرير. */
const EXPLANATION_QUESTION = /^(كيف|اشرح|ما\s+هو|ما\s+هي|\bhow\s+do\s+i\b|\bwhat\s+is\b|\bexplain\b)/i;

/** هل يطلب المستخدم إنشاء تقرير/قصة فعلًا؟ */
export function asksForReport(message: string | undefined | null): boolean {
  const text = String(message || '').trim();
  if (!text) return false;
  if (EXPLANATION_QUESTION.test(text)) return false;
  if (!REPORT_NOUN.test(text)) return false;
  const verb = text.match(REPORT_VERB);
  if (!verb) return false;
  // الفعل يجب أن يسبق كلمة التقرير بمسافة قصيرة، وإلا فهو وصف لا طلب.
  const nounIndex = text.search(REPORT_NOUN);
  const verbIndex = text.search(REPORT_VERB);
  return verbIndex >= 0 && verbIndex < nounIndex && nounIndex - verbIndex <= 60;
}

const JSON_BLOCK = /```json\s*([\s\S]*?)```/gi;

function parseBlocks(text: string): Array<{ raw: string; start: number; end: number; parsed: any }> {
  const out: Array<{ raw: string; start: number; end: number; parsed: any }> = [];
  JSON_BLOCK.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = JSON_BLOCK.exec(text)) !== null) {
    let parsed: any = null;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      continue;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      out.push({ raw: match[0], start: match.index, end: match.index + match[0].length, parsed });
    }
  }
  return out;
}

/** هل يوجد بلوك CREATE_REPORT قابل للتنفيذ في الرد؟ */
export function hasCreateReportAction(text: string | undefined | null): boolean {
  const blocks = parseBlocks(String(text || ''));
  return blocks.some((block) => String(block.parsed?.action || '') === 'CREATE_REPORT');
}

const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined || value === '') return null;
  // تطابق كامل مع رقم واحد: parseFloat وحده كان يقرأ «2026-01» كـ2026 فيدخل
  // عمود التاريخ في المجاميع ويُنتج رقمًا وهميًا.
  const cleaned = String(value).trim().replace(/[$,%\s]/g, '');
  if (!/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};

const round2 = (value: number): number => Number(value.toFixed(2));

export interface ChartSeries {
  chartType: 'bar' | 'line' | 'pie' | 'area';
  xAxis: string;
  yAxis: string;
  chartData: Array<{ name: string; value: number }>;
  categoryColumn: string;
  valueColumn: string;
}

/** أحجام/إحصاءات عمود رقمي — تُحسب مرة واحدة وتُستخدم في التقرير الحتمي. */
export interface NumericSummary {
  column: string;
  count: number;
  sum: number;
  mean: number;
  min: number;
  max: number;
}

const isNumericColumn = (rows: Rows, column: string): boolean => {
  let seen = 0;
  let numeric = 0;
  for (const row of rows.slice(0, 50)) {
    const value = row[column];
    if (value === null || value === undefined || value === '') continue;
    seen += 1;
    if (toNumber(value) !== null) numeric += 1;
  }
  return seen > 0 && numeric / seen >= 0.8;
};

export function summarizeNumericColumns(rows: Rows, limit = 3): NumericSummary[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const columns = Object.keys(rows[0] || {});
  const out: NumericSummary[] = [];
  for (const column of columns) {
    if (!isNumericColumn(rows, column)) continue;
    const values = rows.map((row) => toNumber(row[column])).filter((v): v is number => v !== null);
    if (values.length === 0) continue;
    const sum = values.reduce((acc, v) => acc + v, 0);
    out.push({
      column,
      count: values.length,
      sum: round2(sum),
      mean: round2(sum / values.length),
      min: round2(Math.min(...values)),
      max: round2(Math.max(...values)),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** أول عمود تصنيفي معقول للتجميع (2..12 قيمة مميزة). */
export function pickCategoryColumn(rows: Rows, exclude: string[] = []): string | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const columns = Object.keys(rows[0] || {});
  for (const column of columns) {
    if (exclude.includes(column)) continue;
    if (isNumericColumn(rows, column)) continue;
    const distinct = new Set<string>();
    for (const row of rows) {
      const value = row[column];
      if (value === null || value === undefined || value === '') continue;
      distinct.add(String(value));
      if (distinct.size > 12) break;
    }
    if (distinct.size >= 2 && distinct.size <= 12) return column;
  }
  return null;
}

/**
 * مرادفات تكشف عن العمود المقصود من نصّ عربي أو إنجليزي.
 * بدونها كان الحقن يختار أول عمود رقمي (units) لفصل يتحدث عن الإيرادات.
 */
const METRIC_SYNONYMS: Array<{ columnNames: string[]; words: RegExp }> = [
  { columnNames: ['revenue', 'sales', 'amount', 'income', 'turnover'], words: /(إيراد|ايراد|إيرادات|ايرادات|مبيعات|المبيعات|عائد|revenue|sales|income|turnover)/i },
  { columnNames: ['units', 'quantity', 'qty', 'count', 'volume'], words: /(وحدات|الوحدات|كمية|الكمية|عدد|units|quantity|qty|volume)/i },
  { columnNames: ['profit', 'margin', 'net'], words: /(ربح|أرباح|ارباح|هامش|profit|margin)/i },
  { columnNames: ['cost', 'expense', 'spend'], words: /(تكلفة|التكلفة|مصروف|نفقة|cost|expense|spend)/i },
  { columnNames: ['satisfaction', 'rating', 'score', 'nps'], words: /(رضا|الرضا|تقييم|satisfaction|rating|score|nps)/i },
  { columnNames: ['price', 'fee'], words: /(سعر|السعر|price|fee)/i },
];

/** عمود القيمة الأنسب لنصّ معيّن (عنوان/سرد/سؤال)، أو null. */
export function pickValueColumn(rows: Rows, text: string): string | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const columns = Object.keys(rows[0] || {});
  const probe = String(text || '');
  for (const synonym of METRIC_SYNONYMS) {
    if (!synonym.words.test(probe)) continue;
    const match = columns.find((column) => {
      const lower = column.toLowerCase();
      return synonym.columnNames.some((name) => lower === name || lower.includes(name)) && isNumericColumn(rows, column);
    });
    if (match) return match;
  }
  return null;
}

/**
 * سلسلة رسم محسوبة من الصفوف: تجميع مجموع العمود الرقمي حسب التصنيف.
 * تُستخدم في الحقن وفي التقرير الحتمي — نفس الحساب، فلا يظهر رقمان مختلفان.
 */
export function buildChartSeries(
  rows: Rows,
  chartType: ChartSeries['chartType'] = 'bar',
  preferredValueColumn?: string | null,
): ChartSeries | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const stats = summarizeNumericColumns(rows, 1);
  const preferred = preferredValueColumn && isNumericColumn(rows, preferredValueColumn)
    ? preferredValueColumn
    : null;
  const valueColumn = preferred || stats[0]?.column;
  if (!valueColumn) return null;
  // نستبعد العمود الرقمي نفسه من التصنيف حتى لا نجمّع رقمًا على نفسه.
  const categoryColumn = pickCategoryColumn(rows, [valueColumn]);
  if (!categoryColumn) return null;

  const groups = new Map<string, number>();
  for (const row of rows) {
    const raw = row[categoryColumn];
    if (raw === null || raw === undefined || raw === '') continue;
    const value = toNumber(row[valueColumn]);
    if (value === null) continue;
    const key = String(raw);
    groups.set(key, round2((groups.get(key) || 0) + value));
  }
  if (groups.size === 0) return null;

  const chartData = Array.from(groups.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, value]) => ({ name, value }));

  return { chartType, xAxis: 'name', yAxis: 'value', chartData, categoryColumn, valueColumn };
}

/**
 * حقن نقاط الرسم في فصول تقرير النموذج التي غفلت عن chartData.
 * لا يُلمس نص النموذج الآخر ولا الأرقام التي ذكرها — تُضاف النقاط المحسوبة فقط.
 */
export function injectChartDataIntoReportBlock(
  text: string,
  rows: Rows,
  language: ReportLanguage = 'ar',
): { text: string; injected: number } {
  const blocks = parseBlocks(text);
  const candidates = blocks.filter((block) => String(block.parsed?.action || '') === 'CREATE_REPORT');
  if (candidates.length === 0) return { text, injected: 0 };

  const types: ChartSeries['chartType'][] = ['bar', 'line', 'pie'];
  let injected = 0;
  let result = text;

  // من الآخر للأول حتى لا تتغيّر مواضع الاستبدال.
  for (const block of [...candidates].reverse()) {
    const report = block.parsed?.report;
    const sections = Array.isArray(report?.sections) ? report.sections : [];
    if (sections.length === 0) continue;
    let changed = false;
    sections.forEach((section: any, index: number) => {
      const existing = Array.isArray(section?.chartData) ? section.chartData : [];
      if (existing.length > 0) return;
      // العمود يتبع نصّ الفصل (إيرادات/وحدات/رضا…) حتى لا يقيس الرسم شيئًا آخر.
      const preferred = pickValueColumn(rows, `${section?.titleAr || section?.title || ''} ${section?.narrativeAr || section?.narrative || ''}`);
      const series = buildChartSeries(rows, types[index % types.length], preferred);
      if (!series) return;
      section.chartData = series.chartData;
      section.chartType = series.chartType;
      section.xAxis = series.xAxis;
      section.yAxis = series.yAxis;
      if (!section.chartExplanation && !section.chartExplanationAr) {
        const note = language === 'ar'
          ? `محسوب من ${rows.length.toLocaleString('en-US')} صفًا: مجموع ${series.valueColumn} حسب ${series.categoryColumn}.`
          : `Computed from ${rows.length.toLocaleString('en-US')} rows: sum of ${series.valueColumn} by ${series.categoryColumn}.`;
        section.chartExplanation = note;
        section.chartExplanationAr = note;
      }
      injected += 1;
      changed = true;
    });
    if (!changed) continue;
    const rewritten = '```json\n' + JSON.stringify(block.parsed, null, 2) + '\n```';
    result = result.slice(0, block.start) + rewritten + result.slice(block.end);
  }

  return { text: result, injected };
}

/** تعليمات إعادة المحاولة الواحدة — صريحة ومحدودة حتى لا تتحول إلى حوار. */
export function buildReportRetryPrompt(args: {
  message: string;
  language: ReportLanguage;
  evidence: string;
  datasetName?: string;
}): string {
  const { message, language, evidence, datasetName } = args;
  if (language === 'ar') {
    return [
      `المستخدم طلب تقريرًا صريحًا: «${message}»`,
      datasetName ? `المجموعة: ${datasetName}.` : '',
      'لا تطرح أي سؤال توضيحي، ولا تطلب أدوات إضافية، ولا تكتفِ بالوعد.',
      'أخرج الآن ردًّا قصيرًا ثم بلوك JSON واحدًا بالضبط بهذا الشكل (كل فصل يحوي chartData من الأرقام المحسوبة أدناه):',
      '```json',
      '{"action":"CREATE_REPORT","tab":"reports","report":{"title":"...","executiveSummary":"...","sections":[{"title":"...","narrative":"...","insights":["..."],"chartData":[{"name":"...","value":0}],"chartType":"bar","xAxis":"name","yAxis":"value"}],"recommendations":["..."]}}',
      '```',
      'إن لم تتوفر نقاط محسوبة لفصل، اترك chartData فارغة [] واذكر ذلك في سرده — لا تخترع أرقامًا.',
      evidence ? `الأدلة المحسوبة:\n${evidence}` : 'لا أدلة محسوبة — اعتمد على الأرقام الواردة في وصف المجموعة فقط.',
    ].filter(Boolean).join('\n');
  }
  return [
    `The user explicitly asked for a report: "${message}"`,
    datasetName ? `Dataset: ${datasetName}.` : '',
    'Do not ask clarifying questions, do not request extra tools, and do not just promise the work.',
    'Reply briefly, then output exactly one JSON block in this shape (every section carries chartData from the computed numbers below):',
    '```json',
    '{"action":"CREATE_REPORT","tab":"reports","report":{"title":"...","executiveSummary":"...","sections":[{"title":"...","narrative":"...","insights":["..."],"chartData":[{"name":"...","value":0}],"chartType":"bar","xAxis":"name","yAxis":"value"}],"recommendations":["..."]}}',
    '```',
    'When a section has no computed points, keep chartData empty [] and say so in its narrative — never invent numbers.',
    evidence ? `Computed evidence:\n${evidence}` : 'No computed evidence — rely only on the dataset metadata above.',
  ].filter(Boolean).join('\n');
}

export interface DeterministicReportInput {
  message: string;
  language: ReportLanguage;
  rows: Rows | null | undefined;
  datasetName?: string;
  datasetRowCount?: number;
  /** ملخصات الأدلة المحسوبة (عنوان — ملخص) لتُدرج كفصل أدلة. */
  evidence?: Array<{ tool: string; title: string; summary: string }>;
}

const fmt = (value: number): string => Number(value).toLocaleString('en-US');

/**
 * تقرير حتمي كامل من الأرقام المحسوبة: لا نصّ من نموذج، ولا رقم غير محسوب.
 * يُستخدم فقط بعد فشل النموذج مرتين (أصلي + إعادة محاولة).
 */
export function buildDeterministicReport(input: DeterministicReportInput): any {
  const { language, rows, datasetName, datasetRowCount } = input;
  const isAr = language === 'ar';
  const safeRows = Array.isArray(rows) ? rows : [];
  const summaries = summarizeNumericColumns(safeRows, 3);
  // نفضّل العمود الذي يذكره سؤال المستخدم (مبيعات/إيراد…) في التقرير الحتمي أيضًا.
  const preferredValue = pickValueColumn(safeRows, `${input.message} ${datasetName || ''}`);
  const series = buildChartSeries(safeRows, 'bar', preferredValue);
  if (preferredValue) {
    const index = summaries.findIndex((summary) => summary.column === preferredValue);
    if (index > 0) summaries.unshift(summaries.splice(index, 1)[0]);
  }
  const dataset = datasetName || (isAr ? 'المجموعة النشطة' : 'Active dataset');
  const totalRows = datasetRowCount || safeRows.length;
  const generatedAt = new Date().toISOString();

  const sections: any[] = [];

  sections.push({
    title: isAr ? 'نظرة عامة على البيانات' : 'Dataset overview',
    narrative: isAr
      ? `يعتمد هذا التقرير على ${fmt(totalRows)} صفًا من «${dataset}». الأرقام أدناه محسوبة مباشرة من الصفوف المتاحة، لا من تقديرات نصية، ولم يُستخدم أي رقم غير محسوب.`
      : `This report covers ${fmt(totalRows)} rows from "${dataset}". Every figure below is computed from the available rows rather than estimated, and no uncomputed number is used.`,
    insights: isAr
      ? [`عدد الصفوف: ${fmt(safeRows.length)}`, `عدد الأعمدة: ${safeRows[0] ? Object.keys(safeRows[0]).length : 0}`]
      : [`Rows: ${fmt(safeRows.length)}`, `Columns: ${safeRows[0] ? Object.keys(safeRows[0]).length : 0}`],
  });

  if (summaries.length > 0) {
    sections.push({
      title: isAr ? 'المؤشرات الرقمية' : 'Numeric indicators',
      narrative: isAr
        ? 'المجاميع والمتوسطات والحدود لكل عمود رقمي، محسوبة من الصفوف دون استبعاد صامت للقيم.'
        : 'Sums, means and bounds for each numeric column, computed from the rows with no silent exclusion of values.',
      insights: summaries.map((s) => isAr
        ? `${s.column}: المجموع ${fmt(s.sum)} · المتوسط ${fmt(s.mean)} · الأدنى ${fmt(s.min)} · الأعلى ${fmt(s.max)} (${fmt(s.count)} قيمة)`
        : `${s.column}: sum ${fmt(s.sum)} · mean ${fmt(s.mean)} · min ${fmt(s.min)} · max ${fmt(s.max)} (${fmt(s.count)} values)`),
    });
  }

  if (series) {
    const top = series.chartData[0];
    const total = series.chartData.reduce((acc, point) => acc + point.value, 0);
    const share = total > 0 ? (top.value / total) * 100 : 0;
    sections.push({
      title: isAr ? `التوزيع حسب ${series.categoryColumn}` : `Distribution by ${series.categoryColumn}`,
      narrative: isAr
        ? `أعلى فئة هي «${top.name}» بقيمة ${fmt(top.value)} من ${series.valueColumn}، أي ${share.toFixed(1)}% من مجموع الفئات المعروضة.`
        : `The leading category is "${top.name}" at ${fmt(top.value)} of ${series.valueColumn} — ${share.toFixed(1)}% of the displayed total.`,
      insights: series.chartData.slice(0, 3).map((point) => isAr
        ? `${point.name}: ${fmt(point.value)}`
        : `${point.name}: ${fmt(point.value)}`),
      chartData: series.chartData,
      chartType: series.chartType,
      xAxis: series.xAxis,
      yAxis: series.yAxis,
      chartExplanation: isAr
        ? `محسوب من ${fmt(safeRows.length)} صفًا: مجموع ${series.valueColumn} حسب ${series.categoryColumn}.`
        : `Computed from ${fmt(safeRows.length)} rows: sum of ${series.valueColumn} by ${series.categoryColumn}.`,
      chartExplanationAr: `محسوب من ${fmt(safeRows.length)} صفًا: مجموع ${series.valueColumn} حسب ${series.categoryColumn}.`,
    });
  }

  const evidence = Array.isArray(input.evidence) ? input.evidence.slice(0, 3) : [];
  if (evidence.length > 0) {
    sections.push({
      title: isAr ? 'أدلة محسوبة من محرّكات المنصة' : 'Evidence computed by platform engines',
      narrative: evidence.map((item) => `${item.title}: ${item.summary}`).join(' · '),
      insights: evidence.map((item) => `[${item.tool}] ${item.summary}`),
    });
  }

  sections.push({
    title: isAr ? 'المنهجية والحدود' : 'Method and limits',
    narrative: isAr
      ? `حُسبت هذه الأرقام من ${fmt(safeRows.length)} صفًا متاحة على الخادم. الاستيراد لا يثبت السببية، والأعمدة الشخصية تُقنَّع قبل أي حساب. راجع الأرقام قبل النشر.`
      : `These figures come from ${fmt(safeRows.length)} rows available server-side. Association is not causation, and personally identifying columns are masked before computation. Review the numbers before publishing.`,
    insights: [],
  });

  const recommendations = isAr
    ? [
        series ? `ابدأ بأعلى فئة «${series.chartData[0].name}» عند تخطيط الإجراء؛ فهي أكبر مساهم في ${series.valueColumn}.` : 'أضف صفوفًا محمّلة إلى الخادم ليتمكن التقرير من حساب التوزيعات.',
        summaries[0] ? `راقب متوسط ${summaries[0].column} (${fmt(summaries[0].mean)}) مقابل مداه (${fmt(summaries[0].min)} – ${fmt(summaries[0].max)}) قبل أي قرار.` : 'حدّد عمودًا رقميًا واحدًا كمقياس أساسي.',
      ]
    : [
        series ? `Start with the leading category "${series.chartData[0].name}" when planning action; it is the largest contributor to ${series.valueColumn}.` : 'Load rows server-side so the report can compute distributions.',
        summaries[0] ? `Track the mean of ${summaries[0].column} (${fmt(summaries[0].mean)}) against its range (${fmt(summaries[0].min)}–${fmt(summaries[0].max)}) before deciding.` : 'Pick one numeric column as the primary measure.',
      ];

  return {
    title: isAr ? `تقرير محسوب — ${dataset}` : `Computed report — ${dataset}`,
    subtitle: isAr ? 'تقرير حتمي بُني من الصفوف المحسوبة (بلا نموذج لغوي)' : 'Deterministic report built from computed rows (no language model)',
    subtitleAr: 'تقرير حتمي بُني من الصفوف المحسوبة (بلا نموذج لغوي)',
    executiveSummary: isAr
      ? `ملخص محسوب: ${fmt(totalRows)} صفًا${summaries[0] ? `، ومجموع ${summaries[0].column} ${fmt(summaries[0].sum)} بمتوسط ${fmt(summaries[0].mean)}` : ''}${series ? `، وأعلى ${series.categoryColumn} «${series.chartData[0].name}»` : ''}.`
      : `Computed summary: ${fmt(totalRows)} rows${summaries[0] ? `, ${summaries[0].column} sum ${fmt(summaries[0].sum)} with mean ${fmt(summaries[0].mean)}` : ''}${series ? `, top ${series.categoryColumn} "${series.chartData[0].name}"` : ''}.`,
    executiveSummaryAr: '',
    sections,
    recommendations,
    generatedAt,
    generator: 'deterministic',
  };
}

/** رسالة تُسبق بلوك التقرير الحتمي حتى يعرف المستخدم لماذا لم يكتبه النموذج. */
export function deterministicReportNotice(language: ReportLanguage): string {
  return language === 'ar'
    ? 'لم يُخرج النموذج إجراء تقرير بعد إعادة محاولة واحدة، فأنشأت تقريرًا حتميًا من الأرقام المحسوبة في بياناتك — بلا صياغة نموذج وبلا أرقام مقدّرة. يمكنك تعديله من صفحة التقارير.'
    : 'The model did not emit a report action after one explicit retry, so I built a deterministic report from the computed figures in your data — no model prose and no estimated numbers. You can edit it on the Reports page.';
}

/** يلفّ التقرير في بلوك الإجراء الذي تفكّه الواجهة. */
export function wrapReportAction(report: any): string {
  return '```json\n' + JSON.stringify({ action: 'CREATE_REPORT', tab: 'reports', report }, null, 2) + '\n```';
}

/**
 * لقطة أساس (dataBaseline) للتقرير: صفحة التقرير الحيّ تقارن بها البيانات
 * لاحقًا وتقول ما تغيّر. كانت اللقطة تُبنى في صفحة التقارير وحدها، فتقارير
 * المساعد تظهر «لم يُلتقط أساس… أُنشئ بواسطة المساعد».
 */
export function buildReportBaseline(
  rows: Rows,
  columns?: Array<{ name: string; type?: string }> | null,
): any | null {
  if (!rows?.length) return null;
  const resolved = columns?.length
    ? columns
    : Object.keys(rows[0] || {}).map((name) => ({ name }));
  return buildStoryBaseline({ columns: resolved as any, data: rows as any });
}

/** يضيف الأساس إلى بلوك CREATE_REPORT إن كان سليمًا وبلا أساس سابق. */
export function attachReportBaseline(
  text: string,
  baseline: any | null,
): { text: string; attached: boolean } {
  if (!baseline) return { text, attached: false };
  const blocks = parseBlocks(text);
  const target = blocks.find(
    (block) => String(block.parsed?.action || '') === 'CREATE_REPORT' && block.parsed?.report,
  );
  if (!target) return { text, attached: false };
  const report = target.parsed.report;
  if (report.dataBaseline && Array.isArray(report.dataBaseline.columns)) {
    return { text, attached: false };
  }
  report.dataBaseline = baseline;
  const rewritten = '```json\n' + JSON.stringify(target.parsed, null, 2) + '\n```';
  return {
    text: text.slice(0, target.start) + rewritten + text.slice(target.end),
    attached: true,
  };
}
