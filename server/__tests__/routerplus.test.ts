import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ROUTERPLUS_BASE_URL,
  ROUTERPLUS_BILLING_URL,
  RouterPlusError,
  RouterPlusQuotaError,
  routerPlusChat,
} from '../routerplus';

const KEY = 'unit-test-key-not-real-abc123';

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
}

describe('routerplus - client for the RouterPlus gateway', () => {
  beforeEach(() => {
    process.env.ROUTERPLUS_API_KEY = KEY;
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.ROUTERPLUS_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('points the client at the RouterPlus API, reads the env key and sends max_tokens', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          model: 'gpt-4o-mini',
          choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 1, cost: 0.000012 },
        },
        { headers: { 'x-request-id': 'req_unit_1', 'x-tm-provider': 'openai' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await routerPlusChat({ model: 'gpt-4o-mini', prompt: 'Reply with OK', maxTokens: 16 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${ROUTERPLUS_BASE_URL}/chat/completions`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('gpt-4o-mini');
    expect(body.max_tokens).toBe(16);

    expect(result.text).toBe('OK');
    expect(result.modelUsed).toBe('routerplus:gpt-4o-mini');
    expect(result.costUsd).toBeCloseTo(0.000012);
    expect(result.requestId).toBe('req_unit_1');
  });

  it('stops on 429 insufficient_quota and asks for credit instead of retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { error: { message: 'insufficient quota', type: 'insufficient_quota', metadata: { error_type: 'insufficient_quota' } } },
        { status: 429, headers: { 'x-request-id': 'req_unit_quota' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const error = await routerPlusChat({ model: 'gpt-4o-mini', prompt: 'hello' }).catch((e) => e);

    expect(error).toBeInstanceOf(RouterPlusQuotaError);
    expect(error.errorType).toBe('insufficient_quota');
    expect(error.message).toContain(ROUTERPLUS_BILLING_URL);
    expect(error.message).toContain('$25');
    expect(error.message).not.toContain(KEY);
    // One request only: a retry cannot add credit.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('classifies other failures by error_type, not by the message text', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { error: { message: 'unknown model id', type: 'invalid_request_error', metadata: { error_type: 'model_unavailable' } } },
        { status: 404, headers: { 'x-request-id': 'req_unit_404' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const error = await routerPlusChat({ model: 'never-a-model', prompt: 'hello' }).catch((e) => e);

    expect(error).toBeInstanceOf(RouterPlusError);
    expect(error).not.toBeInstanceOf(RouterPlusQuotaError);
    expect(error.errorType).toBe('model_unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses to call without a key and names the env variable', async () => {
    delete process.env.ROUTERPLUS_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const error = await routerPlusChat({ model: 'gpt-4o-mini', prompt: 'hello' }).catch((e) => e);

    expect(error).toBeInstanceOf(RouterPlusError);
    expect(error.message).toContain('ROUTERPLUS_API_KEY');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
