/**
 * تعديل تقرير محفوظ بناءً على إجراء UPDATE_REPORT.
 *
 * كان المساعد يستطيع إنشاء تقرير فقط؛ أي طلب لاحق («اختصر الفصل الثاني»،
 * «أضف قسمًا عن المخاطر») كان يعني توليد تقرير جديد يفقد ما بُني. هذه الطبقة
 * تُطبّق تعديلًا محدودًا على القصة القائمة:
 * - تبقي معرّفات الفصول ورسومها (`chartData`) وإحصاءاتها كما هي.
 * - تكتب النص في لغة الواجهة الحالية فقط، فلا يُستبدل نص اللغة الأخرى بترجمة آلية.
 * - ترفض التعديل الذي يُفرغ التقرير (حذف كل الفصول) وتشرح السبب.
 */
import type { DataStory, DataStoryChapter } from '../types';

export const REPORT_EDIT_MODES = [
  'replace_summary',
  'replace_section',
  'append_section',
  'remove_section',
  'set_recommendations',
] as const;

export type ReportEditMode = (typeof REPORT_EDIT_MODES)[number];

export interface ReportEditSection {
  title?: string;
  titleAr?: string;
  narrative?: string;
  narrativeAr?: string;
  insights?: string[];
  insightsAr?: string[];
  takeaway?: string;
  takeawayAr?: string;
}

export interface ReportEdit {
  mode: ReportEditMode;
  sectionIndex?: number;
  section?: ReportEditSection;
  executiveSummary?: string;
  executiveSummaryAr?: string;
  recommendations?: string[];
  recommendationsAr?: string[];
}

export interface ReportEditResult {
  story: DataStory | null;
  /** جملة تقول بالضبط ما تغيّر، أو لماذا لم يتغيّر شيء. */
  message: string;
  mode?: ReportEditMode;
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const cleanList = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  const list = value.filter(isNonEmptyString).map(item => item.trim());
  return list.length === value.length ? list : null;
};

const storyChapters = (story: DataStory): DataStoryChapter[] =>
  story.chapters || story.sections || [];

const pickTitle = (chapter: DataStoryChapter, isAr: boolean): string =>
  (isAr ? chapter.titleAr || chapter.title : chapter.title || chapter.titleAr) || '';

