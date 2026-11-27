/**
 * مختبر القرار: الطبقة التي تحوّل «حلّ» إلى «قرار يمكن الدفاع عنه».
 *
 * ستة أسئلة لا يجيب عنها الحلّ وحده:
 *  - أي افتراض، إن تحرّك، يحرّك النتيجة أكثر؟ (Tornado)
 *  - ماذا أخسر من هدف مقابل ماذا أكسب في آخر؟ (باريتو)
 *  - هل معاملاتي مقيسة أم متوسطة وصفية؟ (المعايرة)
 *  - ماذا أُنتج هذا الشهر وأخزّن للقادم؟ (فترات)
 *  - هل نفّذنا ما خطّطنا، وبكم أخطأنا؟ (الحلقة المغلقة)
 *  - ما أثر ذلك كله موثّقًا؟ (الشهادة والتقرير)
 *
 * كل تبويب يستدعي مسارًا في الخادم يحلّ فعليًّا؛ لا رسم من أرقام ثابتة.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Download, Gauge, Layers, Play, Scale } from 'lucide-react';
import { getStoredToken } from '../auth/LoginPage';

// ---------------------------------------------------------------------------
// الاتصال
// ---------------------------------------------------------------------------
async function api<T>(path: string, body?: unknown): Promise<T> {
  const token = getStoredToken();
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    credentials: 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || `فشل الطلب (${response.status})`);
  return data as T;
}

// ---------------------------------------------------------------------------
// الأنواع المطابقة لاستجابات الخادم
// ---------------------------------------------------------------------------
interface ModelLike {
  name: string;
  direction: 'max' | 'min';
  objectiveLabel: string;
  variables: Array<{ key: string; label: string; unit?: string }>;
  requirements: Array<{ id: string; label: string }>;
  objectiveTerms: Array<{ variable: string; coefficient: number }>;
  notes?: string[];
}
interface TornadoBar {
  key: string; label: string; kind: 'coefficient' | 'requirement';
  lowObjective: number | null; highObjective: number | null; baseObjective: number | null;
  swing: number; swingPct: number | null; lowPct: number; highPct: number; worse: 'low' | 'high' | null;
}
interface RangesMeta {
  coefficients?: { shown: number; limit: number; total: number };
  requirements?: { shown: number; limit: number; total: number };
  bars?: { shown: number; limit: number };
}
interface TornadoReport { bars: TornadoBar[]; baseObjective: number | null; direction: 'max' | 'min'; totalSwing: number; objectiveUnit: string; notes: string[]; rangesMeta?: RangesMeta }
interface ParetoPoint { primary: number; secondary: number; onFrontier: boolean }
interface ParetoReport {
  primaryLabel: string; secondaryLabel: string;
  points: ParetoPoint[]; frontier: ParetoPoint[]; knee: ParetoPoint | null;
  tradeoffPerUnit: number | null; dominated: number; notes: string[];
}
interface CoefficientEstimate {
  key: string; label: string; n: number; mean: number; sd: number; cv: number; ci95: number;
  low: number; high: number; driftPct: number | null; reliability: 'measured' | 'thin' | 'constant';
}
interface CalibrationReport {
  rowCount: number; coefficients: CoefficientEstimate[];
  groupsTotal?: number; groupsShown?: number; groupLimit?: number;
  elasticity: { driverColumn: string; elasticity: number; ci95: number; r2: number; n: number; driverRange: { min: number; max: number }; notes: string[] } | null;
  verdict: 'measured' | 'partial' | 'assumed'; notes: string[]; ms: number;
}
interface PeriodRow { period: string; demand: number; capacity: number | null; unitCost: number; holdingCost: number }
interface MultiPeriodPlan { periods: PeriodRow[]; assumptions: string[]; warnings: string[]; totalDemand: number }
interface MultiPeriodResponse {
  plan: MultiPeriodPlan;
  model?: ModelLike;
  summary?: { status: string; objective: number | null; decision: Array<{ key: string; label: string; value: number }> };
  narrative?: { headline: string; paragraphs: string[]; nextSteps: string[] };
}
interface OutcomeLine { key: string; label: string; planned: number; actual: number; delta: number; pct: number | null }
interface OutcomeReport {
  lines: OutcomeLine[]; matched: number; missingActual: string[]; totalPlanned: number; totalActual: number;
  totalDeltaPct: number | null; mape: number | null; biasPct: number | null;
  verdict: 'on_plan' | 'drift' | 'off_plan' | 'insufficient'; tolerance: { onPlan: number; offPlan: number }; notes: string[];
}
interface OutcomeAdjustment { key: string; label: string; ratio: number; direction: string }
interface AppliedCorrection { key: string; label: string; before: number; after: number; ratio: number; direction: string }
interface OutcomeApplication {
  model: ModelLike;
  changes: AppliedCorrection[];
  skipped: Array<{ key: string; reason: string }>;
  source: {
    method: 'actual-vs-planned'; verdict: OutcomeReport['verdict']; mape: number | null; biasPct: number | null;
    tolerance: { onPlan: number; offPlan: number }; matched: number; appliedAt: string; statement: string;
  };
  notes: string[];
}
interface Gate { id: string; label: string; pass: boolean; detail: string }
interface Certificate {
  id: string; issuedAt: string; payloadHash: string; previousHash: string | null; chainHash: string;
  payload: { modelName: string; gates: Gate[]; assumptions: string[]; warnings: string[]; solver: { status: string; objective: number | null; version: string | null; gap: number | null; ms: number } };
}
interface Verification { valid: boolean; payloadIntact: boolean; chainIntact: boolean | null; passedGates: number; totalGates: number; reasons: string[] }
interface ReportSection { id: string; title: string; body: string }
interface Report { markdown: string; sections: ReportSection[]; citations: number; missing: string[] }
interface AggregationPreview {
  aggregation: { groupColumn: string; groups: number; sourceRows: number; groupedRows?: number; rowsWithoutGroup?: number; methods: Array<{ column: string; method: string; reason: string }>; notes: string[] };
  sample: Array<Record<string, unknown>>;
  columns: string[];
  rowCount: number;
}

/** أثر التصحيح على الحلّ — تعيده الصفحة بعد أن تحلّ النموذج المصحّح فورًا. */
export interface CorrectionImpact {
  beforeObjective: number | null;
  afterObjective: number | null;
  /** بعد − قبل؛ null حين غاب أحد الطرفين. */
  delta: number | null;
  status: string | null;
  error: string | null;
}

export interface DecisionLabProps {
  model: ModelLike;
  datasetId: string;
  template: string;
  roles: Record<string, string>;
  integer: boolean;
  info: { labels: string[]; numeric: string[]; name: string } | null;
  decision: Array<{ key: string; label: string; value: number }>;
  ar: boolean;
  /** يعيد النموذج المصحّح إلى الصفحة، فتحلّه فورًا وتعيد الهدف قبل/بعد. */
  onModelCorrected: (corrected: ModelLike) => Promise<CorrectionImpact>;
}

