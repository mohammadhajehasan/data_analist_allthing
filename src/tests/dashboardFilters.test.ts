import { describe, expect, it } from 'vitest';
import { activeGlobalFilters, countWidgetsUsingGlobalFilter, mergedWidgetFilters, widgetUsesGlobalFilter } from '../utils/dashboardFilters';
import type { Dashboard, WidgetConfig, WidgetFilter } from '../types';

const filter = (id: string, column: string, value: string): WidgetFilter => ({ id, column, operator: 'eq', value });

const dashboard = (overrides: Partial<Dashboard> = {}): Dashboard => ({
  id: 'dash-1',
  workspaceId: 'ws-1',
  name: 'اختبار',
  nameAr: 'اختبار',
  title: 'اختبار',
  titleAr: 'اختبار',
  description: '',
  descriptionAr: '',
  widgets: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const widget = (overrides: Partial<WidgetConfig> = {}): WidgetConfig => ({
  id: 'w-1',
  title: 'مبيعات',
  titleAr: 'مبيعات',
  type: 'bar',
  datasetId: 'ds-water-2025',
  xAxis: 'المحافظة',
  yAxis: 'الاستهلاك م3',
  aggregation: 'sum',
  w: 12,
  h: 3,
  ...overrides,
});

const globalOn = (filters: WidgetFilter[]) => dashboard({ globalFilter: { enabled: true, filters } });

describe('فلتر اللوحة العام', () => {
  it('معطّل: لا شروط عامة ولا تأثير على العناصر', () => {
    const d = dashboard({ globalFilter: { enabled: false, filters: [filter('g1', 'المحافظة', 'عمّان')] } });
    expect(activeGlobalFilters(d)).toHaveLength(0);
    expect(mergedWidgetFilters(widget({ filters: [filter('o1', 'النوع', 'منزلي')] }), d)).toHaveLength(1);
  });

  it('مفعّل: الشروط العامة تُضاف قبل شروط العنصر (AND)', () => {
    const d = globalOn([filter('g1', 'المحافظة', 'عمّان')]);
    const merged = mergedWidgetFilters(widget({ filters: [filter('o1', 'النوع', 'منزلي')] }), d);
    expect(merged.map((f) => f.id)).toEqual(['g1', 'o1']);
  });

  it('عنصر مستثنى يتجاهل العام ويحتفظ بفلتره الخاص', () => {
    const d = globalOn([filter('g1', 'المحافظة', 'عمّان')]);
    const w = widget({ ignoreGlobalFilter: true, filters: [filter('o1', 'النوع', 'منزلي')] });
    expect(widgetUsesGlobalFilter(w, d)).toBe(false);
    expect(mergedWidgetFilters(w, d).map((f) => f.id)).toEqual(['o1']);
  });

  it('الشرط العام الناقص لا يُطبَّق ولا يُحتسب «مفعّلًا»', () => {
    const d = globalOn([{ id: 'g1', column: 'المحافظة', operator: 'eq', value: '' }]);
    expect(activeGlobalFilters(d)).toHaveLength(0);
    expect(countWidgetsUsingGlobalFilter([widget()], d)).toBe(0);
  });

  it('عدّ العناصر الملتزمة يستثني المستثناة فقط', () => {
    const d = globalOn([filter('g1', 'المحافظة', 'عمّان')]);
    const widgets = [widget(), widget({ id: 'w-2', ignoreGlobalFilter: true }), widget({ id: 'w-3' })];
    expect(countWidgetsUsingGlobalFilter(widgets, d)).toBe(2);
  });
});
