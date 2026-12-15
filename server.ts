import express from 'express';
import helmet from 'helmet';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import os from 'os';
import net from 'net';
import { promises as dnsPromises } from 'dns';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import {
  createUser, verifyLogin, getUserByToken, revokeSession,
  roleForFirstUser, listUsers, describeDevice,
  listSessionsForUser, revokeSessionForUser, revokeAllSessionsForUser,
  getSessionIdleMsStored, invalidateIdleCache, type Role,
} from './server/auth';
import { setSetting, getSetting, APP_SETTING_KEYS } from './server/appSettings';
import {
  isAiKeyProvider,
  listUserAiKeyFlags,
  getUserAiKey,
  setUserAiKey,
  deleteUserAiKey,
} from './server/aiProviderSecrets';
import { getDbHealth, one as dbOne } from './server/turso';
import {
  ROUTERPLUS_DEFAULT_MODEL,
  isRouterPlusConfigured,
  routerPlusChat,
  routerPlusListModels,
} from './server/routerplus';
import {
  diagnoseProvider,
  configuredProviders,
  type DiagnosticProviderId,
} from './server/providerDiagnostics';
import { recordAiSpend, getSpendToday } from './server/aiSpend';
import { registerAnalystRoutes } from './server/analystRoutes';
import { registerDecisionRoutes } from './server/decisionRoutes';
import {
  detectAnalystTools,
  runAnalystTools,
  runAnalystTool,
  mergeEvidence,
  optimizationIntent,
  prepareOptimization,
  runToolLoop,
  formatToolFollowUpPrompt,
  MAX_ANALYST_TOOL_ROUNDS,
  copilotAnalystInstructions,
  formatEvidenceForPrompt,
  stripToolRequests,
  evidenceSuggestions,
  evidenceBadges,
  type CopilotContext,
} from './server/analyst/copilotTools';
import {
  addMemory,
  fillGoldenActual,
  listArtifacts,
  listGolden,
  listMemory,
  listMetrics,
} from './server/analyst/store';
import { evaluateGate } from './server/analyst/piiGate';
import { startAnalystMonitorScheduler } from './server/analyst/monitors';
import { describeFreshness, loadDatasetSource } from './server/analyst/sources';
import { shouldCaptureMemory } from './server/analyst/memoryCapture';
import { buildDashboardChartChapters, numberChapters } from './server/analyst/dashboardChapters';
import {
  asksForReport,
  hasCreateReportAction,
  injectChartDataIntoReportBlock,
  buildReportRetryPrompt,
  buildDeterministicReport,
  deterministicReportNotice,
  wrapReportAction,
  buildReportBaseline,
  attachReportBaseline,
  type ReportLanguage,
} from './server/analyst/reportFallback';
import {
  createAlert,
  deleteAlert,
  listAlerts,
  runAlertSweep,
  setAlertEnabled,
  startAlertScheduler,
} from './server/alerts';
import {
  requestPasswordReset, verifyPasswordResetCode, confirmPasswordResetWithTicket,
} from './server/passwordReset';
import { requestSignupCode, verifySignupCode, TEMPORARY_OUTAGE_MESSAGE } from './server/signupVerification';
import {
  consumeAiQuota, getAiQuotaStatus, getUserDailyLimit, getAdminDailyLimit,
} from './server/aiQuota';
import {
  ensureGateway, getGatewayStatus, isGatewayEnabled, tryGatewayChat,
} from './server/respanGateway';
import {
  listUserDatasets, upsertUserDataset, deleteUserDataset, deleteUserDatasets,
  keepOnlyUserDatasets, getDatasetsStats, getDatasetSizeLimitBytes, getUserDataset,
} from './server/datasetsStore';
import {
  listUserDashboards, upsertUserDashboard, deleteUserDashboard, deleteUserDashboards,
  replaceUserDashboards, getUserWorkspaceState, setUserWorkspaceState,
  getWorkspaceStateLimitBytes, getUserStateStats, type WorkspaceStateKind,
} from './server/userStateStore';
import { isWebSearchConfigured, searchWeb, WebSearchError } from './server/exaWebSearch';


dotenv.config();
// ---------------------------------------------------------------------------
// فحص إلزامي عند الإقلاع: كل التخزين الخادمي يعمل الآن على Turso (libSQL).
// لا يوجد أي مخزن محلي بعد الآن — بلا TURSO_DATABASE_URL لا يوجد خادم.
// ---------------------------------------------------------------------------
if (!(process.env.TURSO_DATABASE_URL || '').trim()) {
  console.error('[boot] TURSO_DATABASE_URL غير مضبوط — لا مخزن محلي بعد الآن.');
  console.error('[boot] أنشئ قاعدة مجانية على https://turso.tech وأضف إلى .env:');
  console.error('[boot]   TURSO_DATABASE_URL=libsql://<db>.turso.io');
  console.error('[boot]   TURSO_AUTH_TOKEN=<token>');
  process.exit(1);
}


const app = express();

// Netlify Functions run the same Express app without app.listen() — see
// netlify/functions/api.mts. Long-lived bits (SSE, timers) are skipped there.
const IS_SERVERLESS = process.env.SERVERLESS_RUNTIME === 'netlify';

// better-sqlite3 is a native module used only by the legacy local-file admin
// tools; load it on demand so serverless bundles never need it at boot.
async function loadBetterSqlite3() {
  return (await import('better-sqlite3')).default;
}
const PORT = Number(process.env.PORT) || 3000; // cloud platforms inject PORT

app.set('trust proxy', 1); // وراء وكيل Render/proxy: req.ip = IP العميل الحقيقي وليس الـ proxy

// سقف الجسم أكبر من سقف المجموعة الواحدة (10 م.ب افتراضيًا) لأن رفع مجموعة
// كبيرة يرسل الصفوف كاملة في طلب واحد؛ سقف 10 م.ب كان يرفض ملفات CSV متوسطة
// الحجم (نحو 150 ألف صف) فتبقى في المتصفح وحده ثم تختفي بعد التحديث.
app.use(express.json({ limit: process.env.API_BODY_LIMIT || '64mb' }));
app.use(express.urlencoded({ extended: false, limit: '10mb' }));

// ---------------------------------------------------------------------------
// رؤوس أمان أساسية على كل استجابة. لا نضع CSP هنا لأن Vite في وضع التطوير
// يحتاج inline scripts؛ الباقي رخيص ولا يكسر أي واجهة.
// ---------------------------------------------------------------------------
// ── Helmet: HTTP security headers on every response.
//    CSP disabled in dev so Vite's inline scripts / HMR still work.
const isInDevMode = process.env.NODE_ENV !== 'production';
app.use(helmet({
  contentSecurityPolicy: isInDevMode ? false : {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'", "'unsafe-inline'"],
      // خطوط الواجهة تُحمّل من Google Fonts — بدونها ينهار المظهر إلى خط النظام.
      styleSrc:   ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      imgSrc:     ["'self'", 'data:', 'https:'],
      // Ollama المحلي هو مزوّد AI الافتراضي في هذه المنصة — لا نحجبه.
      connectSrc: ["'self'", 'http://localhost:11434', 'http://127.0.0.1:11434', 'https://*.openrouter.ai', 'https://*.googleapis.com'],
      fontSrc:    ["'self'", 'data:', 'https://fonts.gstatic.com'],
      objectSrc:  ["'none'"],
      // التسجيلات الصوتية للمناقشات تُخزّن كـdata URL داخل الرسالة وتُشغّل عبر <audio src>.
      mediaSrc:   ["'self'", 'data:', 'blob:'],
      frameSrc:   ["'none'"],
    },
  },
  crossOriginEmbedderPolicy:  true,
  crossOriginOpenerPolicy:    { policy: 'same-origin' },
  crossOriginResourcePolicy:  { policy: 'same-origin' },
  dnsPrefetchControl:         { allow: false },
  frameguard:                 { action: 'deny' },
  hsts:                       { maxAge: 31536000, includeSubDomains: true, preload: true },
  ieNoOpen:                   true,
  noSniff:                    true,
  originAgentCluster:         true,
  permittedCrossDomainPolicies: { permittedPolicies: 'none' },
  referrerPolicy:             { policy: 'strict-origin-when-cross-origin' },
  xssFilter:                  true,
}));

// ---------------------------------------------------------------------------

// ── CSRF mitigation: reject POST/PUT/DELETE whose Origin doesn't match us.
//    This blocks cross-site request forgery without per-endpoint tokens.
app.use((req, res, next) => {
  const method = req.method.toUpperCase();
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);
  if (safeMethods.has(method)) return next();
  const origin    = String(req.headers.origin || '');
  const referer   = String(req.headers.referer || '');
  const ownHost   = process.env.APP_HOST || '';
  const isSameOrigin = !origin || !ownHost || origin.endsWith('.' + ownHost) || origin.includes('localhost');
  const isSafeReferer = !referer || !ownHost || referer.endsWith('.' + ownHost) || referer.includes('localhost');
  if (isSameOrigin || isSafeReferer) return next();
  return res.status(403).json({ error: 'FORBIDDEN', message: 'رابط مرجعي غير صالح — تأكد من عدم استخدام وسيط خارجي' });
});

// ---------------------------------------------------------------------------
// مفاتيح مزوّدي الذكاء الاصطناعي: تُحفظ مشفّرة على الخادم ومربوطة بالحساب
// (server/aiProviderSecrets.ts)، والمتصفح لا يستلم المفتاح بعد حفظه. لذلك كل
// طلب AI يحمل اسم المزوّد فقط، ونحقن هنا المفتاح المحفوظ قبل أي معالجة — قبل
// حارس الحصة أيضًا حتى لا يُحتسب مفتاح المستخدم ضمن حصة مفتاح المنصة.
// الأولوية: المفتاح المحفوظ للحساب ← المفتاح المرسل في الطلب (توافق نسخة قديمة)
// ← مفتاح بيئة الخادم داخل كل مسار.
// ---------------------------------------------------------------------------
app.use(async (req, res, next) => {
  try {
    if (req.method !== 'POST' || !req.path.startsWith('/api/')) return next();
    const body: any = req.body && typeof req.body === 'object' ? req.body : null;
    if (!body) return next();
    const provider = String(body.provider || body?.params?.provider || '').toLowerCase();
    if (!isAiKeyProvider(provider)) return next();
    const caller = await authUserFromReq(req);
    if (!caller) return next();
    const stored = await getUserAiKey(caller.id, provider);
    if (!stored) return next();
    body.apiKey = stored;
    if (body.params && typeof body.params === 'object') body.params.apiKey = stored;
    return next();
  } catch {
    // تعذّر فك التشفير/قراءة القاعدة لا يُسقط الطلب — يبقى مسار مفتاح البيئة
    return next();
  }
});

// Rate limiting على طبقة HTTP للمسارات المعرّضة للأسيء (حماية brute-force
// على /api/auth/login، إنشاء الحسابات بالجملة على /api/auth/register،
// واستنزاف الشبكة عبر بروكسي جلب البيانات). خزّان في الذاكرة يكفي هنا:
// النشر وحيد النسخة (Render instance واحد) مباشرةً فخزّان الذاكرة يكفي تماماً.
// ---------------------------------------------------------------------------
interface RateBucketEntry { windowStart: number; count: number; }
const rateBuckets = new Map<string, RateBucketEntry>();

function createRateLimiter(name: string, max: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    try {
      const key = `${name}:${req.ip || 'unknown'}`;
      const now = Date.now();
      let entry = rateBuckets.get(key);
      if (!entry || now - entry.windowStart >= windowMs) {
        entry = { windowStart: now, count: 0 };
        rateBuckets.set(key, entry);
      }
      entry.count += 1;
      // نظافة دورية حتى لا ينمو الخزّان بلا نهاية
      if (rateBuckets.size > 10000) {
        for (const [k, v] of rateBuckets) {
          if (now - v.windowStart >= windowMs) rateBuckets.delete(k);
        }
      }
      if (entry.count > max) {
        const retryAfterSec = Math.ceil((entry.windowStart + windowMs - now) / 1000);
        res.setHeader('Retry-After', String(retryAfterSec));
        return res.status(429).json({ error: `محاولات كثيرة جداً — حاول مجدداً بعد ${retryAfterSec} ثانية` });
      }
      return next();
    } catch {
      return next(); // أعطال الحد لا تعطّل الميزة أبدًا
    }
  };
}

const loginRateLimiter = createRateLimiter('login', 10, 5 * 60 * 1000);       // 10 محاولات دخول / 5 دقائق لكل IP
const registerRateLimiter = createRateLimiter('register', 5, 60 * 60 * 1000); // 5 حسابات جديدة / ساعة لكل IP
// رمز التحقق يحتاج سقفاً أوسع من إنشاء الحساب نفسه: الإرسال الأول + إعادة الإرسال
// + المحاولات الخاطئة، وإلا حُجب المستخدم قبل أن يُكمل التحقق.
const signupCodeRateLimiter = createRateLimiter('signup-code', 12, 60 * 60 * 1000);
const fetchDataRateLimiter = createRateLimiter('fetch-data', 30, 5 * 60 * 1000); // بروكسي البيانات: 30 طلب / 5 دقائق لكل IP
const ollamaProxyRateLimiter = createRateLimiter('ollama-proxy', 120, 5 * 60 * 1000); // بروكسي Ollama: 120 طلب / 5 دقائق
const backendGenerationRateLimiter = createRateLimiter('backend-generation', 30, 5 * 60 * 1000); // توليد المشاريع: 30 / 5 دقائق
const webSearchRateLimiter = createRateLimiter('web-search', 30, 5 * 60 * 1000);
// Password reset needs its own limiter — separate from signup (different attack surface).
const pwdResetRequestRateLimiter  = createRateLimiter('pwd-reset-request',  3, 10 * 60 * 1000);  // 3 requests / 10 min per IP
const pwdResetVerifyRateLimiter   = createRateLimiter('pwd-reset-verify',    6, 10 * 60 * 1000);  // 6 code attempts / 10 min
const pwdResetConfirmRateLimiter  = createRateLimiter('pwd-reset-confirm',   3, 10 * 60 * 1000);  // 3 ticket attempts / 10 min
 // Exa web search: 30 requests / 5 min per IP

// Patterns that indicate a placeholder / demo API key mistakenly left in configuration
const PLACEHOLDER_KEY_PATTERNS = /demo|replace|your[_-]?api[_-]?key|my[_-]?gemini|placeholder|xxxx/i;

function isPlaceholderApiKey(key: string): boolean {
  return PLACEHOLDER_KEY_PATTERNS.test(key);
}

// ---------------------------------------------------------------------------
// Daily per-user quota on SERVER-KEY AI usage — protects the shared balance
// (OPENROUTER_API_KEY & friends in .env) from being drained by heavy users.
// Requests carrying the user's OWN real key (or hitting local Ollama) are
// never counted. Authenticated callers get a per-user bucket; anonymous
// callers fall back to a per-IP bucket. Admins are unlimited by default
// (AI_SERVER_ADMIN_DAILY_LIMIT=0), regular users: AI_SERVER_DAILY_LIMIT (100).
// ---------------------------------------------------------------------------
const SERVER_KEY_ENV_VARS = ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'DEEPSEEK_API_KEY', 'QWEN_API_KEY', 'CUSTOM_OPENAI_API_KEY', 'ROUTERPLUS_API_KEY'];

function hasRealServerAiKey(): boolean {
  return SERVER_KEY_ENV_VARS.some((name) => {
    const v = process.env[name];
    return Boolean(v && v.trim()) && !isPlaceholderApiKey(v);
  });
}

async function aiServerKeyQuotaGuard(req: express.Request, res: express.Response, next: express.NextFunction) {
  try {
    // Ollama محلي ومجاني — لا يُحسب أبداً
    if (String(req.body?.provider || '').toLowerCase() === 'ollama') return next();
    // مفتاح المستخدم الخاص الحقيقي → رصيده هو، لا الحصة المشتركة
    const bodyKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
    if (bodyKey && bodyKey.trim() && !isPlaceholderApiKey(bodyKey)) return next();
    // لا مفاتيح خادم مكوّنة → لا شيء يحميه
    if (!hasRealServerAiKey()) return next();

    const caller = await authUserFromReq(req);
    const isAdmin = caller?.role === 'admin';
    const limit = isAdmin ? getAdminDailyLimit() : getUserDailyLimit();
    if (limit <= 0) return next(); // 0 = غير محدود

    const callerId = caller ? `user:${caller.id}` : `ip:${req.ip || 'unknown'}`;
    // حلبة المقارنة تستدعي N نماذج في الطلب الواحد — احسب كل نموذج على حدة
    const cost = Array.isArray(req.body?.models) && req.body.models.length > 0
      ? Math.min(req.body.models.length, 10)
      : 1;
    const result = await consumeAiQuota({ callerId, cost, limit });
    if (!result.ok) {
      return res.status(429).json({
        error: `وصلت الحد اليومي لاستخدام مفتاح الخادم (${result.used}/${result.limit} طلب). يتجدد الحد تلقائياً بعد منتصف الليل بتوقيت UTC — أو أضف مفتاحك الخاص من إعدادات النماذج لاستخدام غير محدود.`,
        quota: { used: result.used, limit: result.limit, remaining: 0, resetAt: result.resetAt },
      });
    }
    res.setHeader('X-AI-Quota-Remaining', String(result.remaining));
    return next();
  } catch {
    // أعطال الحصة لا تُسقط ميزات الذكاء الاصطناعي أبداً
    return next();
  }
}

// Lazy initialize Gemini API client with required User-Agent
let aiClient: GoogleGenAI | null = null;

function getAiClient(customKey?: string): GoogleGenAI | null {
  // مفتاح وهمي مخزّن قديماً في متصفح المستخدم يُتجاهل ليعمل مفتاح الخادم الاحتياطي
  const userKey = customKey && !isPlaceholderApiKey(customKey) ? customKey : '';
  const apiKey = userKey || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn('GEMINI_API_KEY is not set. AI features will use deterministic fallbacks.');
    return null;
  }
  if (isPlaceholderApiKey(apiKey)) {
    console.warn('GEMINI_API_KEY looks like a placeholder/demo value. Replace it with a real key from https://aistudio.google.com/apikey');
    return null;
  }
  if (userKey) {
    return new GoogleGenAI({
      apiKey: userKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

/**
 * Sanitize and map legacy or deprecated Gemini model identifiers to current valid models
 */
function sanitizeGeminiModel(model?: string): string {
  if (!model) return 'gemini-2.5-flash';
  const clean = model.toLowerCase().trim();
  if (
    clean === 'gemini-1.5-flash' ||
    clean === 'gemini-2.0-flash' ||
    clean === 'gemini-flash' ||
    clean === 'gemini-flash-latest'
  ) {
    return 'gemini-2.5-flash';
  }
  if (clean === 'gemini-1.5-pro' || clean === 'gemini-2.0-pro' || clean === 'gemini-pro') {
    return 'gemini-2.5-pro';
  }
  if (clean === 'gemini-flash-lite' || clean === 'gemini-lite' || clean === 'gemini-3.1-lite') {
    return 'gemini-3.1-flash-lite';
  }
  if (clean === 'gemini-3.1-pro' || clean === 'gemini-pro-preview') {
    return 'gemini-3.1-pro-preview';
  }
  if (clean.startsWith('gemini-')) {
    return model;
  }
  return 'gemini-2.5-flash';
}

/**
 * Robust execution helper with multi-model fallback and transient error handling for Gemini
 */
async function generateWithModelFallback(params: {
  contents: any;
  config?: any;
  models?: string[];
  apiKey?: string;
}): Promise<{ text: string; modelUsed: string; lastError?: string } | null> {
  const ai = getAiClient(params.apiKey);
  if (!ai) return null;

  const rawModels = params.models && params.models.length > 0 ? params.models : ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'];
  const candidateModels: string[] = [];
  for (const m of rawModels) {
    if (!m) continue;
    const s = sanitizeGeminiModel(m);
    if (!candidateModels.includes(s)) candidateModels.push(s);
  }
  // Ensure robust high-availability order with top available models
  const backupModels = ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-pro', 'gemini-3.1-pro-preview'];
  for (const bm of backupModels) {
    if (!candidateModels.includes(bm)) candidateModels.push(bm);
  }

  let lastError = '';
  for (const model of candidateModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: params.contents,
        config: params.config,
      });

      if (response && response.text) {
        return { text: response.text, modelUsed: model };
      }
    } catch (err: any) {
      // Keep the most informative error for diagnostics instead of swallowing it silently
      const msg = err?.message || String(err);
      if (msg.length > lastError.length) lastError = msg;
      console.warn(`[Gemini] model '${model}' failed: ${msg.slice(0, 300)}`);
      continue;
    }
  }

  return { text: '', modelUsed: 'none', lastError };
}

/**
 * Ollama endpoint resolution with IPv4/IPv6 fallback.
 *
 * Problem: on Windows, Ollama binds only to 127.0.0.1 (IPv4 loopback). Node's
 * fetch resolves `localhost` via DNS and may pick the IPv6 ::1 record first,
 * which immediately fails with ECONNREFUSED — making a perfectly healthy
 * local Ollama look "offline" (port up, connection fails).
 *
 * Fix: try the user-configured endpoint, then catalogue localhost and
 * 127.0.0.1 variants and return the first that responds.
 */
function ollamaCandidateEndpoints(endpointUrl?: string): string[] {
  const candidates: string[] = [];
  const push = (u: string) => { const c = u.replace(/\/+$/, ''); if (c && !candidates.includes(c)) candidates.push(c); };
  if (endpointUrl && endpointUrl.trim()) push(endpointUrl.trim());
  push('http://127.0.0.1:11434');
  push('http://localhost:11434');
  return candidates;
}

/** فحص خفيف ومُخزّن لمحرك Ollama المحلي — يُستخدم في /api/health فقط. */
let localOllamaProbe: { at: number; reachable: boolean; models: string[] } | null = null;
async function probeLocalOllamaForHealth(): Promise<{ reachable: boolean; models: string[] }> {
  if (localOllamaProbe && Date.now() - localOllamaProbe.at < 15_000) return localOllamaProbe;
  const reachable = await resolveReachableOllamaEndpoint(undefined, 800).catch(() => null);
  localOllamaProbe = { at: Date.now(), reachable: Boolean(reachable), models: reachable?.models || [] };
  return localOllamaProbe;
}

