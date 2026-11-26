import { describe, expect, it } from 'vitest';
import {
  activeGlobalFilters,
  applySavedView,
  buildDatePresetFilter,
  captureSavedView,
  describeConditionImpact,
  mergedWidgetFilters,
  resolveDashboardWidget,
} from '../utils/dashboardFilters';
import { applyWidgetFilters } from '../utils/widgetFilters';
import type { Dashboard, WidgetConfig, WidgetFilter } from '../types';

const condition = (id: string, column: string, value: string): WidgetFilter => ({ id, column, operator: 'eq', value });

const widget = (overrides: Partial<WidgetConfig> = {}): WidgetConfig => ({
  id: 'w-1',
  title: 'مبيعات',
  titleAr: 'مبيعات',
  type: 'bar',
  datasetId: 'ds-1',
  xAxis: 'المحافظة',
  yAxis: 'الاستهلاك م3',
  aggregation: 'sum',
  w: 12,
  h: 3,
  ...overrides,
});

const dashboard = (overrides: Partial<Dashboard> = {}): Dashboard => ({
  id: 'dash-1',
  workspaceId: 'ws-1',
  name: 'لوحة',
  nameAr: 'لوحة',
  title: 'لوحة',
  titleAr: 'لوحة',
  description: '',
  descriptionAr: '',
  widgets: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const rows = [
  { 'المحافظة': 'عمّان', 'الاستهلاك م3': 100, 'التاريخ': '2026-11-20' },
  { 'المحافظة': 'عمّان', 'الاستهلاك م3': 60, 'التاريخ': '2026-10-02' },
  { 'المحافظة': 'إربد', 'الاستهلاك م3': 40, 'التاريخ': '2026-11-25' },
];

describe('الفلاتر الزمنية الجاهزة', () => {
  it('آخر 7 أيام يبني شرط «بين» على عمود التاريخ', () => {
    const now = new Date(Date.UTC(2026, 10, 26));
    const filter = buildDatePresetFilter('التاريخ', 'last7', now);
    expect(filter.operator).toBe('between');
    expect(filter.value).toBe('2026-11-20');
    expect(filter.valueTo).toBe('2026-11-26');
  });

  it('هذا الشهر يبدأ من أول الشهر', () => {
    const filter = buildDatePresetFilter('التاريخ', 'thisMonth', new Date(Date.UTC(2026, 10, 26)));
    expect(filter.value).toBe('2026-11-01');
    expect(filter.valueTo).toBe('2026-11-26');
  });

  it('هذا الربع يبدأ من أول ربع السنة', () => {
    const filter = buildDatePresetFilter('التاريخ', 'thisQuarter', new Date(Date.UTC(2026, 10, 26)));
    expect(filter.value).toBe('2026-10-01');
  });

  it('الشرط الزمني يطابق تواريخ نصّية لا أرقامًا', () => {
    const filter = { ...buildDatePresetFilter('التاريخ', 'last7', new Date(Date.UTC(2026, 10, 26))) };
    const result = applyWidgetFilters(rows, [filter]);
    expect(result.kept).toBe(2);
    expect(result.rows.map((row) => row['المحافظة'])).toEqual(['عمّان', 'إربد']);
  });

  it('التواريخ بصيغة سنة-شهر تُكمَّل إلى أول الشهر', () => {
    const monthly = [{ 'الشهر': '2025-03' }, { 'الشهر': '2025-06' }];
    const filter: WidgetFilter = { id: 'm', column: 'الشهر', operator: 'between', value: '2025-03-01', valueTo: '2025-04-30' };
    expect(applyWidgetFilters(monthly, [filter]).kept).toBe(1);
  });
});

describe('أثر الشروط', () => {
  it('يبيّن على أي عنصر يُطبَّق الشرط وأين يُتجاوز', () => {
    const impacts = describeConditionImpact(
      [condition('g1', 'المحافظة', 'عمّان')],
      [widget({ id: 'a' }), widget({ id: 'b', datasetId: 'ds-2' })],
      (w) => (w.datasetId === 'ds-1' ? ['المحافظة'] : ['المنطقة'])
    );
    expect(impacts[0].appliedTo).toEqual(['a']);
    expect(impacts[0].skipped).toEqual(['b']);
  });

  it('العنصر المستثنى لا يُحتسب في الأثر', () => {
    const impacts = describeConditionImpact(
      [condition('g1', 'المحافظة', 'عمّان')],
      [widget({ id: 'a', ignoreGlobalFilter: true })],
      () => ['المحافظة']
    );
    expect(impacts[0].appliedTo).toHaveLength(0);
    expect(impacts[0].skipped).toHaveLength(0);
  });
});

describe('العروض المحفوظة', () => {
  it('لقطة العرض تحفظ الشروط العامة وشروط العناصر والاستثناءات', () => {
    const dash = dashboard({
      globalFilter: { enabled: true, filters: [condition('g1', 'المحافظة', 'عمّان')] },
      widgets: [
        widget({ id: 'a', filters: [condition('o1', 'النوع', 'منزلي')] }),
        widget({ id: 'b', ignoreGlobalFilter: true }),
      ],
    });
    const view = captureSavedView(dash, 'عمّان');
    expect(view.globalFilter.filters).toHaveLength(1);
    expect(view.widgetFilters['a']).toHaveLength(1);
    expect(view.ignoredWidgetIds).toEqual(['b']);

    const restored = applySavedView(dash, view);
    expect(restored.globalFilter?.filters[0].value).toBe('عمّان');
    expect(restored.widgets?.find((w) => w.id === 'a')?.filters).toHaveLength(1);
    expect(restored.widgets?.find((w) => w.id === 'b')?.ignoreGlobalFilter).toBe(true);
  });
});

describe('حلّ العنصر للعرض', () => {
  it('يدمج الشروط العامة والعابرة مع شروط العنصر', () => {
    const dash = dashboard({ globalFilter: { enabled: true, filters: [condition('g1', 'المحافظة', 'عمّان')] } });
    const merged = mergedWidgetFilters(widget({ filters: [condition('o1', 'النوع', 'منزلي')] }), dash, [condition('c1', 'الفئة', 'سكني')]);
    expect(merged.map((filter) => filter.id)).toEqual(['g1', 'c1', 'o1']);
  });

  it('يعيد حساب مؤشر KPI من الصفوف المفلترة', () => {
    const dash = dashboard({ globalFilter: { enabled: true, filters: [condition('g1', 'المحافظة', 'عمّان')] } });
    const kpi = widget({
      type: 'kpi',
      kpiAuto: { column: 'الاستهلاك م3', aggregation: 'sum' },
      kpiMetric: { value: '200', label: 'المجموع' },
    });
    const resolved = resolveDashboardWidget(kpi, dash, () => rows);
    expect(resolved.kpiMetric?.value).toBe('160');
    expect(resolved.filters).toHaveLength(1);
  });

  it('الكائن غير المفلتر يعود كما هو فلا يُعاد حساب بلا سبب', () => {
    const dash = dashboard({ globalFilter: { enabled: false, filters: [condition('g1', 'المحافظة', 'عمّان')] } });
    expect(activeGlobalFilters(dash)).toHaveLength(0);
    const plain = widget({ type: 'kpi', kpiMetric: { value: '200', label: 'ثابت' } });
    expect(resolveDashboardWidget(plain, dash, () => rows)).toBe(plain);
  });
});
