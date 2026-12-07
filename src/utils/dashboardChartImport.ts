/**
 * استيراد رسم بياني من لوحة التحكم إلى قصة يدوية.
 *
 * عنصر اللوحة لا يحمل بيانات: يحمل مواصفة (datasetId, xAxis, yAxis, aggregation,
 * filters). لذلك «الاستيراد» هنا يعني إعادة حساب نفس التجميع على صفوف المجموعة
 * الحالية — لا نسخ أرقام محفوظة. النتيجة مطابقة لما يرسمه العنصر عند الاستيراد،
 * وتتغيّر مع تغيّر الصفوف بدل أن تتجمّد كصورة قديمة.
 *
 * فلاتر اللوحة العامة وفلاتر العنصر تُطبّق قبل التجميع، بنفس ترتيب اللوحة
 * (mergedWidgetFilters) — وإلا لأظهر في التقرير رقم يخالف ما رآه المستخدم.
 */
import type { AggregationFunction, Dashboard, WidgetConfig } from '../types';
import { computeMathematicalAggregation } from './aggregationMath';
import { mergedWidgetFilters } from './dashboardFilters';
import { applyWidgetFilters } from './widgetFilters';

type Rows = Array<Record<string, unknown>>;

/** أنواع القصة التي يرسمها StoryChartRenderer فعليًا. */
export type StoryChartKind = 'bar' | 'line' | 'area' | 'pie';

const RENDERABLE_WIDGET_TYPES: Record<string, StoryChartKind> = {
  bar: 'bar',
  line: 'line',
  timeseries: 'line',
  area: 'area',
  pie: 'pie',
  donut: 'pie',
  // أنواع تُرسم في اللوحة كعلاقة «فئة × قيمة» — أقرب شكل في القصة هو أعمدة.
  // بدونها كانت عناصر مثل الهرم/الشجرة/الرادار لا تظهر أصلًا في قائمة الاستيراد.
  funnel: 'bar',
  treemap: 'bar',
  radar: 'bar',
};

/** نوع الرسم في القصة المقابل لعنصر اللوحة، أو null إذا لم يكن عنصر رسم. */
export function storyChartKind(type: string | undefined): StoryChartKind | null {
  if (!type) return null;
  return RENDERABLE_WIDGET_TYPES[type] || null;
}

export interface ImportableChartWidget {
  dashboard: Dashboard;
  widget: WidgetConfig;
}

/**
 * عناصر اللوحات القابلة للاستيراد: رسوم على نفس مجموعة القصة فقط.
 * عنصر على مجموعة أخرى لا يمكن حسابه من صفوف هذه المجموعة، واستيراده يعني
 * رسم أرقام مجموعة أخرى داخل تقريرها — ولهذا يُستبعد بدل تخمينه.
 */
export function importableChartWidgets(
  dashboards: Dashboard[] | null | undefined,
  datasetId: string | undefined,
): ImportableChartWidget[] {
  if (!datasetId || !Array.isArray(dashboards)) return [];
  const out: ImportableChartWidget[] = [];
  dashboards.forEach((dashboard) => {
    (dashboard.widgets || []).forEach((widget) => {
      if (!widget || widget.datasetId !== datasetId) return;
      if (!storyChartKind(widget.type)) return;
      if (!(widget.xAxis || widget.categoryField)) return;
      out.push({ dashboard, widget });
    });
  });
  return out;
}

const AGGREGATION_LABELS: Record<string, { ar: string; en: string }> = {
  sum: { ar: 'المجموع', en: 'Sum' },
  avg: { ar: 'المتوسط', en: 'Average' },
  count: { ar: 'العدد', en: 'Count' },
  min: { ar: 'الأدنى', en: 'Min' },
  max: { ar: 'الأعلى', en: 'Max' },
  range: { ar: 'المدى', en: 'Range' },
  median: { ar: 'الوسيط', en: 'Median' },
  mode: { ar: 'المنوال', en: 'Mode' },
  stddev: { ar: 'الانحراف المعياري', en: 'Std dev' },
  variance: { ar: 'التباين', en: 'Variance' },
};

const aggregationLabel = (agg: AggregationFunction, language: 'ar' | 'en'): string => {
  const entry = AGGREGATION_LABELS[String(agg)];
  if (entry) return entry[language];
  return String(agg).toUpperCase();
};

