/**
 * تشخيص مزوّدي الذكاء الاصطناعي — فحص واحد صريح بدل تخمين.
 *
 * كل مزوّد له مسار مختلف؛ هذه الوحدة تعرف مسار «قائمة النماذج» لكل واحد،
 * لأنها أرخص نداء يثبت أن المفتاح صالح وأن الشبكة تصل. لا تُرسل مطالبة
 * (prompt) ولا تُستهلك حصة أو رصيد.
 *
 * المبادئ:
 *  - المفتاح يبقى في الخادم ولا يُعاد أبدًا في الرد.
 *  - كل نتيجة تحمل status وrequestId وlatencyMs وسببًا مقروءًا.
 *  - لا إعادة محاولة: التشخيص يجب أن يقول الحقيقة مرة واحدة.
 */
import { isRouterPlusConfigured, routerPlusListModels } from './routerplus';

export type DiagnosticProviderId =
  | 'gemini'
  | 'openrouter'
  | 'deepseek'
  | 'qwen'
  | 'custom_openai'
  | 'freellmapi'
  | 'routerplus'
  | 'ollama';

export interface ProviderDiagnostic {
  provider: DiagnosticProviderId;
  ok: boolean;
  /** HTTP status أو رمز محلي (0 = لم يصل الطلب). */
  status: number;
  /** معرّف الطلب عند المزوّد — يسرّع أي تذكرة دعم. */
  requestId: string | null;
  latencyMs: number;
  /** عدد النماذج المرئية للمفتاح، عند نجاح الفحص. */
  modelCount?: number;
  /** سبب الفشل بلغة مفهومة. */
  detail: string;
  /** هل المفتاح المستخدم من الخادم أم من المستخدم (BYOK)؟ */
  keySource: 'server' | 'user' | 'none';
  checkedAt: string;
}

const DEFAULT_ENDPOINTS: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  deepseek: 'https://api.deepseek.com/v1',
  qwen: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  freellmapi: 'https://api.freellmapi.com/v1',
};

const PLACEHOLDER = /demo|replace|your[_-]?api[_-]?key|placeholder|xxxx/i;

function realKey(value: string | undefined | null): string {
  const key = String(value || '').trim();
  return key && !PLACEHOLDER.test(key) ? key : '';
}

function serverKeyFor(provider: DiagnosticProviderId): string {
  switch (provider) {
    case 'gemini': return realKey(process.env.GEMINI_API_KEY);
    case 'openrouter': return realKey(process.env.OPENROUTER_API_KEY);
    case 'deepseek': return realKey(process.env.DEEPSEEK_API_KEY);
    case 'qwen': return realKey(process.env.QWEN_API_KEY);
    case 'custom_openai': return realKey(process.env.CUSTOM_OPENAI_API_KEY);
    case 'freellmapi': return realKey(process.env.FREELLMAPI_API_KEY);
    case 'routerplus': return realKey(process.env.ROUTERPLUS_API_KEY);
    default: return '';
  }
}

/** قراءة معرّف الطلب من الترويسات المعتادة عند المزوّدين. */
function requestIdOf(res: Response): string | null {
  return (
    res.headers.get('x-request-id') ||
    res.headers.get('request-id') ||
    res.headers.get('x-openrouter-request-id') ||
    null
  );
}

/** رسالة الفشل بلغة مفهومة، مشتقة من الحالة لا من نص حر. */
function failureDetail(status: number, bodyText: string): string {
  const body = bodyText.slice(0, 300).replace(/\s+/g, ' ').trim();
  if (status === 0) return `Network error: ${body || 'host unreachable'}`;
  if (status === 401 || status === 403) return `Key refused (HTTP ${status}). ${body}`;
  if (status === 402) return `Payment required (HTTP 402): the account needs credit. ${body}`;
  if (status === 404) return `Endpoint or model not found (HTTP 404). ${body}`;
  if (status === 429) return `Rate limited or quota exhausted (HTTP 429). ${body}`;
  if (status >= 500) return `Provider is failing upstream (HTTP ${status}). ${body}`;
  return `HTTP ${status}. ${body}`;
}

