/**
 * Agent action → product objects.
 *
 * The assistant replies with loosely-typed JSON (axes, chart types and column
 * names vary per provider/model). Rendering that JSON directly produced charts
 * grouped by the wrong column: the old code nested `xAxis`/`yAxis` under
 * `config`, while every renderer reads `widget.xAxis` / `widget.categoryField`
 * / `widget.yAxis` at the top level and silently falls back to the first
 * dataset column. This module is the one place that translates an action into a
 * valid `WidgetConfig` / `Dashboard` / `DataStory`, resolving column names
 * against the real schema (case-insensitive) and dropping what cannot be drawn.
 */
import type {
  AggregationFunction,
  Dashboard,
  DataStory,
  DataStoryChapter,
  Dataset,
  WidgetConfig,
  WidgetType,
} from '../types';

const WIDGET_TYPE_ALIASES: Record<string, WidgetType> = {
  bar: 'bar', bars: 'bar', column: 'bar', columnchart: 'bar', barchart: 'bar', histogrambar: 'bar',
  line: 'line', lines: 'line', linechart: 'line', timeseries: 'timeseries', trend: 'line', timeline: 'line',
  area: 'area', areachart: 'area', stackedarea: 'area',
  pie: 'pie', piechart: 'pie', circular: 'pie',
  donut: 'donut', doughnut: 'donut', ring: 'donut',
  radar: 'radar', radarchart: 'radar', spider: 'radar',
  scatter: 'scatter', scatterplot: 'scatter', bubble: 'scatter',
  histogram: 'histogram', distribution: 'histogram', frequency: 'histogram',
  kpi: 'kpi', card: 'kpi', cards: 'kpi', metric: 'kpi', metrics: 'kpi', stat: 'kpi', number: 'kpi', scorecard: 'kpi', indicator: 'kpi',
  table: 'table', datatable: 'table', grid: 'table', list: 'table',
  heatmap: 'heatmap', heat: 'heatmap',
  treemap: 'treemap', tree: 'treemap',
  funnel: 'funnel',
  pivot: 'pivot', pivottable: 'pivot', matrix: 'pivot',
  geo: 'geo', map: 'geo', choropleth: 'geo', regionmap: 'geo',
  globe: 'globe', hologram: 'hologram', volume: 'volume',
};

const AGGREGATION_ALIASES: Record<string, AggregationFunction> = {
  sum: 'sum', total: 'sum', add: 'sum', aggregate: 'sum',
  avg: 'avg', average: 'avg', mean: 'avg',
  count: 'count', number: 'count', records: 'count',
  min: 'min', minimum: 'min', max: 'max', maximum: 'max',
  median: 'median', mode: 'mode', range: 'range',
  stddev: 'stddev', stdev: 'stddev', 'standarddeviation': 'stddev',
  variance: 'variance', var: 'variance',
  q1: 'q1', q3: 'q3', iqr: 'iqr', cv: 'cv',
};

const normalizeToken = (value: unknown): string =>
  String(value ?? '').toLowerCase().replace(/[\s_\-().[\]]+/g, '');

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const normalizeWidgetType = (raw: unknown): WidgetType | null => {
  const key = normalizeToken(raw);
  if (!key) return null;
  return WIDGET_TYPE_ALIASES[key] || null;
};

export const normalizeAggregation = (raw: unknown, fallback: AggregationFunction = 'sum'): AggregationFunction => {
  const key = normalizeToken(raw);
  return AGGREGATION_ALIASES[key] || fallback;
};

/**
 * Column names arrive with different casing/spacing than the schema
 * ("sales" vs "Sales", "product_name" vs "Product Name"). Returns the real
 * schema name, or undefined when nothing plausible matches.
 */
export function resolveColumnName(raw: unknown, columns: Dataset['columns']): string | undefined {
  if (!isNonEmptyString(raw)) return undefined;
  const target = normalizeToken(raw);
  if (!target || target.length < 2) return undefined;
  const names = columns.map(c => c.name);
  const exact = names.find(name => normalizeToken(name) === target);
  if (exact) return exact;
  const contained = names.find(name => {
    const n = normalizeToken(name);
    return n.includes(target) || target.includes(n);
  });
  return contained;
}