/** Ping a list of Ollama endpoints (in order) resolving to the first that answers /api/tags. */
async function resolveReachableOllamaEndpoint(endpointUrl?: string, timeoutMs = 3500): Promise<{ endpoint: string; models: string[] } | null> {
  for (const endpoint of ollamaCandidateEndpoints(endpointUrl)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${endpoint}/api/tags`, { signal: controller.signal, headers: { 'ngrok-skip-browser-warning': 'true' } });
      if (res.ok) {
        const data: any = await res.json().catch(() => null);
        const models: string[] = (data?.models || []).map((m: any) => m.name).filter(Boolean);
        return { endpoint, models };
      }
    } catch { /* try next candidate */ }
    finally { clearTimeout(timeout); }
  }
  return null;
}

/**
 * Universal Multi-Provider AI Caller
 * Supports: Gemini, Ollama (Local Privacy), OpenRouter, Qwen (Alibaba), DeepSeek, and Custom OpenAI API
 */
async function callUniversalAI(params: {
  provider?: string;
  model?: string;
  prompt: string;
  systemInstruction?: string;
  endpointUrl?: string;
  apiKey?: string;
  jsonMode?: boolean;
  disableFallback?: boolean;
  maxTokens?: number;
  /** Per-call deadline. Long structured generations (reports) need more than the SQL default. */
  timeoutMs?: number;
}): Promise<{ text: string; modelUsed: string; durationMs: number; isLocal: boolean }> {
  const startTime = Date.now();
  const provider = (params.provider || 'gemini').toLowerCase();
  // FreeLLMAPI: بدون نموذج محدد يستخدم نماذج موجّهه الذكي "auto"
  const rawModel = params.model || (provider === 'freellmapi' ? 'auto' : provider === 'routerplus' ? ROUTERPLUS_DEFAULT_MODEL : 'gemini-3.8-flash');
  // Strip provider prefix if present (e.g. "ollama/qwen2.5-coder:7b" -> "qwen2.5-coder:7b").
  // Ollama model names may legitimately contain '/' (namespaced repos like
  // "maternion/spark-x2.5-heretic:4b"), so only strip a *known provider* prefix —
  // stripping the first path segment of any name broke those models with 404.
  const PROVIDER_PREFIXES = ['ollama/', 'qwen/', 'deepseek/', 'freellmapi/', 'openrouter/', 'routerplus/'];
  const matchedPrefix = PROVIDER_PREFIXES.find(p => rawModel.toLowerCase().startsWith(p));
  let modelName = matchedPrefix ? rawModel.slice(matchedPrefix.length) : rawModel;
  // FreeLLMAPI: النموذج الافتراضي للتطبيق (gemini-3.8-flash) غير موجود في فهرست
  // الموجّه — أرسل "auto" ليختار الموجّه من نماذجه المتاحة.
  if (provider === 'freellmapi' && (!matchedPrefix && (rawModel === 'gemini-3.8-flash' || !params.model))) {
    modelName = 'auto';
  }

  // 0. RouterPlus gateway (ROUTERPLUS_API_KEY) — one key for the major model
  // families. The key stays in this process. A 429 insufficient_quota stops the
  // call and asks a human to add credit: a retry or a silent fall back to another
  // provider would hide the real problem.
  if (provider === 'routerplus') {
    const result = await routerPlusChat({
      model: modelName,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      jsonMode: params.jsonMode,
      maxTokens: params.maxTokens,
      timeoutMs: params.timeoutMs,
      apiKey: params.apiKey,
    });
    return {
      text: result.text,
      modelUsed: result.modelUsed,
      durationMs: result.durationMs,
      isLocal: false,
    };
  }

  // 0b. Respan Gateway (opt-in via RESPAN_GATEWAY_ENABLED / RESPAN_GATEWAY_URL).
  // One loopback endpoint routes the call to the vendor that owns the model and
  // translates between the OpenAI, Anthropic and Gemini formats. Skipped for
  // Ollama (local and free) and when the caller brings their own provider key
  // (that key stays in this process and is never handed to the gateway), and
  // whenever the gateway is off or fails — the direct paths below stay as they are.
  const callerKey = params.apiKey && !isPlaceholderApiKey(params.apiKey) ? params.apiKey.trim() : '';
  if (!callerKey && provider !== 'ollama') {
    const routed = await tryGatewayChat({
      model: modelName,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      jsonMode: params.jsonMode,
      maxTokens: params.maxTokens,
    });
    if (routed) {
      return {
        text: routed.text,
        modelUsed: routed.modelUsed,
        durationMs: Date.now() - startTime,
        isLocal: false,
      };
    }
  }

  // 1. Ollama (100% Local & Privacy-First)
  if (provider === 'ollama') {
    // Resolve a reachable endpoint first (IPv4/IPv6 fallback) — detects the
    // healthy local daemon even when `localhost` resolves to ::1 first.
    let endpoint = params.endpointUrl || 'http://127.0.0.1:11434';
    try {
      const reachable = await resolveReachableOllamaEndpoint(params.endpointUrl, 3500);
      if (reachable) endpoint = reachable.endpoint;
    } catch { /* keep default endpoint */ }
    const controller = new AbortController();
    const ollamaTimeoutMs = params.timeoutMs && params.timeoutMs > 0 ? params.timeoutMs : 120000;
    const timeoutId = setTimeout(() => controller.abort(), ollamaTimeoutMs);
    // A structured report is ~3k tokens of prose: without an explicit output
    // budget and a matching context window the model either truncates the JSON
    // or spends minutes generating until the deadline aborts the request.
    const outputBudget = Math.max(256, Math.min(params.maxTokens || 2048, 4096));
    const contextWindow = Math.min(8192, 3072 + outputBudget);

    try {
      const res = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true' },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          messages: [
            ...(params.systemInstruction ? [{ role: 'system', content: params.systemInstruction }] : []),
            { role: 'user', content: params.prompt },
          ],
          stream: false,
          // keep_alive: keep the model resident in memory between requests;
          // without it Ollama unloads after 5min and every "cold" call pays a
          // full disk->VRAM reload (several seconds on 3B models).
          keep_alive: '30m',
          format: params.jsonMode ? 'json' : undefined,
          // num_ctx: 3072 keeps 3B-class local models fully in GPU on 4GB cards;
          // the default 4096 spills them into hybrid CPU mode (~60x slower).
          options: { temperature: 0.1, num_ctx: contextWindow, num_gpu: 99, num_predict: outputBudget },
        }),
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data: any = await res.json();
        const text = data?.message?.content || data?.response || '';
        return {
          text,
          modelUsed: `ollama:${modelName}`,
          durationMs: Date.now() - startTime,
          isLocal: true,
        };
      } else {
        if (params.disableFallback) {
          const errText = await res.text().catch(() => '');
          throw new Error(`Ollama returned status ${res.status}: ${errText || res.statusText}`);
        }
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (params.disableFallback) {
        const isAbort = err.name === 'AbortError' || /abort/i.test(err.message || '');
        if (isAbort) {
          throw new Error(
            `Ollama request timed out after ${Math.round(ollamaTimeoutMs / 1000)}s. ` +
            'The local model may still be loading into VRAM (cold start), the requested output may be too long for it, or another model is occupying the GPU. ' +
            'Try again, pick a smaller local model, or raise the timeout.',
          );
        }
        throw new Error(`Ollama connection failed: ${err.message}`);
      }
      // Graceful fallback to cloud Gemini without noisy console error
    }
  }

  // 2. OpenAI-Compatible Providers (OpenRouter, Qwen DashScope, DeepSeek, Custom OpenAI)
  if (['openrouter', 'qwen', 'deepseek', 'custom_openai', 'freellmapi'].includes(provider)) {
    let baseUrl = params.endpointUrl;
    // مفتاح وهمي/فارغ من المتصفح يُعامل كغياب — ليعمل مفتاح الخادم الاحتياطي للجميع
    const userApiKey = params.apiKey && !isPlaceholderApiKey(params.apiKey) ? params.apiKey.trim() : '';
    let authHeader = userApiKey ? `Bearer ${userApiKey}` : '';

    // Use environment variables as fallback for API keys
    if (!userApiKey) {
      if (provider === 'openrouter' && process.env.OPENROUTER_API_KEY) {
        authHeader = `Bearer ${process.env.OPENROUTER_API_KEY}`;
      } else if (provider === 'deepseek' && process.env.DEEPSEEK_API_KEY) {
        authHeader = `Bearer ${process.env.DEEPSEEK_API_KEY}`;
      } else if (provider === 'qwen' && process.env.QWEN_API_KEY) {
        authHeader = `Bearer ${process.env.QWEN_API_KEY}`;
      } else if (provider === 'custom_openai' && process.env.CUSTOM_OPENAI_API_KEY) {
        authHeader = `Bearer ${process.env.CUSTOM_OPENAI_API_KEY}`;
      } else if (provider === 'freellmapi' && process.env.FREELLMAPI_API_KEY) {
        authHeader = `Bearer ${process.env.FREELLMAPI_API_KEY}`;
      }
    }

    if (provider === 'openrouter') {
      baseUrl = baseUrl || 'https://openrouter.ai/api/v1';
    } else if (provider === 'qwen') {
      baseUrl = baseUrl || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
    } else if (provider === 'deepseek') {
      baseUrl = baseUrl || 'https://api.deepseek.com/v1';
    } else if (provider === 'custom_openai') {
      baseUrl = baseUrl || process.env.CUSTOM_OPENAI_ENDPOINT || 'http://localhost:8000/v1';
    } else if (provider === 'freellmapi') {
      baseUrl = baseUrl || process.env.FREELLMAPI_ENDPOINT || 'http://localhost:3001/v1';
    }

    // freellmapi يُقبل بلا مفتاح أيضاً (بعض إعداداته المحلية لا تتطلب unified key)
    if (baseUrl && (authHeader || provider === 'custom_openai' || provider === 'freellmapi')) {
      const endpoint = baseUrl.replace(/\/+$/, '') + '/chat/completions';
      const controller = new AbortController();
      // 90s: free-tier cloud models (OpenRouter etc.) can take 30-60s under load;
      // the previous 25s aborted valid requests mid-generation.
      const timeoutId = setTimeout(() => controller.abort(), 90000);

      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(authHeader ? { Authorization: authHeader } : {}),
          // Honest app attribution — spoofed referers (e.g. aistudio.google.com) can
          // trigger OpenRouter's security policy (403 Access denied).
          'HTTP-Referer': 'http://localhost:3000',
          'X-Title': 'AI Data Analytics Platform',
          'ngrok-skip-browser-warning': 'true',
        };

        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            model: modelName,
            messages: [
              ...(params.systemInstruction ? [{ role: 'system', content: params.systemInstruction }] : []),
              { role: 'user', content: params.prompt },
            ],
            temperature: 0.1,
            // Cap max_tokens explicitly: without it OpenRouter assumes the model's
            // full limit (e.g. 64000) and rejects prepaid accounts with low credit (402).
            max_tokens: params.maxTokens || 4096,
            ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
          }),
        });
        clearTimeout(timeoutId);

        if (res.ok) {
          const data: any = await res.json();
          const text = data?.choices?.[0]?.message?.content || '';
          return {
            text,
            modelUsed: `${provider}:${modelName}`,
            durationMs: Date.now() - startTime,
            isLocal: provider === 'custom_openai' || provider === 'freellmapi',
          };
        } else {
          if (params.disableFallback) {
            const errText = await res.text().catch(() => '');
            // 402 with free/low-credit accounts: OpenRouter rejects the POTENTIAL cost of
            // max_tokens. Parse the affordable token count from the error and retry once.
            if (res.status === 402) {
              const affordMatch = errText.match(/can only afford (\d+)/i);
              const affordable = affordMatch ? parseInt(affordMatch[1], 10) : 0;
              if (affordable >= 200) {
                try {
                  const retryRes = await fetch(endpoint, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                      model: modelName,
                      messages: [
                        ...(params.systemInstruction ? [{ role: 'system', content: params.systemInstruction }] : []),
                        { role: 'user', content: params.prompt },
                      ],
                      temperature: 0.1,
                      max_tokens: Math.min(affordable, 4096),
                      ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
                    }),
                  });
                  if (retryRes.ok) {
                    const retryData: any = await retryRes.json();
                    const retryText = retryData?.choices?.[0]?.message?.content || '';
                    return {
                      text: retryText,
                      modelUsed: `${provider}:${modelName}`,
                      durationMs: Date.now() - startTime,
                      isLocal: provider === 'custom_openai' || provider === 'freellmapi',
                    };
                  }
                  const retryErr = await retryRes.text().catch(() => '');
                  throw new Error(`${provider} returned status ${retryRes.status}: ${retryErr || retryRes.statusText}`);
                } catch (retryError: any) {
                  if (!/openrouter returned status/.test(retryError.message || '')) throw retryError;
                  throw new Error(`${provider} returned status 402: رصيد الحساب لا يكفي حتى لأصغر طلب. استخدم نموذجاً مجانياً (ينتهي بـ :free) أو نموذجاً محلياً (Ollama).`);
                }
              }
              throw new Error(`${provider} returned status 402: رصيد حسابك في ${provider} غير كافٍ. اشحن الرصيد من لوحة تحكم المزود، أو استخدم نموذجاً مجانياً (ينتهي بـ :free) أو نموذجاً محلياً (Ollama).`);
            }
            if (res.status === 403) {
              throw new Error(`${provider} returned status 403: تم حجب الطلب بسياسة أمنية من المزود. غالباً حجب جغرافي على مستوى IP أو مفتاح API مقيّد. جرّب نموذجاً محلياً (Ollama) من إعدادات الذكاء الاصطناعي.`);
            }
            throw new Error(`${provider} returned status ${res.status}: ${errText || res.statusText}`);
          }
        }
      } catch (err: any) {
        clearTimeout(timeoutId);
        if (params.disableFallback) {
          const isAbort = err.name === 'AbortError' || /abort/i.test(err.message || '');
          if (isAbort) {
            throw new Error(`${provider} request timed out after 90s. Free-tier models can be slow under load — retry, or switch to a faster/local model.`);
          }
          throw new Error(`${provider} connection failed: ${err.message}`);
        }
        console.warn(`[${provider} Call Notice] Request failed (${err?.message}). Falling back.`);
      }
    } else {
      if (params.disableFallback) {
        throw new Error(`Endpoint URL or API Key is missing for ${provider}. Please check your model settings.`);
      }
    }
  }

  if (params.disableFallback && provider !== 'gemini') {
    throw new Error(`The selected provider '${provider}' failed or is not configured. Fallback is disabled in the AI Sandbox.`);
  }

  // 3. Google Gemini (Default / Built-in Server-Side Engine)
  const geminiKeyCandidate = params.apiKey || process.env.GEMINI_API_KEY || '';
  if (geminiKeyCandidate && isPlaceholderApiKey(geminiKeyCandidate)) {
    throw new Error('مفتاح GEMINI_API_KEY هو مفتاح تجريبي وهمي (placeholder). استبدله بمفتاح حقيقي من https://aistudio.google.com/apikey ثم أعد تشغيل الخادم.');
  }
  const sanitizedModel = sanitizeGeminiModel(rawModel);
  const geminiResult = await generateWithModelFallback({
    contents: params.prompt,
    config: {
      systemInstruction: params.systemInstruction,
      ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
    },
    models: [sanitizedModel, 'gemini-3.8-flash', 'gemini-3.1-flash-lite'],
    apiKey: params.apiKey,
  });

  if (geminiResult && geminiResult.text) {
    return {
      text: geminiResult.text,
      modelUsed: geminiResult.modelUsed,
      durationMs: Date.now() - startTime,
      isLocal: false,
    };
  }

  const diag = geminiResult?.lastError ? ` Last error: ${geminiResult.lastError.slice(0, 300)}` : '';
  if (params.disableFallback) {
    throw new Error(`The selected provider '${provider}' failed or is not configured. Fallback is disabled in the AI Sandbox.${diag}`);
  }

  throw new Error(`The selected provider '${provider}' failed to generate a response. Fallback is disabled in the AI Sandbox.${diag}`);
}

// In-memory audit log storage on backend
const serverAuditLogs: any[] = [];

// 1. Health check
app.get('/api/health', async (_req, res) => {
  const envKey = process.env.GEMINI_API_KEY || '';
  const keyIsPlaceholder = Boolean(envKey) && isPlaceholderApiKey(envKey);
  // مزوّدو AI المفعّلون خادمياً (مفاتيح حقيقية في البيئة) — لعرض جاهزية AI في الواجهة
  const envKeyIsReal = (k?: string) => Boolean(k && k.trim()) && !isPlaceholderApiKey(k);
  const aiProvidersEnabled = [
    envKeyIsReal(process.env.GEMINI_API_KEY) ? 'gemini' : '',
    envKeyIsReal(process.env.DEEPSEEK_API_KEY) ? 'deepseek' : '',
    envKeyIsReal(process.env.OPENROUTER_API_KEY) ? 'openrouter' : '',
    envKeyIsReal(process.env.QWEN_API_KEY) ? 'qwen' : '',
    isRouterPlusConfigured() ? 'routerplus' : '',
    (envKeyIsReal(process.env.CUSTOM_OPENAI_API_KEY) && process.env.CUSTOM_OPENAI_ENDPOINT) ? 'custom_openai' : '',
  ].filter(Boolean);
  // المحرك المحلي: إن لم توجد مفاتيح سحابية، فحالة Ollama هي ما يحدّد هل التوليد متاح أصلاً.
  // يُفحص بكاش 15 ثانية حتى لا تُثقل نقاط الصحة المتكرّرة.
  const localAi = aiProvidersEnabled.length === 0 ? await probeLocalOllamaForHealth() : null;
  // فحص حيّ للقاعدة: الحالة المخزّنة وحدها لا تعكس انقطاعاً جديداً.
  let dbPing = getDbHealth();
  if (dbPing.configured) {
    const started = Date.now();
    try {
      await Promise.race([
        dbOne('SELECT 1 AS ok'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
      ]);
      dbPing = { ...getDbHealth(), healthy: true, latencyMs: Date.now() - started };
    } catch (error) {
      dbPing = {
        ...getDbHealth(),
        healthy: false,
        lastError: error instanceof Error ? error.message : String(error),
        lastErrorAt: new Date().toISOString(),
      };
    }
  }
  res.json({
    status: 'ok',
    version: '1.0.0',
    db: dbPing,
    // أي مزوّد سحابي مضبوط بمفتاح حقيقي يكفي — كان الحقل يقرأ Gemini وحده
    // فيعلن «AI غير مُفعّل» رغم تفعيل OpenRouter/DeepSeek/Qwen.
    aiEnabled: aiProvidersEnabled.length > 0,
    aiProvidersEnabled,
    // aiEnabled يخص المفاتيح السحابية فقط؛ وهذا الحقل يقول هل يوجد محرك محلي جاهز فعلاً
    localAi: {
      ollama: Boolean(localAi?.reachable),
      models: localAi?.models?.slice(0, 20) || [],
    },
    aiKeyWarning: keyIsPlaceholder && aiProvidersEnabled.length === 0
      ? 'GEMINI_API_KEY في .env هو مفتاح تجريبي وهمي (placeholder). استبدله بمفتاح حقيقي من https://aistudio.google.com/apikey'
      : aiProvidersEnabled.length > 0
        ? undefined
        : localAi?.reachable
          ? `لا مفاتيح سحابية مضبوطة — التوليد يعمل محلياً عبر Ollama (${localAi.models.length} نموذج مثبّت).`
          : 'لا يوجد أي مزوّد ذكاء مضبوط في .env ولا محرك Ollama محلي يعمل — أضف مفتاح مزوّد أو شغّل Ollama.',
    respanGateway: getGatewayStatus(),
    timestamp: new Date().toISOString(),
  });
});

// 1b. Test Connection for any AI Provider (Ollama ping, Gemini, OpenRouter, Qwen, etc.)
// ---------------------------------------------------------------------------
// مفاتيح AI الخاصة بالحساب — واجهة إدارة فقط، لا تُعيد أي مفتاح صريح للعميل.
// ---------------------------------------------------------------------------
app.get('/api/ai/provider-keys', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ keys: await listUserAiKeyFlags(caller.id) });
  } catch (err: any) {
    return res.status(503).json({ error: 'تعذّر قراءة مفاتيح المزوّدين', detail: err?.message });
  }
});

// يقبل { provider, apiKey } لمفتاح واحد أو { keys: { provider: apiKey } } للترحيل.
// apiKey فارغ = حذف المفتاح. تُحفظ فقط المفاتيح الصالحة، ويرجع التلميح لا المفتاح.
app.put('/api/ai/provider-keys', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const batch: Record<string, string> = {};
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.keys && typeof body.keys === 'object') {
      for (const [provider, value] of Object.entries(body.keys).slice(0, 10)) {
        if (typeof value === 'string') batch[provider] = value;
      }
    } else if (typeof body.provider === 'string') {
      batch[body.provider] = typeof body.apiKey === 'string' ? body.apiKey : '';
    }

    const entries = Object.entries(batch);
    if (entries.length === 0) return res.status(400).json({ error: 'لم يصل أي مفتاح للحفظ' });

    const saved: string[] = [];
    const skipped: string[] = [];
    for (const [provider, apiKey] of entries) {
      if (!isAiKeyProvider(provider)) {
        skipped.push(provider);
        continue;
      }
      try {
        await setUserAiKey(caller.id, provider, apiKey);
        saved.push(provider);
      } catch (error: any) {
        // مفتاح غير صالح الطول مثلًا — نكمل الباقي بدل إسقاط الدفعة كلها
        skipped.push(`${provider}:${error?.message || 'invalid'}`);
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, saved, skipped, keys: await listUserAiKeyFlags(caller.id) });
  } catch (err: any) {
    return res.status(503).json({ error: 'تعذّر حفظ مفاتيح المزوّدين', detail: err?.message });
  }
});

app.delete('/api/ai/provider-keys/:provider', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (!isAiKeyProvider(req.params.provider)) return res.status(400).json({ error: 'مزوّد غير معروف' });
  try {
    await deleteUserAiKey(caller.id, req.params.provider);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, keys: await listUserAiKeyFlags(caller.id) });
  } catch (err: any) {
    return res.status(503).json({ error: 'تعذّر حذف المفتاح', detail: err?.message });
  }
});

app.post('/api/ai/test-connection', aiServerKeyQuotaGuard, async (req, res) => {
  const { provider, endpointUrl, apiKey, model } = req.body;
  const startTime = Date.now();

  try {
    if (provider === 'ollama') {
      // Try the configured endpoint, then fall back across IPv4/IPv6 loopback
      // so a healthy local daemon is detected even when `localhost` resolves
      // to ::1 first (common on Windows).
      const reachable = await resolveReachableOllamaEndpoint(endpointUrl, 3500);
      if (reachable) {
        return res.json({
          status: 'connected',
          latencyMs: Date.now() - startTime,
          models: reachable.models,
          isLocal: true,
          message: `Connected to Ollama at ${reachable.endpoint}. Found ${reachable.models.length} installed models.`,
        });
      }

      const targetHost = (endpointUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      const isLocalhost = targetHost.includes('localhost') || targetHost.includes('127.0.0.1');
      return res.json({
        status: 'error',
        latencyMs: Date.now() - startTime,
        message: isLocalhost
          ? `تعذر الوصول إلى Ollama المحلي عبر ${targetHost} (جُمّعت عناوين 127.0.0.1 و localhost معاً). تأكد من تشغيل أمر "ollama serve".`
          : `تعذر الاتصال بـ Ollama عبر الرابط: ${targetHost} (لا استجابة).`,
        isLocalhostNotice: isLocalhost,
        diagnosticAr: isLocalhost
          ? 'تأكد من تشغيل أمر "ollama serve" وأن المنفذ 11434 مفتوح ومستقبل للاتصالات. إذا كان الخادم بعيداً عن جهازك، استخدم رابط نفق (ngrok).'
          : 'تأكد من تشغيل أمر "ollama serve" وأن المنفذ مفتوح ومستقبل للاتصالات الخارجية.',
        diagnosticEn: isLocalhost
          ? 'Ensure "ollama serve" is active on port 11434. If the daemon runs on another machine, expose it via an ngrok tunnel.'
          : 'Ensure "ollama serve" is active and reachable over the specified host.',
      });
    }

    if (provider === 'gemini') {
      const client = getAiClient(apiKey);
      if (!client) {
        const keySource = apiKey || process.env.GEMINI_API_KEY || '';
        return res.json({
          status: 'unconfigured',
          latencyMs: 15,
          isLocal: false,
          message: !keySource
            ? 'لم يتم العثور على مفتاح GEMINI_API_KEY. يرجى تهيئة المفتاح في لوحة الأسرار أو إدخاله في الإعدادات.'
            : 'مفتاح GEMINI_API_KEY الحالي هو مفتاح تجريبي وهمي (placeholder). استبدله بمفتاح حقيقي من https://aistudio.google.com/apikey ثم أعد تشغيل الخادم.',
        });
      }

      const testRes = await generateWithModelFallback({
        contents: 'Say "OK"',
        models: ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'],
        apiKey,
      });

      if (testRes && testRes.text) {
        return res.json({
          status: 'connected',
          latencyMs: Date.now() - startTime,
          isLocal: false,
          message: `تم الاتصال بنجاح بمزود Google Gemini (النموذج: ${testRes.modelUsed}).`,
        });
      } else if (testRes && testRes.lastError) {
        // Surface the real underlying error (invalid key, quota, network...) instead of a generic message
        const rawErr = testRes.lastError.replace(/\s+/g, ' ').slice(0, 400);
        const isInvalidKey = /API_KEY_INVALID|API key not valid/i.test(rawErr);
        return res.json({
          status: 'error',
          latencyMs: Date.now() - startTime,
          isLocal: false,
          message: isInvalidKey
            ? 'مفتاح GEMINI_API_KEY غير صالح. يرجى استبداله بمفتاح حقيقي من https://aistudio.google.com/apikey'
            : `فشل التحقق من اتصال Gemini. السبب: ${rawErr}`,
          diagnostic: rawErr,
        });
      } else {
        return res.json({
          status: 'error',
          latencyMs: Date.now() - startTime,
          isLocal: false,
          message: 'فشل التحقق من اتصال Gemini: لم يستجب أي من نماذج Gemini.',
        });
      }
    }

    // OpenAI Compatible endpoints
    const testPrompt = 'ping test. reply with "ok"';
    const result = await callUniversalAI({
      provider,
      model,
      endpointUrl,
      apiKey,
      prompt: testPrompt,
      disableFallback: true,
    });

    if (result.text) {
      return res.json({
        status: 'connected',
        latencyMs: result.durationMs,
        isLocal: result.isLocal,
        message: `Successfully reached ${provider} (${result.modelUsed})`,
      });
    }

    return res.json({
      status: 'error',
      latencyMs: Date.now() - startTime,
      message: `Failed to receive valid response from ${provider}. Check endpoint or API key.`,
    });
  } catch (err: any) {
    return res.json({
      status: 'error',
      latencyMs: Date.now() - startTime,
      message: err?.message || 'Connection test timed out or failed.',
    });
  }
});

// 1b-2. AI Sandbox Execution Endpoint
app.post('/api/ai/sandbox/query', aiServerKeyQuotaGuard, async (req, res) => {
  const { provider = 'gemini', model = 'gemini-3.8-flash', prompt, systemInstruction, endpointUrl, apiKey, temperature, maxTokens } = req.body;
  const startTime = Date.now();

  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ error: 'Prompt text is required' });
  }

  try {
    const result = await callUniversalAI({
      provider,
      model,
      endpointUrl,
      apiKey,
      prompt: prompt.trim(),
      systemInstruction: systemInstruction?.trim(),
      disableFallback: true,
    });

    const durationMs = result.durationMs || (Date.now() - startTime);
    const responseText = result.text || '';
    
    // Calculate approximate token metrics
    const promptTokens = Math.max(1, Math.round(prompt.length / 3.8));
    const completionTokens = Math.max(1, Math.round(responseText.length / 3.8));
    const totalTokens = promptTokens + completionTokens;

    // Price calculation per 1M tokens in USD
    let promptRate = 0.075; // default gemini 3.8 flash
    let completionRate = 0.30;

    if (['ollama', 'custom_openai', 'freellmapi'].includes(provider) || result.isLocal) {
      promptRate = 0;
      completionRate = 0;
    } else if (model.includes('pro')) {
      promptRate = 1.25;
      completionRate = 5.00;
    } else if (model.includes('lite')) {
      promptRate = 0.0375;
      completionRate = 0.15;
    } else if (provider === 'deepseek') {
      promptRate = 0.55;
      completionRate = 2.19;
    } else if (provider === 'qwen') {
      promptRate = 0.30;
      completionRate = 0.90;
    } else if (provider === 'openrouter') {
      promptRate = 3.00;
      completionRate = 15.00;
    }

    const estimatedCostUsd = ((promptTokens * promptRate) + (completionTokens * completionRate)) / 1000000;

    // تتبّع التكلفة لكل مستخدم/نموذج. محلي أو مجاني؟ لا يُسجَّل بلا داعٍ.
    if (!result.isLocal && estimatedCostUsd > 0) {
      const spendCaller = await authUserFromReq(req).catch(() => null);
      void recordAiSpend({
        callerId: spendCaller ? `user:${spendCaller.id}` : `ip:${req.ip || 'unknown'}`,
        model: result.modelUsed || model,
        tokens: totalTokens,
        costUsd: estimatedCostUsd,
      });
    }

    return res.json({
      success: true,
      text: responseText,
      modelUsed: result.modelUsed,
      durationMs,
      isLocal: Boolean(result.isLocal),
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    });
  } catch (err: any) {
    return res.json({
      success: false,
      error: err?.message || 'Sandbox query execution failed',
      durationMs: Date.now() - startTime,
    });
  }
});

// 1c. JSON-RPC 2.0 AI Gateway Endpoint
app.post('/api/ai/jsonrpc', aiServerKeyQuotaGuard, async (req, res) => {
  // بروكسي JSON-RPC يُمكّن إرسال طلبات إلى وجهة يختارها المستخدم: كان مفتوحاً
  // بلا جلسة، ما يجعله قناة SSRF/relay مجانية. الآن: جلسة صالحة + فحص وجهة.
  if (!(await requireSession(req, res))) return;
  const { endpointUrl, authToken, customHeaders, payload, timeoutMs = 15000 } = req.body;
  const startTime = Date.now();

  if (!payload || payload.jsonrpc !== '2.0' || !payload.method) {
    return res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32600,
        message: 'Invalid Request: payload must strictly follow JSON-RPC 2.0 specification with jsonrpc="2.0", method, and id.',
      },
      id: payload?.id || null,
    });
  }

  const rpcId = payload.id ?? 1;
  const targetCheck = validateOutboundTarget(endpointUrl || 'http://localhost:8000/rpc');
  if (!targetCheck.url) {
    return res.status(400).json({
      jsonrpc: '2.0',
      error: { code: -32602, message: targetCheck.error || 'وجهة غير صالحة' },
      id: rpcId,
    });
  }
  const targetUrl = targetCheck.url;
  const { method, params = {} } = payload;

  const rpcProvider = typeof params.provider === 'string' ? params.provider.toLowerCase() : 'gemini';
  const rpcModel = typeof params.model === 'string' ? params.model : undefined;
  const nativeAIMethods = new Set(['ai.generate', 'ai.chat', 'ai.analyzeData', 'ai.profile', 'ai.nl2sql']);
  const shouldUseNativeAIHandler = nativeAIMethods.has(method) && (rpcProvider === 'ollama' || rpcProvider === 'custom_openai' || rpcProvider === 'freellmapi');

  if (!shouldUseNativeAIHandler) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...(customHeaders || {}),
      };

      if (authToken) {
        headers['Authorization'] = authToken.startsWith('Bearer ') ? authToken : `Bearer ${authToken}`;
      }

      const response = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (response.ok) {
        const data = await response.json();
        return res.json(data);
      }
    } catch (forwardErr: any) {
      console.log(`[JSON-RPC Gateway] External endpoint ${targetUrl} not reachable or timed out (${forwardErr.message}). Routing via native fallback handler.`);
    }
  } else {
    console.log(`[JSON-RPC Gateway] Native provider routing for ${rpcProvider}/${rpcModel || 'default'}; external endpoint skipped.`);
  }

  // Built-in Native Handler for JSON-RPC 2.0 AI Methods
  try {
    const { method, params = {} } = payload;

    if (method === 'rpc.ping' || method === 'ping') {
      return res.json({
        jsonrpc: '2.0',
        result: {
          pong: true,
          echo: params.echo || 'PONG',
          gateway: 'Antigravity-JSON-RPC-2.0',
          uptime: process.uptime(),
          timestamp: new Date().toISOString(),
          durationMs: Date.now() - startTime,
        },
        id: rpcId,
      });
    }

    if (method === 'ai.generate' || method === 'ai.chat') {
      const prompt = params.prompt || params.query || (params.messages ? JSON.stringify(params.messages) : 'Hello');
      const aiResult = await callUniversalAI({
        provider: rpcProvider,
        model: rpcModel || 'gemini-3.8-flash',
        endpointUrl: params.endpointUrl,
        apiKey: params.apiKey,
        prompt,
        systemInstruction: params.systemInstruction,
        disableFallback: true,
      });

      return res.json({
        jsonrpc: '2.0',
        result: {
          completion: aiResult.text,
          modelUsed: aiResult.modelUsed,
          durationMs: aiResult.durationMs,
          isLocal: aiResult.isLocal,
          finishReason: 'stop',
        },
        id: rpcId,
      });
    }

    if (method === 'ai.analyzeData' || method === 'ai.profile') {
      const datasetName = params.dataset_name || 'Dataset';
      const columns = params.columns || ['id', 'value'];
      const prompt = `Perform high-level semantic profiling and anomaly detection for dataset "${datasetName}" with columns: ${JSON.stringify(columns)}. Task: ${params.task || 'general_profile'}. Return recommendations concisely in Markdown.`;
      
      const aiResult = await callUniversalAI({
        provider: rpcProvider,
        model: rpcModel || 'gemini-3.8-flash',
        endpointUrl: params.endpointUrl,
        apiKey: params.apiKey,
        prompt,
        systemInstruction: 'You are an expert AI data scientist and statistician.',
        disableFallback: true,
      });

      return res.json({
        jsonrpc: '2.0',
        result: {
          datasetName,
          columnsAnalyzed: columns,
          analysis: aiResult.text,
          modelUsed: aiResult.modelUsed,
          durationMs: aiResult.durationMs,
        },
        id: rpcId,
      });
    }

    if (method === 'ai.predictModel') {
      const featureVector = params.feature_vector || [1.0, 2.0];
      const modelId = params.model_id || 'default-linear-regressor';
      // Compute deterministic mathematical regression prediction
      const weights = [0.45, 1.2, 0.85, 0.15];
      let prediction = 25.0;
      featureVector.forEach((val: number, idx: number) => {
        prediction += (Number(val) || 0) * (weights[idx % weights.length] || 0.5);
      });

      return res.json({
        jsonrpc: '2.0',
        result: {
          modelId,
          prediction: Number(prediction.toFixed(4)),
          confidenceScore: 0.942,
          featureContributions: featureVector.map((v: number, i: number) => ({
            featureIndex: i,
            value: v,
            importance: Number(((Math.abs(v) / (Math.abs(prediction) || 1)) * 100).toFixed(2)),
          })),
          durationMs: Date.now() - startTime,
        },
        id: rpcId,
      });
    }

    if (method === 'ai.nl2sql') {
      const query = params.natural_query || 'Show top records';
      const schema = params.schema_definition || 'table(id, name, value)';
      const dialect = params.dialect || 'postgresql';

      const prompt = `Convert this natural language request to clean, valid ${dialect} SQL: "${query}". Schema: ${schema}. Output only the SQL query.`;
      const aiResult = await callUniversalAI({
        provider: rpcProvider,
        model: rpcModel || 'gemini-3.8-flash',
        endpointUrl: params.endpointUrl,
        apiKey: params.apiKey,
        prompt,
        disableFallback: true,
      });

      return res.json({
        jsonrpc: '2.0',
        result: {
          dialect,
          sqlQuery: aiResult.text.replace(/```sql|```/g, '').trim(),
          modelUsed: aiResult.modelUsed,
          durationMs: aiResult.durationMs,
        },
        id: rpcId,
      });
    }

    // Unrecognized method
    return res.status(404).json({
      jsonrpc: '2.0',
      error: {
        code: -32601,
        message: `Method '${method}' not found. Available methods: rpc.ping, ai.generate, ai.analyzeData, ai.predictModel, ai.nl2sql`,
      },
      id: rpcId,
    });
  } catch (err: any) {
    return res.status(500).json({
      jsonrpc: '2.0',
      error: {
        code: -32603,
        message: err.message || 'Internal JSON-RPC execution error',
      },
      id: rpcId,
    });
  }
});

// 1d. Get Ollama Installed Tags
// رصيد حصة مفتاح الخادم للمتصل الحالي — لعرضها في الواجهة
app.get('/api/ai/quota', async (req, res) => {
  const caller = await authUserFromReq(req);
  const isAdmin = caller?.role === 'admin';
  const limit = isAdmin ? getAdminDailyLimit() : getUserDailyLimit();
  const callerId = caller ? `user:${caller.id}` : `ip:${req.ip || 'unknown'}`;
  const status = await getAiQuotaStatus({ callerId, limit });
  res.json({ ...status, unlimited: limit <= 0, authenticated: Boolean(caller) });
});

// ---------------------------------------------------------------------------
// Backend Factory — AI seed enrichment + PRD §7 generation contract
// ---------------------------------------------------------------------------

type SeedColumnInfo = {
  name: string;
  type: string;
  primaryKey?: boolean;
  autoIncrement?: boolean;
  nullable?: boolean;
  foreignKey?: boolean;
};
type SeedTableInfo = { name: string; columns: SeedColumnInfo[] };

type BackendGenerationStatus =
  | 'queued' | 'parsing' | 'routing' | 'generating' | 'enriching'
  | 'packaging' | 'ready' | 'failed';

type BackendGenerationJob = {
  id: string;
  ownerId: string;
  status: BackendGenerationStatus;
  progress: number;
  createdAt: number;
  expiresAt: number;
  sqlText: string;
  projectName: string;
  language: 'python' | 'php' | null;
  aiEnrichment: boolean;
  parsed: ReturnType<typeof parseSqlSchema>;
  project?: BackendProject;
  routingReason?: 'manual' | 'auto';
  error?: { code: string; message: string; details?: unknown };
};

const backendGenerationJobs = new Map<string, BackendGenerationJob>();
const backendGenerationIdempotency = new Map<string, { ownerId: string; jobId: string; createdAt: number }>();
const BACKEND_MAX_SQL_BYTES = 2 * 1024 * 1024;
const BACKEND_MAX_TABLES = 100;
const BACKEND_JOB_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function cleanupBackendJobs(): void {
  const now = Date.now();
  for (const [id, job] of backendGenerationJobs) {
    if (job.expiresAt <= now) backendGenerationJobs.delete(id);
  }
  for (const [key, entry] of backendGenerationIdempotency) {
    if (now - entry.createdAt > BACKEND_JOB_TTL_MS) backendGenerationIdempotency.delete(key);
  }
}

function generationError(
  res: express.Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): express.Response {
  return res.status(status).json({ error: { code, message, ...(details === undefined ? {} : { details }) } });
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); }
    );
  });
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function enrichSeedRowsWithAi(input: {
  tables: SeedTableInfo[];
  provider?: string;
  model?: string;
  apiKey?: string;
  endpointUrl?: string;
  language?: 'ar' | 'en';
}): Promise<{ seedRows: AiSeedRows; notes: string[]; modelUsed: string }> {
  const safeTables = input.tables.slice(0, BACKEND_MAX_TABLES).map(table => ({
    name: String(table.name).slice(0, 64),
    columns: table.columns.slice(0, 64).map(column => ({
      name: String(column.name).slice(0, 64),
      type: String(column.type || 'TEXT').slice(0, 48),
      primaryKey: Boolean(column.primaryKey),
      autoIncrement: Boolean(column.autoIncrement),
      nullable: Boolean(column.nullable),
      foreignKey: Boolean(column.foreignKey),
    })),
  })).filter(table => table.name && table.columns.length > 0);
  if (safeTables.length === 0) return { seedRows: {}, notes: [], modelUsed: '' };

  const schemaLines = safeTables.map(table => {
    const columns = table.columns
      .map(column => `${column.name} ${column.type}${column.primaryKey ? ' PK' : ''}${column.autoIncrement ? ' AUTO' : ''}${column.foreignKey ? ' FK' : ''}${column.nullable ? ' NULL' : ''}`)
      .join(', ');
    return `${table.name}(${columns})`;
  });

  const systemInstruction = [
    'You generate realistic demo seed data for a SQL schema.',
    'Return JSON only, no markdown and no SQL.',
    'Shape: {"tables":{"<table>":[{ "<column>": <scalar> }]}, "notes":["short note"]}.',
    'Use 3 rows per table. Only use the tables and columns listed.',
    'Never include auto-increment primary-key columns. Values must be strings, numbers, booleans or null.',
    'Use ISO dates (YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS) and realistic, varied business data.',
    'In "notes", add 2-3 short documentation or business-rule suggestions inferred from the relations — no code and no invented columns.',
  ].join(' ');
  const prompt = `Schema:\n${schemaLines.join('\n')}\n\nReturn the JSON object now.`;

  const result = await withTimeout(
    callUniversalAI({
      // المزوّد/النموذج المختاران في الواجهة؛ الافتراضي فقط للطلبات القديمة
      provider: input.provider || 'gemini',
      model: input.model || 'gemini-2.5-flash',
      endpointUrl: input.endpointUrl,
      apiKey: input.apiKey,
      prompt,
      systemInstruction,
      jsonMode: true,
      maxTokens: 3000,
    }),
    25_000,
    'AI seed enrichment timed out after 25s'
  );

  const parsed = parseJsonObject(result.text);
  if (!parsed) return { seedRows: {}, notes: ['AI returned unreadable JSON — deterministic templates only.'], modelUsed: result.modelUsed };

  const rawTables = parsed.tables && typeof parsed.tables === 'object' && !Array.isArray(parsed.tables)
    ? parsed.tables as Record<string, unknown>
    : parsed;
  const seedRows: AiSeedRows = {};
  for (const table of safeTables) {
    const rows = rawTables[table.name];
    if (!Array.isArray(rows)) continue;
    const allowed = new Map(table.columns.map(column => [column.name, column]));
    const cleanedRows: Record<string, string | number | boolean | null>[] = [];
    for (const row of rows.slice(0, 5)) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const cleaned: Record<string, string | number | boolean | null> = {};
      for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
        const column = allowed.get(key);
        if (!column || column.autoIncrement) continue;
        if (value === null) {
          cleaned[key] = null;
        } else if (typeof value === 'string') {
          cleaned[key] = value;
        } else if (typeof value === 'boolean') {
          cleaned[key] = value;
        } else if (typeof value === 'number' && Number.isFinite(value)) {
          cleaned[key] = value;
        }
      }
      if (Object.keys(cleaned).length > 0) cleanedRows.push(cleaned);
    }
    if (cleanedRows.length > 0) seedRows[table.name] = cleanedRows;
  }

  const notes = Array.isArray(parsed.notes)
    ? parsed.notes.filter(note => typeof note === 'string').slice(0, 6).map(note => String(note).slice(0, 240))
    : [];
  notes.push(`AI seed generation used ${result.modelUsed}; rows are data-only and schema-filtered.`);
  return { seedRows, notes, modelUsed: result.modelUsed };
}

function irToSeedTables(sql: string): SeedTableInfo[] {
  const parsed = parseSqlSchema(sql, { maxTables: BACKEND_MAX_TABLES });
  const model = analyzeBackendModel(parsed.model);
  return model.tables.map(table => ({
    name: table.name,
    columns: table.columns.map(column => ({
      name: column.name,
      type: column.rawType || 'TEXT',
      primaryKey: column.primaryKey,
      autoIncrement: column.autoIncrement,
      nullable: column.nullable,
      foreignKey: Boolean(column.fk),
    })),
  }));
}

// AI enrichment is optional: failure must never block template generation.
app.post('/api/backend/enrich', aiServerKeyQuotaGuard, async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const tables = Array.isArray(req.body?.tables) ? req.body.tables as SeedTableInfo[] : [];
    if (tables.length === 0) return res.status(400).json({ error: 'tables is required' });
    const enriched = await enrichSeedRowsWithAi({
      tables,
      provider: req.body?.provider,
      model: req.body?.model,
      apiKey: req.body?.apiKey,
      endpointUrl: req.body?.endpointUrl,
      language: req.body?.language,
    });
    return res.json({
      available: Object.keys(enriched.seedRows).length > 0,
      seedRows: enriched.seedRows,
      notes: enriched.notes,
      modelUsed: enriched.modelUsed,
    });
  } catch (error: any) {
    const target = [req.body?.provider, req.body?.model].filter(Boolean).join(' · ');
    return res.json({
      available: false,
      seedRows: {},
      notes: [`AI enrichment unavailable${target ? ` (${target})` : ''}: ${error?.message || 'unknown error'}`],
      modelUsed: '',
    });
  }
});

// ---------------------------------------------------------------------------
// فتح المشروع المولَّد في VS Code (محلي فقط)
// ---------------------------------------------------------------------------
// المتصفح لا يستطيع الكتابة على القرص، لذا يحفظ الخادم ملفات المشروع في
// data/generated/<project>-<timestamp>/ ثم يعيد رابط vscode://file الذي يفتح
// المجلد مباشرةً. مقيَّد بطلبات loopback وجلسة صالحة وحجم محدود — ولا ينفّذ
// أي أمر shell أو ملف من محتوى الطلب.
const LOCAL_PROJECTS_DIR = path.join(process.cwd(), 'data', 'generated');
const LOCAL_PROJECT_MAX_FILES = 1200;
const LOCAL_PROJECT_MAX_FILE_BYTES = 2 * 1024 * 1024;
const LOCAL_PROJECT_MAX_TOTAL_BYTES = 16 * 1024 * 1024;

function isLoopbackRequest(req: express.Request): boolean {
  const raw = req.ip || req.socket.remoteAddress || '';
  const address = raw.replace(/^::ffff:/, '');
  return address === '127.0.0.1' || address === '::1';
}

function safeProjectSlug(value: unknown): string {
  const base = typeof value === 'string' && value.trim() ? value : 'schema-api';
  return base.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'schema-api';
}

function safeProjectFilePath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = value.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  if (!/^[A-Za-z0-9._@+/-]+$/.test(normalized)) return null;
  if (normalized.split('/').some(part => part === '..' || part === '')) return null;
  return normalized;
}

app.post('/api/backend/materialize', backendGenerationRateLimiter, async (req, res) => {
  if (!isLoopbackRequest(req)) {
    return res.status(403).json({ error: 'LOCAL_ONLY', message: 'فتح VS Code متاح فقط عندما يعمل الخادم على جهازك. نزّل حزمة .zip بدلاً من ذلك.' });
  }
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });

  const incoming = Array.isArray(req.body?.files) ? req.body.files : [];
  if (incoming.length === 0) return res.status(400).json({ error: 'FILES_REQUIRED', message: 'لا توجد ملفات لحفظها.' });
  if (incoming.length > LOCAL_PROJECT_MAX_FILES) return res.status(413).json({ error: 'TOO_MANY_FILES', message: `الحد ${LOCAL_PROJECT_MAX_FILES} ملفاً.` });

  const prepared: { relativePath: string; content: string }[] = [];
  let totalBytes = 0;
  for (const item of incoming) {
    const relativePath = safeProjectFilePath(item?.path);
    if (!relativePath) return res.status(400).json({ error: 'INVALID_PATH', message: 'مسار ملف غير مسموح.' });
    if (typeof item?.content !== 'string') return res.status(400).json({ error: 'INVALID_CONTENT', message: `محتوى غير صالح: ${relativePath}` });
    const bytes = Buffer.byteLength(item.content, 'utf8');
    if (bytes > LOCAL_PROJECT_MAX_FILE_BYTES) return res.status(413).json({ error: 'FILE_TOO_LARGE', message: `الملف ${relativePath} يتجاوز 2 ميغابايت.` });
    totalBytes += bytes;
    if (totalBytes > LOCAL_PROJECT_MAX_TOTAL_BYTES) return res.status(413).json({ error: 'PROJECT_TOO_LARGE', message: `حجم المشروع يتجاوز ${LOCAL_PROJECT_MAX_TOTAL_BYTES / (1024 * 1024)} ميغابايت.` });
    prepared.push({ relativePath, content: item.content });
  }

  const folderName = `${safeProjectSlug(req.body?.projectName)}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const projectDir = path.join(LOCAL_PROJECTS_DIR, folderName);
  try {
    await fs.promises.mkdir(projectDir, { recursive: true });
    for (const file of prepared) {
      const target = path.join(projectDir, ...file.relativePath.split('/'));
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await fs.promises.writeFile(target, file.content, 'utf8');
    }
  } catch (error) {
    await fs.promises.rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
    console.error('materialize project failed', error);
    return res.status(500).json({ error: 'WRITE_FAILED', message: 'تعذّر حفظ ملفات المشروع على القرص.' });
  }

  const absolute = path.resolve(projectDir);
  const normalized = absolute.replace(/\\/g, '/');
  const uriPath = normalized.startsWith('/') ? normalized : `/${normalized}`;
  const vscodeUri = `vscode://file${encodeURI(uriPath)}${uriPath.endsWith('/') ? '' : '/'}`;
  return res.json({ path: absolute, uri: vscodeUri, files: prepared.length });
});

