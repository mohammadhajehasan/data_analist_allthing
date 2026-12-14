/**
 * منطق تحميل مجموعة البيانات في استوديو النمذجة — مستقل عن React ليكون قابلًا للاختبار.
 *
 * ثلاثة أجزاء:
 * 1. sampleRows: عيّنة منتظمة فوق سقف الصفوف.
 * 2. mapRowsToArrays: تحويل الصفوف إلى مصفوفات على دفعات، مع تقرير تقدّم وإلغاء.
 * 3. createLoadTracker: يمنع أن يكتب تحميل قديم فوق تحميل أحدث.
 */

/** سقف الاستوديو: فوقه نأخذ عيّنة منتظمة بدل نسخ ملايين الخلايا. */
export const MAX_STUDIO_ROWS = 500_000;

/** عدد الصفوف في كل دفعة تحويل. */
export const DATASET_CHUNK_ROWS = 20_000;

/** كل كم صف يُحدَّث شريط التقدّم (كل تحديث يعيد رسم الاستوديو). */
export const PROGRESS_STEP_ROWS = 50_000;

export interface SampleResult<T> {
  rows: T[];
  /** true إذا كانت الصفوف عيّنة من مجموعة أكبر. */
  sampled: boolean;
  /** عدد صفوف المجموعة الأصلية قبل العيّنة. */
  originalLength: number;
}

/**
 * عيّنة منتظمة (كل stride صف). تعيد المصفوفة نفسها بلا نسخ إذا كانت تحت السقف.
 */
export function sampleRows<T>(rows: T[], maxRows: number = MAX_STUDIO_ROWS): SampleResult<T> {
  const originalLength = rows.length;
  if (maxRows <= 0 || originalLength <= maxRows) {
    return { rows, sampled: false, originalLength };
  }
  // خطوة كسرية: عيّنة بحجم السقف بالضبط وبتوزيع منتظم. الخطوة الصحيحة
  // (ceil) كانت تعطي 250 ألف صف من أصل 500,001 — نصف السقف فجأة.
  const stride = originalLength / maxRows;
  const sample: T[] = new Array(maxRows);
  for (let k = 0; k < maxRows; k += 1) sample[k] = rows[Math.floor(k * stride)];
  return { rows: sample, sampled: true, originalLength };
}

/**
 * إعادة السيطرة إلى المتصفح دون setTimeout.
 *
 * المتصفح يبطّئ مؤقتات التبويب المخفي إلى مرة في الدقيقة، فيتوقف التحميل إن
 * انتقل المستخدم إلى تبويب آخر. مهام MessageChannel لا تُبطَّأ بهذه الطريقة.
 */
export const yieldToBrowser = (): Promise<void> => new Promise<void>((resolve) => {
  if (typeof MessageChannel === 'undefined') {
    setTimeout(resolve, 0);
    return;
  }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    resolve();
  };
  channel.port2.postMessage(0);
});

export interface MapOptions {
  chunkRows?: number;
  progressStep?: number;
  /** يُنادى عند كل تحديث تقدّم، وأخيرًا بـ(done === total). */
  onProgress?: (done: number, total: number) => void;
  /** إعادة السيطرة إلى المتصفح بين الدفعات. */
  yieldTo?: () => Promise<void>;
  /** فحص الإلغاء قبل وبعد كل انتظار. */
  isCancelled?: () => boolean;
}

/**
 * يحوّل صفوف الكائنات إلى مصفوفات على دفعات.
 * يعيد null إذا أُلغي التحميل (بدأ تحميل أحدث)، ولا يكمل العمل.
 */
export async function mapRowsToArrays(
  rows: Array<Record<string, any> | null | undefined>,
  headers: string[],
  options: MapOptions = {},
): Promise<any[][] | null> {
  const chunkRows = options.chunkRows ?? DATASET_CHUNK_ROWS;
  const progressStep = options.progressStep ?? PROGRESS_STEP_ROWS;
  const yieldTo = options.yieldTo ?? yieldToBrowser;
  const isCancelled = options.isCancelled ?? (() => false);
  const onProgress = options.onProgress;

  const total = rows.length;
  const result: any[][] = new Array(total);
  let lastReported = 0;

  onProgress?.(0, total);
  for (let start = 0; start < total; start += chunkRows) {
    if (isCancelled()) return null;
    const end = Math.min(start + chunkRows, total);
    for (let i = start; i < end; i += 1) {
      const source = rows[i];
      result[i] = headers.map((name) => source?.[name] ?? null);
    }
    if (end === total || end - lastReported >= progressStep) {
      lastReported = end;
      onProgress?.(end, total);
    }
    await yieldTo();
    if (isCancelled()) return null;
  }
  return result;
}

export interface LoadToken { readonly id: number }

export interface LoadTracker {
  /** يبدأ تحميلًا جديدًا ويلغي ما قبله. */
  start: () => LoadToken;
  /** true إذا كان هذا التحميل هو الأحدث. */
  isCurrent: (token: LoadToken) => boolean;
  /** يلغي أي تحميل جارٍ. */
  cancel: () => void;
}

/**
 * رقم كل تحميل. تحميل أحدث يلغي الأقدم بدل أن يُرفض، فلا يكتب القديم فوق
 * بيانات المجموعة الجديدة ولا يبقى شريط تقدّمه عالقًا.
 */
export function createLoadTracker(): LoadTracker {
  let current = 0;
  return {
    start: () => {
      current += 1;
      return { id: current };
    },
    isCurrent: (token: LoadToken) => token.id === current,
    cancel: () => {
      current += 1;
    },
  };
}
