/**
 * التجميع الذكي: القرار على 60 ألف صف لا يحتاج 60 ألف متغيّر.
 *
 * حين تتجاوز البيانات سقف المحلّل (أو تجعل الحلّ بطيئًا بلا فائدة)، نجمّع
 * الصفوف على مفتاح أعمّ: الشهر بدل اليوم، المنطقة بدل المدينة، الفئة بدل
 * الصنف. لكن التجميع الخاطئ يفسد المعنى:
 *  - عمود «سعر/تكلفة الوحدة» يجب أن يُجمَّع بمتوسط موزون بالكمية، لا بالجمع
 *    (جمع الأسعار يعطي رقمًا بلا معنى).
 *  - عمود «كمية/إيراد/عدد» يُجمَّع بالجمع.
 * لذلك نسمّي الطريقة لكل عمود، ونعلن ما افترضناه بدل أن نخفيه.
 */

import type { DatasetSource, SourceColumn } from '../analyst/sources';
import { numericColumns } from '../analyst/sources';

export type AggregationMethod = 'sum' | 'mean' | 'weighted';

export interface AggregationSpec {
  groupColumn: string;
  /** عمود الأوزان للمتوسط الموزون (الكمية عادة). */
  weightColumn?: string;
  /** تجاوز التصنيف التلقائي لعمود معيّن. */
  methods?: Record<string, Exclude<AggregationMethod, 'weighted'>>;
}

export interface AggregationResult {
  source: DatasetSource;
  groups: number;
  /** صفوف المصدر التي قُرئت فعلًا قبل التجميع — نطاق الطلب. */
  sourceRows: number;
  /** الصفوف التي دخلت مجموعات فعلًا (sourceRows ناقص ما لا مفتاح له). */
  groupedRows: number;
  /** صفوف أُسقطت لأن عمود التجميع فيها فارغ — تُعلَن ولا تُحسب مقيسة. */
  rowsWithoutGroup: number;
  methods: Array<{ column: string; method: AggregationMethod; reason: string }>;
  notes: string[];
}

const PRICE_LIKE = /price|cost|rate|fee|unit.?price|سعر|تكلفة|سعر الوحدة|أجرة|عمولة/i;

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
};
const text = (value: unknown): string => String(value ?? '').trim();
const round = (value: number, digits = 6): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function aggregationMethods(source: DatasetSource, spec: AggregationSpec): AggregationResult['methods'] {
  return numericColumns(source).map((column) => {
    const override = spec.methods?.[column.name];
    if (override) {
      return {
        column: column.name,
        method: override,
        reason: override === 'sum' ? 'تجاوز يدوي: جمع' : 'تجاوز يدوي: متوسط',
      };
    }
    if (PRICE_LIKE.test(column.name)) {
      return {
        column: column.name,
        method: spec.weightColumn ? 'weighted' : 'mean',
        reason: spec.weightColumn
          ? `عمود سعر/تكلفة: متوسط موزون بـ«${spec.weightColumn}» (جمع الأسعار بلا معنى).`
          : 'عمود سعر/تكلفة: متوسط بسيط (لا عمود أوزان متاح).',
      };
    }
    return { column: column.name, method: 'sum', reason: 'عمود كمية/قيمة: الجمع يحفظ الإجمالي.' };
  });
}