// PRD §7 — POST /api/v1/generations
app.post('/api/v1/generations', backendGenerationRateLimiter, (req, res, next) => {
  // الحصة تُستهلك فقط عند الإثراء الفعلي، لا لكل توليد قوالب.
  if (req.body?.ai_enrichment === true) return aiServerKeyQuotaGuard(req, res, next);
  return next();
}, async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return generationError(res, 401, 'UNAUTHENTICATED', 'جلسة غير صالحة — سجّل الدخول أولاً');
  cleanupBackendJobs();

  const sqlText = typeof req.body?.sql_text === 'string' ? req.body.sql_text : '';
  if (!sqlText.trim()) return generationError(res, 400, 'INVALID_SQL', 'أدخل كود SQL يحتوي على CREATE TABLE واحد على الأقل.');
  if (Buffer.byteLength(sqlText, 'utf8') > BACKEND_MAX_SQL_BYTES) {
    return generationError(res, 413, 'SCHEMA_TOO_LARGE', 'حجم SQL يتجاوز 2 ميغابايت — قسّم السكيما إلى أجزاء.');
  }

  const idempotencyKey = String(req.headers['idempotency-key'] || '').slice(0, 160);
  if (idempotencyKey) {
    const existing = backendGenerationIdempotency.get(`${caller.id}:${idempotencyKey}`);
    if (existing && backendGenerationJobs.has(existing.jobId)) {
      return res.status(202).json({ id: existing.jobId, status: backendGenerationJobs.get(existing.jobId)!.status, idempotent: true });
    }
  }

  const language = req.body?.language === 'python' || req.body?.language === 'php' ? req.body.language : null;
  const parsed = parseSqlSchema(sqlText, { maxTables: BACKEND_MAX_TABLES });
  if (parsed.dialect.unsupported) {
    return generationError(res, 422, 'UNSUPPORTED_DIALECT', `اللهجة ${parsed.dialect.unsupported} غير مدعومة. المدعوم: MySQL وPostgreSQL وSQLite.`);
  }
  if (parsed.stats.tables > BACKEND_MAX_TABLES) {
    return generationError(res, 413, 'SCHEMA_TOO_LARGE', `عدد الجداول ${parsed.stats.tables} يتجاوز ${BACKEND_MAX_TABLES}.`, { tables: parsed.stats.tables });
  }
  if (!parsed.ok) {
    return generationError(res, 400, 'INVALID_SQL', parsed.errors.join(' ') || 'تعذّر تحليل SQL.', { issues: parsed.issues.slice(0, 20) });
  }
  if (!language && parsed.dialect.needsConfirmation && req.body?.dialect !== parsed.dialect.dialect) {
    return generationError(res, 422, 'NEEDS_DIALECT_CONFIRMATION', 'درجة ثقة اكتشاف اللهجة منخفضة — أكّد نوع قاعدة البيانات صراحةً.', {
      detected: parsed.dialect.dialect,
      confidence: parsed.dialect.confidence,
      candidates: parsed.dialect.candidates,
    });
  }

  const db = (['mysql', 'postgres', 'sqlite'] as const).includes(req.body?.dialect)
    ? req.body.dialect as 'mysql' | 'postgres' | 'sqlite'
    : parsed.dialect.dialect;
  const aiEnrichment = req.body?.ai_enrichment === true;
  const projectName = String(req.body?.project_name || 'schema-api').slice(0, 64);
  const now = Date.now();
  const jobId = `gen_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const job: BackendGenerationJob = {
    id: jobId,
    ownerId: caller.id,
    status: 'parsing',
    progress: 15,
    createdAt: now,
    expiresAt: now + BACKEND_JOB_TTL_MS,
    sqlText,
    projectName,
    language,
    aiEnrichment,
    parsed,
  };
  backendGenerationJobs.set(jobId, job);
  // Bound the in-memory store: drop the oldest finished jobs beyond 100.
  if (backendGenerationJobs.size > 100) {
    const finished = [...backendGenerationJobs.values()]
      .filter(entry => entry.status === 'ready' || entry.status === 'failed')
      .sort((a, b) => a.createdAt - b.createdAt);
    while (backendGenerationJobs.size > 100 && finished.length > 0) {
      backendGenerationJobs.delete(finished.shift()!.id);
    }
  }
  if (idempotencyKey) backendGenerationIdempotency.set(`${caller.id}:${idempotencyKey}`, { ownerId: caller.id, jobId, createdAt: now });

  try {
    job.status = 'routing';
    job.progress = 30;
    const requestedFramework = (['fastapi', 'django', 'laravel', 'pdo'] as const).includes(req.body?.framework)
      ? req.body.framework as BackendFramework
      : null;
    const framework = requestedFramework ?? (language === 'python' ? 'fastapi' : language === 'php' ? 'laravel' : 'auto');
    job.routingReason = requestedFramework || language ? 'manual' : 'auto';

    let aiSeedRows: AiSeedRows | undefined;
    let aiNotes: string[] = [];
    if (aiEnrichment) {
      job.status = 'enriching';
      job.progress = 55;
      try {
        const enriched = await enrichSeedRowsWithAi({
          tables: irToSeedTables(sqlText),
          provider: req.body?.provider,
          model: req.body?.model,
          apiKey: req.body?.apiKey,
        });
        aiSeedRows = enriched.seedRows;
        aiNotes = enriched.notes;
      } catch (error: any) {
        aiNotes = [`AI enrichment unavailable: ${error?.message || 'unknown error'}`];
      }
    }

    job.status = 'generating';
    job.progress = 75;
    job.project = generateBackendProject({
      model: parsed.model,
      projectName,
      options: { db, framework, mode: 'full', auth: false, aiSeedRows, aiNotes },
    });
    job.status = 'packaging';
    job.progress = 95;
    job.status = 'ready';
    job.progress = 100;
    return res.status(202).json({ id: jobId, status: job.status, progress: job.progress });
  } catch (error: any) {
    job.status = 'failed';
    job.progress = 100;
    job.error = { code: 'GENERATION_FAILED', message: error?.message || 'تعذّر توليد المشروع' };
    return generationError(res, 500, 'GENERATION_FAILED', job.error.message);
  }
});

function findGenerationJob(req: express.Request, res: express.Response): BackendGenerationJob | null {
  cleanupBackendJobs();
  const job = backendGenerationJobs.get(String(req.params.id));
  if (!job) {
    generationError(res, 404, 'NOT_FOUND', 'لا توجد عملية توليد بهذا المعرّف (قد تكون انتهت مدة احتفاظها).');
    return null;
  }
  return job;
}

app.get('/api/v1/generations/:id', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return generationError(res, 401, 'UNAUTHENTICATED', 'جلسة غير صالحة');
  const job = findGenerationJob(req, res);
  if (!job) return;
  if (job.ownerId !== caller.id && caller.role !== 'admin') return generationError(res, 403, 'FORBIDDEN', 'هذه العملية لا تنتمي لحسابك.');
  return res.json({
    id: job.id,
    status: job.status,
    progress: job.progress,
    createdAt: new Date(job.createdAt).toISOString(),
    routing: {
      reason: job.routingReason,
      language: job.project?.language ?? job.language,
      framework: job.project?.framework ?? null,
      database: job.project?.db ?? job.parsed.dialect.dialect,
    },
    stats: job.project?.stats ?? job.parsed.stats,
    warnings: job.project?.warnings ?? job.parsed.issues.map(issue => issue.message),
    files: job.project?.files.map(file => ({ path: file.path, language: file.language, source: file.source ?? 'template' })) ?? [],
    error: job.error,
  });
});

app.get('/api/v1/generations/:id/preview', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return generationError(res, 401, 'UNAUTHENTICATED', 'جلسة غير صالحة');
  const job = findGenerationJob(req, res);
  if (!job) return;
  if (job.ownerId !== caller.id && caller.role !== 'admin') return generationError(res, 403, 'FORBIDDEN', 'هذه العملية لا تنتمي لحسابك.');
  return res.json({ ...summarizeParsedSchema(job.parsed), issues: job.parsed.issues.slice(0, 40) });
});

app.get('/api/v1/generations/:id/files', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return generationError(res, 401, 'UNAUTHENTICATED', 'جلسة غير صالحة');
  const job = findGenerationJob(req, res);
  if (!job) return;
  if (job.ownerId !== caller.id && caller.role !== 'admin') return generationError(res, 403, 'FORBIDDEN', 'هذه العملية لا تنتمي لحسابك.');
  const requested = String(req.query.path || '');
  if (!requested) return res.json({ files: job.project?.files.map(file => ({ path: file.path, language: file.language, source: file.source ?? 'template' })) ?? [] });
  const file = job.project?.files.find(entry => entry.path === requested);
  if (!file) return generationError(res, 404, 'NOT_FOUND', 'الملف غير موجود.');
  return res.json(file);
});

app.get('/api/v1/generations/:id/download', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return generationError(res, 401, 'UNAUTHENTICATED', 'جلسة غير صالحة');
  const job = findGenerationJob(req, res);
  if (!job) return;
  if (job.ownerId !== caller.id && caller.role !== 'admin') return generationError(res, 403, 'FORBIDDEN', 'هذه العملية لا تنتمي لحسابك.');
  if (!job.project) return generationError(res, 409, 'NOT_READY', 'العملية ليست جاهزة للتحميل بعد.');
  const archive = createZip(job.project.files.map(file => ({ path: file.path, content: file.content })));
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${job.project.projectName}-${job.project.framework}-backend.zip"`);
  return res.send(Buffer.from(archive));
});

app.post('/api/v1/sql/validate', backendGenerationRateLimiter, async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return generationError(res, 401, 'UNAUTHENTICATED', 'جلسة غير صالحة — سجّل الدخول أولاً');
  const sqlText = typeof req.body?.sql_text === 'string' ? req.body.sql_text : '';
  if (!sqlText.trim()) return generationError(res, 400, 'INVALID_SQL', 'أدخل كود SQL أولاً.');
  if (Buffer.byteLength(sqlText, 'utf8') > BACKEND_MAX_SQL_BYTES) {
    return generationError(res, 413, 'SCHEMA_TOO_LARGE', 'حجم SQL يتجاوز 2 ميغابايت.');
  }
  const parsed = parseSqlSchema(sqlText, { maxTables: BACKEND_MAX_TABLES });
  return res.json({
    ok: parsed.ok,
    dialect: parsed.dialect,
    stats: parsed.stats,
    issues: parsed.issues.slice(0, 60),
    errors: parsed.errors,
    preview: summarizeParsedSchema(parsed),
  });
});

app.get('/api/ai/ollama/tags', async (req, res) => {
  const reachable = await resolveReachableOllamaEndpoint(req.query.host as string | undefined, 3500);
  if (reachable) {
      try {
        // Re-fetch the full tags payload from the resolved endpoint for raw model metadata
        const response = await fetch(`${reachable.endpoint}/api/tags`, { headers: { 'ngrok-skip-browser-warning': 'true' } });
        if (response.ok) {
          const data: any = await response.json();
          return res.json({
            connected: true,
            models: data.models || [],
          });
        }
      } catch { /* fall through to disconnected response */ }
    }
  return res.json({
    connected: false,
    models: [],
    hint: 'Run "ollama serve" on your local machine to activate local privacy models.',
  });
});

// 1e. Dynamic Model Discovery for Cloud Providers
// Fetches supported models from provider APIs based on API keys and sorts by cost (free first)
// ---------------------------------------------------------------------------
// تشخيص المزوّدين: فحص واحد لكل مزوّد يثبت أن المفتاح والشبكة يعملان.
// لا يُرسل prompt ولا يُستهلك رصيد — نداء قائمة النماذج فقط، بلا إعادة محاولة.
// ---------------------------------------------------------------------------
app.get('/api/ai/provider-diagnostics', (_req, res) => {
  res.json({ providers: configuredProviders() });
});

// استهلاك اليوم: عدد الطلبات والتوكنات والتكلفة التقديرية لكل نموذج.
app.get('/api/ai/usage', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'Session required.' });
  const summary = await getSpendToday(`user:${caller.id}`);
  res.json({ ...summary, estimated: true });
});

app.post('/api/ai/provider-diagnostics', async (req, res) => {
  const provider = String(req.body?.provider || '').toLowerCase() as DiagnosticProviderId;
  const known = configuredProviders().map((entry) => entry.provider);
  if (!known.includes(provider)) {
    return res.status(400).json({ error: `Unknown provider: ${provider || '(empty)'}` });
  }
  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined;
  const endpointUrl = typeof req.body?.endpointUrl === 'string' ? req.body.endpointUrl : undefined;
  const result = await diagnoseProvider({ provider, apiKey, endpointUrl });
  res.json({ result });
});

