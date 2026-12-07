import { describe, it, expect } from 'vitest';
import { buildDashboardChartChapters, numberChapters } from '../dashboardChapters';

const pinned = (over: Record<string, unknown> = {}) => ({
  title: 'الإيرادات حسب المنطقة',
  titleAr: 'الإيرادات حسب المنطقة',
  chartType: 'line',
  chartData: [
    { name: 'الرياض', value: 1200 },
    { name: 'جدة', value: 800 },
  ],
  chartExplanation: 'Imported from dashboard — sum(revenue) by region.',
  chartExplanationAr: 'مستورد من لوحة التحكم — المجموع حسب المنطقة.',
  ...over,
});

describe('buildDashboardChartChapters', () => {
  it('يحوّل رسوم اللوحة إلى فصول قصة بشكل متسق', () => {
    const chapters = buildDashboardChartChapters([pinned()]);
    expect(chapters).toHaveLength(1);
    expect(chapters[0].chartType).toBe('line');
    expect(chapters[0].chartData).toEqual([{ name: 'الرياض', value: 1200 }, { name: 'جدة', value: 800 }]);
    expect(chapters[0].xAxis).toBe('name');
    expect(chapters[0].yAxis).toBe('value');
    expect(chapters[0].keyMetric.value).toBe('2,000');
    expect(chapters[0].titleAr).toBe('الإيرادات حسب المنطقة');
  });

  it('يسقط الرسوم بلا نقاط صالحة ويرفض الأنواع غير المدعومة إلى bar', () => {
    const chapters = buildDashboardChartChapters([
      { ...pinned(), chartData: [] },
      { ...pinned({ title: 'x' }), chartData: [{ name: '', value: 5 }, { name: 'a', value: 'not-a-number' }] },
      pinned({ title: 'funnel-ish', chartType: 'funnel' }),
    ]);
    expect(chapters).toHaveLength(1);
    expect(chapters[0].chartType).toBe('bar');
    expect(chapters[0].chartData).toHaveLength(2);
  });

  it('يحدّ العدد الإجمالي بسقف بخمسين نقطة لكل رسم', () => {
    const many = Array.from({ length: 20 }, (_, i) => pinned({ title: `chart-${i}` }));
    expect(buildDashboardChartChapters(many)).toHaveLength(8);

    const wide = pinned({
      chartData: Array.from({ length: 120 }, (_, i) => ({ name: `c-${i}`, value: i })),
    });
    expect(buildDashboardChartChapters([wide])[0].chartData).toHaveLength(50);
  });

  it('يتعامل مع مدخل غير صالح بلا انهيار', () => {
    expect(buildDashboardChartChapters(undefined)).toEqual([]);
    expect(buildDashboardChartChapters(null)).toEqual([]);
    expect(buildDashboardChartChapters('oops')).toEqual([]);
  });
});

describe('numberChapters', () => {
  it('يرقّم فصول النموذج والرسوم في تسلسل واحد', () => {
    const numbered = numberChapters([
      { id: 'a', chapterNumber: 0 },
      { id: 'b', chapterNumber: 1 },
      { id: 'c', chapterNumber: 0 },
    ]);
    expect(numbered.map(c => c.chapterNumber)).toEqual([1, 2, 3]);
  });
});
