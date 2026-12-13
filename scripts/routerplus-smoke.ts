/**
 * Focused check for the RouterPlus wiring (server/routerplus.ts).
 *
 * RouterPlus gives no free credit, so this script refuses to spend anything
 * until you say the account is funded:
 *
 *   npm run routerplus:smoke -- --confirm-credit
 *
 * It never pays for you. It needs ROUTERPLUS_API_KEY in the server environment
 * (shell or .env) and at least $25 on the account:
 * https://app.routerplus.com/console/billing
 */
import { readFileSync } from 'node:fs';
import {
  ROUTERPLUS_BILLING_URL,
  ROUTERPLUS_KEYS_URL,
  ROUTERPLUS_DEFAULT_MODEL,
  ROUTERPLUS_MIN_TOPUP_USD,
  RouterPlusError,
  RouterPlusQuotaError,
  isRouterPlusConfigured,
  routerPlusChat,
  routerPlusCreditNotice,
  routerPlusListModels,
} from '../server/routerplus';

const MODEL = process.env.ROUTERPLUS_MODEL || ROUTERPLUS_DEFAULT_MODEL;

function loadDotEnv(): void {
  // The server loads .env itself; this script reads the same file so a local
  // setup needs no extra export. The value is never printed.
  if (process.env.ROUTERPLUS_API_KEY) return;
  try {
    const raw = readFileSync('.env', 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const match = /^\s*ROUTERPLUS_API_KEY\s*=\s*(.*)$/.exec(line);
      if (match) {
        const value = match[1].trim().replace(/^["']|["']$/g, '');
        if (value) process.env.ROUTERPLUS_API_KEY = value;
        return;
      }
    }
  } catch {
    /* no .env - the shell environment must carry the key */
  }
}

async function main() {
  const confirmed = process.argv.includes('--confirm-credit') || process.env.ROUTERPLUS_CREDIT_CONFIRMED === '1';

  console.log(routerPlusCreditNotice());
  if (!confirmed) {
    console.log('');
    console.log('No request was sent. Put the credit on the account, then run again with:');
    console.log('  npm run routerplus:smoke -- --confirm-credit');
    return;
  }

  loadDotEnv();
  if (!isRouterPlusConfigured()) {
    console.error('');
    console.error('ROUTERPLUS_API_KEY is not set (or is a placeholder). Add it to the server environment.');
    process.exit(1);
  }

  // 1. Model catalog — proves the key authenticates against the gateway.
  const catalog = await routerPlusListModels();
  console.log(`catalog: ${catalog.length} model(s) visible to this key`);

  if (!catalog.some((m) => m.id === MODEL)) {
    console.warn(`warning: ${MODEL} is not in the catalog. Set ROUTERPLUS_MODEL to one of the ids above.`);
  }

  // 2. One small chat call, with max_tokens, as the app sends it.
  const reply = await routerPlusChat({
    model: MODEL,
    prompt: 'Reply with the single word: OK',
    maxTokens: 16,
    timeoutMs: 60_000,
  });

  console.log(`answer: ${JSON.stringify(reply.text.slice(0, 120))}`);
  console.log(
    `route: ${reply.servedBy || 'not reported'} | cost: ${reply.costUsd === null ? 'not reported' : `$${reply.costUsd}`} | ` +
      `request: ${reply.requestId || 'not reported'} | ${reply.durationMs}ms`,
  );
  console.log('');
  console.log('RouterPlus answered. The integration works.');
}

// The exit code is set, not forced, so pending sockets close cleanly on Windows.
main().catch((err) => {
  if (err instanceof RouterPlusQuotaError) {
    console.error('');
    console.error(`RouterPlus needs credit: ${err.message}`);
    console.error(`Add at least $${ROUTERPLUS_MIN_TOPUP_USD} at ${ROUTERPLUS_BILLING_URL}. This script did not retry.`);
    process.exitCode = 2;
    return;
  }
  if (err instanceof RouterPlusError) {
    console.error(`RouterPlus failed (${err.errorType}): ${err.message}`);
    if (err.errorType === 'auth') {
      console.error(`The key was refused. Create a console key at ${ROUTERPLUS_KEYS_URL} and put it in ROUTERPLUS_API_KEY.`);
    }
    process.exitCode = 1;
    return;
  }
  console.error(`routerplus smoke test error: ${err?.stack || err}`);
  process.exitCode = 1;
});
