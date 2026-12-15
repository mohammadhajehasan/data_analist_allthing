/**
 * بناء جسم طلب حفظ المجموعة على الخادم مع احترام حد حجم الطلب.
 *
 * الخادم يرفض أي طلب يتجاوز حده (افتراضي 64MB) بـ 413. عندما تكون صفوف
 * المجموعة كبيرة جدًا (مثل 500,000 صف) نُرسل البيانات الوصفية فقط:
 * الاسم والأعمدة والتوصيف وrowCount — بلا صفوف. الخادم يحتفظ بالصفوف
 * المخزنة سابقًا للمجموعة عندما يصل جسم بلا صفوف، فلا تُفقد المجموعة.
 */

/** حد آمن أقل من حد الخادم الافتراضي (64MB) بهامش للتغليف والترميز. */
export const DATASET_SYNC_BODY_LIMIT_BYTES = 60 * 1024 * 1024;

export interface DatasetSyncPayload {
  body: string;
  bytes: number;
  /** true عندما حُذفت الصفوف من الجسم لأن الحجم أكبر من الحد. */
  rowsOmitted: boolean;
  rowCount: number;
}

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}

export function buildDatasetSyncPayload(
  dataset: any,
  options: { omitRows?: boolean; maxBytes?: number } = {},
): DatasetSyncPayload {
  const maxBytes = options.maxBytes ?? DATASET_SYNC_BODY_LIMIT_BYTES;
  const rowCount = Number(dataset?.rowCount ?? dataset?.data?.length ?? 0);

  if (!options.omitRows) {
    const full = JSON.stringify(dataset);
    const bytes = utf8Bytes(full);
    if (bytes <= maxBytes) {
      return { body: full, bytes, rowsOmitted: false, rowCount };
    }
  }

  // بيانات وصفية فقط: data فارغة و dataLoaded=false — والخادم لا يمسح الصفوف المخزنة.
  const meta = { ...dataset, data: [], dataLoaded: false };
  const body = JSON.stringify(meta);
  return { body, bytes: utf8Bytes(body), rowsOmitted: true, rowCount };
}