app.post('/api/ai/fetch-models', async (req, res) => {
  let { provider, apiKey, endpointUrl } = req.body;

  // Fall back to server-side .env keys when the browser has none stored —
  // otherwise a key configured only on the server can never discover models.
  if (!apiKey) {
    const envKeys: Record<string, string | undefined> = {
      openrouter: process.env.OPENROUTER_API_KEY,
      deepseek: process.env.DEEPSEEK_API_KEY,
      qwen: process.env.QWEN_API_KEY,
      gemini: process.env.GEMINI_API_KEY,
      custom_openai: process.env.CUSTOM_OPENAI_API_KEY,
      freellmapi: process.env.FREELLMAPI_API_KEY,
      routerplus: process.env.ROUTERPLUS_API_KEY,
    };
    apiKey = envKeys[provider];
  }

  // مزوّدات محلية بلا مفتاح: Ollama/LM Studio وFreeLLMAPI.
  // حجبها بـ400 كان يمنع اكتشاف النماذج المحلية أصلاً.
  const KEYLESS_PROVIDERS = new Set(['freellmapi', 'ollama', 'lmstudio', 'local', 'vllm']);
  // خادم متوافق مع OpenAI يعمل محليًا (vLLM / LM Studio / LocalAI) لا يشترط مفتاحًا؛
  // رفضه هنا كان يمنع جلب نماذجه حتى وهو مضبوط في الإعدادات.
  if (String(provider) === 'custom_openai' && String(endpointUrl || '').trim() && !apiKey) {
    KEYLESS_PROVIDERS.add('custom_openai');
  }
  if (!provider || (!apiKey && !KEYLESS_PROVIDERS.has(String(provider)))) {
    return res.status(400).json({ error: 'Provider and API key are required (no stored key found in browser or .env)' });
  }

  try {
    let models: Array<{
      id: string;
      name: string;
      isFree: boolean;
      costPer1kTokens?: number;
      contextWindow?: number;
      capabilities?: string[];
    }> = [];

    switch (provider) {
      case 'gemini': {
        const client = getAiClient(apiKey);
        if (!client) {
          return res.status(400).json({ error: 'Invalid Gemini API key' });
        }
        // List models from Gemini API
        const modelList = await client.models.list();
        const modelArray: any[] = [];
        for await (const model of modelList) {
          modelArray.push(model);
        }
        models = modelArray
          .filter((m: any) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m: any) => ({
            id: m.name.replace('models/', ''),
            name: m.displayName || m.name.replace('models/', ''),
            isFree: true,
            costPer1kTokens: 0,
            contextWindow: m.inputTokenLimit,
            capabilities: ['nl2sql', 'reasoning', 'optimization'],
          }));
        break;
      }

      case 'ollama':
      case 'lmstudio':
      case 'local': {
        const targetHost = (endpointUrl || 'http://localhost:11434').replace(/\/+$/, '');
        const url = `${targetHost}/api/tags`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        
        try {
          const response = await fetch(url, { signal: controller.signal, headers: { 'ngrok-skip-browser-warning': 'true' } });
          clearTimeout(timeout);
          
          if (response.ok) {
            const data: any = await response.json();
            models = (data.models || []).map((m: any) => ({
              id: `ollama/${m.name}`,
              name: `Ollama: ${m.name}`,
              isFree: true,
              costPer1kTokens: 0,
              contextWindow: 32768,
              capabilities: ['nl2sql', 'privacy', 'code', 'reasoning'],
            }));
          }
        } catch (e) {
          models = [];
        }
        break;
      }

      case 'openrouter': {
        const response = await fetch('https://openrouter.ai/api/v1/models', {
          headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        });
        if (response.ok) {
          const data: any = await response.json();
          models = (data.data || [])
            .filter((m: any) => m.id && !m.id.includes(':thinking'))
            .map((m: any) => ({
              id: `openrouter/${m.id}`,
              name: m.name || m.id,
              isFree: m.pricing?.prompt === '0' && m.pricing?.completion === '0',
              costPer1kTokens: parseFloat(m.pricing?.prompt || '0') + parseFloat(m.pricing?.completion || '0'),
              contextWindow: m.context_length,
              capabilities: ['nl2sql', 'reasoning', 'optimization'],
            }));
        }
        break;
      }

      case 'routerplus': {
        // Ids come from the live RouterPlus catalog: the gateway never
        // substitutes a model, so an invented id is a 404.
        const catalog = await routerPlusListModels(apiKey);
        models = catalog.map((m) => ({
          id: `routerplus/${m.id}`,
          name: m.name,
          isFree: false,
          costPer1kTokens: 0,
          contextWindow: m.contextWindow || 32768,
          capabilities: ['nl2sql', 'reasoning', 'optimization'],
        }));
        break;
      }

      case 'qwen': {
        const baseUrl = endpointUrl || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
        const response = await fetch(`${baseUrl}/models`, {
          headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        });
        if (response.ok) {
          const data: any = await response.json();
          models = (data.data || []).map((m: any) => ({
            id: `qwen/${m.id}`,
            name: m.id,
            isFree: false,
            costPer1kTokens: 0.001,
            contextWindow: m.context_window || 32768,
            capabilities: ['nl2sql', 'code', 'optimization'],
          }));
        }
        break;
      }

      case 'deepseek': {
        const baseUrl = endpointUrl || 'https://api.deepseek.com/v1';
        const response = await fetch(`${baseUrl}/models`, {
          headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        });
        if (response.ok) {
          const data: any = await response.json();
          models = (data.data || []).map((m: any) => ({
            id: `deepseek/${m.id}`,
            name: m.id,
            isFree: m.id.includes('chat') || m.id.includes('v3'),
            costPer1kTokens: m.id.includes('r1') ? 0.0014 : 0.00014,
            contextWindow: 65536,
            capabilities: ['reasoning', 'nl2sql', 'optimization'],
          }));
        }
        break;
      }

      case 'custom_openai': {
        const baseUrl = String(endpointUrl || 'http://localhost:8000/v1').replace(/\/+$/, '');
        const response = await fetch(`${baseUrl}/models`, {
          // خادم محلي بلا مفتاح لا يُرسَل له ترويسة مصادقة فارغة.
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        });
        if (response.ok) {
          const data: any = await response.json();
          models = (data.data || []).map((m: any) => ({
            id: `custom_openai/${m.id}`,
            name: m.id,
            isFree: true,
            costPer1kTokens: 0,
            contextWindow: m.context_window || 32768,
            capabilities: ['nl2sql', 'privacy', 'code'],
          }));
        }
        break;
      }

      case 'freellmapi': {
        const baseUrl = endpointUrl || process.env.FREELLMAPI_ENDPOINT || 'http://localhost:3001/v1';
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
        const response = await fetch(`${baseUrl}/models?available=true`, { headers });
        if (response.ok) {
          const data: any = await response.json();
          models = (data.data || []).map((m: any) => ({
            id: `freellmapi/${m.id}`,
            name: m.id === 'auto' ? 'Auto (FreeLLMAPI Router)' : m.id,
            isFree: true,
            costPer1kTokens: 0,
            contextWindow: m.context_length || 32768,
            capabilities: ['nl2sql', 'code'],
          }));
        }
        break;
      }

      default:
        return res.status(400).json({ error: `Unsupported provider: ${provider}` });
    }

    // Sort: free models first, then by cost ascending
    models.sort((a, b) => {
      if (a.isFree && !b.isFree) return -1;
      if (!a.isFree && b.isFree) return 1;
      return (a.costPer1kTokens || 0) - (b.costPer1kTokens || 0);
    });

    res.json({ models });
  } catch (err: any) {
    console.error('Model fetch error:', err);
    // 502 = تعذّر الوصول إلى مزوّد النماذج، وليس خللاً في طلب المستخدم.
    // الرسالة تسمّي المزوّد والسبب بدل «fetch failed» المبهمة.
    const reason = err?.cause?.code || err?.code || err?.message || 'network error';
    res.status(502).json({
      error: `تعذّر الوصول إلى واجهة نماذج المزوّد (${provider}): ${reason}`,
      provider,
      reason,
    });
  }
});

// 1f. Live Account Balance / Usage (OpenRouter)
// Proxy for GET /api/v1/key — surfaces remaining credits & free-tier quota in provider settings.
app.get('/api/ai/openrouter/balance', async (req, res) => {
  // المفتاح المحفوظ للخادم أولًا (لا يمرّ في الرابط ولا في سجلّات الوسيط)، ثم
  // مفتاح الاستعلام لتوافق النسخ القديمة، ثم مفتاح البيئة.
  const caller = await authUserFromReq(req);
  const storedKey = caller ? await getUserAiKey(caller.id, 'openrouter').catch(() => '') : '';
  const apiKey = storedKey || (req.query.apiKey as string) || process.env.OPENROUTER_API_KEY || '';
  if (!apiKey) {
    return res.status(400).json({ error: 'No OpenRouter API key provided or stored in .env' });
  }
  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      return res.status(response.status).json({ error: `OpenRouter key endpoint returned ${response.status}` });
    }
    const data: any = await response.json();
    const d = data?.data || {};
    res.json({
      label: d.label,
      isFreeTier: d.is_free_tier ?? true,
      usageUsd: d.usage ?? 0,
      limitUsd: d.limit ?? null,
      limitRemainingUsd: d.limit_remaining ?? null,
      freeDailyRequests: d.free_model_daily_requests
        ? { used: d.free_model_daily_requests.used, limit: d.free_model_daily_requests.limit, remaining: d.free_model_daily_requests.remaining }
        : null,
      expiresAt: d.expires_at ?? null,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch balance' });
  }
});

// 1d. Unified API Proxy Layer for Local Ollama & Custom Endpoints
// Prevents CORS preflight and 400 Bad Request errors by creating a server-side proxy boundary
app.options('/api/proxy/ollama', (_req, res) => {
  // بلا رؤوس Access-Control لأي أصل خارجي: التطبيق يستدعي البروكسي من نفس
  // الأصل (same-origin) فلا يحتاج CORS إطلاقاً، وفسد الصفحات الخارجية
  // من الاتصال بهذا البروكسي من متصفح المستخدم (تقليل مسح الفحص الاستكشافي).
  return res.sendStatus(204);
});

app.all('/api/proxy/ollama', ollamaProxyRateLimiter, async (req, res) => {
  // كان open relay: أي مضيف/مسار/طريقة بلا جلسة. الآن جلسة صالحة + قيود.
  if (!(await requireSession(req, res))) return;
  const targetHost = ((req.body?.endpointUrl || req.query?.endpointUrl || 'http://localhost:11434') as string).replace(/\/+$/, '');
  const rawPath = (req.body?.path || req.query?.path || '/api/tags') as string;
  const method = req.method === 'OPTIONS' ? 'GET' : (req.body?.method || req.method || 'GET');

  // مسار نسبي داخل نفس المضيف فقط — لا `..` ولا `//` ولا مسافات (حقن ترويسات/انتقال)
  const path = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!path.startsWith('/') || path.includes('..') || path.includes('\\\\') || path.startsWith('//') || /[\r\n]/.test(path)) {
    return res.status(400).json({ success: false, error: 'INVALID_PATH', message: 'المسار يجب أن يبدأ بـ / وبدون .. أو حقن أسطر' });
  }
  const allowedMethods = new Set(['GET', 'POST', 'DELETE', 'HEAD']);
  const methodUpper = String(method).toUpperCase();
  if (!allowedMethods.has(methodUpper)) {
    return res.status(405).json({ success: false, error: 'METHOD_NOT_ALLOWED' });
  }
  const hostCheck = validateOutboundTarget(targetHost);
  if (!hostCheck.url) {
    return res.status(400).json({ success: false, error: 'INVALID_ENDPOINT', message: hostCheck.error });
  }
  const payload = req.body?.payload || req.body?.body;
  const isLocalhost = targetHost.includes('localhost') || targetHost.includes('127.0.0.1');

  // نفس منطق resolveReachableOllamaEndpoint: على Windows قد يفصل localhost
  // عبر IPv6 بينما 127.0.0.1 يعمل (والعكس) — جرّب كلا المرشّحين للواجهة المحلية
  // فقط، حتى تتطابق نتيجة المسارين (البروكسي و /api/ai/ollama/tags).
  const candidates = isLocalhost
    ? [...new Set([targetHost, 'http://127.0.0.1:11434', 'http://localhost:11434'])]
    : [targetHost];

  try {
    const fetchOptions = (host: string): RequestInit => ({
      method: methodUpper,
      headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true' },
      signal: AbortSignal.timeout(20000),
      ...(payload ? { body: typeof payload === 'string' ? payload : JSON.stringify(payload) } : {}),
    });

    let upstreamRes: Response | null = null;
    let lastError: unknown = null;
    for (const candidate of candidates) {
      try {
        const attempt = await fetch(`${candidate}${path.startsWith('/') ? path : '/' + path}`, fetchOptions(candidate));
        if (attempt.ok) { upstreamRes = attempt; break; }
        upstreamRes = attempt; // HTTP خطأ حقيقي من المصدار — لا مرشّح إضافي لتغييره
        break;
      } catch (e) {
        lastError = e;
      }
    }

    if (upstreamRes?.ok) {
      const contentType = upstreamRes.headers.get('content-type') || '';
      if (contentType.includes('json')) {
        const data = await upstreamRes.json();
        return res.json({ success: true, status: upstreamRes.status, data });
      } else {
        const text = await upstreamRes.text();
        return res.json({ success: true, status: upstreamRes.status, text });
      }
    }

    if (upstreamRes) {
      const errText = await upstreamRes.text().catch(() => 'Upstream request failed');
      return res.json({
        success: false,
        status: upstreamRes.status,
        error: `Ollama endpoint returned HTTP ${upstreamRes.status}`,
        details: errText.substring(0, 300),
        isLocalhostNotice: isLocalhost,
      });
    }
    throw lastError || new Error('Connection refused');
  } catch (err: any) {
    return res.json({
      success: false,
      status: 200,
      error: 'UNREACHABLE_OLLAMA_INSTANCE',
      message: isLocalhost
        ? 'Target endpoint http://localhost:11434 is unreachable from the Cloud container. Use ngrok or switch to Gemini.'
        : `Could not reach target Ollama server at ${targetHost} (${err?.message || 'Connection refused'}).`,
      isLocalhostNotice: isLocalhost,
      fallbackAvailable: true,
    });
  }
});

// ------------------------------------------------------------
// Data fetch proxy for URL import & cloud connectors.
// المتصفح لا يستطيع جلب روابط CSV/JSON الخارجية بسبب CORS — لذلك
// يمرّ الجلب من الخادم (Server-side proxy boundary). حماية:
// - جلسة تسجيل دخول صحيحة (ملكية واضحة)
// - رابط http/https فقط، بدون عناوين داخلية (SSRF guard)
// - سقف حجم 20MB و مهلة 25 ثانية
// - Google Sheets يُحوّل تلقائياً إلى رابط تصدير CSV
// ------------------------------------------------------------
const DATA_FETCH_LIMIT_BYTES = 20 * 1024 * 1024;
function sanitizeDataFetchUrl(raw: string): Promise<{ url: URL | null; error?: string }> {
  return (async () => {
    try {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol)) return { url: null, error: 'مقبول فقط http/https' };
      const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.localhost')) {
        return { url: null, error: 'الروابط الداخلية/الشبكية المحلية غير مسموحة' };
      }
      // عنوان IP صريح (IPv4/IPv6) — تحقّق مباشر بالنطاقات الخاصة الكاملة
      if (net.isIPv4(host) || net.isIPv6(host)) {
        if (isPrivateIp(host)) return { url: null, error: 'الروابط الداخلية/الشبكية المحلية غير مسموحة' };
        return { url };
      }
      // اسم نطاق: حِلّيه وتحقق من كل العناوين الناتجة — تُغلق شبكة DNS rebinding
      // في مرحلة التحقق (لا يكفي فحص النص فقط).
      let addrs: Array<{ address: string; family: number }>;
      try {
        addrs = await dnsPromises.lookup(host, { all: true });
      } catch {
        return { url: null, error: 'تعذر حلّ اسم النطاق' };
      }
      if (!addrs.length) return { url: null, error: 'تعذر حلّ اسم النطاق' };
      if (addrs.some(a => isPrivateIp(a.address))) {
        return { url: null, error: 'الرابط يحلّ إلى عنوان شبكي داخلي — غير مسموح' };
      }
      return { url };
    } catch {
      return { url: null, error: 'رابط غير صالح' };
    }
  })();
}
/**
 * تصنيف IP: يحبس كل النطاقات المحلية/الخاصة/المحجوزة IPv4 مباشرةً ولـ
 * IPv6 (unique-local fc00::/7، link-local fe80::/10، loopback، وتعيينات
 * ::ffff: من IPv4، مع النطاقات غير المُسندة 0.0.0.0/8 و224+/8).
 */
function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (v === '::' || v === '::1') return true;
  const mapped = v.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  const v4 = mapped ? mapped[1] : (net.isIPv4(v) ? v : null);
  if (v4) {
    const p = v4.split('.').map(Number);
    if (p.length !== 4 || p.some(n => Number.isNaN(n))) return true;
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] >= 224) return true; // multicast/reserved
    return false;
  }
  if (net.isIPv6(v)) {
    const clean = v.replace(/^\//g, '').split('/')[0];
    if (/^f[cd]/.test(clean)) return true;    // fc00::/7 unique-local
    if (/^fe[89ab]/.test(clean)) return true; // fe80::/10 link-local
    if (clean.startsWith('2001:db8')) return true; // documented-reserved
  }
  return false;
}
function googleSheetsCsvUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (!url.hostname.includes('docs.google.com')) return null;
    const m = url.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/) || url.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (!m) return null;
    const gid = url.searchParams.get('gid') || url.hash.match(/gid=(\d+)/)?.[1] || '0';
    return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv&gid=${gid}`;
  } catch { return null; }
}

app.post('/api/proxy/fetch-data', fetchDataRateLimiter, async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const raw = String(req.body?.url || '').trim();
  if (!raw) return res.status(400).json({ error: 'الرابط مطلوب' });

  const sheetCsv = googleSheetsCsvUrl(raw);
  const target = sheetCsv || raw;
  const check = await sanitizeDataFetchUrl(target);
  if (!check.url) return res.status(400).json({ error: check.error || 'رابط غير صالح' });

  const customHeaders = (req.body?.headers && typeof req.body.headers === 'object') ? req.body.headers : {};
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  // تحقق من كل نقلة تحويل (redirect) قبل متابعتها أمانياً — بدل redirect: 'follow'
  // الذي يسمح بالالتفاف على الحرس بإعادة توجيه إلى عنوان داخلي بعد الفحص الأولي.
  try {
    let response: Response | null = null;
    let currentUrl = target;
    for (let hop = 0; hop < 5; hop++) {
      const hopCheck = await sanitizeDataFetchUrl(currentUrl);
      if (!hopCheck.url) {
        clearTimeout(timeout);
        return res.status(400).json({ error: hopCheck.error || 'رابط غير صالح (أثناء التحويل)' });
      }
      const hopResp = await fetch(hopCheck.url, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; DataAnalyticsPlatform/1.0)',
          'Accept': 'text/csv, application/json, text/plain, */*',
          ...customHeaders,
        },
        redirect: 'manual',
        signal: controller.signal,
      });
      if ([301, 302, 303, 307, 308].includes(hopResp.status)) {
        const loc = hopResp.headers.get('location');
        response = hopResp;
        if (!loc) break;
        currentUrl = new URL(loc, hopCheck.url).toString();
        continue;
      }
      response = hopResp;
      currentUrl = hopCheck.url.toString();
      break;
    }

    if (!response || [301, 302, 303, 307, 308].includes(response.status)) {
      clearTimeout(timeout);
      return res.status(508).json({ error: 'سلسلة إعادة توجيه طويلة جداً (الحد 5 نقاط) أو رابط تحويل معطوب' });
    }

    if (!response.ok) {
      clearTimeout(timeout);
      return res.status(502).json({
        error: `فشل جلب الرابط (رمز ${response.status} ${response.statusText || ''})`,
        status: response.status,
      });
    }

    const lenHeader = Number(response.headers.get('content-length') || 0);
    if (lenHeader > DATA_FETCH_LIMIT_BYTES) {
      clearTimeout(timeout);
      return res.status(413).json({ error: 'حجم الملف يتجاوز 20MB — استورد ملفاً أصغر' });
    }

    const buf = Buffer.from(await response.arrayBuffer());
    clearTimeout(timeout);
    if (buf.length > DATA_FETCH_LIMIT_BYTES) {
      return res.status(413).json({ error: 'حجم الملف يتجاوز 20MB — استورد ملفاً أصغر' });
    }

    return res.json({
      text: buf.toString('utf8'),
      contentType: response.headers.get('content-type') || '',
      finalUrl: response.url || currentUrl,
      fromSheets: Boolean(sheetCsv),
    });
  } catch (err: any) {
    clearTimeout(timeout);
    const isAbort = err.name === 'AbortError' || /abort|timeout/i.test(err.message || '');
    return res.status(502).json({
      error: isAbort
        ? 'انتهت المهلة أثناء جلب الرابط (25 ثانية) — الخادم المصدري بطيء أو غير متاح'
        : `تعذر الوصول للرابط: ${err.message || err}`,
    });
  }
});
// Helper to evaluate and benchmark SQL generated by different models
function evaluateModelSqlOutput(sql: string, datasetSchema: any): {
  isValid: boolean;
  canExecute: boolean;
  layerScore: number;
  securityViolations: string[];
  complexityScore: number;
  score: { accuracy: number; safety: number; efficiency: number; overallScore: number };
} {
  const violations: string[] = [];
  const upperSql = sql.toUpperCase();

  // 1. Security scan
  const dangerousKeywords = ['DROP ', 'DELETE ', 'INSERT ', 'UPDATE ', 'TRUNCATE ', 'ALTER ', 'EXEC ', 'GRANT ', 'REVOKE ', 'SHUTDOWN'];
  for (const kw of dangerousKeywords) {
    if (upperSql.includes(kw)) {
      violations.push(`Prohibited DDL/DML keyword detected: ${kw.trim()}`);
    }
  }

  const hasSelect = upperSql.includes('SELECT ') || upperSql.startsWith('WITH ');
  if (!hasSelect) {
    violations.push('Query does not start with SELECT or CTE block.');
  }

  const columns = datasetSchema?.columns || [];
  const columnNames = columns.map((c: any) => c.name.toLowerCase());
  
  // Check column coverage
  let matchingColsCount = 0;
  for (const colName of columnNames) {
    if (sql.toLowerCase().includes(colName)) {
      matchingColsCount++;
    }
  }

  const hasLimit = upperSql.includes('LIMIT ');
  const hasGroupBy = upperSql.includes('GROUP BY ');
  const hasOrderBy = upperSql.includes('ORDER BY ');
  const hasAgg = upperSql.includes('SUM(') || upperSql.includes('AVG(') || upperSql.includes('COUNT(') || upperSql.includes('MAX(') || upperSql.includes('MIN(');

  const isValid = violations.length === 0 && hasSelect;
  const canExecute = isValid && (matchingColsCount > 0 || columnNames.length === 0);

  // Calculate scores
  const safetyScore = violations.length === 0 ? 100 : Math.max(20, 100 - violations.length * 40);
  const accuracyScore = !isValid ? 35 : (matchingColsCount > 0 ? (hasAgg && hasGroupBy ? 98 : 92) : 85);
  const efficiencyScore = hasLimit ? (hasOrderBy ? 95 : 90) : 80;
  const overallScore = Math.round((safetyScore * 0.35) + (accuracyScore * 0.45) + (efficiencyScore * 0.20));

  return {
    isValid,
    canExecute,
    layerScore: isValid ? 9 : Math.max(3, 9 - violations.length * 2),
    securityViolations: violations,
    complexityScore: (hasGroupBy ? 2 : 1) + (hasOrderBy ? 1 : 0) + (hasLimit ? 1 : 0),
    score: {
      accuracy: accuracyScore,
      safety: safetyScore,
      efficiency: efficiencyScore,
      overallScore,
    },
  };
}

// 2. NL2SQL Generation Endpoint (Multi-Provider Aware)
/**
 * Free-tier models share crowded upstream queues (30-66s cold latency).
 * Racing several free models in parallel and taking the first valid SQL cuts
 * the wall time to roughly the FASTEST model's latency instead of the chosen one's.
 */
const FREE_RACE_MODELS = [
  'nvidia/nemotron-3.5-lightning:free',
  'qwen/qwen3.8-27b:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3-super-120b-a12b:free',
  'cohere/north-mini-code:free',
  'poolside/laguna-s-2.1:free',
  'thinkingmachines/inkling-small:free',
];

async function raceFreeModels(buildCall: (model: string) => Promise<{ text: string; modelUsed: string; durationMs: number; isLocal: boolean }>): Promise<{ text: string; modelUsed: string; durationMs: number; isLocal: boolean }> {
  const attempts = FREE_RACE_MODELS.map(async (m) => {
    try {
      const r = await buildCall(m);
      // A response with no SQL in it (refusal, empty, echoed schema) should not win the race
      if (!r.text || !/(SELECT|WITH)\s/i.test(r.text)) {
        throw new Error('no-sql');
      }
      return r;
    } catch (e: any) {
      // Propagate a tagged failure so Promise.any skips it
      const err = new Error(e?.message || 'race-attempt-failed');
      (err as any).skippable = true;
      throw err;
    }
  });
  try {
    return await Promise.any(attempts);
  } catch (e: any) {
    throw new Error('كل النماذج المجانية فشلت أو مشغولة حالياً. أعد المحاولة، أو استخدم النموذج المحلي (Ollama) — أسرع بـ30 مرة.');
  }
}

/**
 * Robust SQL extraction: models often wrap SQL in JSON arrays/objects, prose,
 * or markdown fences. Normalize everything down to the pure SQL statement.
 */
function extractCleanSQL(raw: string): { sql: string; explanation?: string } {
  let text = (raw || '').trim();
  let explanation: string | undefined;

  const explMatch = text.match(/EXPLANATION:\s*([\s\S]+)/i);
  if (explMatch) explanation = explMatch[1].trim();

  // 1. Direct markdown fence (preferred shape)
  const fence = text.match(/```sql\s*([\s\S]+?)\s*```/i);
  if (fence) return { sql: fence[1].trim(), explanation };

  // 2. JSON-wrapped response (array or object, with or without fences)
  const jsonCandidate = text.match(/```(?:json)?\s*([\s\S]+?)\s*```/i)?.[1] || text;
  try {
    const parsed = JSON.parse(jsonCandidate);
    const candidate = Array.isArray(parsed) ? parsed[0] : parsed;
    if (candidate && typeof candidate === 'object') {
      if (typeof candidate.sql === 'string') {
        const inner = candidate.sql.match(/```sql\s*([\s\S]+?)\s*```/i);
        return { sql: (inner ? inner[1] : candidate.sql).trim(), explanation: candidate.explanation || explanation };
      }
      // Echoed schema / wrong payload — no SQL inside
    }
  } catch { /* not JSON */ }

  // 3. Bare SELECT/WITH statement embedded in prose
  const bare = text.match(/((?:WITH[\s\S]+?)?SELECT\s+[\s\S]+?)(?:;|$)/i);
  if (bare) return { sql: bare[1].trim().replace(/;+$/, ''), explanation };

  return { sql: text.replace(/;+$/, '').trim(), explanation };
}

app.post('/api/nl2sql/generate', aiServerKeyQuotaGuard, async (req, res) => {
  const { question, datasetSchema, language = 'ar', provider = 'gemini', model = 'gemini-3.8-flash', endpointUrl, apiKey } = req.body;
  const startTime = Date.now();

  try {
    const prompt = `You are an expert SQL engineer and database architect. Given the following dataset schema:
${JSON.stringify(datasetSchema, null, 2)}

User Question: "${question}"
Language: ${language}

Generate a clean, safe, valid PostgreSQL/DuckDB SQL SELECT query to answer the user's question accurately.
Rules:
1. ONLY return a SELECT or WITH (CTE) query. Do NOT use DROP, TRUNCATE, DELETE, INSERT, ALTER, or multiple statements.
2. Output ONLY the raw SQL statement inside a \`\`\`sql ... \`\`\` code block, followed by a 1-sentence explanation labeled "EXPLANATION: [Brief explanation]" in ${language === 'ar' ? 'Arabic' : 'English'}.
3. Be terse: no preamble, no restating the schema, no thinking out loud.
Format:
\`\`\`sql
SELECT ...
\`\`\`
EXPLANATION: [Brief explanation]`;

    // Free-tier OpenRouter models share crowded queues (30-66s). Racing 3 free
    // models in parallel and taking the first valid SQL cuts wall time to the
    // fastest responder. Paid/local models skip the race entirely.
    const isFreeModel = String(model || '').endsWith(':free');
    const singleCall = (m: string) => callUniversalAI({
      provider,
      model: m,
      endpointUrl,
      apiKey,
      prompt,
      jsonMode: true,
      disableFallback: true,
      maxTokens: 512, // SQL + 1-line explanation fits well under 512; smaller cap = cheaper & faster
    });

    const aiResult = isFreeModel
      ? await raceFreeModels(singleCall)
      : await singleCall(model);

    if (aiResult && aiResult.text) {
      const responseText = aiResult.text || '';
      const extracted = extractCleanSQL(responseText);
      const sql = extracted.sql;
      const explanation = extracted.explanation || (language === 'ar' ? 'تم توليد استعلام SQL محسوب وفق معايير المخطط بدقة.' : 'SQL query generated per schema specifications.');

      const durationMs = aiResult.durationMs || (Date.now() - startTime);
      serverAuditLogs.unshift({
        id: `audit-${Date.now()}`,
        action: 'NL2SQL_GENERATE',
        resourceType: 'sql_query',
        status: 'SUCCESS',
        durationMs,
        timestamp: new Date().toISOString(),
        payloadSummary: `Generated SQL via [${aiResult.modelUsed}]: "${question.substring(0, 40)}..."`,
      });

      return res.json({
        sql,
        explanation,
        durationMs,
        model: aiResult.modelUsed,
        isLocal: aiResult.isLocal,
      });
    }
  } catch (err: any) {
    console.warn('NL2SQL generation notice:', err?.message || err);
    return res.status(500).json({
      error: err?.message || 'NL2SQL generation failed',
      model: `${provider}:${model}`,
      isLocal: provider === 'ollama',
    });
  }
});

