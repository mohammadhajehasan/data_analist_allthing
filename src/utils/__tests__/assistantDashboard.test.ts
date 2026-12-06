/**
 * Agent action → dashboard/report translation suite.
 *
 * These fixtures reproduce the real agent output that produced broken charts:
 * axes nested under `config` (unread by every renderer), `type: "card"` for KPI
 * tiles, several JSON blocks in one reply, and column names that differ in
 * casing from the schema. The translation layer must place axes at the top
 * level, resolve real column names, and refuse what cannot be drawn.
 */
import { describe, it, expect } from 'vitest';
import {
  buildChartSeries,
  buildDashboardFromAgent,
  buildStoryFromAgentReport,
  buildWidgetsFromAgent,
  normalizeWidgetType,
  resolveColumnName,
  selectAgentActions,
} from '../assistantDashboard';
import { parseAssistantActions } from '../assistantActions';
import type { Dataset } from '../../types';

const dataset = {
  id: 'ds-1',
  workspaceId: 'ws-1',
  name: 'Q3 Sales',
  description: '',
  format: 'csv',
  rowCount: 4,
  columnCount: 3,
  sizeBytes: 0,
  status: 'ready',
  tags: [],
  createdAt: '',
  updatedAt: '',
  version: 1,
  columns: [
    { name: 'Product', type: 'string', position: 0 },
    { name: 'Region', type: 'string', position: 1 },
    { name: 'Revenue', type: 'float', position: 2 },
  ],
  data: [
    { Product: 'Laptop', Region: 'North', Revenue: 100 },
    { Product: 'Laptop', Region: 'South', Revenue: 150 },
    { Product: 'Phone', Region: 'North', Revenue: 90 },
    { Product: 'Phone', Region: 'South', Revenue: 60 },
  ],
} as unknown as Dataset;

describe('resolveColumnName', () => {
  it('يطابق الأعمدة بتجاهل الحالة والفواصل والمسافات', () => {
    expect(resolveColumnName('revenue', dataset.columns)).toBe('Revenue');
    expect(resolveColumnName('PRODUCT', dataset.columns)).toBe('Product');
    expect(resolveColumnName(' Rev enue ', dataset.columns)).toBe('Revenue');
  });

  it('لا يخترع عموداً غير موجود', () => {
    expect(resolveColumnName('profit_margin', dataset.columns)).toBeUndefined();
    expect(resolveColumnName('', dataset.columns)).toBeUndefined();
    expect(resolveColumnName(null, dataset.columns)).toBeUndefined();
  });
});

describe('normalizeWidgetType', () => {
  it('يقبل الأسماء الشائعة ويكمل الاسم من المزود', () => {
    expect(normalizeWidgetType('card')).toBe('kpi');
    expect(normalizeWidgetType('Column Chart')).toBe('bar');
    expect(normalizeWidgetType('Doughnut')).toBe('donut');
    expect(normalizeWidgetType('timeseries')).toBe('timeseries');
  });

  it('يرفض الأنواع غير المدعومة', () => {
    expect(normalizeWidgetType('candlestick')).toBeNull();
    expect(normalizeWidgetType('')).toBeNull();
  });
});

describe('buildWidgetsFromAgent', () => {
  it('يضع المحاور في المستوى الأعلى ويحلّ أسماء الأعمدة الفعلية', () => {
    const { widgets, dropped } = buildWidgetsFromAgent(
      [{ type: 'bar', title: 'إيرادات حسب المنتج', xAxis: 'product', yAxis: 'revenue' }],
      dataset,
    );
    expect(dropped).toEqual([]);
    expect(widgets[0]).toMatchObject({
      type: 'bar',
      xAxis: 'Product',
      yAxis: 'Revenue',
      categoryField: 'Product',
      datasetId: 'ds-1',
    });
    // config.xAxis is what the renderers do NOT read — it must not come back.
    expect((widgets[0] as any).config?.xAxis).toBeUndefined();
  });

  it('يحوّل card إلى kpi ويحسب القيمة من صفوف المجموعة', () => {
    const { widgets } = buildWidgetsFromAgent(
      [{ type: 'card', title: 'إجمالي الإيرادات', yAxis: 'revenue', aggregation: 'sum' }],
      dataset,
    );
    expect(widgets[0].type).toBe('kpi');
    expect(widgets[0].kpiAuto).toEqual({ column: 'Revenue', aggregation: 'sum' });
    expect(widgets[0].kpiMetric?.value).toBe('400');
  });

  it('يُسقط الأنواع غير المدعومة صراحةً بدل عنصر فارغ', () => {
    const { widgets, dropped } = buildWidgetsFromAgent(
      [{ type: 'candlestick', title: 'شموع', yAxis: 'revenue' }],
      dataset,
    );
    expect(widgets).toHaveLength(0);
    expect(dropped[0].reason).toContain('unsupported-type:candlestick');
  });

  it('يعوّض المحور الغائب بعمود قابل للرسم بدل المحور الأول أعمى', () => {
    const { widgets, dropped } = buildWidgetsFromAgent([{ type: 'bar', title: 'بلا محاور' }], dataset);
    expect(dropped).toEqual([]);
    expect(widgets[0].xAxis).toBe('Product');
    expect(widgets[0].yAxis).toBe('Revenue');
  });
});

