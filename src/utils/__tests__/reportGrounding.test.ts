import { describe, expect, it } from 'vitest';
import {
  buildNumberPool,
  extractNumbers,
  isNumberSupported,
  normalizeDigits,
  parseNumeric,
  verifyStoryNumbers,
} from '../reportGrounding';
import type { DataStory, Dataset } from '../../types';

const dataset = {
  columns: [
    { name: 'region', type: 'string' },
    { name: 'revenue', type: 'float' },
    { name: 'units', type: 'integer' },
  ],
  data: [
    { region: 'North', revenue: 1000, units: 10 },
    { region: 'North', revenue: 500, units: 5 },
    { region: 'South', revenue: 500, units: 40 },
    { region: 'East', revenue: 2000, units: 20 },
  ],
} as unknown as Dataset;

const story = (text: string): DataStory => ({
  id: 's1',
  datasetId: 'd1',
  datasetName: 'Demo',
  title: 'Demo',
  titleAr: 'تجربة',
  subtitle: '',
  subtitleAr: '',
  executiveSummary: text,
  executiveSummaryAr: text,
  focusAngle: 'comprehensive',
  tone: 'executive',
  chapters: [{
    id: 'c1',
    chapterNumber: 1,
    title: 'الفصل',
    titleAr: 'الفصل',
    narrative: text,
    narrativeAr: text,
    insights: [],
    insightsAr: [],
    takeaway: '',
    takeawayAr: '',
    chartData: [],
  }],
  recommendations: [],
  generatedAt: new Date('2026-01-01').toISOString(),
}); 

describe('reportGrounding: normalization', () => {
  it('converts Arabic-Indic digits and separators', () => {
    expect(normalizeDigits('١٬٢٤٠٫٥')).toBe('1,240.5');
  });

  it('parses formatted numbers but rejects non-numeric text', () => {
    expect(parseNumeric('1,240')).toBe(1240);
    expect(parseNumeric('$92.5')).toBe(92.5);
    expect(parseNumeric('n/a')).toBeNull();
  });
});

describe('reportGrounding: extraction', () => {
  it('skips years and small prose numbers, keeps real claims', () => {
    const found = extractNumbers('في 2026 كان النمو 32% مع 3 أقسام و1,240 وحدة');
    const values = found.map(item => item.value);
    expect(values).toEqual([32, 1240]);
    expect(found[0].percent).toBe(true);
    expect(found[1].percent).toBe(false);
  });

  it('reads percentages with Arabic digits', () => {
    const [item] = extractNumbers('ارتفعت الحصة إلى ٤٥٪');
    expect(item.value).toBe(45);
    expect(item.percent).toBe(true);
  });
});

describe('reportGrounding: pool', () => {
  it('contains aggregates, shares and raw cells', () => {
    const pool = buildNumberPool(dataset);
    expect(pool.values).toContain(4000); // مجموع revenue
    expect(pool.values).toContain(500); // وسيط revenue
    expect(pool.percents).toContain(50); // حصة North من الصفوف
    expect(isNumberSupported(4000, false, pool)).toBe(true);
    expect(isNumberSupported(50, true, pool)).toBe(true);
    expect(isNumberSupported(9999, false, pool)).toBe(false);
    expect(isNumberSupported(45, true, pool)).toBe(false);
  });

  it('returns an empty pool without rows', () => {
    const pool = buildNumberPool({ columns: [], data: [] } as unknown as Dataset);
    expect(pool.values).toHaveLength(0);
    expect(pool.percents).toHaveLength(0);
  });
});

describe('reportGrounding: story verification', () => {
  it('reports unsupported numbers with their chapter', () => {
    const report = verifyStoryNumbers(story('وصل إجمالي الإيرادات إلى 4000، بينما بلغت الحصة 45%.'), dataset, true);
    expect(report).not.toBeNull();
    expect(report!.checked).toBe(2);
    expect(report!.supported).toBe(1);
    expect(report!.unsupported).toHaveLength(1);
    expect(report!.unsupported[0].raw).toBe('45');
    expect(report!.unsupported[0].chapter).toBe('الملخص التنفيذي');
    expect(report!.rowsUsed).toBe(4);
  });

  it('counts a number once per chapter even when repeated', () => {
    const report = verifyStoryNumbers(story('4000 ثم 4000 مرة أخرى'), dataset, true);
    expect(report!.checked).toBe(1);
  });

  it('returns null when no rows are available', () => {
    expect(verifyStoryNumbers(story('4000'), { columns: dataset.columns, data: [] }, true)).toBeNull();
    expect(verifyStoryNumbers(null, dataset, true)).toBeNull();
  });
});
