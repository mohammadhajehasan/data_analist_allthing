/**
 * مفاتيح مزوّدي الذكاء الاصطناعي (BYOK) — تخزين خادمي مشفّر ومربوط بالحساب.
 *
 * لماذا؟ كانت المفاتيح تُحفظ في `localStorage` للمتصفح، فأي XSS (أو إضافة/سكربت
 * طرف ثالث) يستطيع قراءتها. الآن:
 *  - المفتاح لا يُرسل إلى المتصفح أبدًا بعد حفظه: الواجهة تعرف فقط «يوجد مفتاح»
 *    (hasKey) + تلميحًا مقنّعًا (آخر 4 أحرف).
 *  - التخزين في Turso مشفّر بـAES-256-GCM، ومفتاح التشفير الرئيسي في بيئة الخادم
 *    (`AI_SECRETS_KEY`) — لا يُخزَّن في قاعدة البيانات نفسها.
 *  - الـAAD يربط النص المشفّر بـ`userId:provider` فلا يمكن نقل صف مفتاح من حساب
 *    لآخر أو استبدال مزوّد بمزوّد.
 *
 * مصدر مفتاح التشفير بالترتيب:
 *   1. AI_SECRETS_KEY (المفضّل، ويُشتقّ منه بـscrypt).
 *   2. TURSO_AUTH_TOKEN — سرّ خادم موجود مسبقًا وغير مخزَّن في القاعدة.
 *   3. ملف محلي بصلاحيات 0600 داخل data/ (تشغيل محلي فقط — data/ مستثنى من Git).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { turso, one, rows, run, ensureSchema } from './turso';

/** المزوّدون الذين يقبلون مفتاحًا — مطابق لقائمة الواجهة. */
export const AI_KEY_PROVIDERS = [
  'gemini',
  'ollama',
  'qwen',
  'deepseek',
  'openrouter',
  'custom_openai',
  'freellmapi',
] as const;

export type AiKeyProviderId = (typeof AI_KEY_PROVIDERS)[number];