export function applyReportEdit(
  story: DataStory | null | undefined,
  edit: ReportEdit | null | undefined,
  isAr = true,
): ReportEditResult {
  const fail = (message: string): ReportEditResult => ({ story: null, message, mode: edit?.mode });

  if (!story) {
    return fail(isAr ? 'لا يوجد تقرير محفوظ لتعديله — أنشئ تقريرًا أولًا.' : 'There is no saved report to edit — create one first.');
  }
  if (!edit || !REPORT_EDIT_MODES.includes(edit.mode)) {
    return fail(isAr ? 'طلب التعديل لا يحدد نوع التغيير.' : 'The edit request does not name a change.');
  }

  const chapters = storyChapters(story);
  const title = story.titleAr || story.title;

  if (edit.mode === 'replace_summary') {
    const text = isAr ? edit.executiveSummaryAr || edit.executiveSummary : edit.executiveSummary || edit.executiveSummaryAr;
    if (!isNonEmptyString(text)) {
      return fail(isAr ? 'التعديل لا يحتوي ملخصًا تنفيذيًا جديدًا.' : 'The edit carries no new executive summary.');
    }
    return {
      story: {
        ...story,
        ...(isAr ? { executiveSummaryAr: text.trim() } : { executiveSummary: text.trim() }),
      },
      message: isAr ? `حدّثت الملخص التنفيذي في تقرير «${title}».` : `Updated the executive summary of “${title}”.`,
      mode: edit.mode,
    };
  }

  if (edit.mode === 'set_recommendations') {
    const list = cleanList(isAr ? edit.recommendationsAr || edit.recommendations : edit.recommendations || edit.recommendationsAr);
    if (!list || list.length === 0) {
      return fail(isAr ? 'التوصيات الجديدة فارغة أو غير صالحة.' : 'The new recommendations are empty or invalid.');
    }
    return {
      story: {
        ...story,
        ...(isAr ? { recommendationsAr: list } : { recommendations: list }),
      },
      message: isAr ? `حدّثت توصيات تقرير «${title}» (${list.length}).` : `Updated the recommendations of “${title}” (${list.length}).`,
      mode: edit.mode,
    };
  }

  // الإضافة إلى النهاية لا تحتاج رقم فصل؛ بقية الأنماط تحتاج فهرسًا صحيحًا.
  const index = typeof edit.sectionIndex === 'number' ? edit.sectionIndex : NaN;
  if (edit.mode !== 'append_section') {
    if (!Number.isInteger(index) || index < 0) {
      return fail(isAr ? 'التعديل لا يحدد رقم الفصل المطلوب.' : 'The edit does not name a section index.');
    }
    if (index >= chapters.length) {
      return fail(isAr
        ? `الفصل رقم ${index + 1} غير موجود؛ التقرير فيه ${chapters.length} فصلًا.`
        : `Section ${index + 1} does not exist; the report has ${chapters.length}.`);
    }
  }

  if (edit.mode === 'remove_section') {
    if (chapters.length === 1) {
      return fail(isAr ? 'لا يمكن حذف الفصل الوحيد — سيبقى التقرير بلا مضمون.' : 'Cannot remove the only section — the report would have no content.');
    }
    const visible = new Map(chapters.map((chapter, i) => [i, chapter]));
    const removed = visible.get(index)!;
    const remaining = chapters
      .filter((_, i) => i !== index)
      .map((chapter, i) => ({ ...chapter, chapterNumber: i + 1 }));
    return {
      story: { ...story, chapters: remaining, sections: remaining },
      message: isAr
        ? `حذفت الفصل «${pickTitle(removed, true) || index + 1}» من تقرير «${title}».`
        : `Removed section “${pickTitle(removed, false) || index + 1}” from “${title}”.`,
      mode: edit.mode,
    };
  }

  const section = edit.section;
  if (!section || (!isNonEmptyString(section.narrative) && !isNonEmptyString(section.narrativeAr))) {
    return fail(isAr ? 'القسم الجديد لا يحتوي سردًا.' : 'The new section has no narrative.');
  }
  const narrative = (isAr ? section.narrativeAr || section.narrative : section.narrative || section.narrativeAr)!.trim();
  const sectionTitle = (isAr ? section.titleAr || section.title : section.title || section.titleAr)?.trim();
  const insights = cleanList(isAr ? section.insightsAr || section.insights : section.insights || section.insightsAr) || [];

  if (edit.mode === 'append_section') {
    if (!sectionTitle) {
      return fail(isAr ? 'القسم الجديد يحتاج عنوانًا ليظهر في الفهرس.' : 'The new section needs a title to appear in the outline.');
    }
    const chapter: DataStoryChapter = {
      id: `${story.id}-ch-${Date.now()}`,
      chapterNumber: chapters.length + 1,
      title: section.title?.trim() || sectionTitle,
      titleAr: section.titleAr?.trim() || sectionTitle,
      narrative,
      narrativeAr: section.narrativeAr?.trim() || narrative,
      insights,
      insightsAr: section.insightsAr?.length ? section.insightsAr : insights,
      takeaway: section.takeaway?.trim() || insights[0] || '',
      takeawayAr: section.takeawayAr?.trim() || '',
    };
    const next = [...chapters, chapter];
    return {
      story: { ...story, chapters: next, sections: next },
      message: isAr ? `أضفت فصل «${sectionTitle}» إلى تقرير «${title}».` : `Added section “${sectionTitle}” to “${title}”.`,
      mode: edit.mode,
    };
  }

  // replace_section
  const current = chapters[index];
  const next: DataStoryChapter = {
    ...current,
    ...(isAr
      ? {
          ...(sectionTitle ? { titleAr: sectionTitle } : {}),
          narrativeAr: narrative,
          ...(insights.length ? { insightsAr: insights } : {}),
          ...(isNonEmptyString(section.takeawayAr) ? { takeawayAr: section.takeawayAr.trim() } : {}),
        }
      : {
          ...(sectionTitle ? { title: sectionTitle } : {}),
          narrative,
          ...(insights.length ? { insights } : {}),
          ...(isNonEmptyString(section.takeaway) ? { takeaway: section.takeaway.trim() } : {}),
        }),
  };
  const updated = chapters.map((chapter, i) => (i === index ? next : chapter));
  return {
    story: { ...story, chapters: updated, sections: updated },
    message: isAr
      ? `أعدت كتابة الفصل «${pickTitle(next, true) || index + 1}» في تقرير «${title}» مع الحفاظ على رسمه.`
      : `Rewrote section “${pickTitle(next, false) || index + 1}” in “${title}”, keeping its chart.`,
    mode: edit.mode,
  };
}
