import { describe, it, expect } from 'vitest';
import { computeQuality } from '../datasetProfiling';
import type { DatasetColumn } from '../../types';

const columns: DatasetColumn[] = [
  { name: 'id', type: 'integer', nullable: false, sampleValues: [] },
  { name: 'name', type: 'string', nullable: true, sampleValues: [] },
];

describe('computeQuality — تُقاس من الصفوف، لا أرقام ثابتة', () => {
  it('تحسب النقص والاكتمال فعليًا (خلية فارغة من 4 = 75%)', () => {
    const rows = [
      { id: 1, name: 'alpha' },
      { id: 2, name: '' },
    ];
    const result = computeQuality(rows, columns as any);
    expect(result.completenessScore).toBe(75);
    expect(result.issuesCount).toBeGreaterThan(0);
  });

  it('تكشف الصفوف المكرّرة (صفّان متطابقان = 50% تفرّد)', () => {
    const rows = [
      { id: 1, name: 'alpha' },
      { id: 1, name: 'alpha' },
    ];
    const result = computeQuality(rows, columns as any);
    expect(result.uniquenessScore).toBe(50);
    expect(result.duplicateRows).toBe(1);
  });

  it('تعُدّ القيمة المخالفة لنوعها خطأً في الصلاحية', () => {
    const rows = [
      { id: 1, name: 'alpha' },
      { id: 'not-a-number', name: 'beta' },
    ];
    const result = computeQuality(rows, columns as any);
    expect(result.invalidCells).toBe(1);
    expect(result.validityScore).toBe(75);
  });

  it('توازن الدرجات الثلاث كما هو معلن (0.4/0.3/0.3)', () => {
    const rows = [{ id: 1, name: 'alpha' }];
    const result = computeQuality(rows, columns as any);
    expect(result.overallScore).toBe(
      Number((result.completenessScore * 0.4 + result.uniquenessScore * 0.3 + result.validityScore * 0.3).toFixed(1)),
    );
  });

  it('لا تعيد درجات ثابتة لمجموعة تالفة', () => {
    const rows = [
      { id: null, name: null },
      { id: null, name: null },
    ];
    const result = computeQuality(rows, columns as any);
    expect(result.completenessScore).toBe(0);
    expect(result.overallScore).toBeLessThan(50);
  });
});
