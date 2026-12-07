/**
 * OllamaProxy Service
 *
 * Provides a specialized fetch wrapper that relays requests to configured Ollama instances.
 * Routes requests through the server-side proxy route (/api/proxy/ollama or /api/ai/ollama)
 * to bypass browser-level CORS restrictions and resolve 400 Bad Request errors.
 */

export interface OllamaProxyRequestOptions {
  endpointUrl?: string;
  path?: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  payload?: any;
}

export interface OllamaTagsResponse {
  success: boolean;
  status: number;
  models: Array<{
    name: string;
    model?: string;
    modified_at?: string;
    size?: number;
    digest?: string;
    details?: any;
  }>;
  error?: string;
  message?: string;
  details?: string;
  isLocalhostNotice?: boolean;
}

/**
 * Custom fetch wrapper to relay requests to the local or remote Ollama instance.
 */
export async function ollamaFetchWrapper(
  inputUrl: string,
  options: RequestInit = {},
  fallbackBaseUrl: string = 'http://localhost:11434'
): Promise<Response> {
  let targetEndpoint = fallbackBaseUrl.replace(/\/+$/, '');
  let targetPath = '/api/tags';

  try {
    if (inputUrl.startsWith('http://') || inputUrl.startsWith('https://')) {
      const parsed = new URL(inputUrl);
      targetEndpoint = `${parsed.protocol}//${parsed.host}`;
      targetPath = parsed.pathname + parsed.search;
      if (!targetPath || targetPath === '/') targetPath = '/api/tags';
    } else if (inputUrl.startsWith('/')) {
      targetPath = inputUrl;
    } else {
      targetPath = `/${inputUrl}`;
    }
  } catch (e) {
    // fallback defaults
  }

  // كل الاستدعاءات تمرّ عبر بروكسي الخادم فقط: المحاولة المباشرة من المتصفح إلى
  // http://localhost:11434 تُطلق ERR_CONNECTION_REFUSED في وحدة التحكم على النسخة
  // المستضافة (المتصفح ليس مكان تشغيل Ollama)، بينما البروكسي يفحص المصدر من الخادم.
  // Route every call through the backend proxy; the browser never talks to localhost directly.
  let sessionToken: string | null = null;
  try { sessionToken = localStorage.getItem('carbon_auth_token'); } catch { /* بيئة بلا localStorage */ }
  return fetch('/api/proxy/ollama', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      ...(options.headers || {}),
    },
    body: JSON.stringify({
      endpointUrl: targetEndpoint,
      path: targetPath,
      method: options.method || 'GET',
      payload: options.body
        ? typeof options.body === 'string'
          ? JSON.parse(options.body)
          : options.body
        : undefined,
    }),
  });
}

/**
 * Specifically queries the Ollama /api/tags endpoint via the proxy wrapper to check model engine readiness.
 */
export async function fetchOllamaTags(endpointUrl: string = 'http://localhost:11434'): Promise<OllamaTagsResponse> {
  const cleanEndpoint = (endpointUrl || 'http://localhost:11434').replace(/\/+$/, '');

  try {
    const res = await ollamaFetchWrapper(`${cleanEndpoint}/api/tags`, { method: 'GET' }, cleanEndpoint);
    const data = await res.json();

    if (data.success && data.data) {
      const rawModels = data.data.models || [];
      return {
        success: true,
        status: data.status || 200,
        models: rawModels,
      };
    } else if (data.success === false) {
      return {
        success: false,
        status: data.status || 500,
        models: [],
        error: data.error || data.message || 'Failed to fetch tags',
        message: data.message,
        details: data.details,
        isLocalhostNotice: data.isLocalhostNotice,
      };
    } else {
      return {
        success: true,
        status: 200,
        models: data.models || [],
      };
    }
  } catch (err: any) {
    return {
      success: false,
      status: 0,
      models: [],
      error: err?.message || 'Network exception connecting to Ollama proxy',
      message: err?.message || 'Network exception',
      details: `Exception when querying ${cleanEndpoint}/api/tags via proxy`,
    };
  }
}
