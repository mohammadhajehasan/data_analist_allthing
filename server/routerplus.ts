/**
 * RouterPlus gateway — one API key for the major model families.
 *
 * RouterPlus (https://app.routerplus.com) is an OpenAI-compatible gateway, so the
 * app keeps the same `POST <base>/chat/completions` shape it already uses for
 * every other OpenAI-compatible provider:
 *
 *   base URL  https://api.routerplus.com/v1   (ROUTERPLUS_BASE_URL)
 *   key       ROUTERPLUS_API_KEY              (server only, never reaches the browser)
 *   models    ids copied from GET /v1/models; the gateway never substitutes one
 *
 * Credit: RouterPlus gives no free credit. Add at least ROUTERPLUS_MIN_TOPUP_USD
 * at ROUTERPLUS_BILLING_URL before the first test call — RouterPlus matches the
 * first 100 USD. This module never pays for the account: a 429
 * `insufficient_quota` stops the call and asks a human to add credit, and it is
 * never retried (a retry cannot help). Errors are classified by `error_type`,
 * never by the message text, and every failure logs the x-request-id.
 *
 * Docs: https://app.routerplus.com/docs/agent-integration
 */

export const ROUTERPLUS_BASE_URL = 'https://api.routerplus.com/v1';
export const ROUTERPLUS_BILLING_URL = 'https://app.routerplus.com/console/billing';
export const ROUTERPLUS_KEYS_URL = 'https://app.routerplus.com/console/keys';
export const ROUTERPLUS_MODELS_CATALOG_URL = 'https://app.routerplus.com/api/models.json';
/** Smallest top-up RouterPlus asks for before a test call. The app never pays it. */
export const ROUTERPLUS_MIN_TOPUP_USD = 25;
/** RouterPlus matches the first 100 USD of a new account. */
export const ROUTERPLUS_MATCH_USD = 100;
/** Fallback model id: it exists in the RouterPlus catalog. */
export const ROUTERPLUS_DEFAULT_MODEL = 'gpt-4o-mini';

const PLACEHOLDER_KEY = /demo|replace|your[_-]?api[_-]?key|placeholder|xxxx/i;

/** The server key. Empty when unset or still a placeholder. */
export function routerPlusApiKey(): string {
  return (process.env.ROUTERPLUS_API_KEY || '').trim();
}

export function isRouterPlusConfigured(): boolean {
  const key = routerPlusApiKey();
  return Boolean(key) && !PLACEHOLDER_KEY.test(key);
}

/**
 * Message a developer must read before the first test call. Printed by
 * scripts/routerplus-smoke.ts and logged once by the first chat call.
 */
export function routerPlusCreditNotice(): string {
  return (
    `RouterPlus has no free credit. Add at least $${ROUTERPLUS_MIN_TOPUP_USD} at ${ROUTERPLUS_BILLING_URL} ` +
    `before the first test call (RouterPlus matches the first $${ROUTERPLUS_MATCH_USD}). ` +
    'This app never pays for you.'
  );
}

export type RouterPlusErrorType =
  | 'insufficient_quota'
  | 'rate_limit'
  | 'auth'
  | 'email_not_verified'
  | 'model_unavailable'
  | 'invalid_request'
  | 'upstream_error'
  | 'gateway_error'
  | 'network_error'
  | 'unknown';

export class RouterPlusError extends Error {
  readonly errorType: RouterPlusErrorType;
  readonly status: number;
  readonly requestId: string | null;

  constructor(message: string, options: { errorType?: RouterPlusErrorType; status?: number; requestId?: string | null } = {}) {
    super(message);
    this.name = 'RouterPlusError';
    this.errorType = options.errorType || 'unknown';
    this.status = options.status || 0;
    this.requestId = options.requestId ?? null;
  }
}

/** 429 `insufficient_quota`: the account needs credit or a higher spend cap. */
export class RouterPlusQuotaError extends RouterPlusError {
  readonly topUpUrl = ROUTERPLUS_BILLING_URL;
  readonly minTopUpUsd = ROUTERPLUS_MIN_TOPUP_USD;
  readonly capResetAt: string | null;

  constructor(message: string, options: { status?: number; requestId?: string | null; capResetAt?: string | null } = {}) {
    super(message, { errorType: 'insufficient_quota', status: options.status ?? 429, requestId: options.requestId });
    this.name = 'RouterPlusQuotaError';
    this.capResetAt = options.capResetAt ?? null;
  }
}

function errorTypeFromStatus(status: number): RouterPlusErrorType {
  if (status === 429) return 'rate_limit';
  if (status === 401 || status === 402) return 'auth';
  if (status === 404) return 'model_unavailable';
  if (status === 400 || status === 422) return 'invalid_request';
  if (status === 503) return 'gateway_error';
  if (status >= 500) return 'upstream_error';
  return 'unknown';
}

export interface RouterPlusChatParams {
  model: string;
  prompt: string;
  systemInstruction?: string;
  jsonMode?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
  /** Caller key (BYOK). When empty the server key ROUTERPLUS_API_KEY is used. */
  apiKey?: string;
  /** One id per conversation, so providers can keep the prompt cache warm. */
  sessionId?: string;
}

export interface RouterPlusChatResult {
  text: string;
  modelUsed: string;
  durationMs: number;
  requestId: string | null;
  costUsd: number | null;
  servedBy: string | null;
}

let creditNoticeLogged = false;

/**
 * One non-streamed chat completion through RouterPlus.
 * Throws RouterPlusQuotaError on `insufficient_quota` — the caller must show it
 * to a human and must not retry.
 */
