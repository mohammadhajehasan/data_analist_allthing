/**
 * فلاتر عناصر لوحة التحكم — منطق نقيّ بلاReact، ليُختبر ويُعاد استخدامه في كل رسم.
 *
 * لماذا قبل التجميع: لو فلترنا بعد حساب المجموع لكان الرقم مجموع صفوف غير مطابقة.
 * فتُصفّى الصفوف أولًا، ثم تُحسب الدالة الرياضية على المطابق فقط.
 */
import type { WidgetFilter, WidgetFilterOperator } from '../types';

type Row = Record<string, unknown>;

export interface FilterOperatorMeta {
  value: WidgetFilterOperator;
  labelAr: string;
  labelEn: string;
  /** كم قيمة يحتاجها الشرط: 0 (فارغ/غير فارغ)، 1، أو 2 (بين) */
  arity: 0 | 1 | 2;
  /** متاح للأعمدة النصية فقط */
  textOnly?: boolean;
  numericOnly?: boolean;
}

export const FILTER_OPERATORS: FilterOperatorMeta[] = [
  { value: 'eq', labelAr: 'يساوي', labelEn: 'equals', arity: 1 },
  { value: 'neq', labelAr: 'لا يساوي', labelEn: 'not equals', arity: 1 },
  { value: 'contains', labelAr: 'يحتوي', labelEn: 'contains', arity: 1, textOnly: true },
  { value: 'not_contains', labelAr: 'لا يحتوي', labelEn: 'not contains', arity: 1, textOnly: true },
  { value: 'in', labelAr: 'في (قيم مفصولة بفاصلة)', labelEn: 'in list', arity: 1 },
  { value: 'gt', labelAr: 'أكبر من', labelEn: 'greater than', arity: 1, numericOnly: true },
  { value: 'gte', labelAr: 'أكبر أو يساوي', labelEn: 'greater or equal', arity: 1, numericOnly: true },
  { value: 'lt', labelAr: 'أصغر من', labelEn: 'less than', arity: 1, numericOnly: true },
  { value: 'lte', labelAr: 'أصغر أو يساوي', labelEn: 'less or equal', arity: 1, numericOnly: true },
  { value: 'between', labelAr: 'بين قيمتين', labelEn: 'between', arity: 2, numericOnly: true },
  { value: 'empty', labelAr: 'فارغ', labelEn: 'is empty', arity: 0 },
  { value: 'not_empty', labelAr: 'غير فارغ', labelEn: 'is not empty', arity: 0 },
];

export const getFilterOperator = (value: WidgetFilterOperator): FilterOperatorMeta =>
  FILTER_OPERATORS.find((operator) => operator.value === value) || FILTER_OPERATORS[0];

/** رقم من قيمة قد تكون نصًّا منسّقًا («1,234» أو «12%») — null إن لم تكن رقمًا. */
export const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null || value === undefined) return null;
  const cleaned = String(value).replace(/[\s,٬$%]/g, '');
  if (cleaned === '') return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};

/** طابع زمني لقيمة تاريخ نصّية («2025-03-04»، «2025-03»، ISO كامل) — null إن لم تكن تاريخًا. */
export const toTimestamp = (value: unknown): number | null => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^\d{4}-\d{1,2}(-\d{1,2})?/.test(text)) return null;
  // «2025-03» يُكمَّل إلى أول الشهر حتى لا يُقارَن كسنة فقط
  const normalized = /^\d{4}-\d{1,2}$/.test(text) ? `${text}-01` : text;
  const time = Date.parse(normalized);
  return Number.isNaN(time) ? null : time;
};

export const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || String(value).trim() === '';

/** شرط مكتمل: عمود مختار وقيمة موجودة (أو لا يحتاج قيمة). */
export const isFilterComplete = (filter: WidgetFilter): boolean => {
  if (!filter.column) return false;
  const arity = getFilterOperator(filter.operator).arity;
  if (arity === 0) return true;
  if (arity === 1) return !isBlank(filter.value);
  return !isBlank(filter.value) && !isBlank(filter.valueTo);
};

const splitValues = (raw: string | undefined): string[] =>
  String(raw ?? '')
    .split(/[،,;]/)
    .map((part) => part.trim())
    .filter((part) => part !== '');

