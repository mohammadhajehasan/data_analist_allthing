import Database from 'better-sqlite3';

// Creates a real 500,000-row dataset by duplicating the 250k water dataset.
// Used to measure the studio load in a visible tab. Idempotent.
const db = new Database('data/dev-verify.db');
const source = db
  .prepare("select id, user_id, name, payload from datasets where id = 'ds-water-250k'")
  .get();
if (!source) throw new Error('source dataset not found');

const payload = JSON.parse(source.payload);
const rows = payload.data;
const columns = payload.columns;
const idColumn = columns[0].name;

const half = rows.length;
const data = new Array(half * 2);
for (let i = 0; i < half; i += 1) data[i] = rows[i];
for (let i = 0; i < half; i += 1) {
  const copy = { ...rows[i] };
  copy[idColumn] = half + i + 1;
  data[half + i] = copy;
}

const nextPayload = {
  ...payload,
  id: 'ds-water-500k',
  name: 'مياه_500000.csv',
  data,
  profile: undefined,
  rowCount: data.length,
};

const now = new Date().toISOString();
db.prepare(
  `insert or replace into datasets (id, user_id, name, row_count, size_bytes, updated_at, payload)
   values (?, ?, ?, ?, ?, ?, ?)`
).run(
  'ds-water-500k',
  source.user_id,
  'مياه_500000.csv',
  data.length,
  Buffer.byteLength(JSON.stringify(nextPayload)),
  now,
  JSON.stringify(nextPayload)
);

console.log(JSON.stringify({
  id: 'ds-water-500k',
  rows: data.length,
  columns: columns.length,
  payloadMB: Math.round(Buffer.byteLength(JSON.stringify(nextPayload)) / 1e6),
}));
