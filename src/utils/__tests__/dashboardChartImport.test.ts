import { describe, it, expect } from 'vitest';
import {
  buildChapterChartFromWidget,
  importableChartWidgets,
  storyChartKind,
} from '../dashboardChartImport';
import type { Dashboard, WidgetConfig } from '../../types';

const widget = (over: Partial<WidgetConfig> = {}): WidgetConfig => ({
  id: 'w1',
  title: 'Revenue by region',
  titleAr: 'الإيراد حسب المنطقة',
  type: 'bar',
  datasetId: 'ds-1',
  xAxis: 'region',
  yAxis: 'revenue',
  aggregation: 'sum',
  w: 6,
  h: 4,
  ...over,
});

const dashboard = (widgets: WidgetConfig[], over: Partial<Dashboard> = {}): Dashboard => ({
  id: 'd1',
  workspaceId: 'ws-1',
  name: 'Sales',
  title: 'Sales',
  description: '',
  widgets,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const rows = [
  { region: 'North', revenue: 100 },
  { region: 'North', revenue: 50 },
  { region: 'South', revenue: 30 },
];

describe('storyChartKind', () => {
  it('maps dashboard widget types to the chart kinds the story renderer draws', () => {
    expect(storyChartKind('bar')).toBe('bar');
    expect(storyChartKind('timeseries')).toBe('line');
    expect(storyChartKind('donut')).toBe('pie');
    expect(storyChartKind('kpi')).toBeNull();
    expect(storyChartKind('table')).toBeNull();
  });
});

describe('importableChartWidgets', () => {
  it('offers chart widgets of the story dataset only', () => {
    const dash = dashboard([
      widget(),
      widget({ id: 'w2', type: 'kpi' }),
      widget({ id: 'w3', datasetId: 'ds-other' }),
      widget({ id: 'w4', type: 'line' }),
    ]);
    const list = importableChartWidgets([dash], 'ds-1');
    expect(list.map((entry) => entry.widget.id)).toEqual(['w1', 'w4']);
    expect(list[0].dashboard.id).toBe('d1');
  });

  it('returns nothing without an active dataset', () => {
    expect(importableChartWidgets([dashboard([widget()])], undefined)).toEqual([]);
    expect(importableChartWidgets(null, 'ds-1')).toEqual([]);
  });
});

describe('buildChapterChartFromWidget', () => {
  it('recomputes the aggregation from rows instead of copying numbers', () => {
    const imported = buildChapterChartFromWidget(widget(), dashboard([widget()]), rows, 'en');
    expect(imported).not.toBeNull();
    expect(imported!.chartType).toBe('bar');
    expect(imported!.xAxis).toBe('name');
    expect(imported!.yAxis).toBe('value');
    expect(imported!.chartData).toEqual([
      { name: 'North', value: 150 },
      { name: 'South', value: 30 },
    ]);
    expect(imported!.rowsUsed).toBe(3);
    expect(imported!.explanation).toContain('Sum(revenue) by region');
  });

  it('honours the widget aggregation function', () => {
    const imported = buildChapterChartFromWidget(
      widget({ aggregation: 'avg' }),
      dashboard([]),
      rows,
      'ar',
    );
    expect(imported!.chartData).toEqual([
      { name: 'North', value: 75 },
      { name: 'South', value: 30 },
    ]);
    expect(imported!.explanationAr).toContain('المتوسط(revenue)');
  });

  it('counts rows per group for count aggregation', () => {
    const imported = buildChapterChartFromWidget(
      widget({ aggregation: 'count', yAxis: 'revenue' }),
      dashboard([]),
      rows,
      'en',
    );
    expect(imported!.chartData).toEqual([
      { name: 'North', value: 2 },
      { name: 'South', value: 1 },
    ]);
  });

  it('applies the widget filters before aggregating', () => {
    const filtered = widget({
      filters: [{ id: 'f1', column: 'region', operator: 'eq', value: 'North' }],
    });
    const imported = buildChapterChartFromWidget(filtered, dashboard([]), rows, 'en');
    expect(imported!.chartData).toEqual([{ name: 'North', value: 150 }]);
    expect(imported!.rowsUsed).toBe(2);
    expect(imported!.explanation).toContain('1 filter(s) applied');
  });

  it('applies the dashboard global filter', () => {
    const dash = dashboard([widget()], {
      globalFilter: {
        enabled: true,
        filters: [{ id: 'g1', column: 'region', operator: 'eq', value: 'South' }],
      },
    });
    const imported = buildChapterChartFromWidget(widget(), dash, rows, 'en');
    expect(imported!.chartData).toEqual([{ name: 'South', value: 30 }]);
  });

  it('falls back to categoryField and the first numeric column', () => {
    const loose = widget({ xAxis: undefined, yAxis: undefined, categoryField: 'region' });
    const imported = buildChapterChartFromWidget(loose, dashboard([]), rows, 'en');
    expect(imported!.chartData).toEqual([
      { name: 'North', value: 150 },
      { name: 'South', value: 30 },
    ]);
  });

  it('maps donut widgets to pie charts', () => {
    const imported = buildChapterChartFromWidget(widget({ type: 'donut' }), dashboard([]), rows, 'en');
    expect(imported!.chartType).toBe('pie');
  });

  it('returns null when the chart cannot be computed from rows', () => {
    expect(buildChapterChartFromWidget(widget(), dashboard([]), [], 'en')).toBeNull();
    expect(buildChapterChartFromWidget(widget(), dashboard([]), null, 'en')).toBeNull();
    expect(
      buildChapterChartFromWidget(widget({ xAxis: undefined, categoryField: undefined }), dashboard([]), rows, 'en'),
    ).toBeNull();
    expect(buildChapterChartFromWidget(widget({ type: 'kpi' }), dashboard([]), rows, 'en')).toBeNull();
  });
});
