import { describe, expect, it } from 'vitest';
import { applyWidgetFilters, describeFilters, distinctColumnValues, isFilterComplete, toNumber } from '../utils/widgetFilters';
import type { WidgetFilter } from '../types';

const rows = [
  { 'المنطقة': 'الشمال', 'المنتج': 'بنزين', 'الكمية': 120, 'الفاقد': 0 },
  { 'المنطقة': 'الجنوب', 'المنتج': 'ديزل', 'الكمية': 80, 'الفاقد': 3 },
  { 'المنطقة': 'الشمال', 'المنتج': 'ديزل', 'الكمية': 45.5, 'الفاقد': 1 },
  { 'المنطقة': 'الوسط', 'المنتج': 'بنزين', 'الكمية': 0, 'الفاقد': 0 },
  { 'المنطقة': '', 'المنتج': 'كاز', 'الكمية': 10, 'الفاقد': null },
];

const filter = (partial: Partial<WidgetFilter>): WidgetFilter => ({
  id: 'f1',
  column: 'المنطقة',
  operator: 'eq',
  value: 'الشمال',
  ...partial,
});

describe('applyWidgetFilters', () => {
  it('بلا فلاتر: يعيد كل الصفوف بلا إعلان فلترة', () => {
    const result = applyWidgetFilters(rows, []);
    expect(result.rows).toHaveLength(5);
    expect(result.applied).toBe(0);
    expect(result.kept).toBe(5);
    expect(result.ignored).toHaveLength(0);
  });

  it('يساوي نصيًا بلا حساسية لحالة الأحرف', () => {
    const result = applyWidgetFilters(rows, [filter({ value: 'الشمال' })]);
    expect(result.kept).toBe(2);
    expect(result.rows.every((row) => row['المنطقة'] === 'الشمال')).toBe(true);
  });

  it('يساوي رقميًا: «120» يطابق 120.0', () => {
    const result = applyWidgetFilters(rows, [filter({ column: 'الكمية', value: '120' })]);
    expect(result.kept).toBe(1);
  });

  it('لا يساوي يستبعد المطابق ويُبقي الباقي', () => {
    const result = applyWidgetFilters(rows, [filter({ operator: 'neq', value: 'الشمال' })]);
    expect(result.kept).toBe(3);
  });

  it('يحتوي على نص جزئي', () => {
    const result = applyWidgetFilters(rows, [filter({ column: 'المنتج', operator: 'contains', value: 'بنز' })]);
    expect(result.kept).toBe(2);
  });

  it('في قائمة مفصولة بفاصلة عربية أو إنجليزية', () => {
    const result = applyWidgetFilters(rows, [filter({ operator: 'in', value: 'الشمال، الوسط' })]);
    expect(result.kept).toBe(3);
    const englishComma = applyWidgetFilters(rows, [filter({ operator: 'in', value: 'الجنوب,الوسط' })]);
    expect(englishComma.kept).toBe(2);
  });

  it('أكبر من يقارن رقميًا ويتجاهل غير الرقمي', () => {
    const result = applyWidgetFilters(rows, [filter({ column: 'الكمية', operator: 'gt', value: '50' })]);
    expect(result.kept).toBe(2);
  });

  it('بين حدّين شاملًا ويقلب الحدّين إن انعكس ترتيبهما', () => {
    const normal = applyWidgetFilters(rows, [filter({ column: 'الكمية', operator: 'between', value: '10', valueTo: '80' })]);
    expect(normal.kept).toBe(3);
    const reversed = applyWidgetFilters(rows, [filter({ column: 'الكمية', operator: 'between', value: '80', valueTo: '10' })]);
    expect(reversed.kept).toBe(3);
  });

  it('فارغ وغير فارغ يعملان على القيم الفارغة فقط', () => {
    const empty = applyWidgetFilters(rows, [filter({ column: 'المنطقة', operator: 'empty' })]);
    expect(empty.kept).toBe(1);
    const notEmpty = applyWidgetFilters(rows, [filter({ column: 'الفاقد', operator: 'not_empty' })]);
    expect(notEmpty.kept).toBe(4);
  });

  it('شرطان يُطبّقان معًا (AND)', () => {
    const result = applyWidgetFilters(rows, [
      filter({ id: 'a', column: 'المنطقة', value: 'الشمال' }),
      filter({ id: 'b', column: 'المنتج', value: 'ديزل' }),
    ]);
    expect(result.applied).toBe(2);
    expect(result.kept).toBe(1);
    expect(result.rows[0]['الكمية']).toBe(45.5);
  });

  it('شرط بعمود غير موجود يُتجاهل ويُعلن ولا يُسقِط صفوفًا', () => {
    const unknown = filter({ id: 'x', column: 'عمود-وهمي', value: '1' });
    const result = applyWidgetFilters(rows, [unknown]);
    expect(result.applied).toBe(0);
    expect(result.kept).toBe(5);
    expect(result.ignored).toHaveLength(1);
    expect(result.ignored[0].column).toBe('عمود-وهمي');
  });

  it('الشرط الناقص لا يُطبَّق ولا يُسجَّل كمطبَّق', () => {
    const result = applyWidgetFilters(rows, [filter({ value: '' })]);
    expect(result.applied).toBe(0);
    expect(result.kept).toBe(5);
  });

  it('قيمة غير موجودة تعطي صفر صفوف بدل تمرير الكل', () => {
    const result = applyWidgetFilters(rows, [filter({ value: 'لا-يوجد' })]);
    expect(result.kept).toBe(0);
  });
});

