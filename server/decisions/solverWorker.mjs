/**
 * عامل الحلّ — يعمل في خيط منفصل حتى لا يتجمّد خادم Express أثناء حلّ كبير.
 *
 * لماذا .mjs وليس TypeScript: العامل يُحمَّل مباشرة من مسار الملف في التطوير
 * (tsx) وفي الإنتاج (حزمة dist)، فلا يحتاج خطوة بناء إضافية ولا يعتمد على
 * loader. الحساب كله داخل HiGHS، وهنا فقط استقبال النموذج المضغوط وإرجاع الحلّ.
 */

import { parentPort } from 'node:worker_threads';
import loadHighs from 'highs';

/** أكواد HiGHS (types.d.ts → modelStatus) إلى حالة مفهومة. */
const STATUS_BY_CODE = {
  6: 'feasible', // empty — لا متغيّرات فعلية
  7: 'optimal',
  8: 'infeasible',
  9: 'infeasible', // غير محدود أو غير جدير، غير مفصولين
  10: 'unbounded',
  11: 'feasible', // بلغ حدّ الهدف
  12: 'feasible', // بلغ هدفًا محددًا
  13: 'time_limit',
  14: 'time_limit',
  15: 'error',
  16: 'feasible', // حدّ عدد الحلول
  17: 'error',
  18: 'error',
  19: 'error',
};

let highsPromise = null;
function highs() {
  highsPromise ??= loadHighs();
  return highsPromise;
}

function numericInfo(model, name) {
  try {
    const value = model.info.get(name);
    const numeric = typeof value === 'bigint' ? Number(value) : value;
    // HiGHS يعيد Infinity لبعض الأسماء (مثل mip_gap في LP): تُعاد null لأن
    // Infinity لا تصلح للتخزين في قاعدة البيانات ولا للعرض كرقم.
    return typeof numeric === 'number' && Number.isFinite(numeric) ? numeric : null;
  } catch {
    return null;
  }
}

function detached(model, reader) {
  try {
    const arr = reader();
    return arr ? Array.from(arr) : null;
  } catch {
    return null;
  }
}

parentPort.on('message', async (msg) => {
  const started = Date.now();
  try {
    const h = await highs();
    const model = h.createModel({
      numCols: msg.numCols,
      numRows: msg.numRows,
      sense: msg.sense,
      colCost: msg.colCost,
      colLower: msg.colLower,
      colUpper: msg.colUpper,
      rowLower: msg.rowLower,
      rowUpper: msg.rowUpper,
      matrix: msg.matrix,
      integrality: msg.integrality,
      colNames: msg.colNames,
      rowNames: msg.rowNames,
    });

    try {
      model.options.set({
        output_flag: false,
        presolve: msg.options.presolve === 'off' ? 'off' : 'on',
        time_limit: msg.options.timeLimitSec,
        mip_rel_gap: msg.options.mipGap,
      });
      model.run();

      const code = model.getModelStatus();
      const status = STATUS_BY_CODE[code] || 'error';
      const hasPrimal = code === 7 || code === 11 || code === 12 || code === 16;
      // getSolution يرمي عندما لا توجد حالة معروفة (كود -1): لا نُسقط الطلب ولا
      // نخسر كود HiGHS — نُعيد الحالة كما هي ليُشخّصها المستدعي.
      let solution = null;
      if (hasPrimal) {
        try {
          solution = model.getSolution();
        } catch {
          solution = null;
        }
      }

      parentPort.postMessage({
        id: msg.id,
        ok: true,
        code,
        status,
        objective: hasPrimal && solution ? model.getObjectiveValue() : null,
        colValue: solution ? detached(model, () => solution.colValue) : null,
        rowValue: solution ? detached(model, () => solution.rowValue) : null,
        rowDual: solution ? detached(model, () => solution.rowDual) : null,
        colDual: solution ? detached(model, () => solution.colDual) : null,
        mipGap: numericInfo(model, 'mip_gap'),
        nodes: numericInfo(model, 'mip_node_count'),
        iterations: numericInfo(model, 'simplex_iteration_count'),
        ms: Date.now() - started,
        solverVersion: h.version?.string || null,
      });
    } finally {
      model.dispose();
    }
  } catch (error) {
    parentPort.postMessage({
      id: msg.id,
      ok: false,
      error: String((error && error.message) || error),
      ms: Date.now() - started,
    });
  }
});
