/**
 * محرّر فلاتر عنصر اللوحة — مشترك بين كل أنواع العناصر (رسم، مؤشر KPI، خريطة،
 * جدول محوري). كان مضمّنًا داخل فرع «الرسوم القياسية» وحده، فلم يكن فلتر المؤشر
 * أو الخريطة قابلًا للوصول من الواجهة أصلًا.
 *
 * القيمة تُختار من قيم العمود الفعلية في بيانات العنصر، فلا يُدخل المستخدم قيمة
 * غير موجودة تُفشل الفلترة بلا سبب ظاهر.
 */
import React, { useMemo, useState } from 'react';
import { Filter, Plus, Trash2 } from 'lucide-react';
import type { WidgetFilter, WidgetFilterOperator } from '../../types';
import {
  FILTER_OPERATORS,
  applyWidgetFilters,
  columnValueCounts,
  distinctColumnValues,
  getFilterOperator,
  isFilterComplete,
} from '../../utils/widgetFilters';
import { DATE_PRESETS, buildDatePresetFilter } from '../../utils/dashboardFilters';

/** أنواع الأعمدة الرقمية كما تصل من الاستيراد/الخادم — تشمل «number» غير المذكور في نوع TS. */
const NUMERIC_COLUMN_TYPES = new Set(['number', 'integer', 'float', 'decimal', 'double', 'currency', 'percent']);

const MAX_FILTERS = 5;

export interface WidgetFilterEditorProps {
  filters: WidgetFilter[];
  onChange: (next: WidgetFilter[]) => void;
  columns: Array<{ name: string; type: string }>;
  rows: Array<Record<string, unknown>>;
  isAr: boolean;
  /** عمود مقترح عند إضافة شرط جديد (المحور الأفقي عادة) */
  defaultColumn?: string;
}