export function isAiKeyProvider(value: unknown): value is AiKeyProviderId {
  return typeof value === 'string' && (AI_KEY_PROVIDERS as readonly string[]).includes(value);
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS user_ai_provider_keys (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  secret TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, provider)
)`,
];

let schemaReady: Promise<void> | null = null;
let lastInitClient: unknown = null;

function init(): Promise<void> {
  const client = turso();
  if (lastInitClient !== null && lastInitClient !== client) schemaReady = null;
  lastInitClient = client;
  schemaReady ??= ensureSchema(turso(), SCHEMA).catch(err => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

// ---------------------------------------------------------------------------
// التشفير
// ---------------------------------------------------------------------------

const CIPHER = 'aes-256-gcm';
const KEY_LABEL = 'carbon-ai-provider-keys';
let cachedMaster: Buffer | null = null;

function masterKey(): Buffer {
  if (cachedMaster) return cachedMaster;

  const fromEnv = (process.env.AI_SECRETS_KEY || '').trim();
  if (fromEnv) {
    cachedMaster = crypto.scryptSync(fromEnv, KEY_LABEL, 32);
    return cachedMaster;
  }

  const tursoToken = (process.env.TURSO_AUTH_TOKEN || '').trim();
  if (tursoToken) {
    console.warn(
      '[ai-keys] AI_SECRETS_KEY غير مضبوط — يُشتقّ مفتاح التشفير من TURSO_AUTH_TOKEN. ' +
        'اضبط AI_SECRETS_KEY في بيئة الخادم لاستقلال كامل لمفتاح التشفير.'
    );
    cachedMaster = crypto.scryptSync(tursoToken, KEY_LABEL, 32);
    return cachedMaster;
  }

  const file = path.join(process.cwd(), 'data', '.ai-secrets-key');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    const raw = fs.readFileSync(file, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length !== 32) throw new Error('مفتاح محلي غير صالح الطول');
    cachedMaster = buf;
    return cachedMaster;
  } catch (error: any) {
    throw new Error(
      `تعذّر تهيئة مفتاح تشفير مفاتيح الذكاء الاصطناعي: ${error?.message || error}. اضبط AI_SECRETS_KEY في بيئة الخادم.`
    );
  }
}

/** تلميح غير سرّي يُعرض في الواجهة: نوع المفتاح + آخر 4 أحرف. */
export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return '';
  return clean.length <= 4 ? '••••' : `••••${clean.slice(-4)}`;
}

function aadFor(userId: string, provider: string): Buffer {
  return Buffer.from(`${userId}:${provider}`, 'utf8');
}

function encryptKey(plain: string, userId: string, provider: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(CIPHER, masterKey(), iv);
  cipher.setAAD(aadFor(userId, provider));
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptKey(secret: string, userId: string, provider: string): string {
  const parts = String(secret || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('صيغة مفتاح مشفّر غير معروفة');
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(CIPHER, masterKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAAD(aadFor(userId, provider));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

// ---------------------------------------------------------------------------
// الوصول للبيانات — كلها مقيّدة بـuserId (الحساب المُصادق فقط)
// ---------------------------------------------------------------------------

export interface StoredAiKeyFlags {
  [provider: string]: { hint: string; updatedAt: string };
}

export async function listUserAiKeyFlags(userId: string): Promise<StoredAiKeyFlags> {
  if (!userId) return {};
  await init();
  const list = await rows<{ provider: string; key_hint: string; updated_at: string }>(
    'SELECT provider, key_hint, updated_at FROM user_ai_provider_keys WHERE user_id = ?',
    [userId]
  );
  const out: StoredAiKeyFlags = {};
  for (const row of list) {
    if (row?.provider) out[row.provider] = { hint: row.key_hint || '••••', updatedAt: row.updated_at || '' };
  }
  return out;
}

/** المفتاح الفعلي (نص صريح) — للخادم فقط، لا يُعاد لأي عميل. */
export async function getUserAiKey(userId: string, provider: string): Promise<string> {
  if (!userId || !isAiKeyProvider(provider)) return '';
  await init();
  const row = await one<{ secret: string }>(
    'SELECT secret FROM user_ai_provider_keys WHERE user_id = ? AND provider = ?',
    [userId, provider]
  );
  if (!row?.secret) return '';
  try {
    return decryptKey(row.secret, userId, provider);
  } catch (error: any) {
    console.warn(`[ai-keys] تعذّر فك تشفير مفتاح ${provider} للمستخدم ${userId}: ${error?.message || error}`);
    return '';
  }
}

/** حفظ/تحديث مفتاح. المفتاح الفارغ يعني الحذف. يعيد التلميح أو null عند الحذف. */
export async function setUserAiKey(userId: string, provider: string, plainKey: string): Promise<string | null> {
  if (!userId) throw new Error('حساب غير محدد');
  if (!isAiKeyProvider(provider)) throw new Error('مزوّد غير معروف');
  const clean = String(plainKey || '').trim();
  await init();
  if (!clean) {
    await run('DELETE FROM user_ai_provider_keys WHERE user_id = ? AND provider = ?', [userId, provider]);
    return null;
  }
  if (clean.length < 8) throw new Error('المفتاح قصير جدًا');
  if (clean.length > 4096) throw new Error('المفتاح أطول من الحد المسموح');

  const hint = maskApiKey(clean);
  await run(
    `INSERT INTO user_ai_provider_keys (user_id, provider, secret, key_hint, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, provider) DO UPDATE SET
       secret = excluded.secret,
       key_hint = excluded.key_hint,
       updated_at = excluded.updated_at`,
    [userId, provider, encryptKey(clean, userId, provider), hint, new Date().toISOString()]
  );
  return hint;
}

export async function deleteUserAiKey(userId: string, provider: string): Promise<void> {
  await setUserAiKey(userId, provider, '');
}