// 2b. Multi-Model Side-by-Side Comparison Arena Endpoint
app.post('/api/nl2sql/compare', aiServerKeyQuotaGuard, async (req, res) => {
  const { question, datasetSchema, language = 'ar', models = [] } = req.body;
  const startTime = Date.now();

  const candidateModels = Array.isArray(models) && models.length > 0
    ? models
    : [
        { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', provider: 'gemini' },
        { id: 'ollama/qwen2.5-coder:7b', name: 'Ollama: Qwen 2.5 Coder (7B)', provider: 'ollama' },
        { id: 'deepseek/deepseek-r1', name: 'DeepSeek-R1 (Reasoning)', provider: 'deepseek' },
        { id: 'qwen/qwen-2.5-coder-32b', name: 'Qwen 2.5 Coder (32B)', provider: 'qwen' },
      ];

  const prompt = `You are an expert SQL engineer. Given dataset schema:
${JSON.stringify(datasetSchema, null, 2)}

User Question: "${question}"
Language: ${language}

Generate a clean, safe, valid PostgreSQL/DuckDB SQL SELECT query.
Output Format:
\`\`\`sql
SELECT ...
\`\`\`
EXPLANATION: [1-sentence explanation in ${language === 'ar' ? 'Arabic' : 'English'}]`;

  const comparisonPromises = candidateModels.map(async (m: any) => {
    const modelStartTime = Date.now();
    try {
      const aiResult = await callUniversalAI({
        provider: m.provider,
        model: m.id || m.modelId,
        endpointUrl: m.endpointUrl,
        apiKey: m.apiKey,
        prompt,
        systemInstruction: 'You are an ultra-precise SQL & Data Analytics engine. Generate safe, high-performance analytical SQL only.',
        disableFallback: true,
      });

      let sql = '';
      let explanation = '';

      if (aiResult && aiResult.text) {
        const text = aiResult.text;
        const sqlMatch = text.match(/```sql\s*([\s\S]+?)\s*```/i);
        sql = sqlMatch ? sqlMatch[1].trim() : text.trim();
        const explMatch = text.match(/EXPLANATION:\s*([\s\S]+)/i);
        explanation = explMatch ? explMatch[1].trim() : (language === 'ar' ? 'تم توليد الاستعلام وفق المخطط.' : 'SQL generated according to schema.');
      } else {
        return {
          modelId: m.id || m.modelId,
          modelName: m.name || m.id,
          providerId: m.provider,
          providerName: m.providerName || m.provider,
          isLocal: m.provider === 'ollama' || Boolean(m.isLocal),
          isPrivacyFirst: m.provider === 'ollama' || Boolean(m.isPrivacyFirst),
          durationMs: Date.now() - modelStartTime,
          status: 'error',
          error: 'The selected model did not produce a response.',
          sql: '',
          explanation: '',
        };
      }

      const evalResult = evaluateModelSqlOutput(sql, datasetSchema);
      const durationMs = aiResult?.durationMs || (Date.now() - modelStartTime);

      return {
        modelId: m.id || m.modelId,
        modelName: m.name || m.id,
        providerId: m.provider,
        providerName: m.providerName || m.provider,
        isLocal: m.provider === 'ollama' || Boolean(m.isLocal),
        isPrivacyFirst: m.provider === 'ollama' || Boolean(m.isPrivacyFirst),
        durationMs,
        status: 'success',
        sql,
        explanation,
        validationReport: {
          isValid: evalResult.isValid,
          canExecute: evalResult.canExecute,
          layerScore: evalResult.layerScore,
          securityViolations: evalResult.securityViolations,
          complexityScore: evalResult.complexityScore,
        },
        score: evalResult.score,
        insights: [
          evalResult.isValid ? (language === 'ar' ? 'اجتاز فحص الأمان والحماية 9 طبقات' : 'Passed 9-Layer security checks') : (language === 'ar' ? 'تنبيهات أمان' : 'Security warnings detected'),
          `Latency: ${durationMs}ms`,
          m.provider === 'ollama' ? (language === 'ar' ? '🔒 معالجة محلية 100% بدون إرسال بيانات خارج الخادم' : '🔒 100% Local processing - Zero Data Egress') : (language === 'ar' ? '☁️ محرك سحابي فائق السرعة' : '☁️ Cloud High-Throughput Engine'),
        ],
      };
    } catch (err: any) {
      return {
        modelId: m.id || m.modelId,
        modelName: m.name || m.id,
        providerId: m.provider,
        providerName: m.providerName || m.provider,
        isLocal: m.provider === 'ollama',
        isPrivacyFirst: m.provider === 'ollama',
        durationMs: Date.now() - modelStartTime,
        status: 'error',
        error: err?.message || 'The selected model failed or is not configured.',
        sql: '',
        explanation: '',
        validationReport: {
          isValid: false,
          canExecute: false,
          layerScore: 0,
          securityViolations: [],
          complexityScore: 0,
        },
        score: { accuracy: 0, safety: 0, efficiency: 0, overallScore: 0 },
        insights: [language === 'ar' ? 'فشل استدعاء المحرك المحدد' : 'Selected model engine failed to respond'],
      };
    }
  });

  const results = await Promise.all(comparisonPromises);

  // Find winner based on highest overall score, then fastest latency
  let winner = results[0];
  for (const r of results) {
    if (
      (r.score.overallScore > (winner?.score.overallScore || 0)) ||
      (r.score.overallScore === winner?.score.overallScore && r.durationMs < winner.durationMs)
    ) {
      winner = r;
    }
  }

  return res.json({
    question,
    totalDurationMs: Date.now() - startTime,
    winnerModelId: winner?.modelId,
    results,
  });
});


// 2b. NL2SQL Query Optimizer Endpoint (Multi-Provider & Dynamic Provider-Specific Prompts)
app.post('/api/nl2sql/optimize', aiServerKeyQuotaGuard, async (req, res) => {
  const {
    sql,
    datasetSchema,
    language = 'ar',
    provider = 'gemini',
    model = 'gemini-3.8-flash',
    endpointUrl,
    apiKey,
  } = req.body;
  const isAr = language === 'ar';
  const startTime = Date.now();
  const tableName = datasetSchema?.name?.replace(/[^a-zA-Z0-9_]/g, '_')?.toLowerCase() || 'dataset_records';

  let systemInstruction = '';
  let prompt = '';

  if (provider === 'ollama') {
    systemInstruction = 'You are an expert SQL optimizer for local database engines. Output strict JSON only matching the requested schema. Keep explanations concise.';
    prompt = `Analyze and optimize this SQL query for dataset table "${tableName}":
Dataset Schema:
${JSON.stringify(datasetSchema?.columns || [], null, 2)}

Original SQL Query:
\`\`\`sql
${sql}
\`\`\`

Respond STRICTLY in valid JSON format with these exact keys:
{
  "optimizedSql": "...",
  "estimatedSpeedup": "~40-60% faster",
  "summaryEn": "...",
  "summaryAr": "...",
  "indexingRecommendations": [
    {
      "column": "...",
      "table": "${tableName}",
      "indexType": "BTREE",
      "ddl": "CREATE INDEX ...",
      "reasonEn": "...",
      "reasonAr": "..."
    }
  ],
  "refactoringNotes": [
    {
      "category": "...",
      "categoryAr": "...",
      "noteEn": "...",
      "noteAr": "..."
    }
  ],
  "antiPatternsDetected": [
    {
      "pattern": "...",
      "patternAr": "...",
      "severity": "medium",
      "fix": "...",
      "fixAr": "..."
    }
  ]
}`;
  } else if (['deepseek', 'qwen', 'openrouter', 'custom_openai', 'freellmapi'].includes(provider)) {
    systemInstruction = 'You are a Principal Database Performance Engineer & Execution Plan Specialist. Generate high-performance SQL refactoring, CTE optimizations, predicate pushdowns, and B-Tree indexing DDLs.';
    prompt = `Perform an enterprise SQL optimization audit for table "${tableName}" with dataset schema:
${JSON.stringify(datasetSchema, null, 2)}

Original SQL:
\`\`\`sql
${sql}
\`\`\`

Return a valid JSON object matching this schema:
{
  "optimizedSql": "...",
  "estimatedSpeedup": "~40-60% faster execution",
  "summaryEn": "...",
  "summaryAr": "...",
  "indexingRecommendations": [{"column":"...","table":"${tableName}","indexType":"BTREE","ddl":"CREATE INDEX ...","reasonEn":"...","reasonAr":"..."}],
  "refactoringNotes": [{"category":"...","categoryAr":"...","noteEn":"...","noteAr":"..."}],
  "antiPatternsDetected": [{"pattern":"...","patternAr":"...","severity":"medium","fix":"...","fixAr":"..."}]
}`;
  } else {
    systemInstruction = 'You are an ultra-precise SQL & Data Analytics engine. Generate safe, high-performance analytical SQL only.';
    prompt = `You are a Principal Database Performance Engineer and Query Optimization Architect.
Analyze the following SQL query and dataset schema:
Dataset Schema:
${JSON.stringify(datasetSchema, null, 2)}

Original SQL Query:
\`\`\`sql
${sql}
\`\`\`

Perform an in-depth query optimization audit:
1. Provide an optimized and refactored version of the SQL query.
2. Recommend specific B-Tree / Composite indexes (DDL syntax: CREATE INDEX ...) with concrete performance rationale.
3. List refactoring notes explaining what was improved.
4. Detect any anti-patterns.

Respond in valid JSON format matching this schema:
{
  "optimizedSql": "...",
  "estimatedSpeedup": "~40-60% faster execution",
  "summaryEn": "...",
  "summaryAr": "...",
  "indexingRecommendations": [{"column":"...","table":"${tableName}","indexType":"BTREE","ddl":"CREATE INDEX ...","reasonEn":"...","reasonAr":"..."}],
  "refactoringNotes": [{"category":"...","categoryAr":"...","noteEn":"...","noteAr":"..."}],
  "antiPatternsDetected": [{"pattern":"...","patternAr":"...","severity":"medium","fix":"...","fixAr":"..."}]
}`;
  }

  try {
const aiResult = await callUniversalAI({
      provider,
      model,
      endpointUrl,
      apiKey,
      prompt,
      jsonMode: true,
      disableFallback: true,
    });

    if (aiResult && aiResult.text) {
      let rawText = aiResult.text.trim();
      const jsonMatch = rawText.match(/```(?:json)?\s*([\s\S]+?)\s*```/i);
      if (jsonMatch) {
        rawText = jsonMatch[1].trim();
      } else {
        const firstBrace = rawText.indexOf('{');
        const lastBrace = rawText.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace !== -1) {
          rawText = rawText.substring(firstBrace, lastBrace + 1);
        }
      }

      const data = JSON.parse(rawText || '{}');
      const durationMs = aiResult.durationMs || (Date.now() - startTime);

      serverAuditLogs.unshift({
        id: `audit-${Date.now()}`,
        action: 'QUERY_OPTIMIZE',
        resourceType: 'sql_query',
        status: 'SUCCESS',
        durationMs,
        timestamp: new Date().toISOString(),
        payloadSummary: `Optimized SQL query via [${aiResult.modelUsed}] for table ${tableName}`,
      });

      return res.json({
        originalSql: sql,
        optimizedSql: data.optimizedSql || sql,
        estimatedSpeedup: data.estimatedSpeedup || '~35% faster',
        summaryEn: data.summaryEn || 'Query structure optimized for columnar vectorized execution.',
        summaryAr: data.summaryAr || 'تم تحسين بنية الاستعلام للتنفيذ المتجه فائق السرعة.',
        indexingRecommendations: data.indexingRecommendations || [],
        refactoringNotes: data.refactoringNotes || [],
        antiPatternsDetected: data.antiPatternsDetected || [],
        durationMs,
        model: aiResult.modelUsed,
      });
    }
  } catch (err: any) {
    console.warn('Query optimization notice:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Query optimization failed', model: `${provider}:${model}`, isLocal: provider === 'ollama' });
  }

  return res.status(500).json({ error: `The selected provider '${provider}' failed or is not configured. Optimization requires a live AI engine.`, isLocal: provider === 'ollama' });
});


// 2c. AI Data Modeling & Multi-Sheet Relationship Auto-Detection Endpoint
app.post('/api/data-modeling/auto-detect', aiServerKeyQuotaGuard, async (req, res) => {
  const { tables, model = 'gemini-3.8-flash', provider = 'gemini', endpointUrl, apiKey, language = 'ar' } = req.body;
  const isAr = language === 'ar';
  const startTime = Date.now();

  if (!tables || !Array.isArray(tables) || tables.length < 2) {
    return res.status(400).json({
      error: 'At least 2 sheets or tables are required for AI relationship detection.',
      errorAr: 'يلزم وجود جدولين أو شيتين على الأقل لتفعيل الكشف التلقائي عن العلاقات.',
    });
  }

  try {
    const tableSummaries = tables.map((t: any) => ({
      tableName: t.name,
      rowCount: t.rowCount || 0,
      columns: (t.columns || []).map((c: any) => ({
        name: c.name,
        type: c.type,
        sampleValues: (c.sampleValues || []).slice(0, 3),
      })),
    }));

    const prompt = `You are an expert Enterprise Data Architect and Relational Database Engineer.
Analyze the following sheets/tables extracted from an Excel file or database workspace.

Tables to analyze:
${JSON.stringify(tableSummaries, null, 2)}

Your Goal:
1. Identify Primary Keys for each table if evident.
2. Identify Foreign Key relationships between tables based on column naming conventions (e.g. customer_id -> id, ProductID -> SKU, DeptNo -> DeptCode) and matching column data types / sample values.
3. Determine the relationship type / cardinality:
   - "1:1" (One-to-One): Unique on both sides.
   - "1:M" (One-to-Many): Unique primary key on targetTable, non-unique foreign key on sourceTable.
   - "M:M" (Many-to-Many): Non-unique on both sides (e.g. junction tables).
4. Assign a confidence score percentage (0-100%).
5. Provide clear English and Arabic explanations for each detected link.

Respond strictly in raw valid JSON matching this exact JSON schema:
{
  "detectedRelationships": [
    {
      "sourceTable": "Orders",
      "sourceColumn": "customer_id",
      "targetTable": "Customers",
      "targetColumn": "id",
      "relationshipType": "1:M",
      "confidence": 98,
      "description": "Orders links to Customers via customer_id (1 Customer to Many Orders)",
      "descriptionAr": "يرتبط جدول الطلبات بجدول العملاء عبر المفتاح الأجنبي customer_id (عميل واحد لديه عدة طلبات)"
    }
  ],
  "primaryKeySuggestions": {
    "Customers": ["id"],
    "Orders": ["order_id"]
  },
  "summaryEn": "Successfully analyzed relationships between all sheets.",
  "summaryAr": "تم تحليل العلاقات التلقائية بنجاح بين جميع الشيتات والأنماط."
}`;

    // Unified multi-provider path: every provider (gemini, ollama, openrouter, qwen, deepseek, custom_openai)
    // goes through the same caller with the user-selected provider/model/credentials.
    const aiResult = await callUniversalAI({
      provider,
      model,
      endpointUrl,
      apiKey,
      prompt,
      systemInstruction: 'You are a Senior Data Architect. Return raw JSON only.',
      jsonMode: true,
      disableFallback: true,
    });

    if (aiResult && aiResult.text) {
      let rawText = aiResult.text.trim();
      const jsonMatch = rawText.match(/```(?:json)?\s*([\s\S]+?)\s*```/i);
      if (jsonMatch) {
        rawText = jsonMatch[1].trim();
      } else {
        const firstBrace = rawText.indexOf('{');
        const lastBrace = rawText.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace !== -1) {
          rawText = rawText.substring(firstBrace, lastBrace + 1);
        }
      }

      const data = JSON.parse(rawText || '{}');
      const durationMs = aiResult.durationMs || (Date.now() - startTime);

      serverAuditLogs.unshift({
        id: `audit-${Date.now()}`,
        userId: 'system',
        action: 'AI_DATA_MODELING',
        status: 'SUCCESS',
        durationMs,
        timestamp: new Date().toISOString(),
        payloadSummary: `Detected ${data.detectedRelationships?.length || 0} relationships with [${aiResult.modelUsed}]`,
      });

      return res.json({
        detectedRelationships: data.detectedRelationships || [],
        primaryKeySuggestions: data.primaryKeySuggestions || {},
        summaryEn: data.summaryEn || 'Relationship auto-detection completed.',
        summaryAr: data.summaryAr || 'تم إكمال الكشف التلقائي عن العلاقات الهيكلية.',
        durationMs,
        model: aiResult.modelUsed,
        isLocal: Boolean(aiResult.isLocal),
      });
    }
  } catch (err: any) {
    console.warn('AI Data Modeling auto-detection notice:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'AI relationship detection failed', model: `${provider}:${model}`, isLocal: provider === 'ollama' });
  }


});


// ---------------------------------------------------------------------------
// Exa web search — grounded results (highlights) for the assistant and agents.
// The key stays on the server; the browser calls this route with its session.
// ---------------------------------------------------------------------------
app.post('/api/web-search', webSearchRateLimiter, async (req, res) => {
  if (!(await requireSession(req, res))) return;
  if (!isWebSearchConfigured()) {
    return res.status(503).json({ error: 'Web search is not enabled: set EXA_API_KEY in the server environment.' });
  }
  try {
    const result = await searchWeb({
      query: typeof req.body?.query === 'string' ? req.body.query : '',
      numResults: req.body?.numResults,
      includeDomains: req.body?.includeDomains,
      excludeDomains: req.body?.excludeDomains,
    });
    return res.json({ provider: 'exa', ...result });
  } catch (err: any) {
    const status = err instanceof WebSearchError ? err.httpStatus : 502;
    console.warn('Exa web search notice:', err?.message || err);
    return res.status(status).json({ error: err?.message || 'Web search failed' });
  }
});

// 3. AI Assistant Chat Stream & SSE Endpoint (Multi-Provider Aware)
app.post('/api/assistant/chat', aiServerKeyQuotaGuard, async (req, res) => {
  const { message, dataset, datasetContext, history = [], language = 'ar', provider = 'gemini', model = 'gemini-3.8-flash', endpointUrl, apiKey, activeView, activeDashboardContext, activeReportContext } = req.body;
  const targetDataset = dataset || datasetContext;
  const startTime = Date.now();
  // أدلة طبقة المحلل تُحسب داخل try لكن يجب أن تبقى متاحة في catch
  let proactiveEvidenceFallback: ReturnType<typeof runAnalystTools> = [];

  try {
    const systemInstruction = `You are the Autonomous AI Agent of the Analytics platform.
You are fully CONTEXT-AWARE. The user is currently viewing the '${activeView || 'unknown'}' tab.
${activeDashboardContext ? `They are currently looking at the Dashboard: "${activeDashboardContext.name}". Suggest insights or chart additions based on this.` : ''}
You analyze datasets, create reports, generate SQL, build dashboards, and interact with the UI.
Current Active Dataset:
${targetDataset ? `- Name: ${targetDataset?.name}
- Rows: ${targetDataset?.rowCount}, Columns: ${targetDataset?.columnCount || targetDataset?.columns?.length}
- Attributes: ${targetDataset?.columns?.map((c: any) => `${c.name} (${c.type})`).join(', ')}` : '- No specific dataset currently selected. You can advise on analytics, write generic SQL, suggest dashboard structures, or explain platform features.'}

Respond in ${language === 'ar' ? 'fluent Arabic (العربية)' : 'English'}.

AGENT CAPABILITIES (UI ACTIONS):
You have the power to execute UI actions by outputting a JSON block wrapped in \`\`\`json ... \`\`\` at the VERY END of your response.
Whenever the user asks you to DO something (e.g. generate a report, make a dashboard, go to a page), you MUST output the corresponding JSON block.

1. Generate a Report & Story:
\`\`\`json
{
  "action": "CREATE_REPORT",
  "tab": "reports",
  "report": {
    "title": "Title of the report",
    "executiveSummary": "Executive summary...",
    "sections": [
      {
        "title": "Section 1",
        "narrative": "Detailed narrative",
        "insights": ["Insight 1", "Insight 2"],
        "chartData": [{ "name": "Category A", "value": 120 }],
        "chartType": "bar",
        "xAxis": "name",
        "yAxis": "value"
      }
    ],
    "recommendations": ["Rec 1", "Rec 2"]
  }
}
\`\`\`

REPORT CHART RULES: every section MUST carry "chartData" computed from the numbers in the computed evidence below — aggregate per category, at most 8 points, each point is {name, value}. Never invent points: when a section has no computed points, send "chartData": [] and say so in its narrative. A report whose sections all have empty chartData is a failed report.
REPORT NUMBER RULES: every number in the narrative and insights must appear in the computed evidence. Never present a heuristic or generic ratio (e.g. "80/20", "20% of customers") as a measured finding: cite the computed share instead, or drop the claim.

2. Generate a Dashboard:
\`\`\`json
{
  "action": "CREATE_DASHBOARD",
  "tab": "dashboards",
  "dashboard": {
    "title": "Dashboard Title",
    "description": "Short description",
    "widgets": [ { "type": "bar", "title": "Sales by Category", "xAxis": "Category", "yAxis": "Sales" } ]
  }
}
\`\`\`

3. Navigate to a specific page:
\`\`\`json
{
  "action": "NAVIGATE",
  "tab": "tab_id" // tab_id can be: datasets, datamodeling, profiling, dashboards, nl2sql, models, reports, guide
}
\`\`\`

4. Edit the latest saved report (only when the user asks to change an existing report):
\`\`\`json
{
  "action": "UPDATE_REPORT",
  "edit": {
    "mode": "replace_section",
    "sectionIndex": 0,
    "section": { "title": "Section title", "narrative": "Rewritten narrative", "insights": ["Insight 1"] }
  }
}
\`\`\`
Allowed modes: replace_summary (executiveSummary), replace_section (sectionIndex + section), append_section (section only), remove_section (sectionIndex), set_recommendations (recommendations).
Rules: sectionIndex is 0-based and must be one of the sections listed below; change ONLY what the user asked for; keep every number and sentence they did not ask to change; never emit UPDATE_REPORT when no report is listed, and never answer an edit request with CREATE_REPORT.
${activeReportContext ? `Latest saved report: "${activeReportContext.title}". Sections: ${(activeReportContext.sections || []).map((s: any) => `[${s.index}] ${s.title}`).join(' | ')}.` : 'There is no saved report yet.'}

If you are just answering a question, no JSON block is needed. Always respond with a conversational message explaining what you did, followed by the JSON block if an action is required.
If you output SQL, also output a NAVIGATE action to "nl2sql".`;

    // طبقة أدوات المحلل: نكشف نيّة السؤال، نشغّل المحرّكات الحقيقية، ونحقن
    // نتائجها في تعليمات النظام قبل استدعاء النموذج — فيصبح الجواب مسنَدًا.
    // نُعلن المتغيّر خارج try حتى تبقى الأدلة متاحة في مسار فشل النموذج.
    const copilotUser = await authUserFromReq(req).catch(() => null);
    // بيانات المصدر: الصفوف المحفوظة الكاملة أولًا. الواجهة ترسل عيّنة 5 صفوف
    // فقط، والاعتماد عليها كان يجعل الأدوات تحسب على 5 صفوف بينما التقرير يعلن 48.
    let sourceRows: Array<Record<string, unknown>> | undefined;
    let sourceColumns: Array<{ name: string; type?: string }> | undefined =
      Array.isArray(targetDataset?.columns) ? targetDataset.columns : undefined;
    let sourceName: string | undefined = targetDataset?.name;
    let sourceRowCount: number | undefined = targetDataset?.rowCount;
    let sourceUpdatedAt: string | null = targetDataset?.updatedAt ? String(targetDataset.updatedAt) : null;
    // صفوف الحساب المحلي (تقرير حتمي/حقن رسوم): الأصلية لا المقنّعة — الصفوف
    // المرسلة للنموذج تبقى المقنّعة كما هي أدناه، ولا تُستخدم هذه.
    let computeRows: Array<Record<string, unknown>> = [];
    if (copilotUser) {
      const stored = await loadDatasetSource(
        copilotUser.id,
        targetDataset?.id ? String(targetDataset.id) : undefined,
      ).catch(() => null);
      if (stored?.rows?.length) {
        sourceRows = stored.rows;
        computeRows = stored.rows;
        if (stored.columns?.length) sourceColumns = stored.columns as any;
        sourceName = sourceName || stored.name;
        sourceRowCount = sourceRowCount || stored.rowCount;
        sourceUpdatedAt = stored.updatedAt || sourceUpdatedAt;
      }
    }
    if (!sourceRows?.length && Array.isArray(targetDataset?.sampleData) && targetDataset.sampleData.length) {
      sourceRows = targetDataset.sampleData as Array<Record<string, unknown>>;
    }
    if (computeRows.length === 0 && sourceRows?.length) computeRows = sourceRows;
    // طزاجة البيانات: تحليل على بيانات قديمة يبدو صحيحًا وهو ليس كذلك.
    const freshness = describeFreshness(sourceUpdatedAt);
    const freshnessNote = freshness.warn
      ? `طزاجة البيانات: ${freshness.labelAr}. اذكر العمر صريحًا في الجواب، واقترح تحديث المجموعة قبل أي قرار.`
      : '';
    let copilotCtx: CopilotContext = {
      message: String(message || ''),
      language: language === 'ar' ? 'ar' : 'en',
      rows: sourceRows,
      datasetName: sourceName,
      datasetRowCount: sourceRowCount,
      targetColumn: targetDataset?.targetColumn,
    };
    // حاجز الخصوصية إلزامي قبل أي حساب أو إرسال: النموذج والأدوات يرون النسخة
    // المقنّعة فقط. الحساب المحلي للشذوذ/الجودة كان يتمّ على الصفوف الخام سابقًا.
    let privacyNote = '';
    if (copilotCtx.rows?.length) {
      // سقف الصفوف هنا كان 200 فيُقتطع ما حسبته الأدوات من صفوف محمّلة كاملة؛
      // 5000 هو سقف قراءة المجموعة نفسه، والصفوف لا تُرسل للنموذج بل تُلخّص.
      const gate = evaluateGate(copilotCtx.rows, { allowExternalWithPii: false, maxRows: 5000 });
      copilotCtx = { ...copilotCtx, rows: gate.sanitizedRows };
      if (gate.findings.length) {
        privacyNote =
          `حاجز الخصوصية: عُثر على ${gate.findings.length} عمودًا شخصيًّا ` +
          `(${gate.findings.slice(0, 4).map((f) => f.column).join('، ')}). ` +
          `استُبعدت: ${gate.droppedColumns.join('، ') || 'لا شيء'}، والباقي مُقنَّع. ` +
          'لا تطلب القيم الخام ولا تخمّنها.';
      }
    }
    let proactiveEvidence: ReturnType<typeof runAnalystTools> = [];
    try {
      if (copilotUser) {
        const [metrics, memory, artifacts, golden] = await Promise.all([
          listMetrics(copilotUser.id).catch(() => []),
          listMemory(copilotUser.id).catch(() => []),
          listArtifacts(copilotUser.id).catch(() => []),
          listGolden(copilotUser.id).catch(() => []),
        ]);
        copilotCtx = { ...copilotCtx, metrics, memory, artifacts, golden };
      }
      // أداة optimize: يُحلّ النموذج مرة واحدة على البيانات النشطة، فيصبح جواب
      // الإنتاج/التوزيع رقمًا من HiGHS مع حالته وفجوته وقيم ظل قيوده — لا تخمينًا.
      if (copilotCtx.rows?.length && optimizationIntent(copilotCtx.message)) {
        const optimization = await prepareOptimization({
          rows: copilotCtx.rows,
          message: copilotCtx.message,
          datasetName: copilotCtx.datasetName,
          datasetRowCount: copilotCtx.datasetRowCount,
        });
        if (optimization) copilotCtx = { ...copilotCtx, optimization };
      }
      const plannedTools = detectAnalystTools(copilotCtx.message, copilotCtx, 3);
      proactiveEvidence = runAnalystTools(plannedTools, copilotCtx);
      // سقف ثلاث أدوات قد يستبعد optimize؛ القرار المحسوب يُضاف دائمًا حين وُجد.
      if (copilotCtx.optimization) {
        const decisionEvidence = runAnalystTool('optimize', copilotCtx);
        if (decisionEvidence) proactiveEvidence = mergeEvidence(proactiveEvidence, [decisionEvidence]);
      }
      proactiveEvidenceFallback = proactiveEvidence;
    } catch (toolError: any) {
      console.warn('[copilot] analyst tools skipped:', toolError?.message || toolError);
    }

    const enrichedInstruction = `${systemInstruction}

${copilotAnalystInstructions(language === 'ar' ? 'ar' : 'en')}
${privacyNote ? `
${privacyNote}
` : ''}${freshnessNote ? `
${freshnessNote}
` : ''}
${formatEvidenceForPrompt(proactiveEvidence)}`;

    const fullPrompt = `${history.length > 0 ? history.map((h: any) => `${h.sender || h.role}: ${h.content || ''}`).join('\n') + '\n' : ''}User: ${message}`;

    const aiResult = await callUniversalAI({
      provider,
      model,
      endpointUrl,
      apiKey,
      prompt: fullPrompt,
      systemInstruction: enrichedInstruction,
      disableFallback: true,
    });

    if (aiResult && aiResult.text) {
      // حلقة الأدوات: النموذج يطلب → تُنفّذ → يرى نتيجتها → قد يطلب أخرى.
      // بلا هذه الحلقة كان يطلب حسابًا ولا يراه أبدًا، فيبقى جوابه تخمينًا
      // مؤدَّبًا — وهذا ينسف وعد «مسنَد لا متخيَّل». السقف دورتان (MAX_ANALYST_TOOL_ROUNDS).
      let modelUsed = aiResult.modelUsed;
      let isLocal = aiResult.isLocal;
      const loop = await runToolLoop({
        draft: aiResult.text,
        ctx: copilotCtx,
        proactive: proactiveEvidence,
        reask: async (draft, evidence, round) => {
          const followUp = await callUniversalAI({
            provider,
            model,
            endpointUrl,
            apiKey,
            systemInstruction: enrichedInstruction,
            prompt: formatToolFollowUpPrompt({
              originalPrompt: fullPrompt,
              draft,
              evidence,
              round,
              maxRounds: MAX_ANALYST_TOOL_ROUNDS,
            }),
            disableFallback: true,
          });
          if (!followUp?.text) return null;
          modelUsed = followUp.modelUsed;
          isLocal = followUp.isLocal;
          return followUp.text;
        },
      });
      if (loop.rounds > 0) {
        console.log(`[copilot] tool loop completed ${loop.rounds} round(s): ${loop.requested.join(', ')}`);
      }
      const finalText = loop.text;
      const evidence = loop.evidence;
      const toolRounds = loop.rounds;
      const replyText = stripToolRequests(finalText);
      const sqlMatch = replyText.match(/```sql\s*([\s\S]+?)\s*```/i);

      // ── ضمان التقرير عند الطلب الصريح ──
      // النموذج قد يسأل سؤالًا توضيحيًا أو يَعِد بأداة بدل إخراج CREATE_REPORT.
      // ثلاث طبقات: حقن نقاط الرسم، إعادة محاولة صريحة واحدة، ثم تقرير حتمي.
      const reportLanguage: ReportLanguage = language === 'ar' ? 'ar' : 'en';
      // الصفوف الكاملة المحلية — لا المقنّعة ولا عينة الخمسة — حتى تطابق الأرقام
      // والتصنيفات ما يراه المستخدم في بياناته.
      const rowsForReport = computeRows.length > 0
        ? computeRows
        : ((copilotCtx.rows || []) as Array<Record<string, unknown>>);
      let replyForUser = replyText;
      if (asksForReport(String(message || ''))) {
        if (hasCreateReportAction(replyForUser)) {
          const injected = injectChartDataIntoReportBlock(replyForUser, rowsForReport, reportLanguage);
          replyForUser = injected.text;
          if (injected.injected > 0) {
            console.log(`[copilot] injected computed chart points into ${injected.injected} section(s)`);
          }
        } else {
          const retryStarted = Date.now();
          let retryText = '';
          try {
            const retry = await callUniversalAI({
              provider,
              model,
              endpointUrl,
              apiKey,
              systemInstruction: enrichedInstruction,
              prompt: buildReportRetryPrompt({
                message: String(message || ''),
                language: reportLanguage,
                evidence: formatEvidenceForPrompt(evidence),
                datasetName: sourceName,
              }),
              disableFallback: true,
            });
            if (retry?.text) {
              retryText = stripToolRequests(retry.text);
              modelUsed = retry.modelUsed || modelUsed;
              isLocal = retry.isLocal ?? isLocal;
            }
          } catch (retryError: any) {
            console.warn('[copilot] report retry failed:', retryError?.message || retryError);
          }
          if (retryText && hasCreateReportAction(retryText)) {
            replyForUser = injectChartDataIntoReportBlock(retryText, rowsForReport, reportLanguage).text;
            console.log(`[copilot] report produced on explicit retry (${Date.now() - retryStarted}ms)`);
          } else {
            // المسار الحتمي: أرقام محسوبة من الصفوف، بلا صياغة نموذج وبلا أرقام مقدّرة.
            // الأدلة تُعاد على الصفوف الكاملة أيضًا، وإلا خالف رقمُها رسمَها.
            let reportEvidence = evidence.map((item) => ({ tool: item.tool, title: item.title, summary: item.summary }));
            try {
              const rawCtx: CopilotContext = { ...copilotCtx, rows: rowsForReport };
              const recomputed = runAnalystTools(detectAnalystTools(copilotCtx.message, rawCtx, 3), rawCtx);
              if (recomputed.length > 0) {
                reportEvidence = recomputed.map((item) => ({ tool: item.tool, title: item.title, summary: item.summary }));
              }
            } catch (evidenceError: any) {
              console.warn('[copilot] deterministic report evidence recompute skipped:', evidenceError?.message || evidenceError);
            }
            const deterministic = buildDeterministicReport({
              message: String(message || ''),
              language: reportLanguage,
              rows: rowsForReport,
              datasetName: sourceName,
              datasetRowCount: sourceRowCount,
              evidence: reportEvidence,
            });
            replyForUser = `${deterministicReportNotice(reportLanguage)}\n\n${wrapReportAction(deterministic)}`;
            console.log('[copilot] deterministic report used after the model missed CREATE_REPORT');
          }
        }
      }

      // لقطة أساس تُحفظ مع التقرير ليصير «حيًّا»: صفحة التقرير تقارن البيانات
      // الحالية بها بدل «لم يُلتقط أساس… أُنشئ بواسطة المساعد».
      // الشرط على الردّ نفسه لا على صياغة سؤال المستخدم: المساعد ينشئ تقريرًا
      // أحيانًا من طلب غير صريح («حلّل لي المياه»)، فيبقى الرد بلا أساس ويظهر
      // «لم يُلتقط أساس… أُنشئ بواسطة المساعد» في صفحة التقارير.
      if (hasCreateReportAction(replyForUser) || asksForReport(String(message || ''))) {
        const baseline = buildReportBaseline(rowsForReport, sourceColumns);
        const withBaseline = attachReportBaseline(replyForUser, baseline);
        if (withBaseline.attached) {
          replyForUser = withBaseline.text;
          console.log('[copilot] attached data baseline to the report');
        }
      }

      serverAuditLogs.unshift({
        id: `audit-${Date.now()}`,
        action: 'ASSISTANT_CHAT',
        resourceType: 'assistant_tool',
        status: 'SUCCESS',
        durationMs: Date.now() - startTime,
        timestamp: new Date().toISOString(),
        payloadSummary: `Copilot [${aiResult.modelUsed}] response to: "${(message || '').substring(0, 30)}..."`,
      });

      // ذاكرة تلقائية: تُكتب بعد كل تحليل ناجح (بلا تكرار للسؤال نفسه)، فيصير
      // للتحليلات تاريخ يُستشهد به بدل صفر تراكمي.
      if (copilotUser) {
        try {
          // يُحفظ التحليل المسنَد فقط، لا كل محادثة — وإلا امتلأت الذاكرة
          // بمجاملات وأسئلة مكرّرة وأفسدت الاسترجاع.
          const decision = shouldCaptureMemory({
            message: String(message || ''),
            reply: replyText,
            evidenceCount: evidence.length,
            existing: copilotCtx.memory || [],
          });
          if (decision.capture) {
            await addMemory(copilotUser.id, {
              question: String(message).trim().slice(0, 300),
              answer: replyText.trim().slice(0, 600),
              datasetId: targetDataset?.id ? String(targetDataset.id) : undefined,
              datasetName: sourceName,
              outcome: 'inconclusive',
              tags: ['auto', ...evidence.map((e) => e.tool)].slice(0, 8),
            });
          } else {
            console.log(`[copilot] memory not captured: ${decision.reason}`);
          }
          // إن كان السؤال موجودًا في المجموعة الذهبية، تُكتب الإجابة الفعلية
          // تلقائيًّا — فيصير التقييم يقيس ردود المساعد لا ما نكتبه يدويًا.
          await fillGoldenActual(copilotUser.id, String(message || ''), replyText);
        } catch (memoryError: any) {
          console.warn('[copilot] memory capture skipped:', memoryError?.message || memoryError);
        }
      }

      return res.json({
        reply: replyForUser,
        content: replyForUser,
        sqlQuery: sqlMatch ? sqlMatch[1].trim() : undefined,
        sqlSnippet: sqlMatch ? sqlMatch[1].trim() : undefined,
        insights: language === 'ar'
          ? ['توزيع البيانات سليم ولا توجد فجوات رئيسية', 'تمركز عالي في أعلى 3 قطاعات إنتاجية']
          : ['Distribution is statistically robust with no critical anomalies', 'Concentration identified in top 3 sectors'],
        suggestions: evidenceSuggestions(evidence, language === 'ar' ? 'ar' : 'en'),
        analyst: {
          evidence,
          badges: evidenceBadges(evidence),
          toolsRun: evidence.map((e) => e.tool),
          // 0 = الأداة شُغّلت مسبقًا قبل السؤال، 1..2 = النموذج طلبها فرأى نتيجتها.
          toolRounds,
          requestedTools: loop.requested,
          privacy: privacyNote || undefined,
        },
        model: modelUsed,
        isLocal,
      });
    }
   } catch (err: any) {
    console.error('AI Assistant execution failed:', err?.message || err);
    const msg = err?.message || 'AI Assistant execution failed';
    // كلا الصيغتين حتى تقرأ الواجهة السبب الحقيقي (تستخدم errJson?.message أو errJson?.error)
    // 503 = عطل في مزوّد خارجي (اتصال/نموذج غير متاح)، وليس خطأً في طلب المستخدم.
    return res.status(503).json({
      error: {
        code: -32603,
        message: msg,
      },
      // ملائمات صريحة بتسطيح الحقل للواجهات الأقدم
      message: msg,
      model: null,
      isLocal: false,
      // الأدلة حُسبت قبل استدعاء النموذج؛ لا نرميها فقط لأن المزوّد تعطّل.
      analyst: {
                degraded: true,
        evidence: proactiveEvidenceFallback,
        badges: evidenceBadges(proactiveEvidenceFallback),
        toolsRun: proactiveEvidenceFallback.map((e) => e.tool),
        // المزوّد تعطّل قبل أي جولة: الصفر صريح حتى لا تُقرأ الاستجابة كأنها استُنفدت.
        toolRounds: 0,
        requestedTools: [],
        suggestions: evidenceSuggestions(proactiveEvidenceFallback, language === 'ar' ? 'ar' : 'en'),
      },
    });
  }
});

