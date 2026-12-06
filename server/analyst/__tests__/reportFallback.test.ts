import { describe, it, expect } from 'vitest';
import {
  asksForReport,
  hasCreateReportAction,
  injectChartDataIntoReportBlock,
  buildReportRetryPrompt,
  buildDeterministicReport,
  wrapReportAction,
  deterministicReportNotice,
  pickValueColumn,
  buildReportBaseline,
  attachReportBaseline,
} from '../reportFallback';

const rows = [
  { region: 'North', revenue: 100 },
  { region: 'North', revenue: 50 },
  { region: 'South', revenue: 30 },
];

const reportReply = (sections: any[]) => `تم إنشاء التقرير.

\`\`\`json
${JSON.stringify({ action: 'CREATE_REPORT', tab: 'reports', report: { title: 'تقرير', executiveSummary: 'ملخص', sections, recommendations: ['توصية'] } })}
\`\`\``;

describe('asksForReport', () => {
  it('detects explicit Arabic report requests', () => {
    expect(asksForReport('أنشئ تقريرًا تنفيذيًا كاملًا عن أداء المبيعات')).toBe(true);
    expect(asksForReport('اعمل لي قصة بيانات عن الربع الأول')).toBe(true);
    expect(asksForReport('ولّد تقرير مبيعات')).toBe(true);
  });

  it('detects explicit English report requests', () => {
    expect(asksForReport('generate a report on sales performance')).toBe(true);
    expect(asksForReport('write me a story from this dataset')).toBe(true);
  });

  it('does not treat explanation questions as generation requests', () => {
    expect(asksForReport('كيف أنشئ تقريرًا من هذه البيانات؟')).toBe(false);
    expect(asksForReport('اشرح لي تقرير المبيعات السابق')).toBe(false);
    expect(asksForReport('how do i create a report')).toBe(false);
  });

  it('does not fire on analysis questions or dataset-only text', () => {
    expect(asksForReport('اعرض المبيعات حسب المنطقة')).toBe(false);
    expect(asksForReport('تقرير المبيعات الأخير جيد')).toBe(false);
    expect(asksForReport('')).toBe(false);
  });
});

describe('hasCreateReportAction', () => {
  it('finds a valid CREATE_REPORT block', () => {
    expect(hasCreateReportAction(reportReply([{ title: 'أ', narrative: 'ب' }]))).toBe(true);
  });

  it('ignores other actions and broken JSON', () => {
    expect(hasCreateReportAction('```json\n{"action":"CREATE_DASHBOARD"}\n```')).toBe(false);
    expect(hasCreateReportAction('```json\n{"action":"CREATE_REPORT",}\n```')).toBe(false);
    expect(hasCreateReportAction('')).toBe(false);
  });
});

describe('injectChartDataIntoReportBlock', () => {
  it('adds computed points to sections the model left empty', () => {
    const reply = reportReply([
      { title: 'الاتجاه', narrative: 'سرد محفوظ', insights: ['رؤية'] },
      { title: 'الثاني', narrative: 'سرد ثانٍ' },
    ]);
    const result = injectChartDataIntoReportBlock(reply, rows, 'ar');
    expect(result.injected).toBe(2);
    expect(result.text).toContain('سرد محفوظ');
    const block = JSON.parse(result.text.split('```json')[1].split('```')[0]);
    const first = block.report.sections[0];
    expect(first.chartData).toEqual([
      { name: 'North', value: 150 },
      { name: 'South', value: 30 },
    ]);
    expect(first.chartType).toBe('bar');
    expect(first.xAxis).toBe('name');
    expect(first.yAxis).toBe('value');
    expect(first.chartExplanationAr).toContain('مجموع revenue حسب region');
    expect(block.report.sections[1].chartType).toBe('line');
  });

  it('leaves sections that already have chartData untouched', () => {
    const reply = reportReply([
      { title: 'أ', narrative: 'ب', chartData: [{ name: 'X', value: 1 }], chartType: 'pie' },
    ]);
    const result = injectChartDataIntoReportBlock(reply, rows, 'en');
    expect(result.injected).toBe(0);
    expect(result.text).toBe(reply);
  });

  it('picks the value column the section talks about', () => {
    const mixed = [
      { region: 'North', units: 2, revenue: 100 },
      { region: 'North', units: 3, revenue: 50 },
      { region: 'South', units: 1, revenue: 30 },
    ];
    expect(pickValueColumn(mixed, 'الإيرادات حسب المنطقة')).toBe('revenue');
    expect(pickValueColumn(mixed, 'الوحدات المباعة')).toBe('units');

    const reply = reportReply([
      { title: 'الإيرادات حسب المنطقة', narrative: 'إيرادات' },
      { title: 'الوحدات حسب المنطقة', narrative: 'وحدات' },
    ]);
    const block = JSON.parse(
      injectChartDataIntoReportBlock(reply, mixed, 'ar').text.split('```json')[1].split('```')[0],
    );
    expect(block.report.sections[0].chartData).toEqual([
      { name: 'North', value: 150 },
      { name: 'South', value: 30 },
    ]);
    expect(block.report.sections[1].chartData).toEqual([
      { name: 'North', value: 5 },
      { name: 'South', value: 1 },
    ]);
  });

  it('does nothing without rows or without a report block', () => {
    const reply = reportReply([{ title: 'أ', narrative: 'ب' }]);
    expect(injectChartDataIntoReportBlock(reply, [], 'ar').injected).toBe(0);
    expect(injectChartDataIntoReportBlock('لا يوجد إجراء', rows, 'ar').injected).toBe(0);
  });
});