export interface ImportedChart {
  chartType: StoryChartKind;
  chartData: Array<{ name: string; value: number }>;
  /** StoryChartRenderer يقرأ الاسم/القيمة من هذين الحقلين. */
  xAxis: 'name';
  yAxis: 'value';
  explanation: string;
  explanationAr: string;
  /** عدد الصفوف التي حُسب منها الرسم — يُعرض للتأكيد لا للتزيين. */
  rowsUsed: number;
}

const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined) return null;
  const cleaned = parseFloat(String(value).replace(/[$,%\s]/g, ''));
  return Number.isFinite(cleaned) ? cleaned : null;
};

/** أول عمود رقمي في الصفوف — نفس احتياطي لوحة التحكم حين لا يُحدَّد محور القيم. */
const firstNumericColumn = (rows: Rows): string | undefined => {
  const sample = rows.slice(0, 20);
  const keys = Object.keys(rows[0] || {});
  return keys.find((key) => sample.some((row) => toNumber(row[key]) !== null));
};

/**
 * إعادة حساب سلسلة العنصر من الصفوف.
 * يعيد null عندما لا يمكن الحساب (لا صفوف، لا محور تصنيف، لا قيم رقمية) —
 * لأن قصة بلا نقاط محسوبة أفضل من رسم بأرقام مخترعة.
 */
export function buildChapterChartFromWidget(
  widget: WidgetConfig,
  dashboard: Dashboard | null | undefined,
  rows: Rows | null | undefined,
  language: 'ar' | 'en' = 'ar',
): ImportedChart | null {
  const chartType = storyChartKind(widget?.type);
  if (!chartType) return null;
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const xKey = widget.xAxis || widget.categoryField;
  if (!xKey) return null;

  const filters = mergedWidgetFilters(widget, dashboard);
  const { rows: filteredRows } = applyWidgetFilters(rows, filters);
  if (!filteredRows || filteredRows.length === 0) return null;

  const yKey = widget.yAxis || firstNumericColumn(filteredRows);
  if (!yKey) return null;

  const agg: AggregationFunction = widget.aggregation || 'sum';
  const groups = new Map<string, number[]>();
  filteredRows.forEach((row) => {
    const rawX = row[xKey] ?? row.name ?? 'Other';
    const key = String(rawX);
    const value = toNumber(row[yKey]) ?? (agg === 'count' ? 1 : null);
    if (value === null) return;
    const bucket = groups.get(key);
    if (bucket) bucket.push(value);
    else groups.set(key, [value]);
  });
  if (groups.size === 0) return null;

  // نفس سقف لوحة التحكم: 50 فئة كحد أقصى، حتى يبقى الرسم مقروءًا.
  const chartData = Array.from(groups.entries())
    .slice(0, 50)
    .map(([name, values]) => ({ name, value: computeMathematicalAggregation(values, agg) }));

  const aggAr = aggregationLabel(agg, 'ar');
  const aggEn = aggregationLabel(agg, 'en');
  const dashboardName = dashboard?.nameAr || dashboard?.name || dashboard?.title || '';
  const widgetTitle = widget.titleAr || widget.title;
  const filterCount = filters.length;

  const baseAr = `مستورد من لوحة «${dashboardName}» — عنصر «${widgetTitle}»: ${aggAr}(${yKey}) حسب ${xKey}`;
  const baseEn = `Imported from dashboard "${dashboardName}" — widget "${widgetTitle}": ${aggEn}(${yKey}) by ${xKey}`;
  const filterAr = filterCount > 0 ? ` مع ${filterCount} شرطًا مطبَّقًا` : '';
  const filterEn = filterCount > 0 ? ` with ${filterCount} filter(s) applied` : '';
  const rowsAr = ` — محسوب من ${filteredRows.length.toLocaleString('en-US')} صفًا`;
  const rowsEn = ` — computed from ${filteredRows.length.toLocaleString('en-US')} rows`;

  return {
    chartType,
    chartData,
    xAxis: 'name',
    yAxis: 'value',
    explanation: `${baseEn}${filterEn}${rowsEn}.`,
    explanationAr: `${baseAr}${filterAr}${rowsAr}.`,
    rowsUsed: filteredRows.length,
  };
}