describe('buildDashboardFromAgent', () => {
  const action = {
    action: 'CREATE_DASHBOARD',
    dashboard: {
      title: 'لوحة مبيعات الربع الثالث',
      widgets: [
        { type: 'bar', title: 'إيرادات حسب المنتج', xAxis: 'product', yAxis: 'revenue' },
        { type: 'line', title: 'إيرادات حسب المنطقة', xAxis: 'region', yAxis: 'revenue' },
      ],
    },
  };

  it('يبني لوحة صالحة مرتبطة بمساحة العمل', () => {
    const { dashboard, dropped } = buildDashboardFromAgent(action, dataset, 'ws-1');
    expect(dropped).toEqual([]);
    expect(dashboard).not.toBeNull();
    expect(dashboard?.workspaceId).toBe('ws-1');
    expect(dashboard?.widgets).toHaveLength(2);
    expect(dashboard?.widgets[1]).toMatchObject({ xAxis: 'Region', yAxis: 'Revenue' });
  });

  it('يرفض لوحة بلا عنوان أو بلا عناصر قابلة للرسم', () => {
    expect(buildDashboardFromAgent({ dashboard: { widgets: action.dashboard.widgets } }, dataset, 'ws-1').dashboard).toBeNull();
    expect(
      buildDashboardFromAgent({ dashboard: { title: 'فارغة', widgets: [{ type: 'candlestick' }] } }, dataset, 'ws-1').dashboard,
    ).toBeNull();
  });
});

describe('buildStoryFromAgentReport', () => {
  it('ينشئ قصة من التقرير ويُبقي الرسم فقط عند وجود نقاط', () => {
    const story = buildStoryFromAgentReport(
      {
        report: {
          title: 'تقرير الربع الثالث',
          executiveSummary: 'نمو في الإيرادات.',
          sections: [
            {
              title: 'المنتجات',
              narrative: 'الحواسيب تتصدر.',
              insights: ['الابتوب 62%'],
              chartData: [{ name: 'Laptop', value: 250 }],
              chartType: 'bar',
              xAxis: 'name',
              yAxis: 'value',
            },
            { title: 'المناطق', narrative: 'الشمال يقود.' },
          ],
          recommendations: ['ركز على الهواتف'],
        },
      },
      dataset,
    );
    expect(story).not.toBeNull();
    expect(story?.chapters).toHaveLength(2);
    expect(story?.chapters[0].chartData).toEqual([{ name: 'Laptop', value: 250 }]);
    // No invented series for a chapter the model left without points.
    expect(story?.chapters[1].chartData).toBeUndefined();
  });

  it('يرفض تقريراً بلا سرد (لا عناوين فقط)', () => {
    expect(
      buildStoryFromAgentReport({ report: { title: 'بلا سرد', sections: [{ title: 'x' }] } }, dataset),
    ).toBeNull();
  });
});

describe('selectAgentActions + parseAssistantActions', () => {
  it('يستخرج كل الكتل ويختار إجراءً واحداً لكل نوع', () => {
    const reply = `تم.\n\`\`\`json\n{"action":"CREATE_DASHBOARD","dashboard":{"title":"أ","widgets":[{"type":"bar"}]}}\n\`\`\`\n\`\`\`json\n{"action":"UPDATE_DASHBOARD","dashboard":{"title":"ب"}}\n\`\`\`\n\`\`\`json\n{"action":"NAVIGATE","tab":"dashboards"}\n\`\`\``;
    const { actions, replyContent } = parseAssistantActions(reply);
    expect(actions).toHaveLength(3);
    expect(replyContent).toBe('تم.');
    const selected = selectAgentActions(actions);
    expect(selected.dashboard?.dashboard.title).toBe('أ');
    expect(selected.navigateTab).toBe('dashboards');
    expect(selected.ignored).toContain('UPDATE_DASHBOARD');
  });
});

describe('buildStoryFromAgentReport', () => {
  it('تحمل القصة أساس البيانات الذي أرفقه الخادم', () => {
    const dataBaseline = {
      capturedAt: '2026-01-01T00:00:00.000Z',
      rowCount: 4,
      columns: ['Product', 'Revenue'],
      numeric: [],
      groups: [],
    };
    const story = buildStoryFromAgentReport(
      { report: { title: 'T', sections: [{ title: 'A', narrative: 'B' }], dataBaseline } },
      dataset as any,
      'en',
    );
    expect(story?.dataBaseline).toEqual(dataBaseline);
  });

  it('لا تخترع أساسًا عندما لا يُرفق', () => {
    const story = buildStoryFromAgentReport(
      { report: { title: 'T', sections: [{ title: 'A', narrative: 'B' }] } },
      dataset as any,
      'en',
    );
    expect(story?.dataBaseline).toBeUndefined();
  });
});

describe('buildChartSeries', () => {
  it('يجمّع القيم حسب العمود الفعلي لا حسب أول عمود', () => {
    const series = buildChartSeries(dataset.data, 'Product', 'Revenue', 'sum');
    expect(series).toEqual([
      { name: 'Laptop', Revenue: 250, value: 250, count: 2 },
      { name: 'Phone', Revenue: 150, value: 150, count: 2 },
    ]);
  });

  it('يحسب المتوسط ويُهمل الصفوف غير الرقمية', () => {
    const series = buildChartSeries(
      [...dataset.data, { Product: 'Tablet', Region: 'West', Revenue: 'n/a' }],
      'Product',
      'Revenue',
      'avg',
    );
    expect(series.find(point => point.name === 'Tablet')).toBeUndefined();
    expect(series.find(point => point.name === 'Laptop')?.Revenue).toBe(125);
  });
});