export const WidgetFilterEditor: React.FC<WidgetFilterEditorProps> = ({
  filters,
  onChange,
  columns,
  rows,
  isAr,
  defaultColumn,
}) => {
  /** قيم كل عمود فلترة من بيانات المجموعة نفسها — مصدر القائمة المنسدلة. */
  const valueOptions = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof distinctColumnValues>>();
    for (const filter of filters) {
      if (filter.column && !cache.has(filter.column)) {
        cache.set(filter.column, distinctColumnValues(rows, filter.column, 200));
      }
    }
    return cache;
  }, [rows, filters]);

  /** عدد الصفوف المطابقة الآن — يُثبت أن الفلترة تحدث فعلًا لا تُعلن فقط. */
  const preview = useMemo(() => applyWidgetFilters(rows, filters), [rows, filters]);

  const appliedCount = filters.filter(isFilterComplete).length;
  const isValidColumn = (name: string) => columns.some((column) => column.name === name);

  /** بحث داخل قائمة القيم — مع مئات القيم لا يُعثر على القيمة بالنظر */
  const [valueSearch, setValueSearch] = useState<Record<string, string>>({});

  /** أعمدة تاريخية محتملة: نوع date أو قيم بشكل YYYY-MM… */
  const dateColumns = useMemo(
    () => columns.filter((column) => {
      if (/date|time|تاريخ/i.test(String(column.type))) return true;
      // عيّنة من الصفوف لا من قوائم الفلترة: القوائم لا تُبنى إلا لعمود عليه شرط
      const sample = rows
        .slice(0, 50)
        .map((row) => row[column.name])
        .find((value) => value !== null && value !== undefined && String(value).trim() !== '');
      return /^\d{4}-\d{1,2}(-\d{1,2})?/.test(String(sample ?? ''));
    }).map((column) => column.name),
    [columns, rows]
  );
  const [presetColumn, setPresetColumn] = useState<string>('');
  const presetTarget = presetColumn || dateColumns[0] || '';

  const applyPreset = (preset: (typeof DATE_PRESETS)[number]['value']) => {
    if (!presetTarget) return;
    const condition = buildDatePresetFilter(presetTarget, preset);
    // شرط زمني سابق على نفس العمود يُستبدل بدل تراكم شروط متعارضة
    const withoutOld = filters.filter((filter) => !(filter.column === presetTarget && filter.operator === 'between'));
    if (withoutOld.length >= MAX_FILTERS) return;
    onChange([...withoutOld, condition]);
  };

  const patch = (id: string, changes: Partial<WidgetFilter>) =>
    onChange(filters.map((filter) => (filter.id === id ? { ...filter, ...changes } : filter)));

  return (
    <div className="border-t border-[var(--cds-border-subtle)] pt-4 space-y-3" data-testid="widget-filter-section">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <label className="block text-[var(--cds-text-01)] font-bold flex items-center gap-1.5">
          <Filter className="w-4 h-4 text-[#33b1ff]" />
          <span>{isAr ? 'فلترة العنصر حسب عمود (اختياري)' : 'Filter the widget by column (optional)'}</span>
        </label>
        <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
          {isAr
            ? `${appliedCount} من ${filters.length} شرط مطبَّق`
            : `${appliedCount} of ${filters.length} applied`}
        </span>
      </div>
      <p className="text-[10px] text-[var(--cds-text-03)] leading-relaxed">
        {isAr
          ? 'الشروط تُطبّق على صفوف البيانات قبل حساب المتوسط أو المجموع (وللمؤشر والخريطة أيضًا)، فالأرقام المعروضة تمثّل الصفوف المطابقة فقط. كل الشروط تُطبّق معًا (AND).'
          : 'Conditions run on raw rows before any sum/average — for KPIs and maps too — so every number reflects matching rows only. All conditions are ANDed.'}
      </p>

      {filters.length === 0 ? (
        <p className="text-[10px] text-[var(--cds-text-03)] bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-2">
          {isAr ? 'لا شروط — العنصر على كل صفوف المجموعة.' : 'No conditions — the widget uses every row.'}
        </p>
      ) : null}

      {/* مدى زمني جاهز — أكثر شرط مطلوب في التحليل، بدل تكرار «بين» بالقيم يدويًا */}
      {dateColumns.length > 0 ? (
        <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-2 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-mono text-[var(--cds-text-02)] font-bold flex items-center gap-1">
              {isAr ? 'مدى زمني سريع:' : 'Quick date range:'}
            </span>
            {dateColumns.length > 1 ? (
              <select
                value={presetTarget}
                onChange={(e) => setPresetColumn(e.target.value)}
                className="carbon-input text-[10px] font-mono h-7"
                aria-label={isAr ? 'عمود التاريخ' : 'Date column'}
              >
                {dateColumns.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            ) : (
              <span className="text-[10px] font-mono text-[var(--cds-text-03)]">{presetTarget}</span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                onClick={() => applyPreset(preset.value)}
                className="px-2 h-6 text-[10px] font-mono border border-[var(--cds-border-subtle)] hover:border-[var(--cds-interactive-01)] hover:text-[var(--cds-interactive-01)] text-[var(--cds-text-02)] transition-colors"
              >
                {isAr ? preset.labelAr : preset.labelEn}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="space-y-2">
        {filters.map((filter, index) => {
          const column = columns.find((c) => c.name === filter.column);
          const isNumericColumn = column ? NUMERIC_COLUMN_TYPES.has(String(column.type).toLowerCase()) : false;
          const operatorMeta = getFilterOperator(filter.operator);
          const options = valueOptions.get(filter.column);
          const isNumberThreshold = operatorMeta.numericOnly && options?.numeric;
          const useList = Boolean(options && options.values.length > 0)
            && (!options!.numeric || (options!.total <= 200 && !isNumberThreshold));

          return (
            <div key={filter.id} className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-2 space-y-1.5">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                <div className="sm:col-span-4">
                  <label className="block text-[9px] uppercase text-[var(--cds-text-03)] mb-0.5">{isAr ? 'العمود' : 'Column'}</label>
                  <select
                    value={filter.column}
                    onChange={(e) => patch(filter.id, { column: e.target.value, operator: 'eq', value: '' })}
                    className="carbon-input w-full text-[11px] font-mono"
                    aria-label={isAr ? `عمود الشرط ${index + 1}` : `Filter ${index + 1} column`}
                  >
                    {columns.map((c) => (
                      <option key={c.name} value={c.name}>[{c.type}] {c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[9px] uppercase text-[var(--cds-text-03)] mb-0.5">{isAr ? 'الشرط' : 'Operator'}</label>
                  <select
                    value={filter.operator}
                    onChange={(e) => patch(filter.id, { operator: e.target.value as WidgetFilterOperator, value: '' })}
                    className="carbon-input w-full text-[11px] font-mono"
                    aria-label={isAr ? `شرط ${index + 1}` : `Filter ${index + 1} operator`}
                  >
                    {FILTER_OPERATORS.filter((operator) =>
                      isNumericColumn ? !operator.textOnly : !operator.numericOnly
                    ).map((operator) => (
                      <option key={operator.value} value={operator.value}>
                        {isAr ? operator.labelAr : operator.labelEn}
                      </option>
                    ))}
                  </select>
                </div>

                {operatorMeta.arity >= 1 ? (() => {
                  if (operatorMeta.arity === 2) {
                    return (
                      <div className="sm:col-span-3">
                        <label className="block text-[9px] uppercase text-[var(--cds-text-03)] mb-0.5">{isAr ? 'من' : 'From'}</label>
                        <input
                          type={options?.numeric ? 'number' : 'text'}
                          value={filter.value ?? ''}
                          min={options?.min ?? undefined}
                          max={options?.max ?? undefined}
                          onChange={(e) => patch(filter.id, { value: e.target.value })}
                          className="carbon-input w-full text-[11px] font-mono"
                          aria-label={isAr ? `قيمة الشرط ${index + 1}` : `Filter ${index + 1} value`}
                        />
                      </div>
                    );
                  }
                  return (
                    <div className="sm:col-span-3">
                      <label className="block text-[9px] uppercase text-[var(--cds-text-03)] mb-0.5 flex items-center justify-between gap-1">
                        <span>{isAr ? 'القيمة' : 'Value'}</span>
                        {options && options.values.length > 0 ? (
                          <span className="font-mono text-[8px] normal-case text-[var(--cds-text-03)]">
                            {options.truncated
                              ? (isAr ? `${options.values.length} من ${options.total}` : `${options.values.length}/${options.total}`)
                              : (isAr ? `${options.total} قيمة` : `${options.total} values`)}
                          </span>
                        ) : null}
                      </label>
                      {useList && options!.values.length > 12 ? (
                        <input
                          type="text"
                          value={valueSearch[filter.id] || ''}
                          onChange={(e) => setValueSearch((prev) => ({ ...prev, [filter.id]: e.target.value }))}
                          placeholder={isAr ? 'ابحث في القيم…' : 'Search values…'}
                          className="carbon-input w-full text-[10px] font-mono mb-1"
                          aria-label={isAr ? `بحث في قيم الشرط ${index + 1}` : `Search values ${index + 1}`}
                        />
                      ) : null}
                      {useList ? (
                        filter.operator === 'in' ? (
                          <select
                            multiple
                            size={4}
                            value={String(filter.value ?? '').split(/[،,;]/).map((part) => part.trim()).filter(Boolean)}
                            onChange={(e) => patch(filter.id, { value: Array.from(e.target.selectedOptions).map((option) => option.value).join('، ') })}
                            className="carbon-input w-full text-[11px] font-mono"
                            aria-label={isAr ? `قيم الشرط ${index + 1}` : `Filter ${index + 1} values`}
                          >
                            {options!.values.map((value) => <option key={value} value={value}>{value}</option>)}
                          </select>
                        ) : (
                          <select
                            value={filter.value ?? ''}
                            onChange={(e) => patch(filter.id, { value: e.target.value })}
                            className="carbon-input w-full text-[11px] font-mono"
                            aria-label={isAr ? `قيمة الشرط ${index + 1}` : `Filter ${index + 1} value`}
                          >
                            <option value="">{isAr ? '— اختر قيمة —' : '— pick a value —'}</option>
                            {(() => {
                              const counts = columnValueCounts(rows, filter.column);
                              const query = (valueSearch[filter.id] || '').trim().toLowerCase();
                              const visible = query
                                ? options!.values.filter((value) => value.toLowerCase().includes(query))
                                : options!.values;
                              return visible.map((value) => (
                                <option key={value} value={value}>
                                  {counts.get(value) ? `${value} (${counts.get(value)!.toLocaleString()})` : value}
                                </option>
                              ));
                            })()}
                          </select>
                        )
                      ) : (
                        <input
                          type={options?.numeric ? 'number' : 'text'}
                          value={filter.value ?? ''}
                          min={options?.min ?? undefined}
                          max={options?.max ?? undefined}
                          onChange={(e) => patch(filter.id, { value: e.target.value })}
                          placeholder={options?.numeric && options.min !== null
                            ? (isAr ? `حدّ رقمي بين ${options.min} و${options.max}` : `number between ${options.min} and ${options.max}`)
                            : (isAr ? 'اكتب قيمة' : 'type a value')}
                          className="carbon-input w-full text-[11px] font-mono"
                          aria-label={isAr ? `قيمة الشرط ${index + 1}` : `Filter ${index + 1} value`}
                        />
                      )}
                    </div>
                  );
                })() : null}

                {operatorMeta.arity === 2 ? (
                  <div className="sm:col-span-2">
                    <label className="block text-[9px] uppercase text-[var(--cds-text-03)] mb-0.5">{isAr ? 'إلى' : 'To'}</label>
                    <input
                      type={options?.numeric ? 'number' : 'text'}
                      value={filter.valueTo ?? ''}
                      min={options?.min ?? undefined}
                      max={options?.max ?? undefined}
                      onChange={(e) => patch(filter.id, { valueTo: e.target.value })}
                      className="carbon-input w-full text-[11px] font-mono"
                      aria-label={isAr ? `أعلى قيمة للشرط ${index + 1}` : `Filter ${index + 1} upper value`}
                    />
                  </div>
                ) : null}

                <div className={operatorMeta.arity >= 1 ? 'sm:col-span-1 flex items-end' : 'sm:col-span-4 flex items-end'}>
                  <button
                    type="button"
                    onClick={() => onChange(filters.filter((item) => item.id !== filter.id))}
                    className="w-full h-[30px] flex items-center justify-center text-[var(--cds-text-02)] hover:text-[var(--cds-danger,#da1e28)] border border-transparent hover:border-[var(--cds-border-strong)]"
                    title={isAr ? 'حذف الشرط' : 'Remove condition'}
                    aria-label={isAr ? `حذف الشرط ${index + 1}` : `Remove filter ${index + 1}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {!isValidColumn(filter.column) ? (
                <p className="text-[9px] text-[#f1c21b]">
                  {isAr ? 'العمود غير موجود في هذه المجموعة — لن يُطبَّق.' : 'Column is not in this dataset — not applied.'}
                </p>
              ) : !isFilterComplete(filter) ? (
                <p className="text-[9px] text-[#f1c21b]">
                  {isAr ? 'شرط غير مكتمل — لن يُطبَّق ولن يُحفظ.' : 'Incomplete condition — not applied, not saved.'}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => onChange(filters.length >= MAX_FILTERS ? filters : [
          ...filters,
          {
            id: `f-${Date.now()}`,
            column: isValidColumn(defaultColumn || '') ? String(defaultColumn) : (columns[0]?.name || ''),
            operator: 'eq',
            value: '',
          },
        ])}
        disabled={filters.length >= MAX_FILTERS}
        className="carbon-btn-secondary text-[11px] gap-1.5 disabled:opacity-50"
      >
        <Plus className="w-3.5 h-3.5" />
        {isAr ? 'أضف شرط فلترة' : 'Add filter condition'}
      </button>

      {/* القطع الصامت في القائمة يُعلن: قيمة موجودة خارج أول 200 قيمة لا تُخفى بلا إشارة */}
      {filters.some((filter) => valueOptions.get(filter.column)?.truncated) ? (
        <p className="text-[9px] text-[#f1c21b]">
          {isAr
            ? 'قوائم القيم تعرض الأكثر تكرارًا فقط (200 قيمة) — استخدم بحث القيم أو شرطًا آخر للوصول لبقيتها.'
            : 'Value lists show the most frequent 200 values — use value search or another condition for the rest.'}
        </p>
      ) : null}

      {appliedCount > 0 ? (
        <p className="text-[10px] text-[var(--cds-text-03)]">
          {isAr
            ? `صفوف مطابقة: ${preview.kept.toLocaleString()} من ${preview.total.toLocaleString()}`
            : `Matching rows: ${preview.kept.toLocaleString()} of ${preview.total.toLocaleString()}`}
        </p>
      ) : null}
      {filters.length >= MAX_FILTERS ? (
        <p className="text-[9px] text-[var(--cds-text-03)]">
          {isAr ? 'الحد 5 شروط لكل عنصر — ما زاد يُقسَّم على عنصرين.' : 'Limit is 5 conditions per widget.'}
        </p>
      ) : null}
    </div>
  );
};

export default WidgetFilterEditor;
