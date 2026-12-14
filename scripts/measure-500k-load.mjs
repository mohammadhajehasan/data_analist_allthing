import Database from 'better-sqlite3';

// Measures the studio's rows -> arrays conversion on the real 500k dataset.
// Same algorithm and chunk size as ModelingStudio.applyActiveDataset.
const CHUNK = 20_000;

const db = new Database('data/dev-verify.db', { readonly: true });
const row = db
  .prepare("select payload from datasets where id = 'ds-water-500k' and user_id = 'usr-5ed75b11'")
  .get();
const payload = JSON.parse(row.payload);
const headers = payload.columns.map((c) => c.name);
const rows = payload.data;

global.gc?.();
const heapBefore = process.memoryUsage().heapUsed;

const t0 = performance.now();
const dataRows = new Array(rows.length);
const chunkTimes = [];
for (let start = 0; start < rows.length; start += CHUNK) {
  const end = Math.min(start + CHUNK, rows.length);
  const c0 = performance.now();
  for (let i = start; i < end; i += 1) {
    const source = rows[i];
    dataRows[i] = headers.map((name) => source?.[name] ?? null);
  }
  chunkTimes.push(performance.now() - c0);
}
const totalMs = performance.now() - t0;
const heapAfter = process.memoryUsage().heapUsed;

console.log(JSON.stringify({
  rows: rows.length,
  columns: headers.length,
  cells: rows.length * headers.length,
  convertMs: Math.round(totalMs),
  maxChunkMs: Math.round(Math.max(...chunkTimes)),
  medianChunkMs: Math.round(chunkTimes.sort((a, b) => a - b)[Math.floor(chunkTimes.length / 2)]),
  chunks: chunkTimes.length,
  heapDeltaMB: Math.round((heapAfter - heapBefore) / 1e6),
  sample: dataRows[dataRows.length - 1].slice(0, 3),
}));