export async function routerPlusChat(params: RouterPlusChatParams): Promise<RouterPlusChatResult> {
  const callerKey = (params.apiKey || '').trim();
  const apiKey = callerKey && !PLACEHOLDER_KEY.test(callerKey) ? callerKey : routerPlusApiKey();
  if (!apiKey || PLACEHOLDER_KEY.test(apiKey)) {
    throw new RouterPlusError(
      `ROUTERPLUS_API_KEY is not set. Add your RouterPlus key from ${ROUTERPLUS_KEYS_URL} to the server environment, then restart the server.`,
      { errorType: 'auth' },
    );
  }

  if (!creditNoticeLogged) {
    creditNoticeLogged = true;
    console.info(`[RouterPlus] ${routerPlusCreditNotice()}`);
  }

  const model = (params.model || '').trim() || ROUTERPLUS_DEFAULT_MODEL;
  const started = Date.now();
  const timeoutMs = params.timeoutMs && params.timeoutMs > 0 ? params.timeoutMs : 90_000;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    // App attribution for the RouterPlus usage log; it carries no content.
    'HTTP-Referer': (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/+$/, ''),
    'X-Title': 'AI Data Analytics Platform',
  };
  if (params.sessionId) headers['x-session-id'] = params.sessionId;

  let res: Response;
  try {
    res = await fetch(`${ROUTERPLUS_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        messages: [
          ...(params.systemInstruction ? [{ role: 'system', content: params.systemInstruction }] : []),
          { role: 'user', content: params.prompt },
        ],
        temperature: 0.1,
        // Every RouterPlus request must carry max_tokens.
        max_tokens: params.maxTokens && params.maxTokens > 0 ? params.maxTokens : 4096,
        ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
  } catch (err: any) {
    const aborted = err?.name === 'AbortError' || err?.name === 'TimeoutError' || /abort|timeout/i.test(err?.message || '');
    throw new RouterPlusError(
      aborted
        ? `RouterPlus did not answer within ${Math.round(timeoutMs / 1000)}s.`
        : `RouterPlus connection failed: ${err?.message || err}`,
      { errorType: 'network_error' },
    );
  }

  const requestId = res.headers.get('x-request-id');
  const servedBy = res.headers.get('x-tm-provider');

  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let parsed: any = null;
    try { parsed = raw ? JSON.parse(raw) : null; } catch { /* not JSON */ }
    const error = parsed?.error || {};
    const errorType: RouterPlusErrorType =
      (error?.metadata?.error_type as RouterPlusErrorType)
      || (res.headers.get('x-tm-error-code') as RouterPlusErrorType)
      || errorTypeFromStatus(res.status);
    const detail = String(error?.message || raw || res.statusText || '').slice(0, 400);
    // The key is never part of a log line or an error message.
    console.warn(`[RouterPlus] ${errorType} (HTTP ${res.status}, request ${requestId || 'unknown'}): ${detail}`);

    if (errorType === 'insufficient_quota') {
      throw new RouterPlusQuotaError(
        `RouterPlus received no credit for this request (insufficient_quota). ${routerPlusCreditNotice()}` +
          (detail ? ` Gateway said: ${detail}` : ''),
        { status: res.status, requestId, capResetAt: res.headers.get('x-tm-cap-reset') },
      );
    }
    throw new RouterPlusError(
      `RouterPlus returned HTTP ${res.status} (${errorType})${detail ? `: ${detail}` : ''}` +
        (requestId ? ` [request ${requestId}]` : ''),
      { errorType, status: res.status, requestId },
    );
  }

  const data: any = await res.json().catch(() => null);
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) {
    throw new RouterPlusError('RouterPlus returned an empty completion.', {
      errorType: 'upstream_error',
      status: res.status,
      requestId,
    });
  }

  const cost = Number(data?.usage?.cost);
  console.info(
    `[RouterPlus] ${model} answered in ${Date.now() - started}ms` +
      `${servedBy ? ` via ${servedBy}` : ''}${Number.isFinite(cost) ? `, cost $${cost.toFixed(6)}` : ''}` +
      ` (request ${requestId || 'unknown'})`,
  );

  return {
    text,
    modelUsed: `routerplus:${model}`,
    durationMs: Date.now() - started,
    requestId: requestId ?? null,
    costUsd: Number.isFinite(cost) ? cost : null,
    servedBy: servedBy ?? null,
  };
}

export interface RouterPlusModel {
  id: string;
  name: string;
  contextWindow?: number;
}

/** The live catalog. Model ids must come from here — never invent or alias one. */
export async function routerPlusListModels(apiKey?: string): Promise<RouterPlusModel[]> {
  const key = (apiKey || '').trim() || routerPlusApiKey();
  if (!key) throw new RouterPlusError('ROUTERPLUS_API_KEY is not set.', { errorType: 'auth' });

  const res = await fetch(`${ROUTERPLUS_BASE_URL}/models`, {
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new RouterPlusError(`RouterPlus model list returned HTTP ${res.status}`, {
      errorType: errorTypeFromStatus(res.status),
      status: res.status,
      requestId: res.headers.get('x-request-id'),
    });
  }
  const data: any = await res.json().catch(() => null);
  const list: any[] = Array.isArray(data?.data) ? data.data : [];
  return list
    .filter((m: any) => m?.id)
    .map((m: any) => ({
      id: String(m.id),
      name: String(m.name || m.id),
      contextWindow: Number(m.context_window) || Number(m.max_output_tokens) || undefined,
    }));
}