const matches = (rowValue: unknown, filter: WidgetFilter): boolean => {
  const operator = filter.operator;
  if (operator === 'empty') return isBlank(rowValue);
  if (operator === 'not_empty') return !isBlank(rowValue);

  if (operator === 'contains' || operator === 'not_contains') {
    const needle = String(filter.value ?? '').trim().toLowerCase();
    const hit = String(rowValue ?? '').toLowerCase().includes(needle);
    return operator === 'contains' ? hit : !hit;
  }

  if (operator === 'in') {
    const allowed = splitValues(filter.value).map((part) => part.toLowerCase());
    const cell = String(rowValue ?? '').trim().toLowerCase();
    const numericCell = toNumber(rowValue);
    return allowed.some((part) => part === cell || (numericCell !== null && toNumber(part) === numericCell));
  }

  if (operator === 'eq' || operator === 'neq') {
    const cell = String(rowValue ?? '').trim();
    const wanted = String(filter.value ?? '').trim();
    const numericCell = toNumber(rowValue);
    const numericWanted = toNumber(filter.value);
    // «5» يساوي 5.0: يُقارَن رقميًا حين يكون الطرفان رقمين، وإلا نصًّا بلا حساسية لحالة الأحرف.
    const equal = numericCell !== null && numericWanted !== null
      ? numericCell === numericWanted
      : cell.toLowerCase() === wanted.toLowerCase();
    return operator === 'eq' ? equal : !equal;
  }

  // «بين» على تواريخ: القيم نصّية («2025-03-04»، «2025-03») فلا تصلح المقارنة الرقمية
  if (operator === 'between') {
    const cellNumber = toNumber(rowValue);
    const lowNumber = toNumber(filter.value);
    const highNumber = toNumber(filter.valueTo);
    if (cellNumber !== null && lowNumber !== null && highNumber !== null) {
      const [min, max] = lowNumber <= highNumber ? [lowNumber, highNumber] : [highNumber, lowNumber];
      return cellNumber >= min && cellNumber <= max;
    }
    const cellTime = toTimestamp(rowValue);
    const lowTime = toTimestamp(filter.value);
    const highTime = toTimestamp(filter.valueTo);
    if (cellTime === null || lowTime === null || highTime === null) return false;
    const [min, max] = lowTime <= highTime ? [lowTime, highTime] : [highTime, lowTime];
    return cellTime >= min && cellTime <= max;
  }

  const cell = toNumber(rowValue);
  if (cell === null) return false;
  const wanted = toNumber(filter.value);
  if (wanted === null) return false;
  switch (operator) {
    case 'gt': return cell > wanted;
    case 'gte': return cell >= wanted;
    case 'lt': return cell < wanted;
    case 'lte': return cell <= wanted;
    default: return false;
  }
};

export interface FilterApplication {
  rows: Row[];
  /** عدد الشروط المطبَّقة فعلًا */
  applied: number;
  /** شروط تجاهلها المحرّك لأن عمودها غير موجود أو قيمتها ناقصة */
  ignored: WidgetFilter[];
  /** صفوف المصدر قبل الفلترة */
  total: number;
  /** صفوف بعد الفلترة */
  kept: number;
}

/**
 * يطبّق كل الشروط بمنطق AND. الشرط الناقص أو ذو العمود المجهول يُتجاهل ويُعاد
 * في `ignored` — لا يُسقِط صفوفًا بصمت ولا يُعلن فلترة لم تحدث.
 */
export const applyWidgetFilters = (rows: Row[] | undefined, filters: WidgetFilter[] | undefined): FilterApplication => {
  const source = Array.isArray(rows) ? rows : [];
  const list = Array.isArray(filters) ? filters.filter(isFilterComplete) : [];
  if (list.length === 0) {
    return { rows: source, applied: 0, ignored: [], total: source.length, kept: source.length };
  }

  const valid: WidgetFilter[] = [];
  const ignored: WidgetFilter[] = [];
  for (const filter of list) {
    const hasColumn = source.some((row) => Object.prototype.hasOwnProperty.call(row, filter.column));
    if (hasColumn) valid.push(filter);
    else ignored.push(filter);
  }
  if (valid.length === 0) {
    return { rows: source, applied: 0, ignored, total: source.length, kept: source.length };
  }

  const kept = source.filter((row) => valid.every((filter) => matches(row[filter.column], filter)));
  return { rows: kept, applied: valid.length, ignored, total: source.length, kept: kept.length };
};

/** وصف قصير للشرط — للعرض في شارة العنصر وفي التصدير. */
export const describeFilter = (filter: WidgetFilter, language: 'ar' | 'en' = 'ar'): string => {
  const operator = getFilterOperator(filter.operator);
  const label = language === 'ar' ? operator.labelAr : operator.labelEn;
  if (operator.arity === 0) return `${filter.column} ${label}`;
  if (operator.arity === 2) return `${filter.column} ${label} ${filter.value}–${filter.valueTo}`;
  return `${filter.column} ${label} ${filter.value}`;
};