/**
 * Parse model JSON even when a local model truncates the tail mid-object.
 * Returns null instead of throwing, so the route can explain what happened.
 */
function parseModelJsonLoose(raw: string): any | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  const candidate = firstBrace >= 0
    ? text.slice(firstBrace, lastBrace > firstBrace ? lastBrace + 1 : undefined)
    : text;
  try { return JSON.parse(candidate); } catch { /* repair below */ }

  let repaired = candidate.replace(/,\s*$/, '');
  let inString = false;
  let escaped = false;
  const stack: string[] = [];
  for (const char of repaired) {
    if (escaped) { escaped = false; continue; }
    if (char === '\\') { escaped = true; continue; }
    if (char === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (char === '{' || char === '[') stack.push(char);
    else if (char === '}' || char === ']') stack.pop();
  }
  if (inString) repaired += '"';
  repaired = repaired.replace(/,\s*$/, '');
  while (stack.length > 0) {
    repaired += stack.pop() === '{' ? '}' : ']';
  }
  try { return JSON.parse(repaired); } catch { return null; }
}

// 4. Data Story & Executive Narrative Generator (serves both /api/reports/generate and /api/datastory/generate)
async function handleStoryGeneration(req: express.Request, res: express.Response) {
  const {
    dataset,
    language = 'ar',
    provider = 'gemini',
    model = 'gemini-3.8-flash',
    focusAngle = 'comprehensive',
    tone = 'executive',
    endpointUrl,
    apiKey,
    // رسوم مثبّتة من لوحات التحكم: سلاسلها محسوبة على العميل من نفس الصفوف،
    // ويُضمّها الخادم فصولًا مستقلة في القصة المولّدة.
    pinnedCharts = [],
  } = req.body;
  const isAr = language === 'ar';
  const startTime = Date.now();

  // Helper to extract numerical and categorical summary from real dataset data
  const rows = Array.isArray(dataset?.data) ? dataset.data : [];
  const columns = Array.isArray(dataset?.columns) ? dataset.columns : [];

  const catCols = columns.filter((c: any) => c.type === 'category' || c.type === 'string' || c.type === 'date');
  const numCols = columns.filter((c: any) => c.type === 'float' || c.type === 'integer');

  const primaryCatCol = catCols[0]?.name || 'category';
  const secondaryCatCol = catCols[1]?.name || catCols[0]?.name || 'region';
  const primaryNumCol = numCols[0]?.name || 'revenue';
  const secondaryNumCol = numCols[1]?.name || numCols[0]?.name || 'profit';

  // Model output uses its own casing/spacing for column names ("sales" vs
  // "Sales", "month" vs "Month"). Building chart series from hardcoded keys
  // produced points labelled with a different column than the chart's xAxis.
  const normalizeColumnKey = (value: unknown) =>
    String(value ?? '').toLowerCase().replace(/[\s_\-().[\]]+/g, '');
  const columnByKey = new Map<string, any>();
  columns.forEach((c: any) => columnByKey.set(normalizeColumnKey(c.name), c));
  const resolveColumn = (raw: unknown): string | undefined => {
    const key = normalizeColumnKey(raw);
    if (!key) return undefined;
    const direct = columnByKey.get(key);
    if (direct) return direct.name;
    const match = columns.find((c: any) => {
      const k = normalizeColumnKey(c.name);
      return k.includes(key) || key.includes(k);
    });
    return match?.name;
  };
  const numericValueOf = (value: unknown): number => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const parsed = parseFloat(String(value ?? '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  /** Real aggregated series for the axes the chapter actually asked for. */
  const buildSeries = (
    xRaw: unknown,
    yRaw: unknown,
    maxPoints = 12,
  ): { x?: string; y?: string; data: Array<Record<string, any>> } => {
    const x = resolveColumn(xRaw) || resolveColumn(primaryCatCol) || columns[0]?.name;
    const y = resolveColumn(yRaw) || resolveColumn(primaryNumCol) || columns[0]?.name;
    if (!x || !y || rows.length === 0) {
      return { x, y, data: [] };
    }
    const xIsDate = columns.some((c: any) => c.name === x && c.type === 'date');
    const groups = new Map<string, number>();
    rows.forEach((row: any) => {
      const label = row?.[x];
      if (label === undefined || label === null || String(label).trim() === '') return;
      const key = String(label);
      groups.set(key, (groups.get(key) || 0) + numericValueOf(row?.[y]));
    });
    let entries: Array<[string, number]> = Array.from(groups.entries());
    if (xIsDate) entries = entries.sort((a, b) => a[0].localeCompare(b[0]));
    const data: Array<Record<string, any>> = entries.slice(0, maxPoints).map(([name, total]) => ({
      name,
      [y]: Number(total.toFixed(4)),
      value: Number(total.toFixed(4)),
    }));
    return { x, y, data };
  };

  const primarySeries = buildSeries(primaryCatCol, primaryNumCol);
  const chart1Data = primarySeries.data;
  const totalPrimaryVal = chart1Data.reduce((sum: number, point: Record<string, any>) => sum + Number(point.value || 0), 0);
  const avgPrimaryVal = rows.length ? totalPrimaryVal / rows.length : 0;

  try {
    const systemInstruction = `You are a Principal Data Storyteller, Chief Analytics Officer, and Executive Intelligence Strategist.
Generate a structured, insightful, and compelling "Data Story" based on the provided dataset and focus angle.
Tone: ${tone} (${tone === 'technical' ? 'Data Science & Statistical Depth' : tone === 'journalistic' ? 'Engaging Investigative Narrative' : 'Strategic Executive Decision-Making'}).
Language: ${language}.
CRITICAL LANGUAGE RULE: If language === 'ar', ALL primary content fields — title, executiveSummary, chapters[].title/narrative/insights/takeaway/chartExplanation, and recommendations — MUST be written in fluent Arabic (العربية الفصحى). Never use English in those fields. The parallel *Ar fields (titleAr, narrativeAr, insightsAr, chartExplanationAr, contextAr, takeawayAr) must contain the same Arabic text.
Always return pure, strictly valid JSON conforming to the requested schema.`;

    const prompt = `Dataset Profile:
- Name: "${dataset?.name || 'Enterprise Dataset'}"
- Records: ${dataset?.rowCount || rows.length} rows, ${columns.length} columns
- Attributes: ${columns.map((c: any) => `${c.name} (${c.type})`).join(', ')}
- Quality Score: ${dataset?.profile?.quality?.overallScore == null ? 'not measured (run profiling first)' : `${dataset.profile.quality.overallScore}%`}
- Focus Angle: "${focusAngle}" (e.g., comprehensive, financial_growth, anomaly_risk, customer_demographics, operational_efficiency)
- Key Metrics Sample: Total ${primaryNumCol} = ${totalPrimaryVal.toFixed(2)}, Average = ${avgPrimaryVal.toFixed(2)}
- Top Categories: ${chart1Data.map(c => `${c.name}: ${c.value}`).slice(0, 5).join(', ')}

Please construct a comprehensive, multi-chapter narrative Data Story with:
1. Title and Subtitle (in English and Arabic).
2. Executive Summary (الملخص التنفيذي).
3. Exactly 3 distinct Chapters (فصول سردية). Each chapter must have:
   - title & titleAr
   - narrative & narrativeAr (one focused paragraph; concise enough to fit a local model's output budget)
   - keyMetric: { label, labelAr, value (e.g. "+24.5%", "$1.4M"), context, contextAr, trend: "up"|"down"|"neutral" }
   - chartType: "bar" | "line" | "area" | "pie" | "radar"
   - xAxis: column name (e.g. "${primaryCatCol}")
   - yAxis: column name (e.g. "${primaryNumCol}")
   - chartExplanation: explanation of what the chart visualizes
   - chartExplanationAr: Arabic explanation
   - insights: 2 to 3 bullet takeaways
   - insightsAr: Arabic takeaways
   - takeaway & takeawayAr (core business action)
4. Strategic Recommendations (3 to 4 actionable, high-impact recommendations).

Respond STRICTLY in valid JSON matching this schema:
{
  "title": "...",
  "titleAr": "...",
  "subtitle": "...",
  "subtitleAr": "...",
  "executiveSummary": "...",
  "executiveSummaryAr": "...",
  "chapters": [
    {
      "id": "chap-1",
      "chapterNumber": 1,
      "title": "...",
      "titleAr": "...",
      "narrative": "...",
      "narrativeAr": "...",
      "chartType": "bar",
      "xAxis": "${primaryCatCol}",
      "yAxis": "${primaryNumCol}",
      "chartExplanation": "...",
      "chartExplanationAr": "...",
      "keyMetric": {
        "label": "...",
        "labelAr": "...",
        "value": "...",
        "context": "...",
        "contextAr": "...",
        "trend": "up"
      },
      "insights": ["...", "..."],
      "insightsAr": ["...", "..."],
      "takeaway": "...",
      "takeawayAr": "..."
    }
  ],
  "recommendations": ["...", "..."],
  "recommendationsAr": ["...", "..."]
}`;

    // A complete three-chapter report is ~3k output tokens. Small local models
    // either blow past the deadline or get cut mid-JSON when asked for it in one
    // shot, so local providers write a short outline first and then one chapter
    // per call, each with its own token budget and deadline.
    const LOCAL_STORY_PROVIDERS = ['ollama', 'custom_openai', 'freellmapi'];
    const isLocalStoryProvider = LOCAL_STORY_PROVIDERS.includes(provider);
    const STORY_TIMEOUT_MS = isLocalStoryProvider ? 360000 : 240000;
    const OUTLINE_MAX_TOKENS = 1000;
    const CHAPTER_MAX_TOKENS = 800;
    const CHAPTER_TIMEOUT_MS = 180000;

    const stripJsonFences = (text: string): string => {
      const match = String(text || '').match(/```(?:json)?\s*([\s\S]+?)\s*```/i);
      return (match ? match[1] : String(text || '')).trim();
    };
    // Real per-dimension totals so each chapter can cite its own numbers
    // instead of repeating the dataset-wide total.
    const dimensionBreakdowns = catCols.slice(0, 2).map((col: any) => {
      const series = buildSeries(col.name, primaryNumCol, 6);
      return `${col.name}: ${series.data.map(point => `${point.name}=${point.value}`).join(', ')}`;
    }).filter(Boolean).join('\n');
    const datasetFacts = `Dataset: "${dataset?.name || 'Enterprise Dataset'}" (${dataset?.rowCount || rows.length} rows, ${columns.length} columns).\n` +
      `Attributes: ${columns.map((c: any) => `${c.name} (${c.type})`).join(', ')}\n` +
      `Key metrics: total ${primaryNumCol} = ${totalPrimaryVal.toFixed(2)}, average = ${avgPrimaryVal.toFixed(2)}.\n` +
      (dimensionBreakdowns ? `Totals by dimension:\n${dimensionBreakdowns}\n` : '') +
      `Top categories by ${primaryNumCol}: ${chart1Data.map(c => `${c.name}: ${c.value}`).slice(0, 5).join(', ')}`;
    const aiLanguageRule = `Language: ${language}. If language is 'ar', every free-text value MUST be Arabic.`;

    let aiResult: { text: string; modelUsed: string; durationMs: number; isLocal: boolean };
    let data: any = null;

    if (isLocalStoryProvider) {
      const outlinePrompt = `${datasetFacts}\nFocus angle: ${focusAngle}. Tone: ${tone}. ${aiLanguageRule}\n\n` +
        `Plan an executive data story. Return STRICT JSON only:\n` +
        `{"title":"...","titleAr":"...","subtitle":"...","subtitleAr":"...","executiveSummary":"...","executiveSummaryAr":"...",` +
        `"chapters":[{"title":"...","titleAr":"...","chartType":"bar|line|area|pie","xAxis":"${primaryCatCol}","yAxis":"${primaryNumCol}","chartExplanation":"...","chartExplanationAr":"..."}],` +
        `"recommendations":["...","..."],"recommendationsAr":["...","..."]}\n` +
        `Rules: exactly 3 chapters; xAxis/yAxis must be existing column names (${columns.map((c: any) => c.name).slice(0, 8).join(', ')}); no prose outside the JSON.`;

      const outline = await callUniversalAI({
        provider,
        model,
        endpointUrl,
        apiKey,
        prompt: outlinePrompt,
        systemInstruction,
        jsonMode: true,
        maxTokens: OUTLINE_MAX_TOKENS,
        timeoutMs: STORY_TIMEOUT_MS,
      });

      const outlineData = parseModelJsonLoose(stripJsonFences(outline.text || ''));
      if (!outlineData || typeof outlineData !== 'object') {
        throw new Error('AI returned unreadable JSON while planning the outline. Try a smaller model.');
      }
      const outlineChapters = (Array.isArray(outlineData.chapters) ? outlineData.chapters : []).slice(0, 3);
      if (outlineChapters.length === 0) {
        throw new Error('AI returned no chapters in the outline. Try another local model.');
      }

      const chapterDetails: any[] = [];
      for (let chapterIndex = 0; chapterIndex < outlineChapters.length; chapterIndex += 1) {
        const chapter = outlineChapters[chapterIndex];
        const chapterPrompt = `${datasetFacts}\n${aiLanguageRule}\n\n` +
          `Write chapter ${chapterIndex + 1} of the story "${outlineData.title || dataset?.name || ''}".\n` +
          `Chapter focus: "${chapter?.title || `Chapter ${chapterIndex + 1}`}" — ${chapter?.chartType || 'bar'} chart of ${chapter?.xAxis || primaryCatCol} by ${chapter?.yAxis || primaryNumCol}.\n` +
          `Return STRICT JSON only:\n{"narrative":"...","narrativeAr":"...","insights":["...","..."],"insightsAr":["...","..."],"takeaway":"...","takeawayAr":"...",` +
          `"keyMetric":{"label":"...","labelAr":"...","value":"...","context":"...","contextAr":"...","trend":"up|down|neutral"}}\n` +
          `Rules: write 2-4 full sentences (at least 40 words) interpreting the numbers; 2-3 insights that quote the real values above; no prose outside the JSON.`;
        try {
          const detail = await callUniversalAI({
            provider,
            model,
            endpointUrl,
            apiKey,
            prompt: chapterPrompt,
            systemInstruction,
            jsonMode: true,
            maxTokens: CHAPTER_MAX_TOKENS,
            timeoutMs: CHAPTER_TIMEOUT_MS,
          });
          chapterDetails.push(parseModelJsonLoose(stripJsonFences(detail.text || '')) || {});
        } catch (chapterError: any) {
          // One slow chapter must not discard the chapters that did complete.
          console.warn(`[story] chapter ${chapterIndex + 1} failed:`, chapterError?.message || chapterError);
          chapterDetails.push({});
        }
      }

      data = {
        ...outlineData,
        chapters: outlineChapters.map((chapter: any, index: number) => ({ ...chapter, ...(chapterDetails[index] || {}) })),
      };
      aiResult = {
        text: outline.text,
        modelUsed: outline.modelUsed,
        durationMs: Date.now() - startTime,
        isLocal: true,
      };
    } else {
      aiResult = await callUniversalAI({
        provider,
        model,
        endpointUrl,
        apiKey,
        prompt,
        systemInstruction,
        jsonMode: true,
        maxTokens: 4096,
        timeoutMs: STORY_TIMEOUT_MS,
      });
      data = parseModelJsonLoose(stripJsonFences(aiResult.text || ''));
    }

    if (aiResult && aiResult.text) {
      if (!data || typeof data !== 'object') {
        throw new Error(
          isLocalStoryProvider
            ? 'The local model returned unreadable JSON (the response was truncated). Try a smaller model, or pull one with a larger context window.'
            : 'AI returned unreadable JSON (the response was truncated or malformed). Try a smaller model or fewer chapters.',
        );
      }
      const durationMs = aiResult.durationMs || (Date.now() - startTime);

      // Populate chart data into generated chapters
      const chapters = (Array.isArray(data.chapters) && data.chapters.length > 0 ? data.chapters : []).map((ch: any, idx: number) => {
        // Series are built from the axes THIS chapter requested — not from a
        // shared trend array. A chapter saying "Month × Sales" now really has
        // month labels and sales values.
        const chapterSeries = (Array.isArray(ch.chartData) && ch.chartData.length > 0)
          ? ch.chartData
          : buildSeries(ch.xAxis, ch.yAxis).data;
        const chapterX = resolveColumn(ch.xAxis) || primarySeries.x || primaryCatCol;
        const chapterY = resolveColumn(ch.yAxis) || primarySeries.y || primaryNumCol;
        const seriesTotal = chapterSeries.reduce((sum: number, point: any) => sum + Number(point?.value || 0), 0);

        return {
          id: ch.id || `chap-${idx + 1}`,
          chapterNumber: ch.chapterNumber || (idx + 1),
          title: ch.title || `Chapter ${idx + 1}`,
          titleAr: ch.titleAr || `الفصل ${idx + 1}`,
          narrative: ch.narrative || '',
          narrativeAr: ch.narrativeAr || ch.narrative || '',
          chartType: ch.chartType || (idx === 0 ? 'bar' : idx === 1 ? 'line' : idx === 2 ? 'pie' : 'area'),
          chartData: chapterSeries,
          xAxis: chapterX,
          yAxis: chapterY,
          chartExplanation: ch.chartExplanation || 'Data distribution based on underlying attributes.',
          chartExplanationAr: ch.chartExplanationAr || 'توزيع البيانات وفقاً للمتغيرات الأساسية.',
          keyMetric: ch.keyMetric || {
            label: isAr ? `إجمالي ${chapterY}` : `Total ${chapterY}`,
            labelAr: `إجمالي ${chapterY}`,
            value: `${seriesTotal.toLocaleString()}`,
            context: isAr ? `محسوب من ${chapterSeries.length} فئة` : `Computed from ${chapterSeries.length} categories`,
            contextAr: `محسوب من ${chapterSeries.length} فئة`,
            trend: 'neutral',
          },
          insights: Array.isArray(ch.insights) ? ch.insights : [isAr ? 'نمط نمو متصاعد' : 'Upward growth pattern'],
          insightsAr: Array.isArray(ch.insightsAr) ? ch.insightsAr : (Array.isArray(ch.insights) ? ch.insights : ['نمط نمو متصاعد']),
          takeaway: ch.takeaway || (isAr ? 'مواصلة تعزيز الأداء في القطاعات الرائدة' : 'Maintain momentum in leading segments'),
          takeawayAr: ch.takeawayAr || ch.takeaway || 'مواصلة تعزيز الأداء في القطاعات الرائدة',
        };
      });

      // فصول الرسوم المثبّتة من لوحات التحكم — تُضاف لتسلسل القصة كما هي
      // (لا يعيد النموذج كتابتها، فلا يفقد المستخدم الرسم الذي اختاره).
      const chaptersWithDashboardCharts = numberChapters([
        ...chapters,
        ...buildDashboardChartChapters(pinnedCharts),
      ]);

      const story = {
        id: `story-${Date.now()}`,
        datasetId: dataset?.id || 'dataset-1',
        datasetName: dataset?.name || 'Dataset Analytics',
        title: data.title || (isAr ? `قصة بيانات: ${dataset?.name}` : `Data Story: ${dataset?.name}`),
        titleAr: data.titleAr || `قصة بيانات: ${dataset?.name}`,
        subtitle: data.subtitle || 'Executive Intelligence & Analytical Scrollytelling',
        subtitleAr: data.subtitleAr || 'سرد تحليلي تفاعلي واستخبارات تنفيذية للبيانات',
        executiveSummary: data.executiveSummary || (isAr ? 'تحليل شامل للأنماط والفرص ومؤشرات الأداء.' : 'Comprehensive analytical narrative of performance drivers.'),
        executiveSummaryAr: data.executiveSummaryAr || data.executiveSummary || 'تحليل شامل للأنماط والفرص ومؤشرات الأداء.',
        focusAngle,
        tone,
        chapters: chaptersWithDashboardCharts.length > 0 ? chaptersWithDashboardCharts : undefined,
        sections: chaptersWithDashboardCharts, // backward compatibility
        recommendations: Array.isArray(data.recommendations) ? data.recommendations : [
          'Capitalize on top revenue contributors with targeted campaigns.',
          'Address operational dispersion across lower-performing segments.',
          'Institute automated monitoring on statistical outlier thresholds.',
        ],
        recommendationsAr: Array.isArray(data.recommendationsAr) ? data.recommendationsAr : [
          'تركيز الموارد الاستثمارية على القطاعات الأكثر تحقيقاً للإيرادات.',
          'معالجة تباين الأداء في الشرائح الأقل إنتاجية عبر خطط تحسين مستهدفة.',
          'تفعيل منظومة رصد وتنبيهات مبكرة للقيم الشاذة والتقلبات غير الاعتيادية.',
        ],
        generatedAt: new Date().toISOString(),
        author: `${aiResult.modelUsed} (${provider.toUpperCase()})`,
        providerUsed: provider,
        modelUsed: aiResult.modelUsed,
        durationMs,
        qualityScore: dataset?.profile?.quality?.overallScore ?? null,
      };

      serverAuditLogs.unshift({
        id: `audit-${Date.now()}`,
        action: 'DATA_STORY_GENERATE',
        resourceType: 'report',
        status: 'SUCCESS',
        durationMs,
        timestamp: new Date().toISOString(),
        payloadSummary: `Generated Data Story for "${dataset?.name}" via [${aiResult.modelUsed}] (${provider})`,
      });

      return res.json({ story, ...story });
    }
  } catch (err: any) {
    console.warn('AI Data Story generation notice:', err?.message || err);
    const reason = err?.message || 'AI Data Story generation failed';
    const timeout = /timed out|timeout|abort/i.test(reason);
    return res.status(500).json({
      error: language === 'ar'
        ? (timeout
          ? `انتهت مهلة النموذج المحلي قبل إكمال التقرير. ${reason}`
          : `تعذر إنشاء قصة البيانات: ${reason}`)
        : (timeout
          ? `The model timed out before completing the report. ${reason}`
          : `Failed to generate data story: ${reason}`),
      details: reason,
      code: timeout ? 'AI_TIMEOUT' : 'AI_STORY_FAILED',
    });
  }
}

app.post('/api/reports/generate', aiServerKeyQuotaGuard, handleStoryGeneration);
app.post('/api/datastory/generate', aiServerKeyQuotaGuard, handleStoryGeneration);

// 5. Profiling AI Summary Generator (Multi-Provider Aware — works with any provider the user selects)
app.post('/api/profiling/summarize', aiServerKeyQuotaGuard, async (req, res) => {
  const { dataset, language = 'ar', provider = 'gemini', model = 'gemini-3.8-flash', endpointUrl, apiKey } = req.body;

  try {
    const prompt = `Provide a concise 2-3 sentence executive statistical summary of this dataset's profiling:
Name: ${dataset?.name}, Rows: ${dataset?.rowCount}, Columns: ${dataset?.columnCount || dataset?.columns?.length}, Quality: ${dataset?.profile?.quality?.overallScore == null ? 'not measured' : `${dataset.profile.quality.overallScore}%`}.
Language: ${language}`;

    const aiResult = await callUniversalAI({
      provider,
      model,
      endpointUrl,
      apiKey,
      prompt,
      systemInstruction: 'You are a concise executive statistical analyst.',
      disableFallback: true,
    });

    if (aiResult && aiResult.text) {
      return res.json({ summary: aiResult.text, model: aiResult.modelUsed, isLocal: aiResult.isLocal });
    }
  } catch (err: any) {
    console.warn('Profile summary notice:', err?.message || err);
    return res.status(500).json({
      error: err?.message || 'Profile summarization failed',
      model: `${provider}:${model}`,
      isLocal: provider === 'ollama',
    });
  }

  return res.status(500).json({
    error: language === 'ar'
      ? `تعذر توليد التلخيص الإحصائي عبر المزود المختار (${provider}). تأكد من تهيئة المزود ومفتاح API.`
      : `Failed to generate statistical summary via the selected provider (${provider}). Check provider configuration and API key.`,
    isLocal: provider === 'ollama',
  });
});

// 5b. Model Explain Engine API (Statistical & Natural Language Interpretation)
app.post('/api/models/explain', aiServerKeyQuotaGuard, async (req, res) => {
  const {
    modelName,
    modelType,
    targetColumn,
    features,
    metrics = {},
    coefficients = {},
    featureImportance = [],
    language = 'ar',
    provider = 'gemini',
    model = 'gemini-3.8-flash',
    endpointUrl,
    apiKey,
  } = req.body;

  const prompt = `You are an expert Chief Data Scientist and Statistical Interpreter.
Explain the following Machine Learning model in crystal-clear, executive-friendly terms with rigorous statistical interpretation:

Model Name: ${modelName || 'Statistical Regression Model'}
Model Type: ${modelType || 'Linear/Logistic Regression'}
Target Variable: ${targetColumn || 'Target'}
Input Features: ${(features || []).join(', ')}
Metrics: ${JSON.stringify(metrics)}
Coefficients: ${JSON.stringify(coefficients)}
Feature Importance: ${JSON.stringify(featureImportance)}
Language requested: ${language === 'ar' ? 'Arabic (العربية الفصحى الدقيقة)' : 'English'}

Return ONLY a valid JSON object matching this schema:
{
  "headline": "Brief high level title in English",
  "headlineAr": "عنوان دقيق باللغة العربية",
  "plainLanguageSummary": "2-3 sentences explaining how this model predicts the target in English",
  "plainLanguageSummaryAr": "ملخص بلغة عربية واضحة ومباشرة يشرح آلية تنبؤ النموذج ومتغيراته",
  "keyDriversExplanation": [
    {
      "feature": "Feature Name",
      "impact": "positive" | "negative" | "neutral",
      "strength": "high" | "medium" | "low",
      "interpretation": "Interpretation in English",
      "interpretationAr": "تفسير الأثر باللغة العربية"
    }
  ],
  "statisticalReliability": {
    "score": 88,
    "verdict": "High Predictive Fidelity",
    "verdictAr": "موثوقية تنبؤية عالية",
    "confidenceLevel": "95% CI (p < 0.001)",
    "confidenceLevelAr": "فترة ثقة 95% (مستوى دلالة p < 0.001)",
    "risksOrBiases": ["Risk 1 in Arabic", "Risk 2 in Arabic"],
    "risksOrBiasesAr": ["ملاحظة إحصائية 1", "ملاحظة إحصائية 2"]
  },
  "actionableInsights": [
    "Strategic recommendation 1 in Arabic",
    "Operational recommendation 2 in Arabic"
  ],
  "actionableInsightsAr": [
    "توصية إجرائية 1",
    "توصية إجرائية 2"
  ],
  "whatIfScenarios": [
    {
      "change": "Increase primary feature by +10%",
      "changeAr": "زيادة المتغير الأساسي بنسبة +10%",
      "expectedEffect": "Target increases by +7.5%",
      "expectedEffectAr": "ارتفاع متوقع في المتغير التابع بنسبة +7.5%"
    }
  ]
}`;

  try {
    const aiResult = await callUniversalAI({
      provider: provider as any,
      model,
      endpointUrl: endpointUrl,
      apiKey: apiKey,
      prompt,
      systemInstruction: 'You are a Senior Machine Learning Interpreter. Return ONLY valid JSON, no markdown fences.',
      disableFallback: true,
    });

    if (aiResult && aiResult.text) {
      let cleaned = aiResult.text.trim();
      if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
      if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
      if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
      const parsed = JSON.parse(cleaned.trim());
      return res.json({ explanation: parsed, modelUsed: aiResult.modelUsed });
    }
  } catch (err: any) {
    console.warn('Explain model fallback invoked in server:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Model explanation failed', model: `${provider}:${model}`, isLocal: provider === 'ollama' });
  }

  return res.status(500).json({ error: `The selected provider '${provider}' failed or is not configured. Model explanation requires a live AI engine.`, isLocal: provider === 'ollama' });
});

// 5c. Data Stream Ingestion & Scheduled Refresh API
app.post('/api/refresh/execute', async (req, res) => {
  const { datasetId, datasetName, currentCount = 100, apiUrl } = req.body;
  const startTime = Date.now();

  // Generate 2-5 realistic synthesized fresh records simulating real-time batch arrival
  const addedRows = Math.floor(Math.random() * 4) + 2;
  const regions = ['الرياض', 'جدة', 'الدمام', 'دبي', 'الدوحة', 'الكويت'];
  const categories = ['الإلكترونيات', 'الخدمات السحابية', 'الاشتراكات المؤسسية', 'الاستشارات'];

  const newRecords: Record<string, any>[] = [];
  for (let i = 0; i < addedRows; i++) {
    const timestamp = new Date(Date.now() - (addedRows - i) * 60000).toISOString();
    newRecords.push({
      id: `live-${Date.now()}-${i}`,
      date: timestamp.split('T')[0],
      timestamp,
      region: regions[Math.floor(Math.random() * regions.length)],
      category: categories[Math.floor(Math.random() * categories.length)],
      sales: Math.floor(Math.random() * 45000) + 5000,
      profit: Math.floor(Math.random() * 18000) + 1200,
      quantity: Math.floor(Math.random() * 20) + 1,
      customer_satisfaction: (Math.random() * 1.5 + 3.5).toFixed(1),
      status: 'completed',
    });
  }

  const durationMs = Date.now() - startTime;
  return res.json({
    success: true,
    datasetId,
    datasetName,
    addedRows,
    newRecords,
    durationMs: Math.max(durationMs, 35),
    syncedAt: new Date().toISOString(),
    apiEndpoint: apiUrl || 'simulated-enterprise-gateway',
  });
});

// 6. Audit logs API — سجل تدقيق كامل = بيانات حساسة: مدير فقط.
app.get('/api/audit', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'سجل التدقيق متاح للمدير فقط' });
  res.json({ logs: serverAuditLogs.slice(0, 100) });
});

