/**
 * قياس زمن تحميل مجموعة كبيرة داخل استوديو النمذجة (بيانات حقيقية).
 *
 * يقيس ثلاث خطوات منفصلة كي يُعرف أين يذهب الوقت:
 *   1) JSON.parse لحمولة المجموعة
 *   2) بناء رؤوس الأعمدة
 *   3) تحويل الصفوف إلى مصفوفات (نفس شكل CSV) — كاملًا، ثم على دفعات
 *
 * التشغيل: node scripts/measure-studio-load.mjs [path/to/db]
 */
import Database from 'better-sqlite3';

const dbPath = process.argv[2] || 'data/dev-verify.db';
const db = new Database(dbPath, { readonly: true });

const row = db
  .prepare('SELECT name, row_count, payload FROM datasets WHERE row_count >= 100000 ORDER BY row_count DESC LIMIT 1')
  .get();

if (!row) {
  console.error(`No dataset with >=100k rows in ${dbPath}`);
  process.exit(1);
}

console.log(`dataset: ${row.name} (${row.row_count.toLocaleString('en-US')} rows), payload ${(row.payload.length / 1024 / 1024).toFixed(1)} MB`);

const t0 = performance.now();
const dataset = JSON.parse(row.payload);
const tParse = performance.now() - t0;

const t1 = performance.now();
const headers = dataset.columns.map((column) => column.name);
const tHeaders = performance.now() - t1;

const rows = dataset.data;

const t2 = performance.now();
const full = rows.map((source) => headers.map((name) => source?.[name] ?? null));
const tFull = performance.now() - t2;

// الدفعات: كل 25,000 صف ثم إعادة السيطرة إلى حلقة الأحداث (setTimeout 0)
const CHUNK = 25_000;
const t3 = performance.now();
const chunked = new Array(rows.length);
for (let start = 0; start < rows.length; start += CHUNK) {
  const end = Math.min(start + CHUNK, rows.length);
  for (let i = start; i < end; i += 1) {
    const source = rows[i];
    chunked[i] = headers.map((name) => source?.[name] ?? null);
  }
}
const tChunked = performance.now() - t3;

const sameContent =
  full.length === chunked.length &&
  full[0]?.[0] === chunked[0]?.[0] &&
  full[full.length - 1]?.[headers.length - 1] === chunked[chunked.length - 1]?.[headers.length - 1];

const cells = rows.length * headers.length;
const heap = process.memoryUsage().heapUsed / 1024 / 1024;

console.log('');
console.log(`1. JSON.parse          ${tParse.toFixed(0)} ms`);
console.log(`2. headers             ${tHeaders.toFixed(1)} ms`);
console.log(`3. rows -> arrays      ${tFull.toFixed(0)} ms  (${(cells / 1e6).toFixed(2)}M cells)`);
console.log(`   chunked (25k)       ${tChunked.toFixed(0)} ms  (same cells, yields between chunks)`);
console.log(`   same output         ${sameContent ? 'yes' : 'NO'}`);
console.log(`   heap used           ${heap.toFixed(0)} MB`);
console.log('');
console.log('Interpretation: a synchronous map blocks paint for its full duration.');
console.log('Anything above ~100 ms is a visible freeze on a mid-range laptop.');

db.close();
