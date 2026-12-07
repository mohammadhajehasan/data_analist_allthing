/**
 * فصول مستوردة من لوحات التحكم إلى قصة البيانات.
 *
 * المستخدم يختار رسمًا موجودًا في لوحة تفاعلية، والعميل يعيد حساب سلسلته من
 * صفوف المجموعة نفسها (لا نسخ أرقام محفوظة). هذه الوحدة تحوّل تلك السلاسل إلى
 * فصول قصة متسقة الشكل، وتُستدعى من مسار التوليد بالذكاء الاصطناعي لتُضاف بعد
 * فصول النموذج — فلا يعيد النموذج صياغتها ولا يفقد المستخدم رسمه.
 */

const STORY_CHART_TYPES = ['bar', 'line', 'area', 'pie'] as const;
type StoryChartType = (typeof STORY_CHART_TYPES)[number];

const MAX_PINNED_CHARTS = 8;
const MAX_POINTS_PER_CHART = 50;

export interface DashboardChartChapter {
  id: string;
  chapterNumber: number;
  title: string;
  titleAr: string;
  narrative: string;
  narrativeAr: string;
  chartType: StoryChartType;
  chartData: Array<{ name: string; value: number }>;
  xAxis: 'name';
  yAxis: 'value';
  chartExplanation: string;
  chartExplanationAr: string;
  keyMetric: {
    label: string;
    labelAr: string;
    value: string;
    context: string;
    contextAr: string;
    trend: 'neutral';
  };
  insights: string[];
  insightsAr: string[];
  takeaway: string;
  takeawayAr: string;
}

const asChartType = (value: unknown): StoryChartType =>
  (STORY_CHART_TYPES as readonly string[]).includes(String(value)) ? (value as StoryChartType) : 'bar';

/** نقاط صالحة فقط: اسم غير فارغ وقيمة رقمية منتهية. */
const cleanPoints = (raw: unknown): Array<{ name: string; value: number }> => {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_POINTS_PER_CHART)
    .map((point: any) => ({ name: String(point?.name ?? '').trim(), value: Number(point?.value) }))
    .filter(point => point.name.length > 0 && Number.isFinite(point.value));
};

/**
 * يبني فصول الرسوم المثبّتة. مدخلات بلا نقاط صالحة تُسقَط بدل أن تصبح فصلًا
 * فارغًا في التقرير؛ والحد الأقصى محفوظ كي لا يتحول التقرير إلى أرشيف لوحات.
 */
export function buildDashboardChartChapters(pinned: unknown): DashboardChartChapter[] {
  if (!Array.isArray(pinned)) return [];
  return pinned
    .slice(0, MAX_PINNED_CHARTS)
    .map((chart: any, index: number) => {
      const points = cleanPoints(chart?.chartData);
      if (points.length === 0) return null;
      const title = String(chart?.title || chart?.titleAr || '').trim() || `Dashboard chart ${index + 1}`;
      const titleAr = String(chart?.titleAr || chart?.title || '').trim() || `رسم من لوحة التحكم ${index + 1}`;
      const explanation = String(chart?.chartExplanation || '').trim();
      const explanationAr = String(chart?.chartExplanationAr || '').trim();
      const total = points.reduce((sum, point) => sum + point.value, 0);
      const chapter: DashboardChartChapter = {
        id: `chap-dashboard-${index + 1}`,
        chapterNumber: 0,
        title,
        titleAr,
        narrative: explanation,
        narrativeAr: explanationAr || explanation,
        chartType: asChartType(chart?.chartType),
        chartData: points,
        xAxis: 'name',
        yAxis: 'value',
        chartExplanation: explanation || 'Pinned from a dashboard chart.',
        chartExplanationAr: explanationAr || 'مستورد من رسم في لوحة التحكم.',
        keyMetric: {
          label: 'Total',
          labelAr: 'الإجمالي',
          value: total.toLocaleString('en-US'),
          context: `${points.length} categories`,
          contextAr: `${points.length} فئة`,
          trend: 'neutral',
        },
        insights: [],
        insightsAr: [],
        takeaway: explanation,
        takeawayAr: explanationAr || explanation,
      };
      return chapter;
    })
    .filter((chapter): chapter is DashboardChartChapter => chapter !== null)
    .map((chapter, index) => ({ ...chapter, chapterNumber: index + 1 }));
}

/** يرقّم فصول النموذج والرسوم المثبّتة في تسلسل واحد متصل. */
export function numberChapters<T extends { chapterNumber?: number }>(chapters: T[]): T[] {
  return chapters.map((chapter, index) => ({ ...chapter, chapterNumber: index + 1 }));
}
