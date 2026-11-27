/**
 * واجهة المحلّل: HiGHS داخل تجمّع عمّال.
 *
 * لماذا تجمّع: HiGHS في WASM متزامن — حلّ على خيط Express نفسه يوقف كل الطلبات
 * الأخرى. هنا يُوزَّع الحلّ على عمال (worker_threads) بعدد الأنوية، مع طابور
 * ومهلة لكل مهمة، فيبقى الخادم مستجيبًا حتى أثناء مسألة MIP ثقيلة.
 *
 * ولماذا مسار احتياطي داخلي: إن تعذّر إنشاء عامل (بيئة بلا worker_threads أو
 * حزمة ناقصة) لا تُعطَّل الصفحة بخطأ غامض — نحلّ في الخيط الرئيسي ونعلن ذلك.
 */

import path from 'node:path';
import os from 'node:os';
import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import type { CompiledModel } from './model';

export type DecisionStatus = 'optimal' | 'feasible' | 'infeasible' | 'unbounded' | 'time_limit' | 'error';

export interface SolveOptions {
  /** مهلة HiGHS بالثواني. */
  timeLimitSec?: number;
  /** فجوة MIP النسبية المقبولة (0.0001 افتراضيًا). */
  mipGap?: number;
  presolve?: 'on' | 'off';
}

export interface SolveResult {
  status: DecisionStatus;
  /** كود HiGHS الأصلي — يُحفظ للتشخيص. */
  code: number | null;
  objective: number | null;
  colValue: number[] | null;
  rowValue: number[] | null;
  rowDual: number[] | null;
  colDual: number[] | null;
  mipGap: number | null;
  nodes: number | null;
  iterations: number | null;
  ms: number;
  solverVersion: string | null;
  /** مسار التنفيذ: عامل منفصل أم احتياطي في الخيط الرئيسي. */
  via: 'worker' | 'inline';
}

const DEFAULTS: Required<SolveOptions> = {
  timeLimitSec: 10,
  mipGap: 1e-4,
  presolve: 'on',
};

const WORKER_PATH = path.resolve(process.cwd(), 'server/decisions/solverWorker.mjs');

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
}

interface PendingJob {
  id: number;
  payload: any;
  transfer: ArrayBuffer[];
  resolve: (value: SolveResult) => void;
  reject: (error: Error) => void;
  deadline: NodeJS.Timeout;
  slot?: WorkerSlot;
}

let pool: WorkerSlot[] = [];
let queue: PendingJob[] = [];
let jobSeq = 0;
let workerDisabled = false;
let inlineHighs: Promise<any> | null = null;
let lastError: string | null = null;

function poolSize(): number {
  const requested = Number(process.env.DECISIONS_SOLVER_WORKERS || '');
  if (Number.isFinite(requested) && requested >= 1) return Math.min(8, Math.floor(requested));
  const cpus = (os.cpus() || []).length || 2;
  return Math.max(1, Math.min(4, cpus - 1));
}

function createSlot(): WorkerSlot | null {
  if (workerDisabled || !existsSync(WORKER_PATH)) return null;
  try {
    const worker = new Worker(WORKER_PATH);
    const slot: WorkerSlot = { worker, busy: false };
    worker.on('message', (msg: any) => onWorkerMessage(slot, msg));
    worker.on('error', (error) => {
      lastError = String(error?.message || error);
      failSlot(slot, new Error(`عامل الحلّ تعطّل: ${lastError}`));
    });
    worker.on('exit', (code) => {
      if (code !== 0) lastError = `عامل الحلّ خرج بالرمز ${code}`;
      failSlot(slot, new Error(lastError || 'عامل الحلّ توقف'));
    });
    // الخطأ في خيط منفصل لا يجب أن يُسقط الخادم.
    worker.unref?.();
    return slot;
  } catch (error) {
    lastError = String((error as Error)?.message || error);
    workerDisabled = true;
    return null;
  }
}

const currentJobs = new WeakMap<WorkerSlot, PendingJob>();

function onWorkerMessage(slot: WorkerSlot, msg: any) {
  const job = currentJobs.get(slot);
  if (!job || job.id !== msg.id) return;
  if (process.env.DECISIONS_DEBUG_SOLVER === '1') {
    // تشخيص فقط: يظهر عند تعيين المتغيّر، ولا يطبع أي بيانات مستخدم.
    console.log('[decisions:solver]', JSON.stringify({ status: msg.status, code: msg.code, ms: msg.ms, error: msg.error }));
  }
  currentJobs.delete(slot);
  slot.busy = false;
  clearTimeout(job.deadline);
  if (msg.ok) {
    job.resolve({
      status: msg.status as DecisionStatus,
      code: msg.code ?? null,
      objective: msg.objective ?? null,
      colValue: msg.colValue ?? null,
      rowValue: msg.rowValue ?? null,
      rowDual: msg.rowDual ?? null,
      colDual: msg.colDual ?? null,
      mipGap: msg.mipGap ?? null,
      nodes: msg.nodes ?? null,
      iterations: msg.iterations ?? null,
      ms: msg.ms ?? 0,
      solverVersion: msg.solverVersion ?? null,
      via: 'worker',
    });
  } else {
    job.reject(new Error(msg.error || 'فشل غير معروف في عامل الحلّ'));
  }
  pump();
}

