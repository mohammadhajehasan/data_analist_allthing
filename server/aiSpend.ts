/**
 * تكلفة الذكاء الاصطناعي لكل مستخدم ولكل نموذج، يوميًا.
 *
 * العدّاد الموجود في aiQuota.ts يحمي الحصة بعدد الطلبات فقط؛ لا يعرف التكلفة
 * ولا النموذج. هذه الوحدة تُسجّل التوكنات والتكلفة التقديرية على مستوى النموذج
 * كي يصبح السؤال «كم كلّف هذا الشهر، وأي نموذج؟» قابلًا للإجابة.
 *
 * - الأرقام تقديرية (طول النص ÷ 3.8)، والوصف يقول ذلك.
 * - المفتاح المحلي (Ollama) لا يُسجَّل لأنه بلا تكلفة.
 * - الكتابة لا تُفشل الطلب أبدًا: التتبع ملاحظة، لا شرط.
 */
import { turso, ensureSchema, run, one } from './turso';

export interface AiSpendRow {
  model: string;
  requests: number;
  tokens: number;
  costUsd: number;
}

export interface AiSpendSummary {
  day: string;
  rows: AiSpendRow[];
  totals: { requests: number; tokens: number; costUsd: number };
}

export function utcDay(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

let schemaReady: Promise<void> | null = null;

async function ensureSpendSchema(): Promise<void> {
  schemaReady ??= ensureSchema(turso(), [
    `CREATE TABLE IF NOT EXISTS ai_spend_daily (
      caller_id   TEXT NOT NULL,
      day         TEXT NOT NULL,
      model       TEXT NOT NULL,
      requests    INTEGER NOT NULL DEFAULT 0,
      tokens      INTEGER NOT NULL DEFAULT 0,
      cost_micros INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (caller_id, day, model)
    )`,
  ]).catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

/** تسجيل استهلاك واحد. التكلفة تُخزَّن كأجزاء من المليون دولار (عدد صحيح). */
export async function recordAiSpend(args: {
  callerId: string;
  model: string;
  tokens: number;
  costUsd: number;
  day?: string;
}): Promise<void> {
  const callerId = String(args.callerId || '').trim();
  if (!callerId) return;
  const tokens = Math.max(0, Math.round(Number(args.tokens) || 0));
  const costMicros = Math.max(0, Math.round((Number(args.costUsd) || 0) * 1_000_000));
  const model = String(args.model || 'unknown').slice(0, 120);
  try {
    await ensureSpendSchema();
    await run(
      `INSERT INTO ai_spend_daily (caller_id, day, model, requests, tokens, cost_micros)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(caller_id, day, model) DO UPDATE SET
         requests = requests + 1,
         tokens = tokens + excluded.tokens,
         cost_micros = cost_micros + excluded.cost_micros`,
      [callerId, args.day || utcDay(), model, tokens, costMicros],
    );
  } catch {
    // التتبع لا يُفشل الطلب — الخسارة سطر إحصائي، لا خدمة.
  }
}

/** استهلاك اليوم لمستخدم واحد، مرتّبًا بالأعلى تكلفةً. */
export async function getSpendToday(callerId: string, day = utcDay()): Promise<AiSpendSummary> {
  const empty: AiSpendSummary = { day, rows: [], totals: { requests: 0, tokens: 0, costUsd: 0 } };
  try {
    await ensureSpendSchema();
    const result = await turso().execute({
      sql: `SELECT model, requests, tokens, cost_micros FROM ai_spend_daily
            WHERE caller_id = ? AND day = ? ORDER BY cost_micros DESC`,
      args: [callerId, day],
    });
    const rows: AiSpendRow[] = result.rows.map((row: any) => ({
      model: String(row.model),
      requests: Number(row.requests || 0),
      tokens: Number(row.tokens || 0),
      costUsd: Number(row.cost_micros || 0) / 1_000_000,
    }));
    const totals = rows.reduce(
      (acc, row) => ({
        requests: acc.requests + row.requests,
        tokens: acc.tokens + row.tokens,
        costUsd: acc.costUsd + row.costUsd,
      }),
      { requests: 0, tokens: 0, costUsd: 0 },
    );
    return { day, rows, totals };
  } catch {
    return empty;
  }
}

/** حصة القراءة اليومية: تُستخدم للتحقق السريع من وجود الصف. */
export async function hasSpendRow(callerId: string, day = utcDay()): Promise<boolean> {
  try {
    const row = await one<any>(
      'SELECT 1 AS present FROM ai_spend_daily WHERE caller_id = ? AND day = ? LIMIT 1',
      [callerId, day],
    );
    return Boolean(row);
  } catch {
    return false;
  }
}
