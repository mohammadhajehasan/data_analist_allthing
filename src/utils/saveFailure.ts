/**
 * إبلاغ طبقة الواجهة بفشل حفظ خادمي من داخل callbacks لا تملك وصولًا إلى toast
 * (حفظ المجموعات/اللوحات/حالة مساحة العمل). كان الفشل يُبتلع فيصمت.
 */
export type SaveFailureDetail = {
  titleAr: string;
  titleEn: string;
  messageAr: string;
  messageEn: string;
};

export const SAVE_FAILED_EVENT = 'carbon-save-failed';

export function reportSaveFailure(detail: SaveFailureDetail): void {
  try {
    window.dispatchEvent(new CustomEvent<SaveFailureDetail>(SAVE_FAILED_EVENT, { detail }));
  } catch { /* no window during tests/SSR */ }
}