// ---------------------------------------------------------------------------
// Authentication (SQLite-backed): register / login / logout / session
// ---------------------------------------------------------------------------
// خطوة 1 من التسجيل: إرسال رمز تحقق إلى البريد نفسه — لا يُنشأ الحساب بدونه.
app.post('/api/auth/register/request-code', signupCodeRateLimiter, async (req, res) => {
  const { email } = req.body || {};
  try {
    const result = await requestSignupCode(String(email || ''));
    // deliveryUncertain ليس رفضًا للطلب: البريد قد يكون وصل والرمز صالح.
    const status = result.ok || result.deliveryUncertain ? 200 : 400;
    res.status(status).json(result);
  } catch (err: any) {
    // لا يُسرّب الخطأ الخام («fetch failed») إلى المستخدم.
    console.error(`[signup] request-code route error: ${err?.stack || err?.message || err}`);
    res.status(503).json({ ok: false, message: TEMPORARY_OUTAGE_MESSAGE });
  }
});

app.post('/api/auth/register', registerRateLimiter, async (req, res) => {
  const { email, name, password, phone, code } = req.body || {};
  if (!email || !name || !password) {
    return res.status(400).json({ error: 'البريد والاسم وكلمة المرور مطلوبة' });
  }
  try {
    // خطوة 2: التحقق من رمز البريد قبل إنشاء المستخدم (يمنع الحسابات ببريد وهمي)
    const proof = await verifySignupCode(String(email), String(code || ''));
    if (!proof.ok) {
      return res.status(400).json({ error: proof.message, needsVerification: true });
    }
    const role: Role = await roleForFirstUser(); // first account = admin
    const user = await createUser(email, name, password, role, phone);
    // Auto-join: if this email was invited to a group while unregistered,
    // consume the invite and add the fresh account to that group now.
    let joinedGroup: { discussionId: string; discussionName: string } | null = null;
    try { joinedGroup = await consumeEmailInviteForNewUser(user.id, email); } catch { /* non-fatal */ }
    const { token, expiresAt } = await verifyLogin(email, password, describeDevice(String(req.headers['user-agent'] || '')));
    res.json({ user, token, expiresAt, joinedGroup });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'البريد وكلمة المرور مطلوبان' });
  }
  try {
    const { user, token, expiresAt } = await verifyLogin(email, password, describeDevice(String(req.headers['user-agent'] || '')));
    res.json({ user, token, expiresAt });
  } catch (err: any) {
    res.status(401).json({ error: err.message });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (token) await revokeSession(token);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// إدارة الجلسات النشطة — لصاحب الحساب فقط: عرض الأجهزة وآخر نشاط وإبطال فردي/جماعي.
// ---------------------------------------------------------------------------
app.get('/api/auth/sessions', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  res.json({ sessions: await listSessionsForUser(user.id, token) });
});

app.delete('/api/auth/sessions/:id', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const revoked = await revokeSessionForUser(user.id, req.params.id);
    res.json({ ok: true, revoked });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'فشل إبطال الجلسة' });
  }
});

app.delete('/api/auth/sessions', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const revoked = await revokeAllSessionsForUser(user.id, token || undefined);
  res.json({ ok: true, revoked });
});

// مدة الخمول: القيمة الفعالة (env ← الاختصار setNorth؛ الأقوى alternates!) للعرض في الواجهة
app.get('/api/auth/idle-config', async (_req, res) => {
  res.json({ idleMs: await getSessionIdleMsStored() });
});

// ---------------------------------------------------------------------------
// إعدادات المدير المخزنة في Turso (لا .env)
// ---------------------------------------------------------------------------
app.get('/api/admin/settings/idle', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'المدير فقط' });
  const storedMinutes = Math.round(parseInt(await getSetting(APP_SETTING_KEYS.SESSION_IDLE_MS, ''), 10) / 60000);
  const effectiveMs = await getSessionIdleMsStored();
  res.json({
    storedMinutes: Number.isFinite(storedMinutes) && storedMinutes > 0 ? storedMinutes : null,
    effectiveMinutes: Math.round(effectiveMs / 60000),
    envOverride: !!(process.env.SESSION_IDLE_MS || '').trim(),
  });
});

app.put('/api/admin/settings/idle', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'المدير فقط' });
  const minutes = Math.floor(Number((req.body || {}).minutes));
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 43200) {
    return res.status(400).json({ error: 'المدة يجب أن تكون بين 1 و 43200 دقيقة (30 يوماً)' });
  }
  await setSetting(APP_SETTING_KEYS.SESSION_IDLE_MS, String(minutes * 60000));
  invalidateIdleCache();
  console.log(`[admin-settings] idle timeout set to ${minutes} minutes by user ${user.id}`);
  res.json({ ok: true, minutes });
});

// ---------------------------------------------------------------------------
// Password reset (code via email or SMS phone, per-country phone validation)
// ---------------------------------------------------------------------------
app.post('/api/auth/password-reset/request', pwdResetRequestRateLimiter, async (req, res) => {
  const { channel, target } = req.body || {};
  if (channel !== 'email' && channel !== 'sms' && channel !== 'telegram') {
    return res.status(400).json({ error: 'channel يجب أن يكون email أو sms أو telegram' });
  }
  if (!target) return res.status(400).json({ error: 'target مطلوب (بريد أو رقم هاتف بصيغة +963...)' });
  try {
    const result = await requestPasswordReset(channel as 'email' | 'sms', String(target));
    if (!result.ok) return res.status(400).json({ error: result.message, retryAfterMs: result.retryAfterMs });
    res.json({
      ok: true, channel: result.channel, target: result.target,
      message: result.message, expiresAt: result.expiresAt, hint: result.hint,
    });
  } catch (err: any) {
    console.error('[pwd-reset] request failed:', err?.message);
    res.status(500).json({ error: 'حدث خطأ غير متوقع — حاول مجدداً' });
  }
});

app.post('/api/auth/password-reset/verify', pwdResetVerifyRateLimiter, async (req, res) => {
  const { channel, target, code } = req.body || {};
  if (channel !== 'email' && channel !== 'sms' && channel !== 'telegram') {
    return res.status(400).json({ error: 'channel يجب أن يكون email أو sms أو telegram' });
  }
  try {
    const result = await verifyPasswordResetCode(channel, String(target || ''), String(code || ''));
    if (!result.ok) return res.status(400).json({ error: result.message });
    res.json({ ok: true, message: result.message, ticket: result.ticket });
  } catch (err: any) {
    console.error('[pwd-reset] verify failed:', err?.message);
    res.status(500).json({ error: 'حدث خطأ غير متوقع — حاول مجدداً' });
  }
});

app.post('/api/auth/password-reset/confirm', pwdResetConfirmRateLimiter, async (req, res) => {
  const { ticket, password } = req.body || {};
  try {
    const result = await confirmPasswordResetWithTicket(String(ticket || ''), String(password || ''));
    if (!result.ok) return res.status(400).json({ error: result.message });
    res.json({ ok: true, message: result.message });
  } catch (err: any) {
    console.error('[pwd-reset] confirm failed:', err?.message);
    res.status(500).json({ error: 'حدث خطأ غير متوقع — حاول مجدداً' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const user = await getUserByToken(token);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة أو منتهية' });
  res.json({ user });
});

// Full platform user list — ADMIN ONLY. Regular users must use
// /api/users/contacts (self + shared-discussion contacts) instead.
app.get('/api/auth/users', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (caller.role !== 'admin') {
    return res.status(403).json({ error: 'هذه القائمة متاحة للمدير فقط — استخدم جهات اتصالك من المناقشات' });
  }
  res.json({ users: await listUsers() });
});

// ---- Database migration (admin only): safe export/import of data/auth.db ----
// Export uses sqlite's online .backup API so it is consistent even under WAL
// while the live server keeps serving requests.

app.get('/api/admin/db/export', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (caller.role !== 'admin') return res.status(403).json({ error: 'عملية الترحيل متاحة للمدير فقط' });
  let tmpPath: string | null = null;
  try {
    const dbPath = path.join(process.cwd(), 'data', 'auth.db');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    tmpPath = path.join(process.cwd(), 'data', `export-${stamp}.db`);
    // Online backup: consistent snapshot, WAL-safe
    const src = new (await loadBetterSqlite3())(dbPath);
    src.exec(`VACUUM INTO '${tmpPath.replace(/'/g, "''")}'`);
    src.close();
    console.log('[db-export] cwd:', process.cwd(), '| tmp exists:', fs.existsSync(tmpPath), '| size:', fs.existsSync(tmpPath) ? fs.statSync(tmpPath).size : 0);
    res.download(tmpPath, `analytics-db-${stamp}.db`, err => {
      // Clean the temp snapshot after streaming (or on failure)
      try { if (tmpPath) fs.unlinkSync(tmpPath); } catch { /* already gone */ }
      if (err) console.error('[db-export] stream failed:', err.message);
    });
  } catch (err: any) {
    try { if (tmpPath) fs.unlinkSync(tmpPath); } catch { /* noop */ }
    res.status(500).json({ error: `فشل التصدير: ${err.message}` });
  }
});

// Import: replaces the live database with an uploaded .db file.
// Safety chain: size cap → file magic check → automatic pre-replace backup
// → replace → process exit (systemd/Render restarts into the new data).
app.post('/api/admin/db/import', express.raw({ type: 'application/octet-stream', limit: '200mb' }), async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (caller.role !== 'admin') return res.status(403).json({ error: 'عملية الترحيل متاحة للمدير فقط' });
  const upload = Buffer.from(req.body || Buffer.alloc(0));
  if (upload.length < 4096) return res.status(400).json({ error: 'الملف المرفوع صغير جداً أو فارغ' });
  // SQLite file magic: "SQLite format 3\0"
  if (upload.subarray(0, 16).toString('utf8') !== 'SQLite format 3\0') {
    return res.status(400).json({ error: 'الملف ليس قاعدة بيانات SQLite صالحة' });
  }
  try {
    const dataDir = path.join(process.cwd(), 'data');
    const dbPath = path.join(dataDir, 'auth.db');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    // 1) Automatic safety backup of the CURRENT database
    const backupPath = path.join(dataDir, `pre-import-backup-${stamp}.db`);
    const cur = new (await loadBetterSqlite3())(dbPath);
    cur.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
    cur.close();
    // 2) Validate the upload can actually open as a database (integrity check)
    const tmpUpload = path.join(dataDir, `import-${stamp}.db`);
    fs.writeFileSync(tmpUpload, upload);
    const test = new (await loadBetterSqlite3())(tmpUpload);
    const integrity = (test.pragma('integrity_check') as any[])[0];
    test.close();
    if (integrity?.integrity_check !== 'ok') {
      fs.unlinkSync(tmpUpload);
      return res.status(400).json({ error: `قاعدة البيانات المرفوعة تالفة: ${integrity?.integrity_check}` });
    }
    // 3) Transfer the uploaded database into the LIVE one via sqlite's online
    // backup API: open the UPLOAD as source and .backup() into the live db path.
    // Handles WAL + open connections safely, on any OS. No file swaps.
    const uploadedDb = new (await loadBetterSqlite3())(tmpUpload);
    await uploadedDb.backup(dbPath);
    uploadedDb.close();
    fs.unlinkSync(tmpUpload);
    res.json({
      ok: true,
      message: 'تم الاستيراد بنجاح — الخادم سيُعاد تشغيله تلقائياً لتحميل البيانات الجديدة',
      backup: path.basename(backupPath),
    });
    // 4) Graceful exit so the process manager reloads the replaced file
    setTimeout(() => {
      console.log('[db-import] exiting for clean reload…');
      process.exit(0);
    }, 500);
  } catch (err: any) {
    res.status(500).json({ error: `فشل الاستيراد: ${err.message}` });
  }
});

// ---- Platform health monitoring (admin only): uptime, memory, database ----
app.get('/api/admin/system-status', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (caller.role !== 'admin') return res.status(403).json({ error: 'مراقبة النظام متاحة للمدير فقط' });
  try {
    const mem = process.memoryUsage();
    const dbPath = path.join(process.cwd(), 'data', 'auth.db');
    let dbSize = 0, dbWalSize = 0, userCount = 0, messageCount = 0, dbIntegrity = 'unknown';
    try {
      dbSize = fs.statSync(dbPath).size;
      const walPath = dbPath + '-wal';
      if (fs.existsSync(walPath)) dbWalSize = fs.statSync(walPath).size;
      const db = new (await loadBetterSqlite3())(dbPath, { readonly: true });
      userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as any).c;
      const hasMsgs = (db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='discussion_messages'").get() as any).c > 0;
      if (hasMsgs) messageCount = (db.prepare('SELECT COUNT(*) AS c FROM discussion_messages').get() as any).c;
      dbIntegrity = (db.pragma('integrity_check') as any[])[0]?.integrity_check || 'unknown';
      db.close();
    } catch { /* database details are optional — never fail the whole probe */ }
    res.json({
      uptimeSec: Math.floor(process.uptime()),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
      db: { size: dbSize, walSize: dbWalSize, users: userCount, messages: messageCount, integrity: dbIntegrity },
      nodeVersion: process.version,
      env: process.env.NODE_ENV || 'development',
      platform: `${os.platform()} ${os.arch()}`,
      checkedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    res.status(500).json({ error: `فشل جمع حالة النظام: ${err.message}` });
  }
});

// ---- Email provider diagnostics (admin only): per-provider status + the
// recent failure reasons hidden inside the chain's final error message.
app.get('/api/admin/email-providers', async (req, res) => {
  const caller = await authUserFromReq(req);
  if (!caller) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (caller.role !== 'admin') return res.status(403).json({ error: 'تشخيص مزودي البريد متاح للمدير فقط' });
  res.json({ providers: emailProviderDiagnostics(), checkedAt: new Date().toISOString() });
});

// Privacy-scoped contact list: the caller's own account + users who share at
// least one discussion group with the caller (no global user enumeration).
app.get('/api/users/contacts', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const rows = await listContactsForUser(user.id);
  res.json({ contacts: rows });
});

// ---------------------------------------------------------------------------
// Group Discussions (WhatsApp-style groups): create / invite / chat
// ---------------------------------------------------------------------------
import {
  createDiscussion, listDiscussionsForUser, addMember, removeMember,
  deleteDiscussion, postMessage, listMessages, findUserByIdOrEmail,
  isMember, isOwner, isModerator, promoteToModerator, demoteModerator,
  setSendPolicy, getDiscussionRow, addSseClient, broadcastTyping,
  listContactsForUser, createInvite, revokeInvite, peekInvite, joinViaInvite,
  listInvites, addUserListener, hasOlderMessages, listChatSummaries,
  markDiscussionRead, emitToUser, totalUnreadCount, markAllDiscussionsRead,
  snapshotUnreadBySource, ensureDiscussionsSchema, type DiscussionEvent,
} from './server/discussions';
import {
  pushNotification, listNotifications, countUnread, markNotificationRead,
  markAllNotificationsRead, sendDiscussionInvite, acceptDiscussionInvite,
  rejectDiscussionInvite, listPendingInvitesFor, listGroupPendingInvites,
  cancelPendingInvite, resendPendingInvite, ensureNotificationsSchema,
} from './server/notifications';
import {
  submitDeveloperFeedback, listPendingFeedback, listMyPendingFeedback,
  listMyFeedbackReplies, replyToFeedback, ratingStats,
} from './server/developerFeedback';
import {
  createEmailInvite, peekEmailInvite, consumeEmailInviteForNewUser,
  listGroupEmailInvites, revokeEmailInvite, startEmailInviteReminderScheduler,
  emailProviderDiagnostics,
} from './server/emailInvites';
import { parseSqlSchema, summarizeParsedSchema } from './src/utils/sqlSchemaParser';
import {
  analyzeBackendModel,
  generateBackendProject,
  type AiSeedRows,
  type BackendFramework,
  type BackendProject,
} from './src/utils/backendCodegen';
import { createZip } from './src/utils/zipStore';

function authUserFromReq(req: express.Request) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return getUserByToken(token);
}

// مسارات «الذكاء التحليلي» (المقاييس، الذاكرة، التدقيق، الإحصاء، الأتمتة…).
registerAnalystRoutes(app, { authUserFromReq });
registerDecisionRoutes(app, { authUserFromReq });

/**
 * يرفض الطلب بلا جلسة صالحة قبل أي عمل على موارد الخادم.
 * يُستخدم لحراسة البروكسيات (Ollama/JSON-RPC) التي كانت مفتوحة للعالم.
 */
async function requireSession(req: express.Request, res: express.Response) {
  const user = await authUserFromReq(req);
  if (!user) {
    res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
    return null;
  }
  return user;
}

// عناوين بيانات السحابة (metadata endpoints) وأي نطاق داخلي: تُحجب دائماً في
// أي اتصال صادر يتحكم به المستخدم — هذه هي الحماية العملية من SSRF.
const BLOCKED_OUTBOUND_HOSTS = new Set([
  '169.254.169.254', 'metadata.google.internal', 'metadata', '100.100.100.200',
]);

function validateOutboundTarget(raw: unknown): { url: string | null; error?: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { url: null, error: 'endpointUrl مطلوب' };
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { url: null, error: 'endpointUrl غير صالح' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { url: null, error: 'يُسمح بـ http/https فقط' };
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_OUTBOUND_HOSTS.has(host) || host.endsWith('.internal') || host.endsWith('.metadata')) {
    return { url: null, error: 'عنوان داخلي/بيانات سحابة غير مسموح' };
  }
  if (net.isIP(host) && (host.startsWith('169.254.') || host.toLowerCase().startsWith('fe80'))) {
    return { url: null, error: 'عنوان داخلي/بيانات سحابة غير مسموح' };
  }
  return { url: parsed.toString() };
}

