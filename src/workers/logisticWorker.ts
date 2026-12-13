/// <reference lib="webworker" />
/**
 * عامل خلفي لتدريب التصنيف اللوجستي.
 *
 * التدريب على 250 ألف صف يستغرق ثوانٍ (تحقق تبادلي × 12 إعداد). تنفيذه في خيط
 * الواجهة كان يجمّد الصفحة. هنا يعمل في خيط منفصل تمامًا، والواجهة تبقى حيّة.
 *
 * الصفوف تُرسل مرة واحدة لكل إصدار بيانات وتُحفظ في العامل (cacheKey)، حتى لا
 * تُنسخ 250 ألف صف في كل تدريب متكرر.
 */
import {
  buildLogisticOutcome,
  type BuildLogisticOptions,
  type LogisticBuildResult,
} from '../utils/logisticRegression';

export interface LogisticWorkerRequest {
  id: number;
  /** معرّف إصدار البيانات — يتغيّر عند تحميل ملف آخر أو توليد ميزة جديدة. */
  cacheKey: string;
  /** تُرسل فقط عند تغيّر الإصدار؛ تُحفظ في العامل لما بعده. */
  rows?: Record<string, unknown>[];
  options: Omit<BuildLogisticOptions, 'rows'>;
}

export interface LogisticWorkerResponse {
  id: number;
  result?: LogisticBuildResult;
  error?: string;
}

let cachedKey: string | null = null;
let cachedRows: Record<string, unknown>[] | null = null;

self.onmessage = (event: MessageEvent<LogisticWorkerRequest>) => {
  const message = event.data;
  if (!message || typeof message.id !== 'number') return;
  try {
    if (Array.isArray(message.rows)) {
      cachedRows = message.rows;
      cachedKey = message.cacheKey;
    } else if (!cachedRows || cachedKey !== message.cacheKey) {
      // العامل لا يملك الصفوف: تُطلب إعادة الإرسال بدل تدريب بيانات قديمة.
      self.postMessage({ id: message.id, error: 'rows-missing' } satisfies LogisticWorkerResponse);
      return;
    }
    const result = buildLogisticOutcome({ ...message.options, rows: cachedRows });
    self.postMessage({ id: message.id, result } satisfies LogisticWorkerResponse);
  } catch (err: any) {
    self.postMessage({ id: message.id, error: err?.message || 'worker-error' } satisfies LogisticWorkerResponse);
  }
};