// ---------------------------------------------------------------------------
// عناصر مشتركة
// ---------------------------------------------------------------------------
const nf = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });

const Badge: React.FC<{ tone: 'ok' | 'warn' | 'bad' | 'info'; children: React.ReactNode }> = ({ tone, children }) => {
  const map = {
    ok: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30',
    warn: 'bg-amber-500/10 text-amber-600 border-amber-500/30',
    bad: 'bg-red-500/10 text-red-600 border-red-500/30',
    info: 'bg-sky-500/10 text-sky-600 border-sky-500/30',
  } as const;
  return <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${map[tone]}`}>{children}</span>;
};

const Btn: React.FC<{ onClick: () => void; children: React.ReactNode; busy?: boolean; tone?: 'primary' | 'ghost'; disabled?: boolean }> = ({
  onClick, children, busy, tone = 'primary', disabled,
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={busy || disabled}
    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed ${
      tone === 'primary'
        ? 'bg-[var(--cds-interactive-01)] text-white hover:opacity-90'
        : 'border border-[var(--cds-border-subtle)] text-[var(--cds-text-02)] hover:bg-[var(--cds-layer-02)]'
    }`}
  >
    {busy ? '…' : children}
  </button>
);

const selectClass =
  'w-full rounded-lg border border-[var(--cds-border-subtle)] bg-[var(--cds-input-bg)] px-3 py-2 text-xs text-[var(--cds-text-01)] outline-none focus:border-[var(--cds-interactive-01)]';

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block space-y-1">
    <span className="text-[11px] font-medium text-[var(--cds-text-02)]">{label}</span>
    {children}
  </label>
);

const ErrorLine: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <p className="flex items-start gap-1 text-[11px] text-[var(--cds-danger)]">
      <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {message}
    </p>
  ) : null;

const IMPACT_STATUS: Record<string, { ar: string; en: string; tone: 'ok' | 'warn' | 'bad' | 'info' }> = {
  optimal: { ar: 'أمثل مُثبَت', en: 'Optimal', tone: 'ok' },
  feasible: { ar: 'حلّ ممكن (بفجوة)', en: 'Feasible (gap)', tone: 'warn' },
  infeasible: { ar: 'لا يوجد حلّ', en: 'Infeasible', tone: 'bad' },
  unbounded: { ar: 'هدف غير محدود', en: 'Unbounded', tone: 'bad' },
  time_limit: { ar: 'توقّف عند المهلة', en: 'Time limit', tone: 'warn' },
  error: { ar: 'فشل الحلّ', en: 'Solver error', tone: 'bad' },
};

const TABS = [
  { id: 'tornado', ar: 'الحساسية', en: 'Sensitivity' },
  { id: 'pareto', ar: 'المقايضات', en: 'Trade-offs' },
  { id: 'calibration', ar: 'المعايرة', en: 'Calibration' },
  { id: 'periods', ar: 'متعدد الفترات', en: 'Multi-period' },
  { id: 'outcome', ar: 'الحلقة المغلقة', en: 'Closed loop' },
  { id: 'certificate', ar: 'الشهادة والتقرير', en: 'Certificate' },
] as const;

type TabId = (typeof TABS)[number]['id'];

