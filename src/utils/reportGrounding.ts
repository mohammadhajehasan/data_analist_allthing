/**
 * التحقق الرقمي لتقارير القصص (report grounding).
 *
 * التقرير يُكتب بنموذج لغوي: قد يذكر رقمًا لم يُحسب من صفوف المجموعة إطلاقًا.
 * هذه الوحدة تفحص كل رقم في السرد مقابل «مجمّع قيم» محسوب فعليًا من الصفوف
 * (خلايا، جمع، متوسط، وسيط، أدنى/أقصى، أحجام مجموعات، وحصص نسبية)، ثم تُبلغ عن
 * الأرقام التي لا تجد لها أصلًا.
 *
 * حدود يجب أن تبقى معلنة في الواجهة: المطابقة تثبت أن الرقم *موجود* في حسابات
 * المجموعة، لا أن الجملة التي ورد فيها صحيحة. لذلك يُسمّى الفحص «مسند» لا
 * «مُثبت»، والأرقام غير المطابقة تُعرض للمراجعة بدل حجبها.
 */
import type { DataStory, DataStoryChapter, Dataset } from '../types';

export interface GroundingFlag {
  /** عنوان الفصل الذي ورد فيه الرقم (أو «الملخص التنفيذي»). */
  chapter: string;
  chapterIndex: number;
  /** الرقم كما كُتب في النص: «1,240» أو «%32». */
  raw: string;
  value: number;
  percent: boolean;
  /** ما حول الرقم ليتمكن المراجع من الحكم بسرعة. */
  context: string;
}

export interface GroundingReport {
  /** أرقام فُحصت (بعد إزالة التكرار داخل الفصل). */
  checked: number;
  supported: number;
  unsupported: GroundingFlag[];
  rowsUsed: number;
  /** حجم مجمّع القيم — يوضّح أن الفحص جرى على أرقام حقيقية لا على قائمة ثابتة. */
  poolSize: number;
}

export interface NumberPool {
  /** قيم حسابية خام: خلايا رقمية وإحصاءات وحصص كنسبة مئوية. */
  values: number[];
  /** نسب مئوية (0..100) لفحص الأرقام المكتوبة بعلامة %. */
  percents: number[];
}

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_ARABIC = '۰۱۲۳۴۵۶۷۸۹';

