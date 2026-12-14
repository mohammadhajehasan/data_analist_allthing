/**
 * درجة صحة المجموعة — مصدر واحد للقراءة والعرض.
 *
 * القاعدة: إن لم يُحسب التوصيف، اعرض «غير مقيس» بدل رقم احتياطي (95/96…).
 * رقم وهمي يجعل الشاشة تبدو سليمة بينما التحليل لم يجرِ إطلاقًا، وهذا أسوأ من
 * فراغ ظاهر: المستخدم يبني قرارًا على قياس لم يحدث.
 */
import type { Dataset, DatasetProfile } from '../types';

type Profiled = { profile?: DatasetProfile | null } | null | undefined;

/** الدرجة المقيسة، أو null عندما لا يوجد توصيف أو كان قديمًا بلا قياس. */
export function qualityScoreOf(dataset: Profiled): number | null {
  const quality = dataset?.profile?.quality;
  if (!quality) return null;
  if (quality.measured === false) return null;
  return Number.isFinite(quality.overallScore) ? quality.overallScore : null;
}

/** نص جاهز للعرض: «84.2%» أو «غير مقيس» / «Not measured». */
export function formatQualityScore(dataset: Profiled, isAr = false): string {
  const score = qualityScoreOf(dataset);
  if (score === null) return isAr ? 'غير مقيس' : 'Not measured';
  return `${Number(score.toFixed(1))}%`;
}

/** لون الحالة، أو رمادي محايد عندما لا توجد درجة مقيسة. */
export function qualityToneClass(score: number | null): string {
  if (score === null) return 'text-[var(--cds-text-03)]';
  if (score > 85) return 'text-[#24a148]';
  if (score > 70) return 'text-[#f1c21b]';
  return 'text-[#da1e28]';
}

/** شارة نصية قصيرة للحالة. */
export function qualityBadgeText(dataset: Profiled, isAr = false): string {
  const score = qualityScoreOf(dataset);
  if (score === null) return isAr ? 'غير مقيس' : 'NOT MEASURED';
  if (score >= 90) return isAr ? 'ممتاز' : 'EXCELLENT';
  if (score >= 75) return isAr ? 'جيد' : 'GOOD';
  if (score >= 50) return isAr ? 'يحتاج مراجعة' : 'NEEDS ATTENTION';
  return isAr ? 'ضعيف' : 'POOR';
}

export type { Dataset };