// ---------------------------------------------------------------------------
// المكوّن
// ---------------------------------------------------------------------------
export const DecisionLab: React.FC<DecisionLabProps> = ({ model, datasetId, template, roles, integer, info, decision, ar, onModelCorrected }) => {
  const [tab, setTab] = useState<TabId>('tornado');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [tornado, setTornado] = useState<TornadoReport | null>(null);
  const [pareto, setPareto] = useState<ParetoReport | null>(null);
  const [calibration, setCalibration] = useState<CalibrationReport | null>(null);
  const [periods, setPeriods] = useState<MultiPeriodResponse | null>(null);
  const [outcome, setOutcome] = useState<OutcomeReport | null>(null);
  const [adjustments, setAdjustments] = useState<OutcomeAdjustment[]>([]);
  const [applied, setApplied] = useState<OutcomeApplication | null>(null);
  const [impact, setImpact] = useState<CorrectionImpact | null>(null);
  const [certificate, setCertificate] = useState<Certificate | null>(null);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [aggregation, setAggregation] = useState<AggregationPreview | null>(null);

  // خيارات التبويبات
  const [secondaryKey, setSecondaryKey] = useState<string>('__total__');
  const [secondaryDirection, setSecondaryDirection] = useState<'max' | 'min'>('max');
  const [steps, setSteps] = useState(7);
  const [labelColumn, setLabelColumn] = useState(roles.labelColumn || info?.labels[0] || '');
  const [objectiveColumn, setObjectiveColumn] = useState(roles.objectiveColumn || info?.numeric[0] || '');
  /** عمود المحرّك: بدونه لا تُقاس المرونة، فلا تُعرض «مرونة» غائبة كأنها صفر. */
  const [driverColumn, setDriverColumn] = useState('');
  const [periodColumn, setPeriodColumn] = useState(info?.labels[0] || '');
  const [demandColumn, setDemandColumn] = useState(info?.numeric[0] || '');
  const [costColumn, setCostColumn] = useState('');
  const [capacityColumn, setCapacityColumn] = useState('');
  const [holdingRate, setHoldingRate] = useState(2);
  const [planPeriods, setPlanPeriods] = useState<MultiPeriodPlan | null>(null);
  const [actuals, setActuals] = useState<Record<string, string>>({});
  const [groupColumn, setGroupColumn] = useState('');
  const [weightColumn, setWeightColumn] = useState('');

  useEffect(() => {
    setTornado(null);
    setPareto(null);
    setCalibration(null);
    setPeriods(null);
    setPlanPeriods(null);
    setOutcome(null);
    setCertificate(null);
    setVerification(null);
    setReport(null);
  }, [model]);

  // الفعلي مدخل المستخدم، لا مرآة للخطة: إعادة الحلّ بعد التصحيح تغيّر أرقام
  // الخطة، ولا يجوز أن تُستبدَل بها القيم الفعلية التي سجّلها — تُملأ فقط
  // البنود التي لا قيمة لها بعد.
  useEffect(() => {
    setActuals((current) => {
      const next = { ...current };
      for (const line of decision) {
        if (next[line.key] === undefined || next[line.key] === '') next[line.key] = String(line.value);
      }
      return next;
    });
  }, [decision]);

  useEffect(() => {
    setLabelColumn(roles.labelColumn || info?.labels[0] || '');
    setObjectiveColumn(roles.objectiveColumn || info?.numeric[0] || '');
    setPeriodColumn((current) => current || info?.labels[0] || '');
    setDemandColumn((current) => current || info?.numeric[0] || '');
    setGroupColumn((current) => current || info?.labels.find((label) => !roles.labelColumn || label !== roles.labelColumn) || info?.labels[0] || '');
  }, [info, roles.labelColumn, roles.objectiveColumn]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const secondaryTerms = useMemo(() => {
    if (secondaryKey === '__total__') return model.variables.map((variable) => ({ variable: variable.key, coefficient: 1 }));
    return [{ variable: secondaryKey, coefficient: 1 }];
  }, [model, secondaryKey]);

  const secondaryLabel = secondaryKey === '__total__'
    ? (ar ? 'إجمالي الكمية' : 'Total quantity')
    : model.variables.find((variable) => variable.key === secondaryKey)?.label || secondaryKey;

  const requestTornado = () => run('tornado', async () => {
    const response = await api<{ tornado: TornadoReport; rangesMeta?: RangesMeta }>('/api/decisions/tornado', { model, limit: 10 });
    setTornado({ ...response.tornado, rangesMeta: response.rangesMeta });
  });

  const requestPareto = () => run('pareto', async () => {
    const response = await api<{ pareto: ParetoReport }>('/api/decisions/pareto', {
      model,
      secondaryTerms,
      secondaryLabel,
      secondaryDirection,
      steps,
    });
    setPareto(response.pareto);
  });

  const requestCalibration = () => run('calibration', async () => {
    const response = await api<{ calibration: CalibrationReport }>('/api/decisions/calibration', {
      datasetId,
      labelColumn,
      objectiveColumn,
      periodColumn: roles.dateColumn || undefined,
      driverColumn: driverColumn || undefined,
    });
    setCalibration(response.calibration);
  });

  const requestPeriods = (solve: boolean) => run('periods', async () => {
    const response = await api<MultiPeriodResponse>('/api/decisions/multi-period', {
      datasetId,
      periodColumn,
      demandColumn,
      costColumn: costColumn || undefined,
      capacityColumn: capacityColumn || undefined,
      holdingRate: holdingRate / 100,
      integer,
      previewOnly: !solve,
      options: { timeLimitSec: 20 },
    });
    if (solve) setPeriods(response);
    else setPlanPeriods(response.plan);
  });

  /** بنود المقارنة كما تُرسل للخادم: المخطّط من الحلّ، والفعلي من الإدخال (الفارغ مستبعد). */
  const outcomeLines = () => ({
    planned: decision.map((line) => ({ key: line.key, label: line.label, value: line.value })),
    actual: decision
      .map((line) => ({ key: line.key, label: line.label, value: Number(actuals[line.key]) }))
      .filter((line) => Number.isFinite(line.value)),
  });

  const submitOutcome = () => run('outcome', async () => {
    const response = await api<{ outcome: OutcomeReport; adjustments: OutcomeAdjustment[] }>('/api/decisions/outcomes', {
      modelName: model.name,
      ...outcomeLines(),
    });
    setOutcome(response.outcome);
    setAdjustments(response.adjustments || []);
    setApplied(null);
    setImpact(null);
  });

  /**
   * إعادة التصحيح إلى النموذج: الخادم يضرب معامل الهدف في (الفعلي/المخطط)
   * ويعيد النموذج مع القيمة قبل وبعد والمصدر. الصفحة تحلّ المعاملات الجديدة
   * في هذه الخطوة نفسها وتعيد أثرها، فلا يُطلب من المستخدم إعادة الحلّ يدويًا.
   */
  const applyCorrection = () => run('apply', async () => {
    const response = await api<{ application: OutcomeApplication }>('/api/decisions/apply-outcome', {
      model,
      ...outcomeLines(),
    });
    setApplied(response.application);
    setImpact(null);
    setImpact(await onModelCorrected(response.application.model));
  });

  const requestAggregation = () => run('aggregate', async () => {
    const response = await api<AggregationPreview>('/api/decisions/aggregate', {
      datasetId,
      aggregation: { groupColumn, weightColumn: weightColumn || undefined },
    });
    setAggregation(response);
  });

  const requestCertificate = () => run('certificate', async () => {
    const response = await api<{ certificate: Certificate; verification: Verification }>('/api/decisions/certificate', {
      model,
      datasetId,
      template,
      roles,
      samples: integer ? 10 : 15,
      aggregation: aggregation ? { groupColumn: aggregation.aggregation.groupColumn, weightColumn: weightColumn || undefined } : undefined,
    });
    setCertificate(response.certificate);
    setVerification(response.verification);
  });

  const requestReport = () => run('report', async () => {
    const response = await api<{ report: Report }>('/api/decisions/report', {
      model,
      datasetId,
      template,
      roles,
      includeCertainty: true,
      samples: integer ? 10 : 15,
      secondaryTerms,
      secondaryLabel,
      secondaryDirection,
      aggregation: aggregation ? { groupColumn: aggregation.aggregation.groupColumn, weightColumn: weightColumn || undefined } : undefined,
    });
    setReport(response.report);
  });

  const downloadReport = () => {
    if (!report) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `decision-report-${new Date().toISOString().slice(0, 10)}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const copyReport = () => {
    if (!report) return;
    void navigator.clipboard?.writeText(report.markdown).catch(() => undefined);
  };

  return (
    <section className="space-y-3 rounded-xl border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-01)] p-4">
      <header className="flex items-start gap-2">
        <Layers size={16} className="mt-0.5 shrink-0 text-[var(--cds-interactive-01)]" />
        <div>
          <h3 className="text-sm font-bold text-[var(--cds-text-01)]">{ar ? 'مختبر القرار' : 'Decision lab'}</h3>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--cds-text-03)]">
            {ar
              ? 'ستة أسئلة لا يجيب عنها الحلّ وحده: أي افتراض يحرّك النتيجة، ماذا تقايض، هل معاملاتك مقيسة، ماذا تخزّن، هل نفّذت الخطة، وما الشهادة.'
              : 'Six questions the solve alone cannot answer: sensitivity, trade-offs, calibration, storage, execution, and certification.'}
          </p>
        </div>
      </header>

      <div role="tablist" className="flex flex-wrap gap-1">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
              tab === item.id
                ? 'bg-[var(--cds-interactive-01)] text-white'
                : 'border border-[var(--cds-border-subtle)] text-[var(--cds-text-02)] hover:bg-[var(--cds-layer-02)]'
            }`}
          >
            {ar ? item.ar : item.en}
          </button>
        ))}
      </div>

      <ErrorLine message={error} />

      {/* الحساسية */}
      {tab === 'tornado' ? (
        <div className="space-y-3 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <Btn onClick={requestTornado} busy={busy === 'tornado'}><Gauge size={13} /> {ar ? 'قِس الحساسية' : 'Measure sensitivity'}</Btn>
            <span className="text-[var(--cds-text-03)]">
              {ar ? 'يحلّ النموذج عند طرفَي مدى كل معامل ومتطلب — عمود لكل خطر.' : 'Re-solves at both ends of each range.'}
            </span>
          </div>
          {tornado ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="info">{ar ? 'الأساس' : 'Base'} {nf(tornado.baseObjective)}</Badge>
                <Badge tone="warn">{ar ? 'مجموع الأرجحة' : 'Total swing'} {nf(tornado.totalSwing)}</Badge>
                <span className="text-[var(--cds-text-03)]">{tornado.objectiveUnit}</span>
              </div>
              <div className="space-y-2">
                {tornado.bars.map((bar) => {
                  const base = tornado.baseObjective ?? 0;
                  const values = [bar.lowObjective ?? base, bar.highObjective ?? base, base];
                  const min = Math.min(...values);
                  const max = Math.max(...values);
                  const span = max - min || 1;
                  const left = ((Math.min(bar.lowObjective ?? base, bar.highObjective ?? base) - min) / span) * 100;
                  const width = (Math.abs((bar.highObjective ?? base) - (bar.lowObjective ?? base)) / span) * 100;
                  const basePos = ((base - min) / span) * 100;
                  return (
                    <div key={`${bar.kind}-${bar.key}`} className="space-y-0.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[var(--cds-text-01)]">
                          {bar.label}
                          <span className="ms-1 text-[10px] text-[var(--cds-text-03)]">
                            {bar.kind === 'coefficient' ? (ar ? 'معامل' : 'coefficient') : ar ? 'متطلب' : 'requirement'}
                          </span>
                        </span>
                        <span className="text-[var(--cds-text-02)]">
                          {nf(bar.swing)} {bar.swingPct === null ? '' : `(${bar.swingPct}%)`}
                        </span>
                      </div>
                      <div className="relative h-4 overflow-hidden rounded bg-[var(--cds-layer-02)]">
                        <div
                          className={`absolute inset-y-0.5 rounded ${bar.worse === 'low' ? 'bg-red-500/60' : 'bg-amber-500/60'}`}
                          style={{ left: `${Math.max(0, left)}%`, width: `${Math.max(1, Math.min(100, width))}%` }}
                        />
                        <div className="absolute inset-y-0 w-px bg-[var(--cds-text-01)]/50" style={{ left: `${basePos}%` }} />
                      </div>
                      <div className="flex justify-between text-[10px] text-[var(--cds-text-03)]">
                        <span>{bar.lowPct}% → {nf(bar.lowObjective)}</span>
                        <span>+{bar.highPct}% → {nf(bar.highObjective)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {tornado.notes.map((note, index) => <p key={index} className="text-[10px] text-[var(--cds-text-03)]">• {note}</p>)}
              {tornado.rangesMeta ? (
                <p className="text-[10px] text-[var(--cds-text-03)]">
                  • {ar
                    ? `قيس النطاق على ${tornado.rangesMeta.coefficients?.shown ?? 0} من ${tornado.rangesMeta.coefficients?.total ?? 0} متغيّرًا و${tornado.rangesMeta.requirements?.shown ?? 0} من ${tornado.rangesMeta.requirements?.total ?? 0} متطلبًا (الحد ${tornado.rangesMeta.coefficients?.limit ?? 0} للمعاملات و${tornado.rangesMeta.requirements?.limit ?? 0} للمتطلبات) — ما خرج من النطاق لم يُقَس، وليس صفرًا.`
                    : `Ranged ${tornado.rangesMeta.coefficients?.shown ?? 0}/${tornado.rangesMeta.coefficients?.total ?? 0} variables and ${tornado.rangesMeta.requirements?.shown ?? 0}/${tornado.rangesMeta.requirements?.total ?? 0} requirements (limits ${tornado.rangesMeta.coefficients?.limit ?? 0} and ${tornado.rangesMeta.requirements?.limit ?? 0}) — unranged items were not measured, not zero.`}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* باريتو */}
      {tab === 'pareto' ? (
        <div className="space-y-3 text-[11px]">
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label={ar ? 'الهدف الثاني' : 'Secondary objective'}>
              <select className={selectClass} value={secondaryKey} onChange={(event) => setSecondaryKey(event.target.value)}>
                <option value="__total__">{ar ? 'إجمالي الكمية' : 'Total quantity'}</option>
                {model.variables.map((variable) => (
                  <option key={variable.key} value={variable.key}>{variable.label}</option>
                ))}
              </select>
            </Field>
            <Field label={ar ? 'الاتجاه' : 'Direction'}>
              <select className={selectClass} value={secondaryDirection} onChange={(event) => setSecondaryDirection(event.target.value as 'max' | 'min')}>
                <option value="max">{ar ? 'أكبر' : 'Maximise'}</option>
                <option value="min">{ar ? 'أصغر' : 'Minimise'}</option>
              </select>
            </Field>
            <Field label={ar ? 'عدد العتبات' : 'Steps'}>
              <input type="number" min={3} max={20} className={selectClass} value={steps} onChange={(event) => setSteps(Number(event.target.value))} />
            </Field>
          </div>
          <Btn onClick={requestPareto} busy={busy === 'pareto'}><Scale size={13} /> {ar ? 'احسب حدّ باريتو' : 'Compute frontier'}</Btn>

          {pareto ? (
            <div className="space-y-2">
              {pareto.frontier.length ? (
                <>
                  <div className="relative h-56 rounded-lg border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-02)]">
                    {(() => {
                      const xs = pareto.frontier.map((point) => point.secondary);
                      const ys = pareto.frontier.map((point) => point.primary);
                      const xMin = Math.min(...xs);
                      const xMax = Math.max(...xs);
                      const yMin = Math.min(...ys);
                      const yMax = Math.max(...ys);
                      const xNorm = (value: number) => ((value - xMin) / (xMax - xMin || 1)) * 88 + 6;
                      const yNorm = (value: number) => 92 - ((value - yMin) / (yMax - yMin || 1)) * 82;
                      const path = pareto.frontier.map((point, index) => `${index ? 'L' : 'M'}${xNorm(point.secondary)},${yNorm(point.primary)}`).join(' ');
                      return (
                        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
                          <path d={path} fill="none" stroke="var(--cds-interactive-01)" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
                          {pareto.frontier.map((point) => (
                            <circle
                              key={`${point.primary}-${point.secondary}`}
                              cx={xNorm(point.secondary)}
                              cy={yNorm(point.primary)}
                              r={pareto.knee === point ? 1.8 : 1.1}
                              fill={pareto.knee === point ? '#f59e0b' : 'var(--cds-interactive-01)'}
                            />
                          ))}
                        </svg>
                      );
                    })()}
                  </div>
                  <p className="text-[var(--cds-text-03)]">
                    {ar ? `المحور الأفقي: ${pareto.secondaryLabel} · الرأسي: ${pareto.primaryLabel}` : `${pareto.secondaryLabel} → / ${pareto.primaryLabel} ↑`}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead className="text-[var(--cds-text-03)]">
                        <tr className="border-b border-[var(--cds-border-subtle)]">
                          <th className="p-1.5 text-start font-medium">{pareto.primaryLabel}</th>
                          <th className="p-1.5 text-start font-medium">{pareto.secondaryLabel}</th>
                          <th className="p-1.5 text-start font-medium">{ar ? 'الحدّ' : 'Frontier'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pareto.frontier.map((point) => (
                          <tr key={`${point.primary}-${point.secondary}`} className="border-b border-[var(--cds-border-subtle)]/60">
                            <td className="p-1.5 text-[var(--cds-text-01)]">{nf(point.primary)}</td>
                            <td className="p-1.5">{nf(point.secondary)}</td>
                            <td className="p-1.5">{pareto.knee === point ? <Badge tone="warn">{ar ? 'الرُكبة' : 'Knee'}</Badge> : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[var(--cds-text-02)]">
                    {pareto.tradeoffPerUnit === null
                      ? (ar ? 'الهدفان متوافقان: لا مقايضة موجبة بين الطرفين.' : 'No positive trade-off.')
                      : (ar
                        ? `معدّل المقايضة: ${nf(pareto.tradeoffPerUnit)} من «${pareto.secondaryLabel}» مقابل وحدة من «${pareto.primaryLabel}».`
                        : `Trade-off: ${nf(pareto.tradeoffPerUnit)} ${pareto.secondaryLabel} per unit of ${pareto.primaryLabel}.`)}
                  </p>
                </>
              ) : (
                <p className="text-[var(--cds-text-03)]">{ar ? 'لا حدّ قابل للحساب على هذا النموذج — راجع المتطلبات والهدف الثاني.' : 'No computable frontier.'}</p>
              )}
              {pareto.notes.map((note, index) => <p key={index} className="text-[10px] text-[var(--cds-text-03)]">• {note}</p>)}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* المعايرة */}
      {tab === 'calibration' ? (
        <div className="space-y-3 text-[11px]">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={ar ? 'عمود التسمية (صنف/مسار)' : 'Label column'}>
              <select className={selectClass} value={labelColumn} onChange={(event) => setLabelColumn(event.target.value)}>
                {(info?.labels || []).map((column) => <option key={column} value={column}>{column}</option>)}
                {!info?.labels.length ? <option value="">{ar ? 'لا توجد أعمدة' : 'No columns'}</option> : null}
              </select>
            </Field>
            <Field label={ar ? 'عمود الربح/التكلفة' : 'Objective column'}>
              <select className={selectClass} value={objectiveColumn} onChange={(event) => setObjectiveColumn(event.target.value)}>
                {(info?.numeric || []).map((column) => <option key={column} value={column}>{column}</option>)}
                {!info?.numeric.length ? <option value="">{ar ? 'لا توجد أعمدة رقمية' : 'No numeric columns'}</option> : null}
              </select>
            </Field>
            <Field label={ar ? 'عمود المحرّك (للمرونة، اختياري)' : 'Driver column (elasticity, optional)'}>
              <select className={selectClass} value={driverColumn} onChange={(event) => setDriverColumn(event.target.value)}>
                <option value="">{ar ? '— بلا مرونة —' : '— no elasticity —'}</option>
                {(info?.numeric || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
          </div>
          <Btn onClick={requestCalibration} busy={busy === 'calibration'} disabled={!datasetId}>
            <ClipboardList size={13} /> {ar ? 'عاير من بياناتي' : 'Calibrate'}
          </Btn>
          {calibration ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={calibration.verdict === 'measured' ? 'ok' : calibration.verdict === 'partial' ? 'warn' : 'bad'}>
                  {calibration.verdict === 'measured' ? (ar ? 'مقيسة' : 'Measured') : calibration.verdict === 'partial' ? (ar ? 'جزئية' : 'Partial') : (ar ? 'وصفية' : 'Assumed')}
                </Badge>
                <span className="text-[var(--cds-text-03)]">{calibration.rowCount.toLocaleString('en-US')} {ar ? 'صفًا' : 'rows'} · {calibration.ms} ms</span>
              </div>
              {typeof calibration.groupsTotal === 'number' && typeof calibration.groupsShown === 'number' && calibration.groupsShown < calibration.groupsTotal ? (
                <p className="text-[10px] text-amber-600">
                  • {ar
                    ? `عُرض ${calibration.groupsShown} بندًا من ${calibration.groupsTotal} (الحد ${calibration.groupLimit}) — الباقي محسوب وغير معروض.`
                    : `${calibration.groupsShown}/${calibration.groupsTotal} items shown (limit ${calibration.groupLimit}); the rest are computed but not displayed.`}
                </p>
              ) : null}
              <div className="max-h-64 overflow-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-[var(--cds-text-03)]">
                    <tr className="border-b border-[var(--cds-border-subtle)]">
                      <th className="p-1.5 text-start font-medium">{ar ? 'البند' : 'Item'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'المتوسط ±95%' : 'Mean ±95%'}</th>
                      <th className="p-1.5 text-start font-medium">n</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'التباين' : 'CV'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الانحراف الزمني' : 'Drift'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الحالة' : 'State'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calibration.coefficients.map((row) => (
                      <tr key={row.key} className="border-b border-[var(--cds-border-subtle)]/60">
                        <td className="p-1.5 text-[var(--cds-text-01)]">{row.label}</td>
                        <td className="p-1.5">{nf(row.mean)} ± {nf(row.ci95)}</td>
                        <td className="p-1.5">{row.n}</td>
                        <td className="p-1.5">{(row.cv * 100).toFixed(1)}%</td>
                        <td className="p-1.5">{row.driftPct === null ? '—' : `${row.driftPct}%`}</td>
                        <td className="p-1.5">
                          <Badge tone={row.reliability === 'measured' ? 'ok' : row.reliability === 'thin' ? 'warn' : 'info'}>
                            {row.reliability === 'measured' ? (ar ? 'مقيس' : 'measured') : row.reliability === 'thin' ? (ar ? 'صفوف قليلة' : 'thin') : (ar ? 'ثابت' : 'constant')}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {calibration.elasticity ? (
                <p className="rounded-lg bg-[var(--cds-layer-02)] p-2 text-[var(--cds-text-02)]">
                  {ar ? 'المرونة المقدّرة: ' : 'Elasticity: '}
                  <strong>{nf(calibration.elasticity.elasticity, 3)}</strong> ± {nf(calibration.elasticity.ci95, 3)}
                  {' · '}R²={calibration.elasticity.r2} · n={calibration.elasticity.n}
                  {' · '}{ar ? 'صالحة ضمن' : 'valid within'} {nf(calibration.elasticity.driverRange.min)}–{nf(calibration.elasticity.driverRange.max)}
                </p>
              ) : null}
              {calibration.notes.map((note, index) => <p key={index} className="text-[10px] text-[var(--cds-text-03)]">• {note}</p>)}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* متعدد الفترات */}
      {tab === 'periods' ? (
        <div className="space-y-3 text-[11px]">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={ar ? 'عمود الفترة' : 'Period column'}>
              <select className={selectClass} value={periodColumn} onChange={(event) => setPeriodColumn(event.target.value)}>
                {(info?.labels || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
            <Field label={ar ? 'عمود الطلب' : 'Demand column'}>
              <select className={selectClass} value={demandColumn} onChange={(event) => setDemandColumn(event.target.value)}>
                {(info?.numeric || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
            <Field label={ar ? 'عمود تكلفة الوحدة (اختياري)' : 'Unit cost (optional)'}>
              <select className={selectClass} value={costColumn} onChange={(event) => setCostColumn(event.target.value)}>
                <option value="">{ar ? '— بلا —' : '— none —'}</option>
                {(info?.numeric || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
            <Field label={ar ? 'عمود السعة (اختياري)' : 'Capacity (optional)'}>
              <select className={selectClass} value={capacityColumn} onChange={(event) => setCapacityColumn(event.target.value)}>
                <option value="">{ar ? '— بلا —' : '— none —'}</option>
                {(info?.numeric || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
            <Field label={ar ? 'تكلفة التخزين (% شهريًّا)' : 'Holding rate (%/period)'}>
              <input type="number" min={0} max={100} step={0.5} className={selectClass} value={holdingRate} onChange={(event) => setHoldingRate(Number(event.target.value))} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn tone="ghost" onClick={() => requestPeriods(false)} busy={busy === 'periods'} disabled={!datasetId}>
              <ClipboardList size={13} /> {ar ? 'اعرض الفترات' : 'Preview periods'}
            </Btn>
            <Btn onClick={() => requestPeriods(true)} busy={busy === 'periods'} disabled={!datasetId}>
              <Play size={13} /> {ar ? 'احلل الخطة' : 'Solve plan'}
            </Btn>
          </div>
          {(periods?.plan || planPeriods) ? (
            <div className="space-y-2">
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-[var(--cds-text-03)]">
                    <tr className="border-b border-[var(--cds-border-subtle)]">
                      <th className="p-1.5 text-start font-medium">{ar ? 'الفترة' : 'Period'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الطلب' : 'Demand'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'السعة' : 'Capacity'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'تكلفة الوحدة' : 'Unit cost'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'تكلفة التخزين' : 'Holding'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(periods?.plan || planPeriods)!.periods.map((row) => (
                      <tr key={row.period} className="border-b border-[var(--cds-border-subtle)]/60">
                        <td className="p-1.5 text-[var(--cds-text-01)]">{row.period}</td>
                        <td className="p-1.5">{nf(row.demand)}</td>
                        <td className="p-1.5">{row.capacity === null ? '—' : nf(row.capacity)}</td>
                        <td className="p-1.5">{nf(row.unitCost)}</td>
                        <td className="p-1.5">{nf(row.holdingCost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[var(--cds-text-02)]">
                {ar ? 'إجمالي الطلب ' : 'Total demand '}{nf((periods?.plan || planPeriods)!.totalDemand)}
                {periods?.summary ? ` · ${ar ? 'أدنى تكلفة' : 'min cost'} ${nf(periods.summary.objective)}` : ''}
              </p>
              {periods?.summary ? (
                <p className={periods.summary.status === 'optimal' ? 'text-[10px] text-emerald-600' : 'text-[10px] text-[var(--cds-danger)]'}>
                  {ar ? 'حالة الحلّ: ' : 'Solver status: '}{periods.summary.status}
                  {periods.summary.status !== 'optimal'
                    ? ar
                      ? ' — الجدول أعلاه طلب وسعة من بياناتك، وليس خطة منفّذة.'
                      : ' — the table above is demand and capacity from your data, not an executable plan.'
                    : ''}
                </p>
              ) : null}
              {periods?.summary?.decision.length ? (
                <p className="text-[var(--cds-text-02)]">
                  {ar ? 'الخطة: ' : 'Plan: '}
                  {periods.summary.decision
                    .filter((line) => line.key.startsWith('prod-'))
                    .map((line) => `${line.label} = ${nf(line.value)}`)
                    .join('، ')}
                </p>
              ) : null}
              {(periods?.plan || planPeriods)!.warnings.map((warning, index) => (
                <p key={index} className="text-[10px] text-amber-600">• {warning}</p>
              ))}
              {(periods?.plan || planPeriods)!.assumptions.map((assumption, index) => (
                <p key={index} className="text-[10px] text-[var(--cds-text-03)]">• {assumption}</p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* الحلقة المغلقة */}
      {tab === 'outcome' ? (
        <div className="space-y-3 text-[11px]">
          {!decision.length ? (
            <p className="text-[var(--cds-text-03)]">{ar ? 'احلل قرارًا أولًا: المقارنة تحتاج بنود الخطة.' : 'Solve a decision first.'}</p>
          ) : (
            <>
              <p className="text-[var(--cds-text-03)]">
                {ar ? 'أدخل ما تحقّق فعلًا لكل بند. البند الفارغ يُستبعد ولا يُحتسب صفرًا.' : 'Enter actual values; blank lines are excluded.'}
              </p>
              <div className="max-h-56 space-y-1 overflow-auto">
                {decision.slice(0, 25).map((line) => (
                  <div key={line.key} className="grid grid-cols-3 items-center gap-2">
                    <span className="truncate text-[var(--cds-text-02)]">{line.label}</span>
                    <span className="text-[var(--cds-text-03)]">{ar ? 'مخطط' : 'planned'} {nf(line.value)}</span>
                    <input
                      type="number"
                      className={selectClass}
                      value={actuals[line.key] ?? ''}
                      onChange={(event) => setActuals((current) => ({ ...current, [line.key]: event.target.value }))}
                      placeholder={ar ? 'الفعلي' : 'actual'}
                    />
                  </div>
                ))}
              </div>
              <Btn onClick={submitOutcome} busy={busy === 'outcome'}><CheckCircle2 size={13} /> {ar ? 'قارن بالواقع' : 'Compare to actuals'}</Btn>
            </>
          )}
          {outcome ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={outcome.verdict === 'on_plan' ? 'ok' : outcome.verdict === 'drift' ? 'warn' : outcome.verdict === 'insufficient' ? 'info' : 'bad'}>
                  {outcome.verdict === 'on_plan' ? (ar ? 'على الخطة' : 'On plan') : outcome.verdict === 'drift' ? (ar ? 'انحراف' : 'Drift') : outcome.verdict === 'insufficient' ? (ar ? 'بيانات غير كافية' : 'Insufficient') : (ar ? 'خارج الخطة' : 'Off plan')}
                </Badge>
                <span className="text-[var(--cds-text-03)]">
                  MAPE {outcome.mape === null ? '—' : `${outcome.mape}%`} · {ar ? 'الانحراف الموجّه' : 'bias'} {outcome.biasPct === null ? '—' : `${outcome.biasPct}%`}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-[var(--cds-text-03)]">
                    <tr className="border-b border-[var(--cds-border-subtle)]">
                      <th className="p-1.5 text-start font-medium">{ar ? 'البند' : 'Item'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'مخطط' : 'Planned'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'فعلي' : 'Actual'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الفرق' : 'Delta'}</th>
                      <th className="p-1.5 text-start font-medium">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outcome.lines.map((line) => (
                      <tr key={line.key} className="border-b border-[var(--cds-border-subtle)]/60">
                        <td className="p-1.5 text-[var(--cds-text-01)]">{line.label}</td>
                        <td className="p-1.5">{nf(line.planned)}</td>
                        <td className="p-1.5">{nf(line.actual)}</td>
                        <td className={`p-1.5 ${line.delta < 0 ? 'text-[var(--cds-danger)]' : 'text-emerald-600'}`}>{line.delta > 0 ? '+' : ''}{nf(line.delta)}</td>
                        <td className="p-1.5">{line.pct === null ? '—' : `${line.pct}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {adjustments.length ? (
                <div className="rounded-lg bg-[var(--cds-layer-02)] p-2">
                  <p className="font-medium text-[var(--cds-text-01)]">{ar ? 'معايرة مقترحة من الواقع' : 'Suggested recalibration'}</p>
                  {adjustments.map((item) => (
                    <p key={item.key} className="text-[10px] text-[var(--cds-text-02)]">• {item.label}: {item.direction} (×{item.ratio})</p>
                  ))}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Btn onClick={applyCorrection} busy={busy === 'apply'} disabled={!adjustments.length}>
                      <Scale size={13} /> {ar ? 'طبّق التصحيح على معاملات النموذج' : 'Apply correction to model coefficients'}
                    </Btn>
                  </div>
                </div>
              ) : null}
              {outcome.notes.map((note, index) => <p key={index} className="text-[10px] text-[var(--cds-text-03)]">• {note}</p>)}
            </div>
          ) : null}

          {applied ? (
            <div className="space-y-2 rounded-lg border border-[var(--cds-border-subtle)] p-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium text-[var(--cds-text-01)]">{ar ? 'معاملات النموذج بعد التصحيح' : 'Model coefficients after correction'}</p>
                <Badge tone={applied.changes.length ? 'ok' : 'info'}>
                  {applied.changes.length} {ar ? 'معاملًا معدّلًا' : 'coefficients changed'}
                </Badge>
              </div>
              <p className="text-[10px] text-[var(--cds-text-02)]">• {applied.source.statement}</p>
              <p className="text-[10px] text-[var(--cds-text-03)]">
                {ar
                  ? `المصدر: فعلي/مخطط على ${applied.source.matched} بندًا · MAPE ${applied.source.mape === null ? '—' : `${applied.source.mape}%`} · العتبتان ±${applied.source.tolerance.onPlan}% / ±${applied.source.tolerance.offPlan}%`
                  : `Source: actual vs planned on ${applied.source.matched} items · MAPE ${applied.source.mape === null ? '—' : `${applied.source.mape}%`} · thresholds ±${applied.source.tolerance.onPlan}% / ±${applied.source.tolerance.offPlan}%`}
              </p>
              {applied.changes.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead className="text-[var(--cds-text-03)]">
                      <tr className="border-b border-[var(--cds-border-subtle)]">
                        <th className="p-1.5 text-start font-medium">{ar ? 'البند' : 'Item'}</th>
                        <th className="p-1.5 text-start font-medium">{ar ? 'قبل' : 'Before'}</th>
                        <th className="p-1.5 text-start font-medium">{ar ? 'بعد' : 'After'}</th>
                        <th className="p-1.5 text-start font-medium">{ar ? 'فعلي/مخطط' : 'actual/planned'}</th>
                        <th className="p-1.5 text-start font-medium">{ar ? 'الاتجاه' : 'Direction'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {applied.changes.map((change) => (
                        <tr key={change.key} className="border-b border-[var(--cds-border-subtle)]/60">
                          <td className="p-1.5 text-[var(--cds-text-01)]">{change.label}</td>
                          <td className="p-1.5">{nf(change.before)}</td>
                          <td className="p-1.5 font-bold text-[var(--cds-text-01)]">{nf(change.after)}</td>
                          <td className="p-1.5">×{change.ratio}</td>
                          <td className="p-1.5 text-[10px] text-[var(--cds-text-02)]">{change.direction}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {applied.skipped.map((skip) => (
                <p key={skip.key} className="text-[10px] text-amber-600">• {skip.key}: {skip.reason}</p>
              ))}
              {applied.notes.map((note, index) => <p key={index} className="text-[10px] text-[var(--cds-text-03)]">• {note}</p>)}
              {impact ? (
                <div className="rounded-lg border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-02)] p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-[var(--cds-text-01)]">
                      {ar ? 'أثر التصحيح على الحلّ — أُعيد الحلّ تلقائيًا' : 'Impact on the solution — re-solved automatically'}
                    </p>
                    {impact.status ? (
                      <Badge tone={IMPACT_STATUS[impact.status]?.tone || 'info'}>
                        {IMPACT_STATUS[impact.status]?.[ar ? 'ar' : 'en'] || impact.status}
                      </Badge>
                    ) : null}
                  </div>
                  {impact.error ? (
                    <ErrorLine message={ar ? `تعذّر حلّ النموذج بعد التصحيح: ${impact.error}` : `Could not solve the corrected model: ${impact.error}`} />
                  ) : (
                    <p className="text-[11px] text-[var(--cds-text-02)]">
                      {ar ? 'الهدف قبل التصحيح ' : 'Objective before '}
                      <span className="font-bold text-[var(--cds-text-01)]">{nf(impact.beforeObjective)}</span>
                      {' → '}
                      {ar ? 'بعد التصحيح ' : 'after '}
                      <span className="font-bold text-[var(--cds-text-01)]">{nf(impact.afterObjective)}</span>
                      {' · '}
                      {ar ? 'الفرق ' : 'delta '}
                      <span className={`font-bold ${impact.delta === null ? 'text-[var(--cds-text-03)]' : impact.delta < 0 ? 'text-[var(--cds-danger)]' : 'text-emerald-600'}`}>
                        {impact.delta === null ? '—' : `${impact.delta > 0 ? '+' : ''}${nf(impact.delta)}`}
                        {impact.delta !== null && impact.beforeObjective ? ` (${impact.delta > 0 ? '+' : ''}${nf((impact.delta / Math.abs(impact.beforeObjective)) * 100, 2)}%)` : ''}
                      </span>
                    </p>
                  )}
                  <p className="mt-1 text-[10px] text-[var(--cds-text-03)]">
                    {ar
                      ? 'حُلّ النموذج المصحّح على نفس الخيارات المختارة، والنتيجة أعلاه محدّثة. لا يُحفظ إلا إذا ضغطت حفظ.'
                      : 'The corrected model was solved with the same options and the result above is updated. It is persisted only if you save.'}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* الشهادة والتقرير */}
      {tab === 'certificate' ? (
        <div className="space-y-3 text-[11px]">
          <div className="grid gap-2 rounded-lg border border-dashed border-[var(--cds-border-subtle)] p-2 sm:grid-cols-4">
            <Field label={ar ? 'تجميع قبل التقرير' : 'Aggregate before report'}>
              <select className={selectClass} value={groupColumn} onChange={(event) => setGroupColumn(event.target.value)}>
                <option value="">{ar ? '— بلا تجميع —' : '— none —'}</option>
                {(info?.labels || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
            <Field label={ar ? 'عمود الأوزان (للأسعار)' : 'Weight column'}>
              <select className={selectClass} value={weightColumn} onChange={(event) => setWeightColumn(event.target.value)}>
                <option value="">{ar ? '— بلا —' : '— none —'}</option>
                {(info?.numeric || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
            <div className="flex items-end">
              <Btn tone="ghost" onClick={requestAggregation} busy={busy === 'aggregate'} disabled={!groupId(groupColumn)}>
                <Layers size={13} /> {ar ? 'اعرض التجميع' : 'Preview'}
              </Btn>
            </div>
            <div className="flex items-end">
              <Btn onClick={requestCertificate} busy={busy === 'certificate'} disabled={!datasetId}>
                <CheckCircle2 size={13} /> {ar ? 'أصدر شهادة' : 'Issue certificate'}
              </Btn>
            </div>
          </div>

          {aggregation ? (
            <div className="rounded-lg bg-[var(--cds-layer-02)] p-2">
              <p className="font-medium text-[var(--cds-text-01)]">
                {ar
                  ? `${aggregation.aggregation.sourceRows.toLocaleString('en-US')} صفًا → ${aggregation.aggregation.groups.toLocaleString('en-US')} مجموعة، قيس منها ${(aggregation.aggregation.groupedRows ?? aggregation.aggregation.sourceRows).toLocaleString('en-US')} صفًّا`
                  : `${aggregation.aggregation.sourceRows} rows → ${aggregation.aggregation.groups} groups; ${(aggregation.aggregation.groupedRows ?? aggregation.aggregation.sourceRows)} rows measured`}
              </p>
              {(aggregation.aggregation.rowsWithoutGroup ?? 0) > 0 ? (
                <p className="text-[10px] text-amber-600">
                  • {ar
                    ? `${aggregation.aggregation.rowsWithoutGroup!.toLocaleString('en-US')} صفًا بلا قيمة في «${aggregation.aggregation.groupColumn}» خارج التجميع والقياس.`
                    : `${aggregation.aggregation.rowsWithoutGroup} rows have no “${aggregation.aggregation.groupColumn}” value and are excluded.`}
                </p>
              ) : null}
              {aggregation.aggregation.methods.slice(0, 6).map((method) => (
                <p key={method.column} className="text-[10px] text-[var(--cds-text-03)]">• {method.column}: {method.method} — {method.reason}</p>
              ))}
            </div>
          ) : null}

          {certificate ? (
            <div className="space-y-2 rounded-lg border border-[var(--cds-border-subtle)] p-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={verification?.valid ? 'ok' : 'bad'}>
                  {verification?.valid ? (ar ? 'شهادة سليمة' : 'Certificate valid') : (ar ? 'شهادة غير سليمة' : 'Invalid certificate')}
                </Badge>
                <span className="text-[var(--cds-text-03)]">
                  {certificate.payload.gates.filter((gate) => gate.pass).length}/{certificate.payload.gates.length} {ar ? 'بوابة' : 'gates'}
                </span>
              </div>
              <p className="break-all font-mono text-[10px] text-[var(--cds-text-03)]">
                payload {certificate.payloadHash.slice(0, 24)}… · chain {certificate.chainHash.slice(0, 24)}…
              </p>
              {certificate.payload.gates.map((gate) => (
                <p key={gate.id} className="flex items-start gap-1 text-[10px]">
                  <CheckCircle2 size={11} className={`mt-0.5 shrink-0 ${gate.pass ? 'text-emerald-600' : 'text-amber-600'}`} />
                  <span className="text-[var(--cds-text-02)]"><strong className="text-[var(--cds-text-01)]">{gate.label}</strong>: {gate.detail}</span>
                </p>
              ))}
              {verification?.reasons.map((reason, index) => (
                <p key={index} className="text-[10px] text-[var(--cds-danger)]">• {reason}</p>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Btn onClick={requestReport} busy={busy === 'report'}><ClipboardList size={13} /> {ar ? 'ولّد التقرير الكامل' : 'Generate full report'}</Btn>
            {report ? (
              <>
                <Btn tone="ghost" onClick={copyReport}><ClipboardList size={13} /> {ar ? 'انسخ' : 'Copy'}</Btn>
                <Btn tone="ghost" onClick={downloadReport}><Download size={13} /> {ar ? 'نزّل Markdown' : 'Download .md'}</Btn>
              </>
            ) : null}
          </div>

          {report ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={report.missing.length ? 'warn' : 'ok'}>
                  {report.citations} {ar ? 'رقمًا مستشهدًا به' : 'cited numbers'}
                </Badge>
                {report.missing.length ? (
                  <span className="text-[10px] text-[var(--cds-text-03)]">
                    {ar ? 'غير متاح: ' : 'Missing: '}{report.missing.join(' · ')}
                  </span>
                ) : null}
              </div>
              <div className="max-h-80 space-y-2 overflow-auto rounded-lg border border-[var(--cds-border-subtle)] p-2">
                {report.sections.map((section) => (
                  <div key={section.id}>
                    <p className="font-bold text-[var(--cds-text-01)]">{section.title}</p>
                    <p className="whitespace-pre-wrap text-[10px] leading-relaxed text-[var(--cds-text-02)]">{section.body}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

/** حارس صغير: زر التجميع يحتاج عمودًا فعليًّا مختارًا. */
function groupId(value: string): string {
  return value || '';
}

export default DecisionLab;