async function probeJson(url: string, headers: Record<string, string>): Promise<{
  ok: boolean;
  status: number;
  requestId: string | null;
  latencyMs: number;
  detail: string;
  modelCount?: number;
}> {
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(url, { headers, signal: controller.signal });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const requestId = requestIdOf(res);
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, requestId, latencyMs, detail: failureDetail(res.status, text) };
    }
    let modelCount: number | undefined;
    try {
      const parsed = JSON.parse(text);
      const list = parsed?.data ?? parsed?.models ?? parsed;
      if (Array.isArray(list)) modelCount = list.length;
    } catch {
      /* رد غير JSON ما زال نجاحًا في الوصول */
    }
    return {
      ok: true,
      status: res.status,
      requestId,
      latencyMs,
      detail: modelCount === undefined
        ? 'Endpoint answered.'
        : `${modelCount} model(s) visible to this key.`,
      modelCount,
    };
  } catch (error: any) {
    return {
      ok: false,
      status: 0,
      requestId: null,
      latencyMs: Date.now() - started,
      detail: error?.name === 'AbortError' ? 'Timed out after 15s.' : `Network error: ${error?.message || error}`,
    };
  }
}

export interface DiagnoseArgs {
  provider: DiagnosticProviderId;
  /** مفتاح المستخدم (BYOK). يُفضَّل على مفتاح الخادم. */
  apiKey?: string;
  endpointUrl?: string;
}

export async function diagnoseProvider(args: DiagnoseArgs): Promise<ProviderDiagnostic> {
  const provider = args.provider;
  const userKey = realKey(args.apiKey);
  const serverKey = serverKeyFor(provider);
  const key = userKey || serverKey;
  const keySource: ProviderDiagnostic['keySource'] = userKey ? 'user' : serverKey ? 'server' : 'none';
  const checkedAt = new Date().toISOString();
  const base = (args.endpointUrl || DEFAULT_ENDPOINTS[provider] || '').replace(/\/$/, '');

  const finish = (
    result: Pick<ProviderDiagnostic, 'ok' | 'status' | 'requestId' | 'latencyMs' | 'detail' | 'modelCount'>,
  ): ProviderDiagnostic => ({ provider, keySource, checkedAt, ...result });

  if (provider === 'ollama') {
    const url = `${(args.endpointUrl || 'http://127.0.0.1:11434').replace(/\/$/, '')}/api/tags`;
    const result = await probeJson(url, {});
    return finish({ ...result, detail: result.ok ? `Ollama answered. ${result.detail}` : result.detail });
  }

  if (!key) {
    return finish({
      ok: false,
      status: 0,
      requestId: null,
      latencyMs: 0,
      detail: 'No key: add one in this page, or set the server environment variable.',
    });
  }

  if (provider === 'routerplus') {
    const started = Date.now();
    try {
      const models = await routerPlusListModels(key);
      return finish({
        ok: true,
        status: 200,
        requestId: null,
        latencyMs: Date.now() - started,
        detail: `${models.length} model(s) visible to this key.`,
        modelCount: models.length,
      });
    } catch (error: any) {
      const status = Number(error?.status || 0);
      return finish({
        ok: false,
        status,
        requestId: error?.requestId ?? null,
        latencyMs: Date.now() - started,
        detail: `${error?.errorType || 'error'}: ${error?.message || error}`,
      });
    }
  }

  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
    const result = await probeJson(url, {});
    return finish(result);
  }

  if (provider === 'custom_openai' && !base) {
    return finish({
      ok: false,
      status: 0,
      requestId: null,
      latencyMs: 0,
      detail: 'Custom OpenAI needs an endpoint URL.',
    });
  }

  if (!base) {
    return finish({ ok: false, status: 0, requestId: null, latencyMs: 0, detail: 'No endpoint configured.' });
  }

  const result = await probeJson(`${base}/models`, { Authorization: `Bearer ${key}` });
  return finish(result);
}

/** الخريطة التي تُعرض في الواجهة: مزوّد «مضبوط» لا يعني أنه يعمل. */
export function configuredProviders(): Array<{ provider: DiagnosticProviderId; configured: boolean }> {
  const entries: Array<[DiagnosticProviderId, boolean]> = [
    ['gemini', Boolean(serverKeyFor('gemini'))],
    ['openrouter', Boolean(serverKeyFor('openrouter'))],
    ['deepseek', Boolean(serverKeyFor('deepseek'))],
    ['qwen', Boolean(serverKeyFor('qwen'))],
    ['custom_openai', Boolean(serverKeyFor('custom_openai'))],
    ['freellmapi', Boolean(serverKeyFor('freellmapi'))],
    ['routerplus', isRouterPlusConfigured()],
    ['ollama', true],
  ];
  return entries.map(([provider, configured]) => ({ provider, configured }));
}
