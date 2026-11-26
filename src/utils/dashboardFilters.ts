/**
 * الفلتر العام على مستوى اللوحة: شروط تُدمج مع شروط كل عنصر قبل التجميع،
 * مع إمكانية تعطيله للوحة كلها (enabled=false) أو لعنصر بعينه (ignoreGlobalFilter).
 *
 * هذا الملف هو **نقطة الحقيقة الواحدة** لمسار الفلترة: كل واجهة تعرض عنصرًا
 * (البطاقة، النافذة الموسّعة، وضع السينما، الشرائح، التنبؤ) تمرّ من هنا،
 * وإلا ظهر رقم مفلتر في مكان وغير مفلتر في آخر.
 */
import type { Dashboard, DashboardGlobalFilter, DashboardSavedView, WidgetConfig, WidgetFilter } from '../types';
import { isFilterComplete } from './widgetFilters';
import { computeFilteredKpi } from './kpiMetric';

type Rows = Array<Record<string, unknown>>;

/** الشروط العامة المكتملة — فارغة إذا كان الفلتر العام معطّلًا */
export const activeGlobalFilters = (dashboard?: Dashboard | null): WidgetFilter[] => {
  if (!dashboard?.globalFilter?.enabled) return [];
  return (dashboard.globalFilter.filters || []).filter(isFilterComplete);
};

/** هل يخضع هذا العنصر للفلتر العام (أو للفلاتر العابرة) الآن؟ */
export const widgetUsesGlobalFilter = (
  widget: WidgetConfig,
  dashboard?: Dashboard | null,
  extra: WidgetFilter[] = []
): boolean => !widget.ignoreGlobalFilter && (extra.length > 0 || activeGlobalFilters(dashboard).length > 0);

/** شروط العنصر الفعلية: العامة + العابرة (نقرة على الرسم) ثم الخاصة — كلها AND */
export const mergedWidgetFilters = (
  widget: WidgetConfig,
  dashboard?: Dashboard | null,
  extra: WidgetFilter[] = []
): WidgetFilter[] => [
  ...(widget.ignoreGlobalFilter ? [] : [...activeGlobalFilters(dashboard), ...(extra || []).filter(isFilterComplete)]),
  ...(widget.filters || []).filter(isFilterComplete),
];

/** نسخة العنصر التي تراها الرسوم: شروط مدموجة */
export const withDashboardFilters = (
  widget: WidgetConfig,
  dashboard?: Dashboard | null,
  extra: WidgetFilter[] = []
): WidgetConfig =>
  widgetUsesGlobalFilter(widget, dashboard, extra)
    ? { ...widget, filters: mergedWidgetFilters(widget, dashboard, extra) }
    : widget;

/**
 * نسخة العنصر الجاهزة للعرض: شروط مدموجة + إعادة حساب مؤشر KPI المحسوب تلقائيًا
 * من نفس الصفوف. بدونه تبقى البطاقة على رقم محفوظ بينما الشارة تعلن شرطًا آخر.
 */
export const resolveDashboardWidget = (
  widget: WidgetConfig,
  dashboard: Dashboard | null | undefined,
  resolveRows: (widget: WidgetConfig) => Rows | undefined,
  extra: WidgetFilter[] = []
): WidgetConfig => {
  const merged = mergedWidgetFilters(widget, dashboard, extra);
  const usesExternal = merged.length !== (widget.filters || []).filter(isFilterComplete).length;
  if (!usesExternal) return widget;

  const next: WidgetConfig = { ...widget, filters: merged };
  if (widget.type === 'kpi' && widget.kpiAuto) {
    const previous = widget.kpiMetric;
    const value = computeFilteredKpi(
      resolveRows(widget),
      widget.kpiAuto.column,
      widget.kpiAuto.aggregation,
      merged
    ).value;
    next.kpiMetric = {
      ...(previous || { label: widget.kpiAuto.column }),
      value: `${previous?.prefix || ''}${value.toLocaleString('en-US')}${previous?.suffix ? ' ' + previous.suffix : ''}`,
      label: previous?.label || widget.kpiAuto.column,
    };
  }
  return next;
};

/** عدد العناصر التي يمسّها الفلتر العام فعلًا */
export const countWidgetsUsingGlobalFilter = (
  widgets: WidgetConfig[],
  dashboard?: Dashboard | null,
  extra: WidgetFilter[] = []
): number => widgets.filter((widget) => widgetUsesGlobalFilter(widget, dashboard, extra)).length;