describe('buildReportRetryPrompt', () => {
  it('forbids questions and requires chartData', () => {
    const prompt = buildReportRetryPrompt({
      message: 'أنشئ تقريرًا',
      language: 'ar',
      evidence: '- [metrics] المجموع: 180',
      datasetName: 'sales.csv',
    });
    expect(prompt).toContain('أنشئ تقريرًا');
    expect(prompt).toContain('لا تطرح أي سؤال توضيحي');
    expect(prompt).toContain('chartData');
    expect(prompt).toContain('sales.csv');
    expect(prompt).toContain('المجموع: 180');
  });

  it('has an English variant', () => {
    const prompt = buildReportRetryPrompt({ message: 'create a report', language: 'en', evidence: '' });
    expect(prompt).toContain('Do not ask clarifying questions');
    expect(prompt).toContain('chartData');
  });
});

describe('buildDeterministicReport', () => {
  const report = buildDeterministicReport({
    message: 'أنشئ تقريرًا',
    language: 'ar',
    rows,
    datasetName: 'sales.csv',
    datasetRowCount: 3,
    evidence: [{ tool: 'metrics', title: 'مقياس الإيراد', summary: 'المجموع 180' }],
  });

  it('builds sections from computed figures only', () => {
    expect(report.title).toContain('sales.csv');
    expect(report.executiveSummary).toContain('180');
    const numeric = report.sections.find((s: any) => s.title === 'المؤشرات الرقمية');
    expect(numeric.insights.join(' ')).toContain('المجموع 180');
  });

  it('never treats dates or identifiers as numeric columns', () => {
    const withDates = [
      { region: 'North', month: '2026-01', revenue: 100 },
      { region: 'South', month: '2026-02', revenue: 30 },
    ];
    const dated = buildDeterministicReport({
      message: 'أنشئ تقرير إيرادات',
      language: 'ar',
      rows: withDates,
      datasetName: 'sales.csv',
    });
    const numeric = dated.sections.find((s: any) => s.title === 'المؤشرات الرقمية') as any;
    expect(numeric.insights.join(' ')).toContain('revenue');
    expect(numeric.insights.join(' ')).not.toContain('month');
    const dist = dated.sections.find((s: any) => String(s.title).includes('التوزيع')) as any;
    expect(dist.chartData).toEqual([
      { name: 'North', value: 100 },
      { name: 'South', value: 30 },
    ]);
  });

  it('prefers the metric named in the request over the first numeric column', () => {
    const mixed = [
      { region: 'North', units: 2, revenue: 100 },
      { region: 'South', units: 9, revenue: 30 },
    ];
    const sales = buildDeterministicReport({
      message: 'أنشئ تقرير مبيعات',
      language: 'ar',
      rows: mixed,
      datasetName: 'sales.csv',
    });
    const dist = sales.sections.find((s: any) => String(s.title).includes('التوزيع')) as any;
    expect(dist.chartData).toEqual([
      { name: 'North', value: 100 },
      { name: 'South', value: 30 },
    ]);
  });

  it('ships a real computed chart sorted by value', () => {
    const dist = report.sections.find((s: any) => String(s.title).includes('التوزيع حسب region'));
    expect(dist.chartData).toEqual([
      { name: 'North', value: 150 },
      { name: 'South', value: 30 },
    ]);
    expect(dist.chartType).toBe('bar');
  });

  it('wraps into an executable action the client can parse', () => {
    const wrapped = wrapReportAction(report);
    expect(wrapped.startsWith('```json')).toBe(true);
    expect(hasCreateReportAction(wrapped)).toBe(true);
    expect(deterministicReportNotice('ar')).toContain('تقريرًا حتميًا');
  });

  it('attaches a data baseline to a CREATE_REPORT block', () => {
    const baseline = buildReportBaseline(rows, [{ name: 'region' }, { name: 'revenue' }]);
    expect(baseline?.rowCount).toBe(3);
    expect(baseline?.columns).toEqual(['region', 'revenue']);
    const text = wrapReportAction({ title: 'تقرير', executiveSummary: 'ملخص', sections: [{ title: 'فصل', narrative: 'سرد' }] });
    const out = attachReportBaseline(text, baseline);
    expect(out.attached).toBe(true);
    expect(hasCreateReportAction(out.text)).toBe(true);
    const block = JSON.parse(String(out.text.match(/```json\s*([\s\S]*?)```/)?.[1]));
    expect(block.report.dataBaseline.rowCount).toBe(3);
    expect(block.report.dataBaseline.columns).toEqual(['region', 'revenue']);
  });

  it('leaves a reply without a report block untouched', () => {
    const out = attachReportBaseline('لا يوجد بلوك هنا', buildReportBaseline(rows));
    expect(out.attached).toBe(false);
    expect(out.text).toBe('لا يوجد بلوك هنا');
  });

  it('stays useful without loaded rows', () => {
    const bare = buildDeterministicReport({ message: 'تقرير', language: 'ar', rows: [], datasetName: 'empty.csv' });
    expect(bare.sections.length).toBeGreaterThanOrEqual(2);
    expect(hasCreateReportAction(wrapReportAction(bare))).toBe(true);
  });
});
