import { describe, it, expect, beforeAll } from 'vitest';
import { createTestClient, useTursoClient, one, run } from '../turso';
import {
  setUserAiKey,
  getUserAiKey,
  listUserAiKeyFlags,
  deleteUserAiKey,
  maskApiKey,
} from '../aiProviderSecrets';

const USER_A = 'usr-test-a';
const USER_B = 'usr-test-b';
const PLAIN = 'sk-or-v1-0123456789abcdef-TEST';

beforeAll(() => {
  process.env.AI_SECRETS_KEY = 'unit-test-key-not-for-production';
  useTursoClient(createTestClient());
});

describe('aiProviderSecrets — تخزين مشفّر مربوط بالحساب', () => {
  it('يحفظ المفتاح ويستعيده للخادم فقط مع تلميح مقنّع', async () => {
    const hint = await setUserAiKey(USER_A, 'openrouter', PLAIN);
    expect(hint).toBe(maskApiKey(PLAIN));
    expect(hint).toBe('••••TEST');
    expect(hint).not.toContain('0123456789abcdef');

    expect(await getUserAiKey(USER_A, 'openrouter')).toBe(PLAIN);

    const flags = await listUserAiKeyFlags(USER_A);
    expect(flags.openrouter?.hint).toBe('••••TEST');
    // الأعلام لا تحمل المفتاح نفسه
    expect(JSON.stringify(flags)).not.toContain(PLAIN);
  });

  it('لا يسرّب المفتاح في القاعدة: الصف مشفّر بـAES-GCM', async () => {
    const row = await one<{ secret: string }>(
      'SELECT secret FROM user_ai_provider_keys WHERE user_id = ? AND provider = ?',
      [USER_A, 'openrouter']
    );
    expect(row?.secret).toBeTruthy();
    expect(row!.secret.startsWith('v1:')).toBe(true);
    expect(row!.secret).not.toContain(PLAIN);
    expect(row!.secret).not.toContain('0123456789abcdef');
  });

  it('يعزل المفاتيح بين الحسابات', async () => {
    expect(await getUserAiKey(USER_B, 'openrouter')).toBe('');
    const flags = await listUserAiKeyFlags(USER_B);
    expect(Object.keys(flags)).toHaveLength(0);
  });

  it('يربط النص المشفّر بحسابه: نقل صف بين حسابين لا يفكّ التشفير', async () => {
    const row = await one<{ secret: string }>(
      'SELECT secret FROM user_ai_provider_keys WHERE user_id = ? AND provider = ?',
      [USER_A, 'openrouter']
    );
    await run(
      'INSERT INTO user_ai_provider_keys (user_id, provider, secret, key_hint, updated_at) VALUES (?,?,?,?,?)',
      [USER_B, 'openrouter', row!.secret, '••••TEST', new Date().toISOString()]
    );
    // نفس النص المشفّر عند حساب آخر (AAD مختلف) → لا يُستعاد المفتاح
    expect(await getUserAiKey(USER_B, 'openrouter')).toBe('');
  });

  it('يحذف المفتاح بمفتاح فارغ ويحدّث الأعلام', async () => {
    await deleteUserAiKey(USER_A, 'openrouter');
    expect(await getUserAiKey(USER_A, 'openrouter')).toBe('');
    expect((await listUserAiKeyFlags(USER_A)).openrouter).toBeUndefined();
  });

  it('يرفض المفاتيح القصيرة جدًا والمزوّدين غير المعروفين', async () => {
    await expect(setUserAiKey(USER_A, 'gemini', 'short')).rejects.toThrow();
    await expect(setUserAiKey(USER_A, 'not-a-provider', 'long-enough-key')).rejects.toThrow();
  });
});