export interface ColumnValueOptions {
  /** قيم مختارة للعرض، مرتّبة: الأكثر تكرارًا أولًا للنصّ، تصاعديًا للأرقام */
  values: string[];
  /** عدد القيم المميّزة كلها في العمود */
  total: number;
  /** عُرض جزء من القيم فقط (الحد الأقصى للقائمة) */
  truncated: boolean;
  /** أغلب القيم أرقام — يوجّه نوع التحكم في الواجهة */
  numeric: boolean;
  min: number | null;
  max: number | null;
}

/**
 * قيم عمود الفلترة المميّزة من بيانات العنصر نفسه — أساس القائمة المنسدلة،
 * فلا يُدخل المستخدم قيمة غير موجودة فتفشل الفلترة بلا سبب ظاهر.
 */
const computeDistinctColumnValues = (
  rows: Row[] | undefined,
  column: string,
  limit = 200
): ColumnValueOptions => {
  const source = Array.isArray(rows) ? rows : [];
  const counts = new Map<string, number>();
  let numbers = 0;
  let nonEmpty = 0;
  let min: number | null = null;
  let max: number | null = null;

  for (const row of source) {
    const raw = row[column];
    if (isBlank(raw)) continue;
    nonEmpty += 1;
    const display = typeof raw === 'number' ? String(raw) : String(raw).trim();
    if (display === '') continue;
    counts.set(display, (counts.get(display) || 0) + 1);
    const numeric = toNumber(raw);
    if (numeric !== null) {
      numbers += 1;
      min = min === null ? numeric : Math.min(min, numeric);
      max = max === null ? numeric : Math.max(max, numeric);
    }
  }

  const numeric = nonEmpty > 0 && numbers / nonEmpty >= 0.8;
  const entries = [...counts.entries()];
  entries.sort((a, b) => {
    if (numeric) {
      const na = toNumber(a[0]);
      const nb = toNumber(b[0]);
      if (na !== null && nb !== null && na !== nb) return na - nb;
    }
    return b[1] - a[1] || a[0].localeCompare(b[0], 'ar');
  });

  return {
    values: entries.slice(0, Math.max(1, limit)).map(([value]) => value),
    total: entries.length,
    truncated: entries.length > limit,
    numeric,
    min,
    max,
  };
};

/**
 * قيم العمود المميّزة مع ذاكرة — الفلترة تُعاد مع كل إعادة رسم، وعدّ القيم من جديد
 * على 250 ألف صف في كل مرة كان أحد أسباب تجمّد الواجهة.
 */
const valueCache = new WeakMap<Row[], Map<string, ColumnValueOptions>>();

export const distinctColumnValues = (
  rows: Row[] | undefined,
  column: string,
  limit = 200
): ColumnValueOptions => {
  const source = Array.isArray(rows) ? rows : [];
  let perColumn = valueCache.get(source);
  if (!perColumn) {
    perColumn = new Map();
    valueCache.set(source, perColumn);
  }
  const key = `${column}::${limit}`;
  const cached = perColumn.get(key);
  if (cached) return cached;
  const computed = computeDistinctColumnValues(source, column, limit);
  perColumn.set(key, computed);
  return computed;
};

/** تكرار كل قيمة في عمود — لترتيب القوائم بالأكثر شيوعًا وإظهار العدّاد */
const countsCache = new WeakMap<Row[], Map<string, Map<string, number>>>();

export const columnValueCounts = (rows: Row[] | undefined, column: string): Map<string, number> => {
  const source = Array.isArray(rows) ? rows : [];
  let perColumn = countsCache.get(source);
  if (!perColumn) {
    perColumn = new Map();
    countsCache.set(source, perColumn);
  }
  const cached = perColumn.get(column);
  if (cached) return cached;
  const counts = new Map<string, number>();
  for (const row of source) {
    const raw = row[column];
    if (isBlank(raw)) continue;
    const display = String(raw).trim();
    if (display === '') continue;
    counts.set(display, (counts.get(display) || 0) + 1);
  }
  perColumn.set(column, counts);
  return counts;
};

export const describeFilters = (filters: WidgetFilter[] | undefined, language: 'ar' | 'en' = 'ar'): string =>
  (Array.isArray(filters) ? filters.filter(isFilterComplete) : []).map((filter) => describeFilter(filter, language)).join(' ، ');