// ---------------------------------------------------------------- أثر الشروط

export interface FilterImpact {
  filter: WidgetFilter;
  /** عناصر طُبِّق عليها الشرط فعلًا (عمودها موجود في مجموعتها) */
  appliedTo: string[];
  /** عناصر تجاهلته لأن عمودها غير موجود في مجموعتها */
  skipped: string[];
}

/**
 * لكل شرط: على أي عناصر طُبِّق وعلى أيها جُهل. الشروط التي لا تُطبَّق على شيء
 * تُعرض تحذيرًا صريحًا بدل الإيحاء بأن اللوحة مفلترة بالكامل.
 */
export const describeConditionImpact = (
  filters: WidgetFilter[],
  widgets: WidgetConfig[],
  columnsFor: (widget: WidgetConfig) => string[]
): FilterImpact[] =>
  filters.map((filter) => {
    const appliedTo: string[] = [];
    const skipped: string[] = [];
    for (const widget of widgets) {
      if (widget.ignoreGlobalFilter) continue;
      const columns = columnsFor(widget);
      if (columns.length === 0 || columns.includes(filter.column)) appliedTo.push(widget.id);
      else skipped.push(widget.id);
    }
    return { filter, appliedTo, skipped };
  });

// ------------------------------------------------------------- الفلاتر الزمنية

export type DatePreset = 'last7' | 'last30' | 'thisMonth' | 'thisQuarter' | 'thisYear';

export const DATE_PRESETS: Array<{ value: DatePreset; labelAr: string; labelEn: string }> = [
  { value: 'last7', labelAr: 'آخر 7 أيام', labelEn: 'Last 7 days' },
  { value: 'last30', labelAr: 'آخر 30 يومًا', labelEn: 'Last 30 days' },
  { value: 'thisMonth', labelAr: 'هذا الشهر', labelEn: 'This month' },
  { value: 'thisQuarter', labelAr: 'هذا الربع', labelEn: 'This quarter' },
  { value: 'thisYear', labelAr: 'هذه السنة', labelEn: 'This year' },
];

const iso = (date: Date): string => {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  return copy.toISOString().slice(0, 10);
};

/** مدى زمني جاهز على عمود تاريخ — شرط «بين» بقيم ISO، يطابق «2025-03-04» أو «2025-03». */
export const buildDatePresetFilter = (column: string, preset: DatePreset, now: Date = new Date()): WidgetFilter => {
  const to = new Date(now);
  let from = new Date(now);
  switch (preset) {
    case 'last7':
      from.setUTCDate(from.getUTCDate() - 6);
      break;
    case 'last30':
      from.setUTCDate(from.getUTCDate() - 29);
      break;
    case 'thisMonth':
      from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      break;
    case 'thisQuarter':
      from = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1));
      break;
    case 'thisYear':
    default:
      from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
      break;
  }
  return {
    id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    column,
    operator: 'between',
    value: iso(from),
    valueTo: iso(to),
  };
};

// --------------------------------------------------------------- العروض المحفوظة

export const captureSavedView = (
  dashboard: Dashboard,
  name: string
): DashboardSavedView => {
  const widgetFilters: Record<string, WidgetFilter[]> = {};
  for (const widget of dashboard.widgets) {
    if (widget.filters && widget.filters.length > 0) {
      widgetFilters[widget.id] = widget.filters.map((filter) => ({ ...filter }));
    }
  }
  return {
    id: `view-${Date.now()}`,
    name,
    createdAt: new Date().toISOString(),
    globalFilter: {
      enabled: dashboard.globalFilter?.enabled ?? false,
      datasetId: dashboard.globalFilter?.datasetId,
      filters: (dashboard.globalFilter?.filters || []).map((filter) => ({ ...filter })),
    },
    widgetFilters,
    ignoredWidgetIds: dashboard.widgets.filter((widget) => widget.ignoreGlobalFilter).map((widget) => widget.id),
  };
};

/** يطبّق عرضًا محفوظًا على اللوحة: يعيد اللوحة الجديدة بلا كتابة خادمية */
export const applySavedView = (dashboard: Dashboard, view: DashboardSavedView): Partial<Dashboard> => ({
  globalFilter: view.globalFilter,
  widgets: dashboard.widgets.map((widget) => ({
    ...widget,
    filters: (view.widgetFilters[widget.id] || []).map((filter) => ({ ...filter })),
    ignoreGlobalFilter: view.ignoredWidgetIds.includes(widget.id) || undefined,
  })),
});

export type { DashboardGlobalFilter };
