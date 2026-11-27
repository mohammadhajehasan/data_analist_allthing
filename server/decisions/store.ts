/**
 * تخزين صفحة القرارات: النماذج المحفوظة، سجل الحلول، وراحة النتائج.
 *
 * لماذا في Turso لا في ذاكرة العملية: قرار أُخذ قبل أسبوع يجب أن يُعاد فتحه
 * بنفس متطلباته وأرقامه — وإلا لم يكن قابلًا للتدقيق. كل صف مرتبط بـuser_id
 * لأن متطلبات فريق ليست متطلبات فريق آخر.
 *
 * وراحة النتائج (decision_cache) تُخزّن حلًّا سبق حسابه لبصمة (نموذج + خيارات)
 * متطابقة، فإعادة الضغط على «احلل» بنفس المدخلات لا تعيد الحساب الثقيل.
 */

import crypto from 'crypto';
import { ensureSchema, one, rows, run, turso } from '../turso';
import type { DecisionModel } from './model';
import type { DecisionCertificate } from './certificate';

export interface DecisionModelRow {
  id: string;
  user_id: string;
  name: string;
  dataset_id: string | null;
  template: string | null;
  model: string;
  created_at: string;
  updated_at: string;
}

export interface DecisionRunRow {
  id: string;
  user_id: string;
  model_name: string;
  status: string;
  objective: number | null;
  gap: number | null;
  ms: number;
  payload: string | null;
  created_at: string;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS decision_models (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    dataset_id TEXT,
    template TEXT,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_decision_models_user ON decision_models(user_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS decision_runs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    model_name TEXT NOT NULL,
    status TEXT NOT NULL,
    objective REAL,
    gap REAL,
    ms INTEGER NOT NULL DEFAULT 0,
    payload TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_decision_runs_user ON decision_runs(user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS decision_cache (
    hash TEXT NOT NULL,
    user_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, hash)
  )`,
  `CREATE TABLE IF NOT EXISTS decision_certificates (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    model_name TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    previous_hash TEXT,
    chain_hash TEXT NOT NULL,
    certificate TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_decision_certificates_user ON decision_certificates(user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS decision_outcomes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    model_name TEXT NOT NULL,
    verdict TEXT NOT NULL,
    mape REAL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_decision_outcomes_user ON decision_outcomes(user_id, created_at)`,
];

let ready: Promise<void> | null = null;
async function init(): Promise<void> {
  ready ??= ensureSchema(turso(), SCHEMA);
  await ready;
}

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
const now = () => new Date().toISOString();

/** بصمة مستقرة: نفس النموذج ونفس الخيارات ⇒ نفس النتيجة. */
export function decisionHash(model: DecisionModel, options: Record<string, unknown>): string {
  const canonical = JSON.stringify({
    name: model.name,
    direction: model.direction,
    variables: model.variables,
    objectiveTerms: model.objectiveTerms,
    requirements: model.requirements,
    options,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export async function saveDecisionModel(
  userId: string,
  input: { name?: string; datasetId?: string | null; template?: string | null; model: DecisionModel }
): Promise<{ id: string; name: string }> {
  await init();
  const id = newId('dm');
  const name = (input.name || input.model.name || 'نموذج قرار').slice(0, 200);
  const timestamp = now();
  await run(
    `INSERT INTO decision_models (id, user_id, name, dataset_id, template, model, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, userId, name, input.datasetId || null, input.template || null, JSON.stringify(input.model), timestamp, timestamp]
  );
  return { id, name };
}

export async function listDecisionModels(userId: string): Promise<
  Array<{ id: string; name: string; datasetId: string | null; template: string | null; updatedAt: string; variables: number; requirements: number }>
> {
  await init();
  const stored = await rows<DecisionModelRow>(
    'SELECT id, name, dataset_id, template, model, updated_at FROM decision_models WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50',
    [userId]
  );
  return stored.map((row) => {
    let variables = 0;
    let requirements = 0;
    try {
      const model = JSON.parse(row.model) as DecisionModel;
      variables = model.variables?.length || 0;
      requirements = model.requirements?.length || 0;
    } catch {
      /* نموذج تالف محفوظ سابقًا — يظهر كصفر بدل إسقاط القائمة */
    }
    return {
      id: row.id,
      name: row.name,
      datasetId: row.dataset_id,
      template: row.template,
      updatedAt: row.updated_at,
      variables,
      requirements,
    };
  });
}

export async function getDecisionModel(userId: string, id: string): Promise<(DecisionModel & { id: string }) | null> {
  await init();
  const row = await one<DecisionModelRow>('SELECT id, name, model FROM decision_models WHERE user_id = ? AND id = ?', [
    userId,
    id,
  ]);
  if (!row) return null;
  try {
    const model = JSON.parse(row.model) as DecisionModel;
    return { ...model, id: row.id };
  } catch {
    return null;
  }
}

export async function deleteDecisionModel(userId: string, id: string): Promise<boolean> {
  await init();
  const affected = await run('DELETE FROM decision_models WHERE user_id = ? AND id = ?', [userId, id]);
  return affected > 0;
}

export async function recordDecisionRun(
  userId: string,
  input: { modelName: string; status: string; objective: number | null; gap: number | null; ms: number; payload?: unknown }
): Promise<void> {
  await init();
  // libSQL يرفض Infinity/NaN؛ الفجوة قد تكون لانهائية في LP، فتُخزَّن null.
  const finiteOrNull = (value: number | null): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  const payload = input.payload === undefined ? null : JSON.stringify(input.payload).slice(0, 20_000);
  await run(
    `INSERT INTO decision_runs (id, user_id, model_name, status, objective, gap, ms, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId('dr'),
      userId,
      input.modelName.slice(0, 200),
      input.status,
      finiteOrNull(input.objective),
      finiteOrNull(input.gap),
      Math.max(0, Math.round(input.ms)),
      payload,
      now(),
    ]
  );
}

export async function listDecisionRuns(userId: string, limit = 30): Promise<DecisionRunRow[]> {
  await init();
  return rows<DecisionRunRow>(
    'SELECT id, user_id, model_name, status, objective, gap, ms, payload, created_at FROM decision_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, Math.min(100, Math.max(1, limit))]
  );
}

export async function getCachedDecision(userId: string, hash: string): Promise<unknown | null> {
  try {
    await init();
    const row = await one<{ payload: string }>('SELECT payload FROM decision_cache WHERE user_id = ? AND hash = ?', [
      userId,
      hash,
    ]);
    return row ? JSON.parse(row.payload) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// الشهادات والحلقة المغلقة
// ---------------------------------------------------------------------------

/** آخر بصمة سلسلة للمستخدم — أساس ربط الشهادة الجديدة بما قبلها. */
export async function lastCertificateHash(userId: string): Promise<string | null> {
  await init();
  const row = await one<{ chain_hash: string }>(
    'SELECT chain_hash FROM decision_certificates WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
    [userId]
  );
  return row?.chain_hash ?? null;
}

export async function appendCertificate(userId: string, certificate: DecisionCertificate): Promise<void> {
  await init();
  await run(
    `INSERT INTO decision_certificates (id, user_id, model_name, payload_hash, previous_hash, chain_hash, certificate, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      certificate.id,
      userId,
      certificate.payload.modelName.slice(0, 200),
      certificate.payloadHash,
      certificate.previousHash,
      certificate.chainHash,
      JSON.stringify(certificate),
      certificate.issuedAt,
    ]
  );
}

export async function listCertificates(
  userId: string,
  limit = 20
): Promise<Array<{ id: string; modelName: string; payloadHash: string; chainHash: string; createdAt: string }>> {
  await init();
  return rows<{ id: string; model_name: string; payload_hash: string; chain_hash: string; created_at: string }>(
    'SELECT id, model_name, payload_hash, chain_hash, created_at FROM decision_certificates WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, Math.min(100, Math.max(1, limit))]
  ).then((stored) =>
    stored.map((row) => ({
      id: row.id,
      modelName: row.model_name,
      payloadHash: row.payload_hash,
      chainHash: row.chain_hash,
      createdAt: row.created_at,
    }))
  );
}

export async function getCertificate(userId: string, id: string): Promise<DecisionCertificate | null> {
  await init();
  const row = await one<{ certificate: string }>('SELECT certificate FROM decision_certificates WHERE user_id = ? AND id = ?', [
    userId,
    id,
  ]);
  if (!row) return null;
  try {
    return JSON.parse(row.certificate) as DecisionCertificate;
  } catch {
    return null;
  }
}

export async function recordDecisionOutcome(
  userId: string,
  input: { modelName: string; verdict: string; mape: number | null; payload: unknown }
): Promise<{ id: string }> {
  await init();
  const id = newId('do');
  const finiteOrNull = (value: number | null): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  await run(
    `INSERT INTO decision_outcomes (id, user_id, model_name, verdict, mape, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      userId,
      input.modelName.slice(0, 200),
      input.verdict,
      finiteOrNull(input.mape),
      JSON.stringify(input.payload).slice(0, 20_000),
      now(),
    ]
  );
  return { id };
}

export async function listDecisionOutcomes(
  userId: string,
  limit = 30
): Promise<Array<{ id: string; modelName: string; verdict: string; mape: number | null; payload: unknown; createdAt: string }>> {
  await init();
  const stored = await rows<{
    id: string;
    model_name: string;
    verdict: string;
    mape: number | null;
    payload: string;
    created_at: string;
  }>(
    'SELECT id, model_name, verdict, mape, payload, created_at FROM decision_outcomes WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, Math.min(100, Math.max(1, limit))]
  );
  return stored.map((row) => ({
    id: row.id,
    modelName: row.model_name,
    verdict: row.verdict,
    mape: row.mape,
    payload: (() => {
      try {
        return JSON.parse(row.payload);
      } catch {
        return null;
      }
    })(),
    createdAt: row.created_at,
  }));
}

export async function putCachedDecision(userId: string, hash: string, payload: unknown): Promise<void> {
  try {
    const serialized = JSON.stringify(payload);
    // لا نضخّم قاعدة البيانات بنتائج ضخمة — التخزين المؤقت للقرارات العادية فقط.
    if (serialized.length > 200_000) return;
    await init();
    await run(
      `INSERT INTO decision_cache (user_id, hash, payload, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, hash) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at`,
      [userId, hash, serialized, now()]
    );
  } catch {
    /* الراحة تحسين لا شرط: فشل الكتابة لا يُفشل الحلّ */
  }
}
