import { describe, expect, it } from 'vitest';
import {
  createLoadTracker,
  DATASET_CHUNK_ROWS,
  mapRowsToArrays,
  MAX_STUDIO_ROWS,
  PROGRESS_STEP_ROWS,
  sampleRows,
} from '../datasetLoad';

const headers = ['id', 'region', 'ph'];

/** صفوف بشكل مجموعة البيانات الحقيقية: كائنات بمفاتيح أعمدة. */
function makeRows(count: number): Array<Record<string, any>> {
  const rows = new Array(count);
  for (let i = 0; i < count; i += 1) {
    rows[i] = { id: i + 1, region: i % 2 === 0 ? 'الرياض' : 'جدة', ph: 7 + (i % 10) / 10 };
  }
  return rows;
}

const immediateYield = () => Promise.resolve();

describe('sampleRows', () => {
  it('يحمّل 500,000 صف كاملة بلا عيّنة', () => {
    const rows = makeRows(500_000);
    const result = sampleRows(rows);

    expect(MAX_STUDIO_ROWS).toBe(500_000);
    expect(result.sampled).toBe(false);
    expect(result.rows).toHaveLength(500_000);
    // بلا نسخ: نفس المرجع
    expect(result.rows).toBe(rows);
    expect(result.originalLength).toBe(500_000);
  });

  it('يأخذ عيّنة منتظمة فوق السقف ويحفظ العدد الأصلي', () => {
    const rows = makeRows(600_000);
    const result = sampleRows(rows);

    expect(result.sampled).toBe(true);
    expect(result.originalLength).toBe(600_000);
    // السقف بالضبط، لا نصفه: 600 ألف صف تعطي 500 ألف عيّنة منتظمة
    expect(result.rows).toHaveLength(500_000);
    expect(result.rows[0]).toBe(rows[0]);

    // المسافة بين الصفوف متساوية تقريبًا (خطوة كسرية) وتغطي المجموعة كلها
    const step = rows.length / 500_000;
    for (let k = 0; k < result.rows.length; k += 10_000) {
      expect(result.rows[k]).toBe(rows[Math.floor(k * step)]);
    }
    expect(result.rows[result.rows.length - 1]).toBe(rows[Math.floor(499_999 * step)]);
  });

  it('لا يعدّل المصفوفة الأصلية', () => {
    const rows = makeRows(1000);
    sampleRows(rows, 100);
    expect(rows).toHaveLength(1000);
  });
});

describe('mapRowsToArrays', () => {
  it('يحوّل 500,000 صف إلى مصفوفات بالقيم الصحيحة', async () => {
    const rows = makeRows(500_000);
    const result = await mapRowsToArrays(rows, headers, { yieldTo: immediateYield });

    expect(result).not.toBeNull();
    expect(result!).toHaveLength(500_000);
    expect(result![0]).toEqual([1, 'الرياض', 7]);
    expect(result![123]).toEqual([124, rows[123].region, rows[123].ph]);
    expect(result![499_999][0]).toBe(500_000);
  });

  it('يعوّض القيم المفقودة بـ null', async () => {
    const result = await mapRowsToArrays(
      [{ id: 1, region: 'جدة' }, null, { id: 3, region: 'الرياض', ph: 8 }],
      headers,
      { yieldTo: immediateYield },
    );
    expect(result).toEqual([
      [1, 'جدة', null],
      [null, null, null],
      [3, 'الرياض', 8],
    ]);
  });

  it('يبلّغ عن التقدّم من 0 حتى العدد الكامل بخطوات محدودة', async () => {
    const total = 500_000;
    const rows = makeRows(total);
    const updates: Array<[number, number]> = [];

    await mapRowsToArrays(rows, headers, {
      onProgress: (done, all) => updates.push([done, all]),
      yieldTo: immediateYield,
    });

    expect(updates[0]).toEqual([0, total]);
    expect(updates[updates.length - 1]).toEqual([total, total]);
    for (let i = 1; i < updates.length; i += 1) {
      expect(updates[i][0]).toBeGreaterThan(updates[i - 1][0]);
    }
    // أقل من عدد الدفعات: الشريط لا يعيد رسم الاستوديو مع كل دفعة
    const chunks = Math.ceil(total / DATASET_CHUNK_ROWS);
    expect(updates.length).toBeLessThan(chunks);
    expect(updates.length).toBeGreaterThanOrEqual(Math.ceil(total / PROGRESS_STEP_ROWS));
  });

  it('يتوقف فور إلغائه ويعيد null', async () => {
    const rows = makeRows(500_000);
    let cancelled = false;
    const updates: number[] = [];

    const result = await mapRowsToArrays(rows, headers, {
      onProgress: (count) => {
        updates.push(count);
        if (count >= DATASET_CHUNK_ROWS) cancelled = true;
      },
      isCancelled: () => cancelled,
      yieldTo: immediateYield,
    });

    expect(result).toBeNull();
    expect(updates.length).toBeLessThan(5);
  });
});

describe('createLoadTracker', () => {
  it('لا يبدأ تحميلان معًا: الأحدث يلغي الأقدم', async () => {
    const tracker = createLoadTracker();
    const first = tracker.start();
    const rows = makeRows(500_000);

    let secondResult: any[][] | null = null;
    let secondStarted = false;

    // في أول انتظار بين الدفعات يبدأ المستخدم تحميلًا جديدًا
    const firstResult = await mapRowsToArrays(rows, headers, {
      isCancelled: () => !tracker.isCurrent(first),
      yieldTo: async () => {
        if (secondStarted) return;
        secondStarted = true;
        const second = tracker.start();
        secondResult = await mapRowsToArrays(makeRows(10), headers, {
          isCancelled: () => !tracker.isCurrent(second),
          yieldTo: immediateYield,
        });
      },
    });

    expect(firstResult).toBeNull();
    expect(tracker.isCurrent(first)).toBe(false);
    expect(secondResult).toHaveLength(10);
  });

  it('cancel يلغي التحميل الجاري', () => {
    const tracker = createLoadTracker();
    const token = tracker.start();
    expect(tracker.isCurrent(token)).toBe(true);
    tracker.cancel();
    expect(tracker.isCurrent(token)).toBe(false);
  });
});
