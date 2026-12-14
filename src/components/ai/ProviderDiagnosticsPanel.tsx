/**
 * لوحة تشخيص المزوّدين — تُظهر هل المزوّد يعمل فعلًا، لا هل مفتاحه مضبوط فقط.
 *
 * «مضبوط» ≠ «يعمل»: المفتاح قد يكون صالحًا لكن الحساب بلا رصيد، أو الشبكة
 * محجوبة، أو النموذج غير موجود. كل فحص نداء واحد لمسار قائمة النماذج:
 * لا prompt، ولا استهلاك رصيد، ولا إعادة محاولة.
 */
import React, { useEffect, useState } from 'react';
import { Activity, CheckCircle2, AlertTriangle, RefreshCw, Loader2 } from 'lucide-react';
import { aiAuthHeaders } from '../../utils/aiAccessGuard';
import { captureAnalyticsEvent } from '../../services/analyticsService';

interface DiagnosticResult {
  provider: string;
  ok: boolean;
  status: number;
  requestId: string | null;
  latencyMs: number;
  modelCount?: number;
  detail: string;
  keySource: 'server' | 'user' | 'none';
  checkedAt: string;
}

interface Props {
  isAr: boolean;
}

const PROVIDERS = [
  'gemini',
  'openrouter',
  'deepseek',
  'qwen',
  'custom_openai',
  'freellmapi',
  'routerplus',
  'ollama',
] as const;

export const ProviderDiagnosticsPanel: React.FC<Props> = ({ isAr }) => {
  const [results, setResults] = useState<Record<string, DiagnosticResult>>({});
  const [configured, setConfigured] = useState<Record<string, boolean>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/ai/provider-diagnostics', { headers: aiAuthHeaders(), cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const map: Record<string, boolean> = {};
        for (const entry of data?.providers || []) map[entry.provider] = Boolean(entry.configured);
        setConfigured(map);
      })
      .catch(() => {
        if (!cancelled) setError(isAr ? 'تعذر قراءة حالة المزوّدين.' : 'Could not read provider status.');
      });
    return () => {
      cancelled = true;
    };
  }, [isAr]);

  const checkOne = async (provider: string): Promise<DiagnosticResult | null> => {
    setRunning(provider);
    try {
      const res = await fetch('/api/ai/provider-diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiAuthHeaders() },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || `HTTP ${res.status}`);
        return null;
      }
      setResults((prev) => ({ ...prev, [provider]: data.result }));
      return data.result;
    } catch (err: any) {
      setError(err?.message || 'Network error');
      return null;
    } finally {
      setRunning(null);
    }
  };

  const checkAll = async () => {
    setRunningAll(true);
    setError('');
    try {
      for (const provider of PROVIDERS) {
        // تسلسلي: فحص متوازٍ لثمانية مزوّدين قد يوقظ حدود المعدل عند المزوّد.
        await checkOne(provider);
      }
      captureAnalyticsEvent('provider_diagnostics_run', {
        ok_count: Object.values(results).filter((r) => r.ok).length,
      });
    } finally {
      setRunningAll(false);
    }
  };

  const okCount = Object.values(results).filter((r) => r.ok).length;
  const checkedCount = Object.keys(results).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-4">
        <div>
          <h3 className="text-sm font-bold text-[var(--cds-text-01)] flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#33b1ff]" />
            {isAr ? 'تشخيص المزوّدين' : 'Provider Diagnostics'}
          </h3>
          <p className="text-[11px] text-[var(--cds-text-02)] mt-1 max-w-2xl leading-relaxed">
            {isAr
              ? '«مضبوط» لا يعني «يعمل». كل فحص ينادي قائمة النماذج فقط: لا يرسل مطالبة، ولا يستهلك رصيدًا، ولا يعيد المحاولة. النتيجة تحمل معرّف الطلب وزمن الاستجابة.'
              : 'Configured does not mean working. Each check calls the model list only: no prompt, no credit spent, no retry. Every result carries the request id and latency.'}
          </p>
        </div>
        <button
          onClick={checkAll}
          disabled={runningAll}
          className="carbon-btn-primary text-xs font-semibold flex items-center gap-2 shrink-0"
        >
          {runningAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          <span>{runningAll ? (isAr ? 'جارٍ الفحص…' : 'Checking…') : isAr ? 'افحص كل المزوّدين' : 'Check all providers'}</span>
        </button>
      </div>

      {checkedCount > 0 && (
        <p className="text-[11px] font-mono text-[var(--cds-text-02)]">
          {isAr ? `${okCount} من ${checkedCount} يعمل الآن.` : `${okCount} of ${checkedCount} working now.`}
        </p>
      )}
      {error && (
        <p className="text-[11px] font-mono text-[#ff8389] border border-[#da1e28]/40 bg-[#da1e28]/10 px-3 py-2">{error}</p>
      )}

      <div className="border border-[var(--cds-border-subtle)] overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[var(--cds-layer-02)] text-[var(--cds-text-03)] font-mono uppercase text-[10px]">
            <tr>
              <th className="text-start px-3 py-2">{isAr ? 'المزوّد' : 'Provider'}</th>
              <th className="text-start px-3 py-2">{isAr ? 'الحالة' : 'Status'}</th>
              <th className="text-start px-3 py-2">{isAr ? 'المفتاح' : 'Key'}</th>
              <th className="text-start px-3 py-2">{isAr ? 'التفاصيل' : 'Detail'}</th>
              <th className="text-start px-3 py-2">{isAr ? 'الطلب' : 'Request'}</th>
              <th className="text-end px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--cds-border-subtle)]">
            {PROVIDERS.map((provider) => {
              const result = results[provider];
              return (
                <tr key={provider} className="bg-[var(--cds-layer-01)]">
                  <td className="px-3 py-2 font-mono font-semibold text-[var(--cds-text-01)]">{provider}</td>
                  <td className="px-3 py-2">
                    {!result ? (
                      <span className="text-[var(--cds-text-03)] font-mono">
                        {configured[provider] === false
                          ? isAr ? 'غير مضبوط' : 'Not configured'
                          : isAr ? 'لم يُفحص' : 'Not checked'}
                      </span>
                    ) : result.ok ? (
                      <span className="inline-flex items-center gap-1 text-[#42be65] font-mono font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {isAr ? 'يعمل' : 'Working'}
                        <span className="text-[var(--cds-text-03)] font-normal">{result.latencyMs}ms</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#ff8389] font-mono font-bold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {isAr ? 'فشل' : 'Failed'}
                        {result.status ? <span className="text-[var(--cds-text-03)] font-normal">HTTP {result.status}</span> : null}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[var(--cds-text-03)]">
                    {result ? (result.keySource === 'server' ? (isAr ? 'الخادم' : 'server') : result.keySource === 'user' ? 'BYOK' : '—') : '—'}
                  </td>
                  <td className="px-3 py-2 text-[var(--cds-text-02)] max-w-[420px]">
                    <span className="line-clamp-2" title={result?.detail || ''}>
                      {result?.detail || '—'}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-[10px] text-[var(--cds-text-03)] break-all">
                    {result?.requestId || '—'}
                  </td>
                  <td className="px-3 py-2 text-end">
                    <button
                      onClick={() => checkOne(provider)}
                      disabled={running !== null || runningAll}
                      className="text-[11px] font-mono px-2 py-1 border border-[var(--cds-border-subtle)] hover:bg-[var(--cds-layer-03)] text-[var(--cds-text-02)] disabled:opacity-40"
                    >
                      {running === provider ? '…' : isAr ? 'افحص' : 'Check'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
