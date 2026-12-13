/**
 * «ما تغيّر» في تقرير حيّ.
 *
 * التقرير يُولَّد من صفوف لحظة معيّنة ثم يبقى نصًّا ثابتًا. عندما تُحدَّث
 * المجموعة (صفوف جديدة، أعمدة مختلفة، أرقام متغيّرة) لا يعرف القارئ أن ما
 * يقرأه قد تقادم. هذه الوحدة تلتقط «أساسًا» (baseline) عند التوليد — عدد
 * الصفوف، الأعمدة، وإحصاءات كل عمود رقمي، وتوزيع أول بُعد — ثم تقارنه
 * بالبيانات الحالية وتُظهر الفروق صريحة.
 *
 * الأساس يُحفظ مع القصة نفسها، فلا يحتاج خادمًا جديدًا ويبقى بعد إعادة التحميل.
 * وإذا لم يوجد أساس (تقرير قديم أو أنشأه المساعد) لا نخترع مقارنة: الواجهة
 * تعرض سبب عدم توفرها وتتيح التقاط أساس الآن.
 */
import type { DataStory, DataStoryBaseline, Dataset } from '../types';
import { parseNumeric } from './reportGrounding';

const MAX_GROUP_KEYS = 12;

const isNumericColumn = (column: any, rows: Array<Record<string, any>>): boolean => {
  if (column?.type === 'integer' || column?.type === 'float') return true;
  const sample = rows.slice(0, 50).filter(row => parseNumeric(row?.[column?.name]) !== null);
  return sample.length > 0 && sample.length / Math.min(rows.length, 50) >= 0.8;
};

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/**
 * أصغر وأكبر قيمة بمرور واحد. `Math.min(...values)` يُفكّك كل القيم كوسائط
 * فينفجر المكدس على مجموعة فيها مئات الآلاف من الصفوف، فتسقط صفحة التقارير
 * كاملة عند حفظ قصة أو فتح تقرير على بيانات كبيرة.
 */
const minMax = (values: number[]): { min: number; max: number } => {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
};

/** لقطة صغيرة وقابلة للتخزين من بيانات التقرير وقت التوليد. */
export function buildStoryBaseline(dataset: Pick<Dataset, 'columns' | 'data'> | null | undefined): DataStoryBaseline | null {
  const rows = Array.isArray(dataset?.data) ? dataset!.data : [];
  const columns = Array.isArray(dataset?.columns) ? dataset!.columns : [];
  if (rows.length === 0 || columns.length === 0) return null;

  const numeric = columns
    .filter(column => column?.name && isNumericColumn(column, rows))
    .slice(0, 8)
    .map(column => {
      const values = rows
        .map(row => parseNumeric(row?.[column.name]))
        .filter((value): value is number => value !== null);
      if (values.length === 0) return null;
      const bounds = minMax(values);
      return {
        column: column.name,
        sum: sum(values),
        mean: sum(values) / values.length,
        min: bounds.min,
        max: bounds.max,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const dimension = columns.find(column => column?.name && !isNumericColumn(column, rows));
  const groups: DataStoryBaseline['groups'] = [];
  if (dimension) {
    const counts = new Map<string, number>();
    rows.forEach(row => {
      const key = row?.[dimension.name];
      if (key === undefined || key === null || String(key).trim() === '') return;
      counts.set(String(key), (counts.get(String(key)) || 0) + 1);
    });
    const top = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_GROUP_KEYS);
    groups.push({ column: dimension.name, counts: Object.fromEntries(top) });
  }

  return {
    capturedAt: new Date().toISOString(),
    rowCount: rows.length,
    columns: columns.map(column => column.name).filter(Boolean),
    numeric,
    groups,
  };
}

export interface StoryMetricDiff {
  column: string;
  before: number;
  after: number;
  delta: number;
  pct: number | null;
}

export interface StoryGroupDiff {
  column: string;
  changes: Array<{ key: string; before: number; after: number; delta: number }>;
}

export interface StoryLiveDiff {
  capturedAt: string;
  rowCountBefore: number;
  rowCountNow: number;
  rowsDelta: number;
  addedColumns: string[];
  removedColumns: string[];
  metrics: StoryMetricDiff[];
  groups: StoryGroupDiff[];
  hasChanges: boolean;
}

/** يربط الأساس بالقصة كي يُحفظ معها في مساحة العمل. */
export function withStoryBaseline(story: DataStory, baseline: DataStoryBaseline | null): DataStory {
  return baseline ? { ...story, dataBaseline: baseline } : story;
}

/**
 * مقارنة الأساس بالصفوف الحالية. تُعيد null عندما لا يوجد أساس أو صفوف —
 * والمقصود ألا تُعرض «لا تغيير» كأنها نتيجة فحص بينما الفحص لم يجرِ.
 */
export function diffStoryBaseline(
  story: DataStory | null | undefined,
  dataset: Pick<Dataset, 'columns' | 'data'> | null | undefined,
): StoryLiveDiff | null {
  const baseline = story?.dataBaseline;
  const rows = Array.isArray(dataset?.data) ? dataset!.data : [];
  const columns = Array.isArray(dataset?.columns) ? dataset!.columns : [];
  if (!baseline || rows.length === 0) return null;

  const currentNames = columns.map(column => column.name).filter(Boolean);
  const addedColumns = currentNames.filter(name => !baseline.columns.includes(name));
  const removedColumns = baseline.columns.filter(name => !currentNames.includes(name));

  const metrics: StoryMetricDiff[] = baseline.numeric
    .map(before => {
      const values = rows
        .map(row => parseNumeric(row?.[before.column]))
        .filter((value): value is number => value !== null);
      if (values.length === 0) return null;
      const after = sum(values);
      const delta = after - before.sum;
      return {
        column: before.column,
        before: before.sum,
        after,
        delta,
        pct: before.sum === 0 ? null : (delta / Math.abs(before.sum)) * 100,
      };
    })
    .filter((entry): entry is StoryMetricDiff => entry !== null);

  const groups: StoryGroupDiff[] = baseline.groups.map(group => {
    const counts = new Map<string, number>();
    rows.forEach(row => {
      const key = row?.[group.column];
      if (key === undefined || key === null || String(key).trim() === '') return;
      counts.set(String(key), (counts.get(String(key)) || 0) + 1);
    });
    const keys = new Set([...Object.keys(group.counts), ...counts.keys()]);
    const changes = Array.from(keys)
      .map(key => ({
        key,
        before: group.counts[key] || 0,
        after: counts.get(key) || 0,
      }))
      .filter(change => change.before !== change.after)
      .map(change => ({ ...change, delta: change.after - change.before }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    return { column: group.column, changes };
  }).filter(group => group.changes.length > 0);

  const rowsDelta = rows.length - baseline.rowCount;
  return {
    capturedAt: baseline.capturedAt,
    rowCountBefore: baseline.rowCount,
    rowCountNow: rows.length,
    rowsDelta,
    addedColumns,
    removedColumns,
    metrics,
    groups,
    hasChanges: rowsDelta !== 0
      || addedColumns.length > 0
      || removedColumns.length > 0
      || metrics.some(metric => metric.delta !== 0)
      || groups.length > 0,
  };
}
