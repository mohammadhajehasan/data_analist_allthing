/**
 * قيمة مؤشر الأداء (KPI) بعد الفلترة — تُحسب من نفس الصفوف التي يعرضها الرسم،
 * فلا تظهر بطاقة بشارة فلتر وقيمة غير مفلترة.
 */
import type { AggregationFunction, WidgetFilter } from '../types';
import { computeMathematicalAggregation } from './aggregationMath';
import { applyWidgetFilters } from './widgetFilters';

export interface FilteredKpiResult {
  /** قيمة المؤشر بعد تطبيق الشروط */
  value: number;
  /** عدد الصفوف التي حُسبت منها القيمة */
  rowsUsed: number;
  /** كل صفوف المصدر */
  rowsTotal: number;
  /** عدد الشروط المطبَّقة فعلًا */
  appliedFilters: number;
}

const toNumber = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (value === null || value === undefined) return NaN;
  const cleaned = String(value).replace(/[$,٬\s%]/g, '');
  if (cleaned === '') return NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : NaN;
};

export const computeFilteredKpi = (
  rows: Array<Record<string, unknown>> | undefined,
  column: string,
  aggregation: AggregationFunction,
  filters: WidgetFilter[] | undefined
): FilteredKpiResult => {
  const source = Array.isArray(rows) ? rows : [];
  const filtered = applyWidgetFilters(source, filters);
  if (!column) {
    return { value: 0, rowsUsed: filtered.kept, rowsTotal: filtered.total, appliedFilters: filtered.applied };
  }
  const values = filtered.rows
    .map((row) => toNumber(row[column]))
    .filter((value) => Number.isFinite(value));
  return {
    value: computeMathematicalAggregation(values, aggregation),
    rowsUsed: filtered.kept,
    rowsTotal: filtered.total,
    appliedFilters: filtered.applied,
  };
};