export function aggregateSource(source: DatasetSource, spec: AggregationSpec): AggregationResult {
  const groupColumn = spec.groupColumn;
  if (!groupColumn || !source.columns.some((column) => column.name === groupColumn)) {
    throw new Error(`عمود التجميع «${groupColumn || '—'}» غير موجود في البيانات.`);
  }
  const methods = aggregationMethods(source, spec);
  const notes: string[] = [
    `التجميع يجري على «${groupColumn}»: كل مجموعة تصبح صفًّا واحدًا.`,
    'الأعمدة النصّية الأخرى تُسقَط من الناتج (لا معنى لتجميعها)، ويبقى عمود التجميع وقيمه.',
  ];

  const buckets = new Map<string, { label: string; rows: Array<Record<string, unknown>> }>();
  let rowsWithoutGroup = 0;
  for (const row of source.rows) {
    const label = text(row[groupColumn]);
    if (!label) {
      rowsWithoutGroup += 1;
      continue;
    }
    if (!buckets.has(label)) buckets.set(label, { label, rows: [] });
    buckets.get(label)!.rows.push(row);
  }
  if (!buckets.size) throw new Error(`العمود «${groupColumn}» لا يحتوي قيمًا صالحة للتجميع.`);

  const output: Array<Record<string, unknown>> = [];
  for (const bucket of buckets.values()) {
    const next: Record<string, unknown> = { [groupColumn]: bucket.label };
    for (const { column, method } of methods) {
      if (column === groupColumn) continue;
      if (method === 'sum') {
        const total = bucket.rows.reduce((sum, row) => {
          const value = num(row[column]);
          return sum + (Number.isFinite(value) ? value : 0);
        }, 0);
        next[column] = round(total);
      } else if (method === 'mean') {
        const values = bucket.rows.map((row) => num(row[column])).filter(Number.isFinite);
        next[column] = values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
      } else {
        const weightColumn = spec.weightColumn as string;
        let weighted = 0;
        let weight = 0;
        for (const row of bucket.rows) {
          const value = num(row[column]);
          const w = num(row[weightColumn]);
          if (!Number.isFinite(value)) continue;
          const effective = Number.isFinite(w) && w > 0 ? w : 1;
          weighted += value * effective;
          weight += effective;
        }
        next[column] = weight > 0 ? round(weighted / weight) : 0;
      }
    }
    output.push(next);
  }

  const columns: SourceColumn[] = source.columns
    .filter((column) => column.name === groupColumn || methods.some((method) => method.column === column.name))
    .map((column) => ({ ...column }));

  const aggregated: DatasetSource = {
    id: `${source.id}::agg`,
    name: `${source.name} — مجمّعة على ${groupColumn}`,
    rows: output,
    columns,
    rowCount: output.length,
    truncated: false,
    updatedAt: source.updatedAt,
  };

  if (methods.some((method) => method.method === 'weighted') && !spec.weightColumn) {
    notes.push('لا عمود أوزان: الأسعار أُخذت كمتوسط بسيط، وهو أقل دقّة من متوسط موزون بالكمية.');
  }
  const groupedRows = source.rows.length - rowsWithoutGroup;
  if (rowsWithoutGroup > 0) {
    notes.push(
      `${rowsWithoutGroup.toLocaleString('en-US')} صفًا بلا قيمة في «${groupColumn}» لم يدخل أي مجموعة، فلا يُحسب مقيسًا: قيس ${groupedRows.toLocaleString('en-US')} صفًا من ${source.rows.length.toLocaleString('en-US')}.`
    );
  }
  notes.push(`${groupedRows.toLocaleString('en-US')} صفًا صارت ${output.length.toLocaleString('en-US')} مجموعة.`);

  return { source: aggregated, groups: output.length, sourceRows: source.rows.length, groupedRows, rowsWithoutGroup, methods, notes };
}

/**
 * اختيار عمود تجميع تلقائي: أقل عمود نصّي عددًا للقيم (لكن ≥2)، لأن التجميع
 * على عمود بلا تكرار لا يقلّل شيئًا.
 */
export function suggestGroupColumn(source: DatasetSource, exclude: string[] = []): string | null {
  const numeric = new Set(numericColumns(source).map((column) => column.name));
  const candidates = source.columns
    .filter((column) => !numeric.has(column.name) && !exclude.includes(column.name))
    .map((column) => ({
      name: column.name,
      distinct: new Set(source.rows.map((row) => text(row[column.name])).filter(Boolean)).size,
    }))
    .filter((column) => column.distinct >= 2 && column.distinct < source.rows.length)
    .sort((a, b) => a.distinct - b.distinct);
  return candidates[0]?.name ?? null;
}