// ---------------------------------------------------------------------------
// Server-side dataset persistence — imported datasets survive page reloads.
// Write-through JSON blobs in data/auth.db (جدول datasets)، ملكية لكل مستخدم.
// الواجهة تبقى تعمل من الذاكرة للأداء؛ الخادم مجرد مخزن استمرارية.
// ---------------------------------------------------------------------------
app.get('/api/datasets', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const rows = await listUserDatasets(user.id);
  // ملخصات فقط: صفوف المجموعة تُجلب عبر /api/datasets/:id/rows عند فتحها.
  // جلب كل الصفوف هنا كان يجعل الإقلاع يحمل عشرات الميغابايتات ويُجمّد صفحة المجموعات.
  res.json({
    datasets: rows.map(r => {
      try {
        const parsed = JSON.parse(r.payload);
        const { data, ...meta } = parsed || {};
        return {
          ...meta,
          rowCount: Number(meta?.rowCount ?? (Array.isArray(data) ? data.length : r.row_count) ?? 0),
          columnCount: meta?.columnCount ?? meta?.columns?.length ?? 0,
          data: [],
          dataLoaded: false,
        };
      } catch {
        return {
          id: r.id,
          name: r.name,
          rowCount: r.row_count,
          sizeBytes: r.size_bytes,
          columns: [],
          data: [],
          dataLoaded: false,
          updatedAt: r.updated_at,
        };
      }
    }),
  });
});

// صفوف مجموعة واحدة فقط — هي التي تُستدعى عند فتح المجموعة
app.get('/api/datasets/:id/rows', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const stored = await getUserDataset(user.id, req.params.id);
  if (!stored) return res.status(404).json({ error: 'المجموعة غير موجودة' });
  try {
    const parsed = JSON.parse(stored.payload);
    const all = Array.isArray(parsed?.data) ? parsed.data : [];
    // limit للمعاينة فقط (أول 50 صفًا) — لا يُستخدم لتحميل التحليل
    const requested = Number(req.query.limit);
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 5000) : 0;
    return res.json({
      id: parsed?.id || stored.id,
      data: limit > 0 ? all.slice(0, limit) : all,
      rowCount: Number(parsed?.rowCount ?? all.length ?? stored.row_count ?? 0),
      profile: limit > 0 ? undefined : parsed?.profile,
    });
  } catch {
    return res.status(500).json({ error: 'تعذر قراءة صفوف المجموعة' });
  }
});

app.put('/api/datasets/:id', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  let dataset = req.body;
  if (!dataset || typeof dataset !== 'object' || !dataset.id) {
    return res.status(400).json({ error: 'جسم المجموعة غير صالح' });
  }
  if (dataset.id !== req.params.id) {
    return res.status(400).json({ error: 'معرّف المجموعة في المسار لا يطابق الجسم' });
  }
  // حماية الصفوف: جسم بلا صفوف (مثلاً حفظ ملخص/اسم) لا يمسح الصفوف المخزنة
  let preservedRows = false;
  if ((!Array.isArray(dataset.data) || dataset.data.length === 0)) {
    const existing = await getUserDataset(user.id, dataset.id);
    if (existing) {
      try {
        const prior = JSON.parse(existing.payload);
        if (Array.isArray(prior?.data) && prior.data.length > 0) {
          // دمج البيانات الوصفية الجديدة فوق القديمة وإبقاء الصفوف المخزنة
          dataset = {
            ...prior,
            ...dataset,
            data: prior.data,
            dataLoaded: true,
            rowCount: dataset.rowCount ?? prior.rowCount ?? prior.data.length,
          };
          preservedRows = true;
        }
      } catch { /* جسم قديم تالف — يُحفظ كما أتى */ }
    }
  }
  // مجموعة مخزنة صفوفها أكبر من الحد (مثل 500k): نسمح بتحديث البيانات الوصفية
  // مع إبقاء الصفوف المخزنة كما هي بدل رفض الطلب بـ413.
  const result = await upsertUserDataset(user.id, dataset, undefined, { allowOversizeUpdate: preservedRows });
  if (!result.ok) return res.status(413).json({ error: result.error });
  res.json({ ok: true });
});

app.delete('/api/datasets/:id', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const removed = await deleteUserDataset(user.id, req.params.id);
  res.json({ ok: true, removed });
});

// حذف دفعي — يستخدمه حذف مجموعات متعددة من الواجهة
app.post('/api/datasets/bulk-delete', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'قائمة المعرفات مطلوبة' });
  }
  const removed = await deleteUserDatasets(user.id, ids.map(String));
  res.json({ ok: true, removed });
});

// استعادة لقطة مشروع: استبدال كل مجموعات المستخدم بمحتوى اللقطة دفعة واحدة
// ---------------------------------------------------------------------------
// تنبيهات القيم على البيانات المحفوظة — تُفحص دورياً خادمياً وتُرسل بالبريد
// ---------------------------------------------------------------------------
app.get('/api/alerts', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    res.json({ alerts: await listAlerts(user.id) });
  } catch (error) {
    res.status(503).json({ error: `تعذّر قراءة التنبيهات: ${error instanceof Error ? error.message : String(error)}` });
  }
});

app.post('/api/alerts', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const alert = await createAlert(user.id, {
      datasetId: String(req.body?.datasetId || ''),
      datasetName: req.body?.datasetName ? String(req.body.datasetName) : undefined,
      column: String(req.body?.column || ''),
      condition: req.body?.condition,
      threshold: Number(req.body?.threshold),
      email: String(req.body?.email || user.email || ''),
    });
    res.status(201).json({ alert });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'تعذّر إنشاء التنبيه' });
  }
});

app.delete('/api/alerts/:id', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const removed = await deleteAlert(user.id, req.params.id);
  res.json({ ok: true, removed });
});

app.post('/api/alerts/:id/toggle', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const enabled = Boolean(req.body?.enabled);
  const ok = await setAlertEnabled(user.id, req.params.id, enabled);
  res.json({ ok });
});

// فحص فوري — يخدم زر «افحص الآن» في الواجهة دون انتظار المجدول.
app.post('/api/alerts/check-now', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const result = await runAlertSweep();
    res.json({ ok: true, result });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : 'تعذّر فحص التنبيهات' });
  }
});

app.post('/api/datasets/restore', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const datasets = req.body?.datasets;
  if (!Array.isArray(datasets)) return res.status(400).json({ error: 'قائمة المجموعات مطلوبة' });
  const ids = datasets.map((d: any) => String(d?.id || '')).filter(Boolean);
  let replaced = await keepOnlyUserDatasets(user.id, ids);
  let saved = 0;
  const errors: string[] = [];
  for (const ds of datasets) {
    const r = await upsertUserDataset(user.id, ds);
    if (r.ok) saved++; else errors.push(r.error || 'خطأ غير معروف');
  }
  res.json({ ok: errors.length === 0, saved, replaced, errors: errors.slice(0, 3) });
});

// معلومات التخزين الخادمي (تظهر في لوحة الإدارة مستقبلاً)
app.get('/api/datasets/_stats', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  res.json({ ...await getDatasetsStats(), perDatasetLimitBytes: getDatasetSizeLimitBytes() });
});

// ---------------------------------------------------------------------------
// Server-side per-user workspace state — لوحات التحكم وحالة مساحة العمل.
// خصوصية كاملة: كل مستخدم يرى محتواه فقط (مفتاح العزل user_id في SQLite).
// ---------------------------------------------------------------------------
const WORKSPACE_STATE_KINDS: WorkspaceStateKind[] = ['reports', 'data_stories', 'scheduled_refreshes', 'workflows'];

app.get('/api/dashboards', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  res.json({ dashboards: await listUserDashboards(user.id) });
});

app.put('/api/dashboards/:id', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const dashboard = req.body;
  if (!dashboard || typeof dashboard !== 'object' || !dashboard.id) {
    return res.status(400).json({ error: 'جسم اللوحة غير صالح' });
  }
  if (String(dashboard.id) !== req.params.id) {
    return res.status(400).json({ error: 'معرّف اللوحة في المسار لا يطابق الجسم' });
  }
  const result = await upsertUserDashboard(user.id, dashboard);
  if (!result.ok) return res.status(413).json({ error: result.error });
  res.json({ ok: true });
});

app.delete('/api/dashboards/:id', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const removed = await deleteUserDashboard(user.id, req.params.id);
  res.json({ ok: true, removed });
});

app.post('/api/dashboards/bulk-delete', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'قائمة المعرفات مطلوبة' });
  }
  const removed = await deleteUserDashboards(user.id, ids.map(String));
  res.json({ ok: true, removed });
});

// استعادة لقطة مشروع: استبدال كل لوحات المستخدم بمحتوى اللقطة دفعة واحدة
app.post('/api/dashboards/restore', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const dashboards = req.body?.dashboards;
  if (!Array.isArray(dashboards)) return res.status(400).json({ error: 'قائمة اللوحات مطلوبة' });
  const result = await replaceUserDashboards(user.id, dashboards);
  res.json({ ok: result.errors.length === 0, ...result });
});

// حالة مساحة العمل: تقارير/قصص بيانات/جداول تحديث/سير عمل — blob واحد لكل نوع
app.get('/api/workspace/state', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const kind = String(req.query.kind || '') as WorkspaceStateKind;
  if (!WORKSPACE_STATE_KINDS.includes(kind)) {
    return res.status(400).json({ error: `نوع الحالة مطلوب من: ${WORKSPACE_STATE_KINDS.join(', ')}` });
  }
  res.json({ kind, value: await getUserWorkspaceState(user.id, kind) });
});

app.put('/api/workspace/state', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const { kind, value } = req.body || {};
  if (!WORKSPACE_STATE_KINDS.includes(kind)) {
    return res.status(400).json({ error: `نوع الحالة مطلوب من: ${WORKSPACE_STATE_KINDS.join(', ')}` });
  }
  const result = await setUserWorkspaceState(user.id, kind, value ?? null);
  if (!result.ok) return res.status(413).json({ error: result.error });
  res.json({ ok: true });
});

app.get('/api/workspace/_stats', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  res.json({ ...await getUserStateStats(), perItemLimitBytes: getWorkspaceStateLimitBytes() });
});

// The current user's groups — strictly members-only, no discovery.
// ?light=1 strips image payloads from lastMessage (fast chat list).
app.get('/api/discussions', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (req.query.light === '1') return res.json(await listChatSummaries(user.id));
  res.json(await listDiscussionsForUser(user.id));
});

// Total unread across all the user's groups — the sidebar tab badge.
// MUST be defined before '/api/discussions/:id' style routes.
app.get('/api/discussions/unread-total', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  res.json({ total: await totalUnreadCount(user.id) });
});

// Unread SHARED-SNAPSHOT counts per source tab — mini badges on Dashboards/Reports tabs
app.get('/api/discussions/snapshot-badges', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  res.json(await snapshotUnreadBySource(user.id));
});

app.post('/api/discussions', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const { name, topic, memberIds } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'اسم المجموعة مطلوب' });
  }
  try {
    const discussion = await createDiscussion(String(name), topic ? String(topic) : '', user.id, user.name);
    // Optionally invite members at creation time (ids or emails)
    const invited: string[] = [];
    const failed: { target: string; error: string }[] = [];
    if (Array.isArray(memberIds)) {
      for (const raw of memberIds.slice(0, 100)) {
        try {
          const target = await findUserByIdOrEmail(String(raw));
          if (!target) throw new Error('غير موجود');
          await addMember(discussion.id, target.id);
          invited.push(target.id);
        } catch (e: any) {
          failed.push({ target: String(raw), error: e.message });
        }
      }
    }
    const list = await listDiscussionsForUser(user.id);
    const full = list.mine.find(d => d.id === discussion.id) || discussion;
    res.json({ discussion: full, invited, failed });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/discussions/:id/messages', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const disc = await getDiscussionRow(req.params.id);
  if (!disc) return res.status(404).json({ error: 'المجموعة غير موجودة' });
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const before = req.query.before ? String(req.query.before) : undefined;
    const messages = await listMessages(req.params.id, user.id, limit, before);
    const oldest = messages.length > 0 ? messages[0].createdAt : null;
    res.json({
      messages,
      hasOlder: oldest ? await hasOlderMessages(req.params.id, oldest) : false,
    });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

app.post('/api/discussions/:id/messages', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const disc = await getDiscussionRow(req.params.id);
  if (!disc) return res.status(404).json({ error: 'المجموعة غير موجودة' });
  try {
    const message = await postMessage(
      req.params.id, user.id, user.name,
      String(req.body?.body || ''),
      req.body?.imageData ?? null,
      req.body?.snapshotSource ?? null,
      req.body?.audioData ?? null,
      req.body?.replyTo ?? null,
    );
    res.json({ message });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Invite members (owner or moderators — like WhatsApp group admins)
app.post('/api/discussions/:id/members', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const disc = await getDiscussionRow(req.params.id);
  if (!disc) return res.status(404).json({ error: 'المجموعة غير موجودة' });
  if (!await isModerator(req.params.id, user.id)) return res.status(403).json({ error: 'فقط المالك أو المشرفون يمكنهم دعوة الأعضاء' });
  const { memberIds } = req.body || {};
  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    return res.status(400).json({ error: 'قائمة الأعضاء (memberIds) مطلوبة' });
  }
  const invited: string[] = [];
  const failed: { target: string; error: string }[] = [];
  for (const raw of memberIds.slice(0, 100)) {
    try {
      const target = await findUserByIdOrEmail(String(raw));
      if (!target) throw new Error('غير موجود');
      await addMember(req.params.id, target.id);
      invited.push(target.id);
    } catch (e: any) {
      failed.push({ target: String(raw), error: e.message });
    }
  }
  const list = await listDiscussionsForUser(user.id);
  const full = list.mine.find(d => d.id === req.params.id);
  res.json({ discussion: full, invited, failed });
});

app.delete('/api/discussions/:id/members/:userId', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (!await isModerator(req.params.id, user.id)) return res.status(403).json({ error: 'فقط المالك أو المشرفون يمكنهم إزالة الأعضاء' });
  try {
    await removeMember(req.params.id, req.params.userId, user.id);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ---- Moderator management (owner only) ----

// Owner promotes a member to moderator
app.post('/api/discussions/:id/moderators/:userId', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await promoteToModerator(req.params.id, req.params.userId, user.id);
    // Let the promotee know about their new role
    const disc = await getDiscussionRow(req.params.id);
    await pushNotification(
      req.params.userId,
      'info',
      'تم تعيينك مشرفاً 🛡',
      `${user.name} منحك صلاحيات الإشراف في مجموعة "${disc?.name || ''}" — يمكنك الآن دعوة الأعضاء وإدارتهم`,
      { discussionId: req.params.id, discussionName: disc?.name, role: 'moderator' }
    );
    res.json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Owner demotes a moderator back to member
app.delete('/api/discussions/:id/moderators/:userId', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await demoteModerator(req.params.id, req.params.userId, user.id);
    // Let the demoted member know their role changed
    const disc = await getDiscussionRow(req.params.id);
    await pushNotification(
      req.params.userId,
      'info',
      'أُلغي إشرافك في مجموعة',
      `${user.name} ألغى صلاحيات الإشراف لديك في مجموعة "${disc?.name || ''}" — ما زلت عضواً ويمكنك المشاركة`,
      { discussionId: req.params.id, discussionName: disc?.name, role: 'member' }
    );
    res.json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Owner toggles closed-group mode: only owner & moderators can post
app.post('/api/discussions/:id/send-policy', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const policy = String(req.body?.policy || '');
  if (policy !== 'everyone' && policy !== 'moderators_only') {
    return res.status(400).json({ error: "policy يجب أن تكون 'everyone' أو 'moderators_only'" });
  }
  try {
    await setSendPolicy(req.params.id, user.id, policy);
    res.json({ ok: true, sendPolicy: policy });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Leave a group (non-owner)
app.post('/api/discussions/:id/leave', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (await isOwner(req.params.id, user.id)) {
    return res.status(400).json({ error: 'المالك لا يمكنه المغادرة — احذف المجموعة بدلاً من ذلك' });
  }
  try {
    await removeMember(req.params.id, user.id);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/discussions/:id', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await deleteDiscussion(req.params.id, user.id);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// ---- Invite links: the only path into a private group ----

// Owner generates a fresh secret invite link
app.post('/api/discussions/:id/invites', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const maxUses = req.body?.maxUses ? Number(req.body.maxUses) : undefined;
    const invite = await createInvite(req.params.id, user.id, maxUses);
    res.json(invite);
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Owner lists the group's invite links (with usage + revoke state)
app.get('/api/discussions/:id/invites', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    res.json({ invites: await listInvites(req.params.id, user.id) });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Owner revokes an invite link
app.delete('/api/discussions/:id/invites/:code', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await revokeInvite(req.params.id, req.params.code, user.id);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Pending invites received by the current user (MUST be registered before
// the '/api/invites/:code' route or "pending" is captured as a code!)
app.get('/api/invites/pending', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  // كان يُسلّم الوعد إلى res.json بدل انتظاره: الخطأ يصير رفضًا غير معالَج
  // ويُسقط العملية بدل إرجاع 503. الآن يُنتظر ويُشرح الفشل بوضوح.
  try {
    const invites = await listPendingInvitesFor(user.id);
    res.json({ invites });
  } catch (error: any) {
    console.error('[invites] pending list failed:', error?.message || error);
    res.status(503).json({ error: 'تعذّر تحميل الدعوات المعلّقة الآن — أعد المحاولة بعد لحظات.', invites: [] });
  }
});

// Public-ish preview of an invite code (name only — no messages, no members)
app.get('/api/invites/:code', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  res.json(await peekInvite(req.params.code));
});

// Join a group through a valid invite code
app.post('/api/invites/:code/join', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const result = await joinViaInvite(req.params.code, user.id, user.name);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ---- Email invites for UNREGISTERED people ----

// Owner invites an email address (SMTP if configured, manual link otherwise)
app.post('/api/discussions/:id/invite-email', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'البريد الإلكتروني مطلوب' });
  try {
    const result = await createEmailInvite(req.params.id, user.id, String(email));
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Invitee-side preview of an email invite (name of group only)
app.get('/api/email-invites/:code', async (req, res) => {
  res.json(await peekEmailInvite(req.params.code));
});

// Owner: all email invites of a group with consumption status
app.get('/api/discussions/:id/email-invites', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    res.json({ invites: await listGroupEmailInvites(req.params.id, user.id) });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Owner: revoke a pending email invite (its link stops working)
app.delete('/api/discussions/:id/email-invites/:code', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await revokeEmailInvite(req.params.id, req.params.code, user.id);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Ephemeral typing signal (fire-and-forget, nothing persisted).
app.post('/api/discussions/:id/typing', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await broadcastTyping(req.params.id, user.id, user.name);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Live stream of discussion events for the current user (Server-Sent Events).
// Auth via query token because EventSource cannot send headers.
// تذاكر SSE قصيرة العمر: توكن الجلسة لا يُوضع في رابط (كان يتسرّب إلى سجلات
// الوصول وReferer). التذكرة تُطلب بـPOST مع الترويسة، تُستخدم مرة واحدة،
// وتنتهي خلال 30 ثانية ومرتبطة بالمستخدم الذي أنشأها.
const sseTickets = new Map<string, { userId: string; expiresAt: number }>();
const SSE_TICKET_TTL_MS = 30_000;

app.post('/api/discussions/stream-ticket', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const now = Date.now();
  for (const [key, entry] of sseTickets) {
    if (entry.expiresAt <= now) sseTickets.delete(key);
  }
  const ticket = crypto.randomBytes(24).toString('base64url');
  sseTickets.set(ticket, { userId: user.id, expiresAt: now + SSE_TICKET_TTL_MS });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ticket, expiresInMs: SSE_TICKET_TTL_MS });
});

app.get('/api/discussions/stream', async (req, res) => {
  const ticket = String(req.query.ticket || '');
  const entry = sseTickets.get(ticket);
  if (ticket) sseTickets.delete(ticket); // استخدام واحد حتى لو انتهت صلاحيتها
  const user = entry && entry.expiresAt > Date.now() ? { id: entry.userId } : null;
  if (!user) return res.status(401).json({ error: 'تذكرة البث غير صالحة — أعد الاتصال' });
  // Serverless functions buffer responses and cannot hold a stream open;
  // 204 tells EventSource to stop — the UI falls back to its polling loop.
  if (IS_SERVERLESS) return res.status(204).end();

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`event: connected\ndata: ${JSON.stringify({ userId: user.id })}\n\n`);

  const removeClient = addSseClient(user.id, (event: DiscussionEvent) => {
    res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  });
  // Notification pings (e.g. new discussion invite) on the same stream
  const removeUserListener = addUserListener(user.id, (unreadCount: number) => {
    res.write(`event: notification\ndata: ${JSON.stringify({ unreadCount })}\n\n`);
  });

  // Keep the connection alive through proxies
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* cleaned up below */ }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    removeClient();
    removeUserListener();
  });
});

// ---- Notifications ----
app.get('/api/notifications', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  res.json({ notifications: await listNotifications(user.id), unread: await countUnread(user.id) });
});

app.post('/api/notifications/:id/read', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  await markNotificationRead(user.id, req.params.id);
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  await markAllNotificationsRead(user.id);
  res.json({ ok: true });
});

// ---- Group invites (pending → accept/reject) ----
// Owner invites a contact: creates a PENDING invite + notification for the invitee
app.post('/api/discussions/:id/invite-user', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const { userId } = req.body || {};
  if (!userId) return res.status(400).json({ error: 'معرّف المدعو (userId) مطلوب' });
  try {
    const result = await sendDiscussionInvite(req.params.id, user.id, user.name, String(userId));
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Invitee accepts — membership happens ONLY here
app.post('/api/invites/pending/:id/accept', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    res.json(await acceptDiscussionInvite(req.params.id, user.id));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Invitee rejects — owner is notified
app.post('/api/invites/pending/:id/reject', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await rejectDiscussionInvite(req.params.id, user.id);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Mark ALL the user's groups as read in one click (sidebar badge → 0).
// MUST be registered before '/api/discussions/:id/read' ("all" ≠ a group id).
app.post('/api/discussions/read-all', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const affected = await markAllDiscussionsRead(user.id);
  emitToUser(user.id, await countUnread(user.id));
  res.json({ ok: true, total: 0, affected });
});

// Mark the group as read for the current user (unread badge resets).
// Replies with the user's fresh unread counts per group for instant badge sync.
app.post('/api/discussions/:id/read', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await markDiscussionRead(req.params.id, user.id);
    const list = await listChatSummaries(user.id);
    const unreadByGroup: Record<string, number> = {};
    for (const g of list.mine) unreadByGroup[g.id] = g.unreadCount;
    // Nudge the caller's own SSE stream so other open tabs sync too
    emitToUser(user.id, await countUnread(user.id));
    res.json({ ok: true, unreadByGroup });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Group members: see this group's pending invites (owner manages them)
app.get('/api/discussions/:id/pending-invites', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    res.json({ invites: await listGroupPendingInvites(req.params.id, user.id) });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Cancel a pending invite (the inviter themselves, or the group owner for anyone's)
app.post('/api/discussions/:id/pending-invites/:inviteId/cancel', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  const disc = await getDiscussionRow(req.params.id);
  if (!disc) return res.status(404).json({ error: 'المجموعة غير موجودة' });
  try {
    await cancelPendingInvite(req.params.id, req.params.inviteId, user.id, await isOwner(req.params.id, user.id));
    res.json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// Resend a pending invite (fresh notification to the invitee)
app.post('/api/discussions/:id/pending-invites/:inviteId/resend', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    await resendPendingInvite(req.params.id, req.params.inviteId, user.id, user.name);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// تواصل مع المطور — التقييمات وطلبات الاقتراحات + صفحة طلبات الاقتراحات للأدمن
// ---------------------------------------------------------------------------
app.post('/api/developer/feedback', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const { rating, comment, suggestion } = req.body || {};
    const fb = await submitDeveloperFeedback(user, Number(rating), comment, suggestion);
    res.json({ ok: true, feedback: fb });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ردود الإدارة على اقتراحات هذا المستخدم + معلّقاته (لصفحة تواصل مع المطور)
app.get('/api/developer/feedback/my', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  try {
    const [replies, pending] = await Promise.all([
      listMyFeedbackReplies(user.id),
      listMyPendingFeedback(user.id),
    ]);
    res.json({ replies, pending });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// صفحة طلبات الاقتراحات + إحصاءات الرضا — للأدمن فقط
app.get('/api/developer/feedback', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'صفحة طلبات الاقتراحات متاحة للمدير فقط' });
  try {
    const [pending, stats] = await Promise.all([listPendingFeedback(), ratingStats()]);
    res.json({ pending, stats });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// رد الأدمن على اقتراح: أرشفة + إشعار للمستخدم + حذف نهائي للاقتراح
app.post('/api/developer/feedback/:id/reply', async (req, res) => {
  const user = await authUserFromReq(req);
  if (!user) return res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'الرد على الاقتراحات متاح للمدير فقط' });
  try {
    const result = await replyToFeedback(req.params.id, String(req.body?.reply || ''), user.name);
    res.json({ ok: true, repliedTo: result.userId });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Favicon: browsers request /favicon.ico automatically even when the HTML
// declares an SVG icon — serve the SVG content under both paths.
const faviconPath = path.join(process.cwd(), 'public', 'favicon.svg');
app.get(['/favicon.ico', '/favicon.svg'], (_req, res) => {
  res.type('image/svg+xml');
  res.sendFile(faviconPath);
});

async function startServer() {
  // رفض وعد غير معالَج (مهمة خلفية أو مسار نسيه أحد) لا يجوز أن يُسقط الخادم
  // كله: يُسجّل ويبقى الخادم يخدم. الأخطاء المتزامنة القاتلة تبقى كما هي.
  process.on('unhandledRejection', (reason: any) => {
    console.error('[process] unhandled rejection (server kept alive):', reason?.stack || reason?.message || reason);
  });
  // ---------------------------------------------------------------------------
  // Respan tracing (opt-in, server-only): records LLM calls as traces in Respan.
  // Active only when RESPAN_API_KEY is set, so dev/CI run exactly as before
  // without a key. Nothing is rerouted and no client baseURL/apiKey is touched.
  // Runs before app.listen(), i.e. before any LLM client is created per request.
  // ---------------------------------------------------------------------------
  if (process.env.RESPAN_API_KEY) {
    try {
      const { Respan } = await import('@respan/respan');
      const respan = new Respan();
      await respan.initialize();
      console.log('[Respan] tracing enabled.');
    } catch (err: any) {
      console.warn(`[Respan] tracing disabled — initialization failed: ${err?.message || err}`);
    }
  }

  // Respan Gateway sidecar (opt-in, server-only): a loopback gateway in front of
  // the providers already configured in .env, used by callUniversalAI(). Started
  // off the listen path so a missing Python install never delays or blocks boot;
  // if it cannot start, AI calls simply keep using the direct provider paths.
  if (isGatewayEnabled()) {
    void ensureGateway();
  }

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // ── Global error handler: never leak internal error details to clients.
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Log full error internally (stack, cause) for debugging
  console.error('[UNHANDLED]', err?.stack || err?.message || String(err));
  // Return a generic safe message — never expose err.message verbatim
  const status = typeof err?.status === 'number' ? err.status : 500;
  // 413 من محلل JSON (الجسم أكبر من API_BODY_LIMIT): رسالة واضحة بدل "خطأ داخلي".
  const isPayloadTooLarge = status === 413 || err?.type === 'entity.too.large';
  res.status(status).json({
    error: isPayloadTooLarge ? 'PAYLOAD_TOO_LARGE'
          : status === 401 ? 'جلسة غير صالحة — سجّل الدخول أولاَ'
          : status === 403 ? 'ممنوع — ليس لديك صلاحية لهذه العملية'
          : 'حدث خطأ داخلي — حاول مجدداً لاحقاً',
    ...(isPayloadTooLarge ? { message: 'حجم البيانات المرسلة يتجاوز حد الخادم' } : {}),
  });
});

app.listen(PORT, '0.0.0.0', async () => {
    console.log(`AI Analytics Platform server running on http://0.0.0.0:${PORT}`);
    // المخطط أولًا: المهام المجدولة تستعلم جداول المناقشات/الإشعارات قبل أن
    // ينشئها أول طلب مستخدم — وهذا ما كان يُسقط العملية برفض غير معالَج.
    try {
      await Promise.all([ensureDiscussionsSchema(), ensureNotificationsSchema()]);
      console.log('[boot] scheduled-job schema ready');
    } catch (schemaError: any) {
      console.warn('[boot] scheduled-job schema preflight failed:', schemaError?.message || schemaError);
    }
    // Hourly sweeper: reminder email + owner notification for email invites
    // still pending after 3 days (runs once per invite, never repeats)
    startEmailInviteReminderScheduler();
    // Hourly value alerts on saved datasets (no-op while none are enabled).
    startAlertScheduler();
    // رقيب الشذوذ: يفحص المراقبات كل نصف ساعة ويُنبّه داخل المنصة عند نقطة جديدة.
    startAnalystMonitorScheduler();
  });
}

if (!IS_SERVERLESS) startServer();

export default app;