function failSlot(slot: WorkerSlot, error: Error) {
  const job = currentJobs.get(slot);
  if (job) {
    clearTimeout(job.deadline);
    job.reject(error);
  }
  currentJobs.delete(slot);
  slot.busy = false;
  pool = pool.filter((s) => s !== slot);
  try {
    void slot.worker.terminate();
  } catch {
    /* العامل ميت أصلًا */
  }
  pump();
}

function pump() {
  if (!queue.length) return;
  let slot = pool.find((s) => !s.busy);
  if (!slot && pool.length < poolSize()) {
    slot = createSlot() || undefined;
    if (slot) pool.push(slot);
  }
  if (!slot) return;

  const job = queue.shift()!;
  slot.busy = true;
  job.slot = slot;
  currentJobs.set(slot, job);
  try {
    slot.worker.postMessage(job.payload, job.transfer);
  } catch (error) {
    failSlot(slot, error instanceof Error ? error : new Error(String(error)));
  }
}

function normalize(raw: any): SolveResult {
  return {
    status: (raw.status as DecisionStatus) || 'error',
    code: raw.code ?? null,
    objective: raw.objective ?? null,
    colValue: raw.colValue ?? null,
    rowValue: raw.rowValue ?? null,
    rowDual: raw.rowDual ?? null,
    colDual: raw.colDual ?? null,
    mipGap: raw.mipGap ?? null,
    nodes: raw.nodes ?? null,
    iterations: raw.iterations ?? null,
    ms: raw.ms ?? 0,
    solverVersion: raw.solverVersion ?? null,
    via: 'inline',
  };
}

/** مسار احتياطي: نفس المنطق في الخيط الحالي (يحجب الطلبات، لذا يُستخدم عند الضرورة). */
async function solveInline(model: CompiledModel, options: Required<SolveOptions>): Promise<SolveResult> {
  inlineHighs ??= import('highs').then((mod: any) => {
    const loader = mod?.default ?? mod;
    return loader();
  });
  const highs = await inlineHighs;
  const started = Date.now();
  const created = highs.createModel({
    numCols: model.numCols,
    numRows: model.numRows,
    sense: model.sense,
    colCost: model.colCost,
    colLower: model.colLower,
    colUpper: model.colUpper,
    rowLower: model.rowLower,
    rowUpper: model.rowUpper,
    matrix: model.matrix,
    integrality: model.integrality,
    colNames: model.colNames,
    rowNames: model.rowNames,
  });
  try {
    created.options.set({
      output_flag: false,
      presolve: options.presolve,
      time_limit: options.timeLimitSec,
      mip_rel_gap: options.mipGap,
    });
    created.run();
    const code = created.getModelStatus();
    const STATUS: Record<number, DecisionStatus> = {
      6: 'feasible', 7: 'optimal', 8: 'infeasible', 9: 'infeasible', 10: 'unbounded',
      11: 'feasible', 12: 'feasible', 13: 'time_limit', 14: 'time_limit', 16: 'feasible',
    };
    const hasPrimal = code === 7 || code === 11 || code === 12 || code === 16;
    // نفس قاعدة العامل: كود غير معروف يعني لا حلّ، فلا نطلب getSolution ونخسر الكود.
    const solution = hasPrimal
      ? created.getSolution()
      : { colValue: [], rowValue: [], rowDual: [], colDual: [] };
    const info = (name: string) => {
      try {
        const value = created.info.get(name);
        const numeric = typeof value === 'bigint' ? Number(value) : value;
        return typeof numeric === 'number' && Number.isFinite(numeric) ? numeric : null;
      } catch {
        return null;
      }
    };
    return normalize({
      status: STATUS[code] || 'error',
      code,
      objective: hasPrimal ? created.getObjectiveValue() : null,
      colValue: hasPrimal ? Array.from(solution.colValue) : null,
      rowValue: hasPrimal ? Array.from(solution.rowValue) : null,
      rowDual: solution.rowDual.length ? Array.from(solution.rowDual) : null,
      colDual: solution.colDual.length ? Array.from(solution.colDual) : null,
      mipGap: info('mip_gap'),
      nodes: info('mip_node_count'),
      iterations: info('simplex_iteration_count'),
      ms: Date.now() - started,
      solverVersion: highs.version?.string || null,
    });
  } finally {
    created.dispose();
  }
}

