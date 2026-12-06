import { describe, expect, it } from 'vitest';
import { buildStoryBaseline, diffStoryBaseline, withStoryBaseline } from '../reportLiveDiff';
import type { DataStory, Dataset } from '../../types';

const makeDataset = (rows: any[], columns = [
  { name: 'region', type: 'string' },
  { name: 'revenue', type: 'float' },
]): Dataset => ({ columns, data: rows } as unknown as Dataset);

const story = (baseline: DataStory['dataBaseline']): DataStory => ({
  id: 's1', datasetId: 'd1', datasetName: 'Demo', title: 'T', titleAr: 'ت',
  subtitle: '', subtitleAr: '', executiveSummary: '', executiveSummaryAr: '',
  chapters: [], generatedAt: new Date('2026-01-01').toISOString(),
  dataBaseline: baseline,
});

const rows = [
  { region: 'North', revenue: 1000 },
  { region: 'North', revenue: 500 },
  { region: 'South', revenue: 500 },
];

describe('reportLiveDiff: baseline', () => {
  it('captures row count, columns, numeric aggregates and top groups', () => {
    const baseline = buildStoryBaseline(makeDataset(rows));
    expect(baseline).not.toBeNull();
    expect(baseline!.rowCount).toBe(3);
    expect(baseline!.columns).toEqual(['region', 'revenue']);
    expect(baseline!.numeric).toEqual([
      { column: 'revenue', sum: 2000, mean: 2000 / 3, min: 500, max: 1000 },
    ]);
    expect(baseline!.groups[0]).toEqual({ column: 'region', counts: { North: 2, South: 1 } });
  });

  it('returns null without rows', () => {
    expect(buildStoryBaseline(makeDataset([]))).toBeNull();
    expect(buildStoryBaseline(null)).toBeNull();
  });

  it('attaches a baseline only when one exists', () => {
    const base = buildStoryBaseline(makeDataset(rows));
    expect(withStoryBaseline(story(undefined), base).dataBaseline).toBe(base);
    expect(withStoryBaseline(story(undefined), null).dataBaseline).toBeUndefined();
  });
});

describe('reportLiveDiff: comparison', () => {
  it('reports no change for identical data', () => {
    const diff = diffStoryBaseline(story(buildStoryBaseline(makeDataset(rows))), makeDataset(rows));
    expect(diff).not.toBeNull();
    expect(diff!.hasChanges).toBe(false);
    expect(diff!.rowsDelta).toBe(0);
    expect(diff!.metrics[0].delta).toBe(0);
  });

  it('detects added rows, revenue movement and group changes', () => {
    const baseline = buildStoryBaseline(makeDataset(rows));
    const next = [...rows, { region: 'East', revenue: 1000 }];
    const diff = diffStoryBaseline(story(baseline), makeDataset(next));
    expect(diff!.rowsDelta).toBe(1);
    expect(diff!.hasChanges).toBe(true);
    expect(diff!.metrics[0].before).toBe(2000);
    expect(diff!.metrics[0].after).toBe(3000);
    expect(diff!.metrics[0].pct).toBe(50);
    expect(diff!.groups[0].changes).toEqual([{ key: 'East', before: 0, after: 1, delta: 1 }]);
  });

  it('flags added and removed columns', () => {
    const baseline = buildStoryBaseline(makeDataset(rows));
    const changed = makeDataset(
      rows.map(row => ({ ...row, units: 1 })),
      [{ name: 'region', type: 'string' }, { name: 'revenue', type: 'float' }, { name: 'units', type: 'integer' }],
    );
    const diff = diffStoryBaseline(story(baseline), changed);
    expect(diff!.addedColumns).toEqual(['units']);
    expect(diff!.removedColumns).toEqual([]);
  });

  it('returns null when there is no baseline or no current rows', () => {
    expect(diffStoryBaseline(story(undefined), makeDataset(rows))).toBeNull();
    expect(diffStoryBaseline(story(buildStoryBaseline(makeDataset(rows))), makeDataset([]))).toBeNull();
  });
});
