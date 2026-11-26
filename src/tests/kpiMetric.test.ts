import { describe, expect, it } from 'vitest';
import { computeFilteredKpi } from '../utils/kpiMetric';
import type { WidgetFilter } from '../types';

const rows = [
  { 'المنطقة': 'الشمال', 'الأرباح': 100, 'التكلفة': '1,000' },
  { 'المنطقة': 'الشمال', 'الأرباح': 50, 'التكلفة': '500' },
  { 'المنطقة': 'الجنوب', 'الأرباح': 400, 'التكلفة': '4,000' },
  { 'المنطقة': 'الجنوب', 'الأرباح': 10, 'التكلفة': '100' },
];

const filter = (partial: Partial<WidgetFilter>): WidgetFilter => ({
  id: 'f1',
  column: 'المنطقة',
  operator: 'eq',
  value: 'الشمال',
  ...partial,
});

describe('computeFilteredKpi', () => {
  it('بلا فلتر: المجموع على كل الصفوف', () => {
    const result = computeFilteredKpi(rows, 'الأرباح', 'sum', []);
    expect(result.value).toBe(560);
    expect(result.rowsUsed).toBe(4);
    expect(result.appliedFilters).toBe(0);
  });

  it('مع فلتر: القيمة من الصفوف المطابقة فقط (تطابق الشارة)', () => {
    const result = computeFilteredKpi(rows, 'الأرباح', 'sum', [filter({})]);
    expect(result.value).toBe(150);
    expect(result.rowsUsed).toBe(2);
    expect(result.appliedFilters).toBe(1);
  });

  it('المتوسط يُحسب على المطابق لا على الكل', () => {
    const all = computeFilteredKpi(rows, 'الأرباح', 'avg', []);
    const filtered = computeFilteredKpi(rows, 'الأرباح', 'avg', [filter({})]);
    expect(all.value).toBe(140);
    expect(filtered.value).toBe(75);
  });

  it('يقرأ القيم النصّية المنسّقة («1,000»)', () => {
    const result = computeFilteredKpi(rows, 'التكلفة', 'sum', [filter({})]);
    expect(result.value).toBe(1500);
  });

  it('شرط على عمود غير موجود لا يُغيّر القيمة ويُعلن أنه لم يُطبَّق', () => {
    const result = computeFilteredKpi(rows, 'الأرباح', 'sum', [filter({ column: 'عمود-وهمي' })]);
    expect(result.value).toBe(560);
    expect(result.appliedFilters).toBe(0);
  });

  it('فلتر لا يطابق شيئًا يعطي صفرًا صريحًا', () => {
    const result = computeFilteredKpi(rows, 'الأرباح', 'sum', [filter({ value: 'لا-يوجد' })]);
    expect(result.value).toBe(0);
    expect(result.rowsUsed).toBe(0);
  });
});