/** Numeric-looking rows: "1,240" / "$92" / "12%" are parsed, not dropped. */
const numericValue = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    // "n/a" and "-" strip down to an empty string, and Number('') is 0 —
    // treating them as zero would invent values in every aggregate.
    const digits = value.replace(/[^0-9.-]/g, '');
    if (!/[0-9]/.test(digits)) return null;
    const cleaned = Number(digits);
    return Number.isFinite(cleaned) ? cleaned : null;
  }
  return null;
};

const aggregate = (values: number[], fn: AggregationFunction): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  switch (fn) {
    case 'count': return values.length;
    case 'avg': return values.reduce((a, b) => a + b, 0) / values.length;
    case 'min': return sorted[0];
    case 'max': return sorted[sorted.length - 1];
    case 'median': {
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    case 'range': return sorted[sorted.length - 1] - sorted[0];
    default: return values.reduce((a, b) => a + b, 0);
  }
};

/** Real aggregated series for a dimension × measure pair (max 12 buckets). */
export function buildChartSeries(
  rows: Array<Record<string, any>>,
  xColumn: string,
  yColumn: string,
  aggregation: AggregationFunction = 'sum',
): Array<Record<string, any>> {
  if (!Array.isArray(rows) || rows.length === 0 || !xColumn) return [];
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rawX = row[xColumn];
    if (rawX === undefined || rawX === null || String(rawX).trim() === '') continue;
    const value = yColumn === xColumn ? 1 : numericValue(row[yColumn]);
    if (value === null) continue;
    const key = String(rawX);
    const bucket = groups.get(key);
    if (bucket) bucket.push(value);
    else groups.set(key, [value]);
  }
  return Array.from(groups.entries())
    .slice(0, 12)
    .map(([name, values]) => {
      const total = Number(aggregate(values, aggregation).toFixed(4));
      return { name, [yColumn]: total, value: total, count: values.length };
    });
}

export interface AgentWidgetBuild {
  widgets: WidgetConfig[];
  /** Widgets the model asked for but the schema cannot render — reported, never silently drawn. */
  dropped: Array<{ title: string; reason: string }>;
}

function buildKpiMetric(
  dataset: Dataset,
  column: string,
  aggregation: AggregationFunction,
): WidgetConfig['kpiMetric'] {
  const rows = Array.isArray(dataset.data) ? dataset.data : [];
  const values = rows.map(row => numericValue(row?.[column])).filter((v): v is number => v !== null);
  return {
    label: column,
    value: aggregate(values, aggregation).toLocaleString('en-US'),
    trendDirection: 'neutral',
  };
}