/** حلّ نموذج مضغوط. يختار عاملاً حرًّا أو ينتظر في الطابور، ويسقط للمسار الداخلي عند الحاجة. */
export async function solveCompiled(model: CompiledModel, rawOptions: SolveOptions = {}): Promise<SolveResult> {
  const options: Required<SolveOptions> = { ...DEFAULTS, ...rawOptions };
  if (workerDisabled) return solveInline(model, options);

  // نسخ قبل النقل: لو احتاج الأمر مسارًا احتياطيًا بعد فشل العامل، يجب أن يبقى
  // النموذج صالحًا في هذا الخيط (المصفوفات المنقولة تصبح غير قابلة للاستخدام).
  const matrix = {
    format: model.matrix.format,
    numRows: model.matrix.numRows,
    numCols: model.matrix.numCols,
    starts: model.matrix.starts.slice(),
    indices: model.matrix.indices.slice(),
    values: model.matrix.values.slice(),
  };
  const payload = {
    id: ++jobSeq,
    numCols: model.numCols,
    numRows: model.numRows,
    sense: model.sense,
    colCost: model.colCost.slice(),
    colLower: model.colLower.slice(),
    colUpper: model.colUpper.slice(),
    rowLower: model.rowLower.slice(),
    rowUpper: model.rowUpper.slice(),
    matrix,
    integrality: model.integrality.slice(),
    colNames: model.colNames,
    rowNames: model.rowNames,
    options,
  };
  const transfer: ArrayBuffer[] = [
    payload.colCost.buffer,
    payload.colLower.buffer,
    payload.colUpper.buffer,
    payload.rowLower.buffer,
    payload.rowUpper.buffer,
    payload.integrality.buffer,
    matrix.starts.buffer,
    matrix.indices.buffer,
    matrix.values.buffer,
  ].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);

  return new Promise<SolveResult>((resolve, reject) => {
    const budgetMs = Math.max(2_000, options.timeLimitSec * 1000 + 5_000);
    const job: PendingJob = {
      id: payload.id,
      payload,
      transfer,
      resolve,
      reject,
      deadline: setTimeout(() => {
        queue = queue.filter((q) => q !== job);
        if (job.slot) {
          const slot = job.slot;
          failSlot(slot, new Error('تجاوز الحلّ المهلة القصوى — جرى إيقاف العامل وإعادة تشغيله.'));
        }
        reject(new Error('تجاوز الحلّ المهلة القصوى — قلّل حجم النموذج أو ارفع المهلة.'));
      }, budgetMs),
    };
    queue.push(job);
    pump();
    // لا شيء بدأ؟ (لا عمال متاحون) — المسار الداخلي يضمن نتيجة بدل انتظار أبدي.
    setTimeout(() => {
      if (queue.includes(job) && !job.slot) {
        queue = queue.filter((q) => q !== job);
        clearTimeout(job.deadline);
        solveInline(model, options).then(resolve, reject);
      }
    }, 0);
  });
}

export interface SolverHealth {
  available: boolean;
  status: Extract<DecisionStatus, 'optimal' | 'error'>;
  solver: string;
  version: string | null;
  loadMs: number;
  workers: number;
  mode: 'worker' | 'inline';
  lastError: string | null;
}

/** فحص صحة حقيقي: يحلّ مسألة صغيرة ويقيس الزمن بدل الاكتفاء بوجود الملف. */
export async function solverHealth(): Promise<SolverHealth> {
  const started = Date.now();
  const probe = {
    numCols: 2,
    numRows: 1,
    sense: 1 as const,
    colCost: Float64Array.from([1, 1]),
    colLower: Float64Array.from([0, 0]),
    colUpper: Float64Array.from([1e30, 1e30]),
    rowLower: Float64Array.from([-1e30]),
    rowUpper: Float64Array.from([2]),
    matrix: {
      format: 'csr' as const,
      numRows: 1,
      numCols: 2,
      starts: Int32Array.from([0, 2]),
      indices: Int32Array.from([0, 1]),
      values: Float64Array.from([1, 1]),
    },
    integrality: Int32Array.from([0, 0]),
    colNames: ['x', 'y'],
    rowNames: ['c'],
    requirementIds: ['c'],
  };
  try {
    const result = await solveCompiled(probe, { timeLimitSec: 2 });
    return {
      available: result.status === 'optimal',
      status: result.status === 'optimal' ? 'optimal' : 'error',
      solver: 'HiGHS',
      version: result.solverVersion,
      loadMs: Date.now() - started,
      workers: pool.filter((s) => s.worker?.threadId).length,
      mode: result.via,
      lastError: result.status === 'optimal' ? null : `حالة غير متوقعة: ${result.status}`,
    };
  } catch (error) {
    return {
      available: false,
      status: 'error',
      solver: 'HiGHS',
      version: null,
      loadMs: Date.now() - started,
      workers: pool.length,
      mode: 'inline',
      lastError: lastError || String((error as Error)?.message || error),
    };
  }
}

/** إيقاف العمال — يُستدعى عند إغلاق الخادم أو في الاختبارات. */
export async function shutdownSolver(): Promise<void> {
  const slots = pool;
  pool = [];
  queue = [];
  await Promise.all(
    slots.map(
      (slot) =>
        new Promise<void>((resolve) => {
          slot.worker.once('exit', () => resolve());
          void slot.worker.terminate();
        })
    )
  );
}
