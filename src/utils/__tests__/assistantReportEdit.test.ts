import { describe, expect, it } from 'vitest';
import { applyReportEdit } from '../assistantReportEdit';
import type { DataStory } from '../../types';

const baseStory = (): DataStory => ({
  id: 'story-1',
  datasetId: 'ds-1',
  datasetName: 'Demo',
  title: 'Quarterly review',
  titleAr: 'مراجعة ربعية',
  subtitle: 'sub',
  subtitleAr: 'فرعي',
  executiveSummary: 'Old summary',
  executiveSummaryAr: 'الملخص القديم',
  chapters: [
    {
      id: 'ch-a',
      chapterNumber: 1,
      title: 'Sales',
      titleAr: 'المبيعات',
      narrative: 'old narrative a',
      narrativeAr: 'سرد أ',
      insights: ['a1'],
      insightsAr: ['أ1'],
      takeaway: 't',
      takeawayAr: 'ت',
      chartData: [{ name: 'North', value: 120 }],
      chartType: 'bar',
    },
    {
      id: 'ch-b',
      chapterNumber: 2,
      title: 'Costs',
      titleAr: 'التكاليف',
      narrative: 'old narrative b',
      narrativeAr: 'سرد ب',
      insights: [],
      takeaway: '',
      takeawayAr: '',
    },
  ],
  recommendations: ['r1'],
  generatedAt: '2026-01-01T00:00:00.000Z',
});

describe('applyReportEdit: replace_section', () => {
  it('rewrites the requested section and keeps its id, chart and other sections', () => {
    const result = applyReportEdit(baseStory(), {
      mode: 'replace_section',
      sectionIndex: 0,
      section: { titleAr: 'المبيعات والأرباح', narrativeAr: 'سرد جديد', insightsAr: ['رؤية'] },
    }, true);
    expect(result.story).not.toBeNull();
    const chapters = result.story!.chapters;
    expect(chapters[0].narrativeAr).toBe('سرد جديد');
    expect(chapters[0].titleAr).toBe('المبيعات والأرباح');
    expect(chapters[0].insightsAr).toEqual(['رؤية']);
    expect(chapters[0].id).toBe('ch-a');
    expect(chapters[0].chartData).toEqual([{ name: 'North', value: 120 }]);
    expect(chapters[1].narrativeAr).toBe('سرد ب');
    expect(result.story!.executiveSummaryAr).toBe('الملخص القديم');
  });

  it('rejects an out-of-range index and names the real section count', () => {
    const result = applyReportEdit(baseStory(), {
      mode: 'replace_section',
      sectionIndex: 5,
      section: { narrativeAr: 'x' },
    }, true);
    expect(result.story).toBeNull();
    expect(result.message).toContain('2');
  });
});

describe('applyReportEdit: summary and recommendations', () => {
  it('writes the summary in the active language only', () => {
    const result = applyReportEdit(baseStory(), { mode: 'replace_summary', executiveSummaryAr: 'ملخص جديد' }, true);
    expect(result.story!.executiveSummaryAr).toBe('ملخص جديد');
    expect(result.story!.executiveSummary).toBe('Old summary');
  });

  it('replaces recommendations and rejects an empty list', () => {
    const ok = applyReportEdit(baseStory(), { mode: 'set_recommendations', recommendationsAr: ['أ', 'ب'] }, true);
    expect(ok.story!.recommendationsAr).toEqual(['أ', 'ب']);
    const empty = applyReportEdit(baseStory(), { mode: 'set_recommendations', recommendationsAr: [] }, true);
    expect(empty.story).toBeNull();
  });
});

describe('applyReportEdit: sections add/remove', () => {
  it('appends a numbered section without a chart', () => {
    const result = applyReportEdit(baseStory(), {
      mode: 'append_section',
      section: { titleAr: 'المخاطر', narrativeAr: 'سرد المخاطر', insightsAr: ['خطر'] },
    }, true);
    const chapters = result.story!.chapters;
    expect(chapters).toHaveLength(3);
    expect(chapters[2].chapterNumber).toBe(3);
    expect(chapters[2].titleAr).toBe('المخاطر');
    expect(chapters[2].chartData).toBeUndefined();
    expect(result.story!.sections).toHaveLength(3);
  });

  it('removes a section and renumbers the rest', () => {
    const result = applyReportEdit(baseStory(), { mode: 'remove_section', sectionIndex: 0 }, true);
    expect(result.story!.chapters).toHaveLength(1);
    expect(result.story!.chapters[0].chapterNumber).toBe(1);
    expect(result.story!.chapters[0].id).toBe('ch-b');
  });

  it('refuses to remove the only section', () => {
    const single = { ...baseStory(), chapters: [baseStory().chapters[0]] };
    const result = applyReportEdit(single, { mode: 'remove_section', sectionIndex: 0 }, true);
    expect(result.story).toBeNull();
    expect(result.message).toMatch(/الوحيد/);
  });

  it('reports a missing report instead of creating one', () => {
    const result = applyReportEdit(null, { mode: 'replace_summary', executiveSummaryAr: 'x' }, true);
    expect(result.story).toBeNull();
    expect(result.message).toMatch(/لا يوجد تقرير/);
  });
});