export function buildWidgetsFromAgent(
  rawWidgets: unknown,
  dataset: Dataset,
  language: 'ar' | 'en' = 'ar',
): AgentWidgetBuild {
  const isAr = language === 'ar';
  const widgets: WidgetConfig[] = [];
  const dropped: AgentWidgetBuild['dropped'] = [];
  const list = Array.isArray(rawWidgets) ? rawWidgets : [];
  const columns = Array.isArray(dataset.columns) ? dataset.columns : [];
  const numericColumns = columns.filter(c => c.type === 'integer' || c.type === 'float');
  const dimensionColumns = columns.filter(c => c.type !== 'integer' && c.type !== 'float');
  const fallbackDimension = dimensionColumns[0] || columns[0];
  const fallbackMeasure = numericColumns[0] || columns[0];

  list.forEach((raw: any, index: number) => {
    const title = isNonEmptyString(raw?.title) ? raw.title.trim() : `Widget ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      dropped.push({ title, reason: 'widget-not-object' });
      return;
    }
    const type = normalizeWidgetType(raw.type);
    if (!type) {
      dropped.push({ title, reason: `unsupported-type:${String(raw.type ?? 'none')}` });
      return;
    }

    const requestedX = raw.xAxis ?? raw.xField ?? raw.x ?? raw.dimension ?? raw.category ?? raw.groupBy;
    const requestedY = raw.yAxis ?? raw.yField ?? raw.y ?? raw.metric ?? raw.measure ?? raw.valueField;
    const resolvedX = resolveColumnName(requestedX, columns);
    const resolvedY = resolveColumnName(requestedY, columns);

    // Keep the analyst's requested columns when they exist; otherwise fall back
    // to a dimension/measure pair that can actually be drawn from this schema.
    let xAxis = resolvedX || fallbackDimension?.name || '';
    let yAxis = resolvedY || fallbackMeasure?.name || '';
    if (type === 'kpi' || type === 'table' || type === 'histogram') {
      yAxis = resolvedY || fallbackMeasure?.name || '';
      if (!resolvedX) xAxis = fallbackDimension?.name || yAxis;
    }
    if (!xAxis || !yAxis) {
      dropped.push({ title, reason: 'no-usable-columns' });
      return;
    }

    const aggregation = normalizeAggregation(raw.aggregation ?? raw.agg ?? raw.function, type === 'kpi' ? 'sum' : 'sum');
    const widget: WidgetConfig = {
      id: `w-${Date.now()}-${index}`,
      title,
      titleAr: isNonEmptyString(raw.titleAr) ? raw.titleAr.trim() : title,
      type,
      datasetId: dataset.id,
      xAxis,
      yAxis,
      categoryField: xAxis,
      aggregation,
      w: type === 'kpi' ? 3 : 6,
      h: type === 'kpi' ? 1 : 2,
    };

    if (type === 'kpi') {
      widget.kpiAuto = { column: yAxis, aggregation };
      widget.kpiMetric = buildKpiMetric(dataset, yAxis, aggregation);
    }
    if (type === 'pivot') {
      const requestedPivot = raw.pivotColumnField ?? raw.series ?? raw.secondDimension ?? raw.groupBy2;
      widget.pivotColumnField = resolveColumnName(requestedPivot, columns)
        || dimensionColumns.find(c => c.name !== xAxis)?.name
        || xAxis;
    }

    widgets.push(widget);
  });

  return { widgets, dropped };
}

export interface AgentDashboardBuild {
  dashboard: Dashboard | null;
  dropped: AgentWidgetBuild['dropped'];
}

export function buildDashboardFromAgent(
  action: any,
  dataset: Dataset,
  workspaceId: string,
  language: 'ar' | 'en' = 'ar',
): AgentDashboardBuild {
  const payload = action?.dashboard;
  const { widgets, dropped } = buildWidgetsFromAgent(payload?.widgets, dataset, language);
  if (!isNonEmptyString(payload?.title)) return { dashboard: null, dropped };
  if (widgets.length === 0) return { dashboard: null, dropped };

  const now = new Date().toISOString();
  const title = payload.title.trim();
  const dashboard: Dashboard = {
    id: `dash-${Date.now()}`,
    workspaceId,
    name: title,
    nameAr: isNonEmptyString(payload.titleAr) ? payload.titleAr.trim() : title,
    title,
    titleAr: isNonEmptyString(payload.titleAr) ? payload.titleAr.trim() : title,
    description: isNonEmptyString(payload.description) ? payload.description.trim() : '',
    descriptionAr: isNonEmptyString(payload.descriptionAr) ? payload.descriptionAr.trim() : '',
    widgets,
    createdAt: now,
    updatedAt: now,
  };
  return { dashboard, dropped };
}

/** Report sections cannot be drawn without narrative — reject empty ones. */
export function buildStoryFromAgentReport(
  action: any,
  dataset: Dataset,
  language: 'ar' | 'en' = 'ar',
): DataStory | null {
  const report = action?.report;
  if (!isNonEmptyString(report?.title)) return null;
  const sections = Array.isArray(report.sections) ? report.sections : [];
  const valid = sections.filter((s: any) => isNonEmptyString(s?.title) && isNonEmptyString(s?.narrative));
  if (valid.length === 0) return null;

  const isAr = language === 'ar';
  const chapters: DataStoryChapter[] = valid.map((section: any, index: number) => ({
    id: `ch-${index + 1}`,
    chapterNumber: index + 1,
    title: section.title,
    titleAr: isNonEmptyString(section.titleAr) ? section.titleAr : section.title,
    narrative: section.narrative,
    narrativeAr: isNonEmptyString(section.narrativeAr) ? section.narrativeAr : section.narrative,
    insights: Array.isArray(section.insights) ? section.insights.filter(isNonEmptyString) : [],
    insightsAr: Array.isArray(section.insightsAr)
      ? section.insightsAr.filter(isNonEmptyString)
      : (Array.isArray(section.insights) ? section.insights.filter(isNonEmptyString) : []),
    takeaway: isNonEmptyString(section.takeaway)
      ? section.takeaway
      : (Array.isArray(section.insights) && isNonEmptyString(section.insights[0]) ? section.insights[0] : ''),
    takeawayAr: isNonEmptyString(section.takeawayAr) ? section.takeawayAr : '',
    // A chart is only attached when the model supplies points for this chapter;
    // otherwise the UI says so instead of drawing invented numbers.
    chartData: Array.isArray(section.chartData) && section.chartData.length > 0 ? section.chartData : undefined,
    chartType: section.chartType,
    xAxis: section.xAxis,
    yAxis: section.yAxis,
  }));

  return {
    id: `story-${Date.now()}`,
    datasetId: dataset.id,
    datasetName: dataset.name,
    title: report.title,
    titleAr: isNonEmptyString(report.titleAr) ? report.titleAr : report.title,
    subtitle: isNonEmptyString(report.subtitle) ? report.subtitle : (isAr ? 'تقرير مولَّد بواسطة الوكيل الذكي' : 'Generated by the AI agent'),
    subtitleAr: isNonEmptyString(report.subtitleAr) ? report.subtitleAr : 'تقرير مولَّد بواسطة الوكيل الذكي',
    executiveSummary: isNonEmptyString(report.executiveSummary) ? report.executiveSummary : '',
    executiveSummaryAr: isNonEmptyString(report.executiveSummaryAr) ? report.executiveSummaryAr : (isNonEmptyString(report.executiveSummary) ? report.executiveSummary : ''),
    focusAngle: 'comprehensive',
    tone: 'executive',
    chapters,
    recommendations: Array.isArray(report.recommendations) ? report.recommendations.filter(isNonEmptyString) : [],
    recommendationsAr: Array.isArray(report.recommendationsAr) ? report.recommendationsAr.filter(isNonEmptyString) : [],
    generatedAt: new Date().toISOString(),
    author: 'AI Agent Copilot',
    // الخادم يُرفق أساس البيانات بالتقرير؛ حمله مع القصة يجعلها «حيّة»
    // بدل «لم يُلتقط أساس… أُنشئ بواسطة المساعد».
    dataBaseline: report?.dataBaseline && Array.isArray(report.dataBaseline.columns)
      ? report.dataBaseline
      : undefined,
  };
}

export interface SelectedAgentActions {
  report: any | null;
  /** إجراء UPDATE_REPORT: تعديل تقرير محفوظ بدل إنشاء تقرير جديد. */
  edit: any | null;
  dashboard: any | null;
  navigateTab: string | null;
  /** Action kinds that were emitted but are not executable (reported, not run). */
  ignored: string[];
}

/**
 * One executable action per kind. Providers routinely repeat the same action
 * (CREATE_DASHBOARD then UPDATE_DASHBOARD) and end with NAVIGATE — running all
 * of them would create duplicate dashboards.
 */
export function selectAgentActions(actions: Array<Record<string, any>>): SelectedAgentActions {
  const result: SelectedAgentActions = { report: null, edit: null, dashboard: null, navigateTab: null, ignored: [] };
  (actions || []).forEach(action => {
    if (!action || typeof action !== 'object') return;
    const kind = String(action.action || '');
    if (kind === 'CREATE_DASHBOARD') {
      if (!result.dashboard) result.dashboard = action;
      return;
    }
    if (kind === 'CREATE_REPORT') {
      if (!result.report) result.report = action;
      return;
    }
    if (kind === 'UPDATE_REPORT') {
      if (!result.edit) result.edit = action;
      return;
    }
    if (kind === 'NAVIGATE') {
      if (isNonEmptyString(action.tab)) result.navigateTab = action.tab;
      return;
    }
    if (kind) result.ignored.push(kind);
  });
  return result;
}