/** الأرقام العربية-الهندية شائعة في النص العربي؛ تُحوّل قبل أي مقارنة. */
export function normalizeDigits(text: string): string {
  return String(text ?? '')
    .replace(/[٠-٩]/g, digit => String(ARABIC_INDIC.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String(EXTENDED_ARABIC.indexOf(digit)))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

const NUMBER_PATTERN = /-?\d[\d,]*(?:\.\d+)?/g;

/** «1,240» → 1240، و«12.5» → 12.5. القيم غير الصالحة تُرفض. */
export function parseNumeric(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = normalizeDigits(raw).replace(/[^0-9.-]/g, '');
  if (!/\d/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const isNumericColumn = (column: any, rows: Array<Record<string, any>>): boolean => {
  if (column?.type === 'integer' || column?.type === 'float') return true;
  const sample = rows.slice(0, 50);
  const present = sample.filter(row => row?.[column?.name] !== undefined && row?.[column?.name] !== null && String(row?.[column?.name]).trim() !== '');
  if (present.length === 0) return false;
  const numeric = present.filter(row => parseNumeric(row[column.name]) !== null).length;
  return numeric / present.length >= 0.8;
};

/**
 * مجمّع القيم: كل ما يمكن للتقرير أن يقتبسه بصدق من هذه الصفوف.
 * الحدود (20 ألف خلية، 25 مجموعة لكل بُعد) تحمي الواجهة من مجموعات ضخمة
 * دون أن تُسقط الإحصاءات المهمة.
 */
export function buildNumberPool(dataset: Pick<Dataset, 'columns' | 'data'> | null | undefined): NumberPool {
  const rows = Array.isArray(dataset?.data) ? dataset!.data : [];
  const columns = Array.isArray(dataset?.columns) ? dataset!.columns : [];
  const values: number[] = [];
  const percents: number[] = [];
  if (rows.length === 0) return { values, percents };

  values.push(rows.length);
  const numericColumns: string[] = [];
  const dimensionColumns: string[] = [];
  columns.forEach(column => {
    if (!column?.name) return;
    if (isNumericColumn(column, rows)) numericColumns.push(column.name);
    else dimensionColumns.push(column.name);
  });

  const cellLimit = 20_000;
  numericColumns.forEach(name => {
    const columnValues: number[] = [];
    for (const row of rows) {
      if (values.length + columnValues.length >= cellLimit) break;
      const parsed = parseNumeric(row?.[name]);
      if (parsed !== null) columnValues.push(parsed);
    }
    if (columnValues.length === 0) return;
    const total = columnValues.reduce((sum, value) => sum + value, 0);
    values.push(total, total / columnValues.length, median(columnValues), Math.min(...columnValues), Math.max(...columnValues));
    values.push(...columnValues);
    values.push(new Set(columnValues).size);
  });

  const measure = numericColumns[0];
  dimensionColumns.slice(0, 5).forEach(name => {
    const groups = new Map<string, number[]>();
    for (const row of rows) {
      const key = row?.[name];
      if (key === undefined || key === null || String(key).trim() === '') continue;
      const raw = measure ? parseNumeric(row?.[measure]) : 1;
      if (raw === null) continue;
      const bucket = groups.get(String(key));
      if (bucket) bucket.push(raw);
      else groups.set(String(key), [raw]);
    }
    if (groups.size === 0) return;
    values.push(groups.size);
    Array.from(groups.values())
      .slice(0, 25)
      .forEach(groupValues => {
        const total = groupValues.reduce((sum, value) => sum + value, 0);
        const share = (groupValues.length / rows.length) * 100;
        values.push(groupValues.length, total, total / groupValues.length);
        values.push(share, share / 100);
        percents.push(share);
        if (measure) {
          const measureTotal = rows.reduce((sum, row) => sum + (parseNumeric(row?.[measure]) ?? 0), 0);
          if (measureTotal > 0) {
            const measureShare = (total / measureTotal) * 100;
            values.push(measureShare, measureShare / 100);
            percents.push(measureShare);
          }
        }
      });
  });

  percents.push(100);
  return { values, percents };
}

/**
 * تطابق مع تسامح التقريب: 1,240 و1,239.7 رقم واحد في تقرير بشري.
 * الفارق المطلق (0.5) مسموح فقط عندما يكون أحد الرقمين صحيحًا؛ وبدونه كان
 * 0.45 يُطابق حصة 0.5 (أي 45% تُعدّ مسندة إلى 50%!) وهو خطأ يمرّ بصمت.
 */
const closeEnough = (value: number, candidate: number): boolean => {
  const diff = Math.abs(value - candidate);
  if (candidate === 0) return diff <= 0.001;
  if (diff / Math.abs(candidate) <= 0.005) return true;
  const boundedIntegers = Number.isInteger(value) && Number.isInteger(candidate);
  return boundedIntegers && diff <= 0.5;
};

/** سنة أو عدد صغير في نص عادي لا يُعد ادعاءً رقميًا يستحق التحقق. */
const isVerifiableCandidate = (value: number, percent: boolean, raw: string): boolean => {
  if (!Number.isFinite(value)) return false;
  if (percent) return Math.abs(value) >= 0.1;
  if (/\./.test(raw)) return Math.abs(value) >= 1;
  if (Number.isInteger(value) && Math.abs(value) >= 1900 && Math.abs(value) <= 2100) return false;
  return Math.abs(value) >= 10;
};

export interface ExtractedNumber {
  raw: string;
  value: number;
  percent: boolean;
  context: string;
}

/** استخراج الأرقام من نص واحد مع سياقها القصير. */
export function extractNumbers(text: string): ExtractedNumber[] {
  const normalized = normalizeDigits(text);
  const found: ExtractedNumber[] = [];
  NUMBER_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUMBER_PATTERN.exec(normalized)) !== null) {
    const raw = match[0].replace(/,/g, '');
    const value = Number(raw);
    const after = normalized.slice(match.index + match[0].length, match.index + match[0].length + 3);
    const percent = /^\s*(%|٪)/.test(after);
    if (!isVerifiableCandidate(value, percent, raw)) continue;
    const start = Math.max(0, match.index - 34);
    const end = Math.min(normalized.length, match.index + match[0].length + 34);
    found.push({
      raw: match[0],
      value,
      percent,
      context: normalized.slice(start, end).replace(/\s+/g, ' ').trim(),
    });
  }
  return found;
}

const chapterText = (chapter: DataStoryChapter, isAr: boolean): string => {
  const parts = [
    isAr ? chapter.titleAr || chapter.title : chapter.title || chapter.titleAr,
    isAr ? chapter.narrativeAr || chapter.narrative : chapter.narrative || chapter.narrativeAr,
    ...(isAr ? chapter.insightsAr?.length ? chapter.insightsAr : chapter.insights || [] : chapter.insights?.length ? chapter.insights : chapter.insightsAr || []),
    isAr ? chapter.takeawayAr || chapter.takeaway : chapter.takeaway || chapter.takeawayAr,
    chapter.keyMetric?.value,
    chapter.keyMetric?.context,
  ];
  return parts.filter(part => typeof part === 'string' && part.trim()).join(' ');
};

export function isNumberSupported(value: number, percent: boolean, pool: NumberPool): boolean {
  if (pool.values.length === 0 && pool.percents.length === 0) return false;
  if (percent) {
    return pool.percents.some(candidate => closeEnough(value, candidate))
      || pool.values.some(candidate => closeEnough(value / 100, candidate));
  }
  return pool.values.some(candidate => closeEnough(value, candidate))
    || pool.percents.some(candidate => closeEnough(value, candidate));
}

/**
 * فحص قصة كاملة. يعيد null عندما لا توجد صفوف أو نص، لأن «0 من 0 مسند»
 * رسالة مضللة: الفحص لم يجرِ أصلًا.
 */
export function verifyStoryNumbers(
  story: DataStory | null | undefined,
  dataset: Pick<Dataset, 'columns' | 'data'> | null | undefined,
  isAr = true,
): GroundingReport | null {
  if (!story) return null;
  const pool = buildNumberPool(dataset);
  const rowsUsed = Array.isArray(dataset?.data) ? dataset!.data.length : 0;
  if (rowsUsed === 0 || (pool.values.length === 0 && pool.percents.length === 0)) return null;

  const chapters = story.chapters || story.sections || [];
  const unsupported: GroundingFlag[] = [];
  const seen = new Set<string>();
  let checked = 0;
  let supported = 0;

  const scan = (text: string, chapterLabel: string, chapterIndex: number) => {
    extractNumbers(text).forEach(item => {
      // الرقم نفسه قد يتكرر في الملخص والفصل: ادعاء واحد يُحسب مرة واحدة،
      // ويُنسب إلى أول موضع ورد فيه حتى تعرف أين تراجعه.
      const key = `${item.value}|${item.percent ? '%' : ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      checked += 1;
      if (isNumberSupported(item.value, item.percent, pool)) {
        supported += 1;
        return;
      }
      unsupported.push({
        chapter: chapterLabel,
        chapterIndex,
        raw: item.raw,
        value: item.value,
        percent: item.percent,
        context: item.context,
      });
    });
  };

  const summary = isAr
    ? story.executiveSummaryAr || story.executiveSummary
    : story.executiveSummary || story.executiveSummaryAr;
  if (summary) scan(summary, isAr ? 'الملخص التنفيذي' : 'Executive summary', -1);

  chapters.forEach((chapter, index) => {
    const label = (isAr ? chapter.titleAr || chapter.title : chapter.title || chapter.titleAr) || (isAr ? `الفصل ${index + 1}` : `Chapter ${index + 1}`);
    scan(chapterText(chapter, isAr), label, index);
  });

  const recommendations = isAr
    ? story.recommendationsAr?.length ? story.recommendationsAr : story.recommendations || []
    : story.recommendations?.length ? story.recommendations : story.recommendationsAr || [];
  if (recommendations.length) scan(recommendations.join(' '), isAr ? 'التوصيات' : 'Recommendations', -2);

  return {
    checked,
    supported,
    unsupported: unsupported.slice(0, 20),
    rowsUsed,
    poolSize: pool.values.length + pool.percents.length,
  };
}