describe('distinctColumnValues', () => {
  it('يعيد القيم الموجودة فقط ويحذف الفراغات', () => {
    const options = distinctColumnValues(rows, 'المنطقة');
    expect(options.values).toEqual(['الشمال', 'الجنوب', 'الوسط']);
    expect(options.total).toBe(3);
    expect(options.numeric).toBe(false);
    expect(options.truncated).toBe(false);
  });

  it('يرتب الأرقام تصاعديًا ويكشف المدى', () => {
    const options = distinctColumnValues(rows, 'الكمية');
    expect(options.numeric).toBe(true);
    expect(options.values[0]).toBe('0');
    expect(options.min).toBe(0);
    expect(options.max).toBe(120);
  });

  it('يعلن القصّ حين تتجاوز القيم الحدّ المعروض', () => {
    const options = distinctColumnValues(rows, 'المنتج', 1);
    expect(options.values).toHaveLength(1);
    expect(options.total).toBe(3);
    expect(options.truncated).toBe(true);
  });

  it('عمود غير موجود يعطي قائمة فارغة بلا انهيار', () => {
    const options = distinctColumnValues(rows, 'لا-يوجد');
    expect(options.values).toHaveLength(0);
    expect(options.total).toBe(0);
    expect(options.numeric).toBe(false);
  });
});

describe('helpers', () => {
  it('isFilterComplete يحترم عدد القيم المطلوبة', () => {
    expect(isFilterComplete(filter({ value: '' }))).toBe(false);
    expect(isFilterComplete(filter({ operator: 'empty', value: undefined }))).toBe(true);
    expect(isFilterComplete(filter({ operator: 'between', value: '1', valueTo: '' }))).toBe(false);
    expect(isFilterComplete(filter({ operator: 'between', value: '1', valueTo: '5' }))).toBe(true);
  });

  it('toNumber يفهم الفواصل والمسافات والنسب', () => {
    expect(toNumber('1,234')).toBe(1234);
    expect(toNumber(' 12% ')).toBe(12);
    expect(toNumber('abc')).toBeNull();
    expect(toNumber(null)).toBeNull();
  });

  it('describeFilters يصف الشروط المكتملة فقط', () => {
    const text = describeFilters([filter({}), filter({ id: 'b', operator: 'gt', column: 'الكمية', value: '9' })], 'ar');
    expect(text).toContain('المنطقة يساوي الشمال');
    expect(text).toContain('الكمية أكبر من 9');
  });
});
