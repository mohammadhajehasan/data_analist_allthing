/**
 * صفحة «القرارات» — من بيانات المستخدم ومتطلباته إلى قرار مُثبَت بالأرقام.
 *
 * لماذا صفحة مستقلة لا تبويب: المسار هنا مختلف عن التحليل. التحليل يجيب «ماذا
 * حدث؟»، وهذه الصفحة تجيب «ماذا نفعل، وبأي ثمن، وأي متطلب يحكم القرار؟».
 *
 * القاعدة الظاهرة في الواجهة: كل رقم يحمل حالته (أمثل / ممكن بفجوة / غير جدير)
 * ومصدره (بياناتك / افتراض)، ولا يُسمّى حلّ «أفضل» بلا إثبات.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeftRight, CheckCircle2, ClipboardList, Download, Factory, Gauge,
  Layers, Package, Play, Save, Scale, SlidersHorizontal, Trash2, Truck, Users, Wand2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DecisionLab, type CorrectionImpact } from './DecisionLab';
import { GuidedDecision } from './GuidedDecision';
import { DecisionStatementsCard } from './DecisionStatementsCard';
import { api } from './api';
import { Badge, Btn, Card, ErrorLine, Field, inputClass, nf } from './ui';

// ---------------------------------------------------------------------------
// الأنواع (مطابقة لاستجابات /api/decisions)
// ---------------------------------------------------------------------------
interface DatasetSummary { id: string; name: string; rowCount: number; columnCount: number; updatedAt: string }
interface DatasetInfo {
  id: string; name: string; rowCount: number; truncated: boolean; updatedAt: string | null;
  columns: Array<{ name: string; type: string }>; labels: string[]; numeric: string[];
}
interface DecisionVariable { key: string; label: string; unit?: string; integer?: boolean; lower?: number; upper?: number }
interface Requirement { id: string; label: string; op: '<=' | '>=' | '='; rhs: number; unit?: string; priority: 'hard' | 'soft'; terms: Array<{ variable: string; coefficient: number }>; source?: string }
interface DecisionModel {
  name: string; direction: 'max' | 'min'; objectiveLabel: string;
  objectiveTerms: Array<{ variable: string; coefficient: number }>;
  variables: DecisionVariable[]; requirements: Requirement[]; notes?: string[];
}
interface Preview {
  template: string; datasetId: string; datasetName: string; rowCount: number; truncated: boolean;
  variables: number; requirements: number; model: DecisionModel;
  columns: Array<{ name: string; type: string }>; numeric: string[]; labels: string[];
  columnCoefficients: Array<{ column: string; values: number[] }>;
  roles?: { labelColumn?: string; objectiveColumn?: string; capacityColumn?: string; [key: string]: string | undefined };
  warnings: string[]; summary: string;
}
interface RequirementOutcome {
  id: string; label: string; op: string; rhs: number; unit?: string; priority: 'hard' | 'soft';
  required: number; achieved: number; slack: number; binding: boolean;
  shadowPrice: number | null; shadowSource: string | null; met: boolean; source?: string;
}
interface Summary {
  modelName: string; direction: 'max' | 'min'; objectiveLabel: string;
  status: 'optimal' | 'feasible' | 'infeasible' | 'unbounded' | 'time_limit' | 'error';
  objective: number | null; gap: number | null; nodes: number | null; iterations: number | null; ms: number;
  solverVersion: string | null;
  requirements: RequirementOutcome[]; ranked: RequirementOutcome[]; zeroShadow: RequirementOutcome[]; softMissed: RequirementOutcome[];
  decision: Array<{ key: string; label: string; unit?: string; value: number; share: number }>;
  bindingCount: number; hardCount: number; notes: string[]; warnings: string[];
  conflict: { requirements: string[]; text: string } | null;
  relaxations?: Array<{ id: string; label: string; deltaObjective: number | null; status: string }>;
}
interface Narrative { headline: string; status: string; paragraphs: string[]; nextSteps: string[] }
interface SolveResponse {
  summary: Summary; narrative: Narrative;
  solver: { name: string; version: string | null; via: string; code: number | null };
  model: { name: string; variables: number; requirements: number; integers: boolean };
  cached: boolean;
}
interface Health { available: boolean; solver: string; version: string | null; mode: string; loadMs: number; lastError: string | null }
interface SavedModel { id: string; name: string; variables: number; requirements: number; updatedAt: string; template: string | null }
interface CertaintyBootstrap {
  samples: number; used: number; skipped: number; infeasible: number; baseStatus: string; feasibleRate: number;
  objective: { base: number | null; mean: number | null; sd: number | null; p05: number | null; p50: number | null; p95: number | null; worst: number | null; best: number | null };
  bindingStability: number; structureStability: number; meanTopOverlap: number; topStability: number; meanAbsDeviationPct: number | null;
  verdict: 'stable' | 'moderate' | 'fragile' | 'infeasible' | 'insufficient';
  notes: string[]; ms: number;
}

interface RangeRow { key: string; label: string; lowPct: number | null; highPct: number | null; atLimit: 'low' | 'high' | null }
interface RepairReport {
  feasible: boolean; status: string;
  violations: Array<{ id: string; label: string; amount: number; pctOfRhs: number; penalty: number }>;
  penaltyTotal: number; objectiveAtRepair: number | null; notes: string[]; ms: number;
}
interface Certainty {
  bootstrap: CertaintyBootstrap | null;
  coefficients: RangeRow[];
  requirements: RangeRow[];
  repair: RepairReport | null;
  /** كم متغيّرًا/متطلبًا دخل النطاق فعلًا من إجماليه — الحدّ مُعلن. */
  rangesMeta?: {
    coefficients: { shown: number; limit: number; total: number };
    requirements: { shown: number; limit: number; total: number };
  };
}
/** نطاق القياس الفعلي الذي أعلنه الخادم: كم صفًا/مجموعة قيس عليها وبأي تجميع. */
interface CertaintyScope {
  id: string | null; name: string | null; rowCount: number | null; analysedRows: number | null; truncated: boolean;
  aggregation: {
    groupColumn: string; groups: number; sourceRows: number;
    /** الصفوف التي دخلت مجموعات فعلًا (أقل من sourceRows حين لا مفتاح تجميع لبعضها). */
    groupedRows?: number; rowsWithoutGroup?: number; sourceTruncated?: boolean;
    methods: Array<{ column: string; method: AggregationMethod; reason: string }>;
    notes: string[];
  } | null;
  limit: number;
  sampleNote: string | null;
}
type AggregationMethod = 'sum' | 'mean' | 'weighted';

const AGGREGATION_METHOD: Record<AggregationMethod, string> = {
  sum: 'جمع',
  mean: 'متوسط',
  weighted: 'متوسط موزون',
};

const CERTAINTY_LABEL: Record<CertaintyBootstrap['verdict'], { ar: string; en: string; tone: 'ok' | 'warn' | 'bad' | 'info' }> = {
  stable: { ar: 'يصمد — القرار مستقر على العيّنات', en: 'Stable across resamples', tone: 'ok' },
  moderate: { ar: 'يصمد جزئيًّا — قيود تتغيّر مع العيّنة', en: 'Partly stable', tone: 'warn' },
  fragile: { ar: 'هشّ — القرار يتغيّر بتغيّر العيّنة', en: 'Fragile', tone: 'bad' },
  infeasible: { ar: 'غير جدير — ابدأ بالإصلاح المسعّر', en: 'Infeasible', tone: 'bad' },
  insufficient: { ar: 'نسخ غير كافية للحكم', en: 'Insufficient resamples', tone: 'info' },
};

const TEMPLATES: Array<{ id: string; ar: string; en: string; icon: React.ElementType; hintAr: string }> = [
  { id: 'production-mix', ar: 'مزيج الإنتاج', en: 'Production mix', icon: Factory, hintAr: 'كم ننتج من كل صنف ضمن سعة الموارد؟' },
  { id: 'transport', ar: 'التوزيع والنقل', en: 'Transportation', icon: Truck, hintAr: 'من أي مصنع نرسل لكل عميل بأقل تكلفة؟' },
  { id: 'assignment', ar: 'التكليف', en: 'Assignment', icon: Users, hintAr: 'من ينفّذ أي مهمة بأقل تكلفة؟' },
  { id: 'blend', ar: 'الخلط والتركيب', en: 'Blending', icon: Package, hintAr: 'أي خلطة تحقق المواصفة بأقل تكلفة؟' },
  { id: 'procurement', ar: 'الشراء والتوريد', en: 'Procurement', icon: ArrowLeftRight, hintAr: 'من أي مورّد نشتري كل صنف؟' },
];

const STATUS_LABEL: Record<Summary['status'], { ar: string; tone: 'ok' | 'warn' | 'bad' | 'info' }> = {
  optimal: { ar: 'أمثل مُثبَت', tone: 'ok' },
  feasible: { ar: 'حلّ ممكن (بفجوة)', tone: 'warn' },
  infeasible: { ar: 'لا يوجد حلّ', tone: 'bad' },
  unbounded: { ar: 'هدف غير محدود', tone: 'bad' },
  time_limit: { ar: 'توقّف عند المهلة', tone: 'warn' },
  error: { ar: 'فشل الحلّ', tone: 'bad' },
};

// ---------------------------------------------------------------------------
// الصفحة
// ---------------------------------------------------------------------------
export const DecisionsPage: React.FC = () => {
  const { language } = useApp();
  const ar = language === 'ar';

  // المسار المبسّط هو الافتراضي: عمود ← طلب ← قرار. الوضع المتقدم يبقى متاحًا
  // لمن يريد القوالب واليقين والمقارنة، لكنه لم يعد نقطة البداية.
  const [mode, setMode] = useState<'guided' | 'advanced'>('guided');
  const [health, setHealth] = useState<Health | null>(null);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [datasetId, setDatasetId] = useState<string>('');
  const [info, setInfo] = useState<DatasetInfo | null>(null);
  const [template, setTemplate] = useState<string>('production-mix');
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [integer, setInteger] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [model, setModel] = useState<DecisionModel | null>(null);
  const [timeLimit, setTimeLimit] = useState(10);
  const [deep, setDeep] = useState(true);
  const [result, setResult] = useState<SolveResponse | null>(null);
  const [saved, setSaved] = useState<SavedModel[]>([]);
  const [modelName, setModelName] = useState('');
  const [customColumn, setCustomColumn] = useState('');
  const [customOp, setCustomOp] = useState<'<=' | '>=' | '='>('<=');
  const [customRhs, setCustomRhs] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [certainty, setCertainty] = useState<Certainty | null>(null);
  /** نطاق القياس كما أعاده الخادم — يُعرض بدل أن يُخمَّن عدد الصفوف التي قيست. */
  const [certaintyScope, setCertaintyScope] = useState<CertaintyScope | null>(null);
  /**
   * تجميع القياس: يُختار هنا ويُرسل مع الطلب. الخادم يدعمه، وترك الواجهة ترسله
   * فارغًا يجعل حكم اليقين مقيسًا على نطاق مختلف عن نطاق التقرير والشهادة.
   */
  const [groupColumn, setGroupColumn] = useState('');
  const [weightColumn, setWeightColumn] = useState('');
  // التحميل الأول
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [h, d] = await Promise.all([
          api<Health>('/api/decisions/health').catch(() => null),
          api<{ datasets: DatasetSummary[] }>('/api/decisions/datasets'),
        ]);
        if (!alive) return;
        setHealth(h);
        setDatasets(d.datasets || []);
        if (d.datasets?.[0]) setDatasetId((current) => current || d.datasets[0].id);
        const m = await api<{ models: SavedModel[] }>('/api/decisions/models').catch(() => ({ models: [] }));
        if (alive) setSaved(m.models || []);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => { alive = false; };
  }, []);

  // أعمدة المجموعة المختارة
  useEffect(() => {
    if (!datasetId) { setInfo(null); setPreview(null); setModel(null); return; }
    let alive = true;
    (async () => {
      try {
        const d = await api<{ dataset: DatasetInfo }>(`/api/decisions/dataset?id=${encodeURIComponent(datasetId)}`);
        if (!alive) return;
        setInfo(d.dataset);
        setPreview(null);
        setModel(null);
        setResult(null);
        setCertainty(null);
        setCertaintyScope(null);
        setGroupColumn('');
        setWeightColumn('');
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => { alive = false; };
  }, [datasetId]);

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

  /** حلّ النموذج وتثبيت النتيجة — المسار الوحيد للحلّ في الصفحة. */
  const solveModel = async (target: DecisionModel) => {
    const response = await api<SolveResponse>('/api/decisions/solve', {
      model: target,
      options: { timeLimitSec: timeLimit, deepCompare: deep, mipGap: 1e-4 },
    });
    setResult(response);
    setCertainty(null);
    return response;
  };

  const build = () => run('preview', async () => {
    const response = await api<{ preview: Preview }>('/api/decisions/preview', {
      datasetId,
      template,
      roles: {
        labelColumn: roles.labelColumn || undefined,
        secondaryColumn: roles.secondaryColumn || undefined,
        objectiveColumn: roles.objectiveColumn || undefined,
        quantityColumn: roles.quantityColumn || undefined,
        capacityColumn: roles.capacityColumn || undefined,
        demandColumn: roles.demandColumn || undefined,
        integer,
      },
    });
    setPreview(response.preview);
    setModel(response.preview.model);
    setModelName(response.preview.model.name);
    setResult(null);
    setCertainty(null);
    setCertaintyScope(null);
    setCustomColumn(response.preview.numeric[0] || '');
    // بناء نموذج بلا حلّ ليس قرارًا: الحلّ يتم في الخطوة نفسها لتظهر النتيجة.
    await solveModel(response.preview.model);
  });

  /**
   * بناء تلقائي عند اختيار المجموعة أو نوع القرار: تُعرض النتيجة النهائية
   * (ملخص + قرار) بلا أن يطلب منك أحد الضغط على «ابنِ» ثم «احلل».
   */
  const autoBuilt = useRef('');
  useEffect(() => {
    if (!datasetId || !info) return;
    const key = `${datasetId}::${template}`;
    if (autoBuilt.current === key) return;
    autoBuilt.current = key;
    void build();
  }, [datasetId, info, template]);

  const solve = () => run('solve', async () => {
    if (!model) throw new Error(ar ? 'ابنِ النموذج أولًا من بياناتك.' : 'Build the model first.');
    await solveModel(model);
  });

  /**
   * يقين القرار: يعيد المحلّل بناء النموذج على نسخ معاينة من صفوف البيانات
   * ويقيس ثبات القرار، ثم يحدّد مدى تحمّل كل معامل ومتطلب وإصلاح أي تعارض.
   */
  const measureCertainty = () => run('certainty', async () => {
    if (!model) throw new Error(ar ? 'لا يوجد نموذج لقياسه.' : 'No model to measure.');
    if (!preview) {
      throw new Error(ar ? 'أعد بناء النموذج من بياناتك أولًا — قياس اليقين يعيد المعاينة من صفوفك.' : 'Rebuild the model from your data first.');
    }
    const response = await api<{ certainty: Certainty; data?: CertaintyScope }>('/api/decisions/certainty', {
      model,
      datasetId,
      template,
      roles: {
        labelColumn: roles.labelColumn || undefined,
        secondaryColumn: roles.secondaryColumn || undefined,
        objectiveColumn: roles.objectiveColumn || undefined,
        quantityColumn: roles.quantityColumn || undefined,
        capacityColumn: roles.capacityColumn || undefined,
        demandColumn: roles.demandColumn || undefined,
        integer,
      },
      samples: integer ? 15 : 30,
      options: { timeLimitSec: Math.min(timeLimit, 5) },
      // نفس تجميع التقرير والشهادة: قياس على صفوف خام وتقرير على مجموعات
      // يعطي حكمين على نطاقين مختلفين.
      aggregation: groupColumn ? { groupColumn, weightColumn: weightColumn || undefined } : undefined,
    });
    setCertainty(response.certainty);
    setCertaintyScope(response.data || null);
  });

  const save = () => run('save', async () => {
    if (!model) throw new Error(ar ? 'لا يوجد نموذج لحفظه.' : 'No model to save.');
    await api('/api/decisions/models', { name: modelName || model.name, model, datasetId, template });
    const list = await api<{ models: SavedModel[] }>('/api/decisions/models');
    setSaved(list.models || []);
  });

  const loadSaved = (id: string) => run(`load-${id}`, async () => {
    const response = await api<{ model: DecisionModel & { id: string } }>(`/api/decisions/models/${id}`);
    setModel(response.model);
    setModelName(response.model.name);
    setPreview(null);
    setResult(null);
    setCertainty(null);
    setCertaintyScope(null);
  });

  const removeSaved = (id: string) => run(`del-${id}`, async () => {
    await api(`/api/decisions/models/${id}`, undefined, 'DELETE');
    setSaved((list) => list.filter((m) => m.id !== id));
  });

  const updateRequirement = (id: string, patch: Partial<Requirement>) => {
    setModel((current) =>
      current
        ? { ...current, requirements: current.requirements.map((r) => (r.id === id ? { ...r, ...patch } : r)) }
        : current
    );
  };

  const removeRequirement = (id: string) => {
    setModel((current) => (current ? { ...current, requirements: current.requirements.filter((r) => r.id !== id) } : current));
  };

  /**
   * تصحيح الحلقة المغلقة: تُبدَّل معاملات الهدف فقط (لا المتغيّرات ولا القيود)،
   * ثم يُحلّ النموذج المصحّح هنا فورًا. التصحيح بلا حلّ جديد يترك المستخدم
   * يضغط «احسب» ليرى الأثر — وهو ما لا يصحّ: الأثر جزء من التصحيح نفسه.
   * يعود الهدف قبل/بعد والفرق إلى المختبر لعرضهما، ويُباد حكم اليقين لأنه
   * حُسب على المعاملات القديمة.
   */
  const applyCorrectedModel = async (corrected: { objectiveTerms: Array<{ variable: string; coefficient: number }>; notes?: string[] }): Promise<CorrectionImpact> => {
    if (!model) throw new Error(ar ? 'لا يوجد نموذج لتطبيق التصحيح عليه.' : 'No model to correct.');
    const beforeObjective = result?.summary.objective ?? null;
    const next: DecisionModel = { ...model, objectiveTerms: corrected.objectiveTerms, notes: corrected.notes ?? model.notes };
    setModel(next);
    setCertainty(null);
    setCertaintyScope(null);
    try {
      const response = await solveModel(next);
      const afterObjective = response.summary.objective;
      return {
        beforeObjective,
        afterObjective,
        delta: beforeObjective !== null && afterObjective !== null ? afterObjective - beforeObjective : null,
        status: response.summary.status,
        error: null,
      };
    } catch (e) {
      // فشل الحلّ بعد التصحيح حقيقة تُعلَن: النموذج يبقى مصحّحًا والنتيجة تُباد.
      setResult(null);
      return { beforeObjective, afterObjective: null, delta: null, status: null, error: (e as Error).message };
    }
  };

  const addCustomRequirement = () => {
    if (!preview || !model) return;
    const column = preview.columnCoefficients.find((c) => c.column === customColumn);
    const rhs = Number(customRhs);
    if (!column || !Number.isFinite(rhs)) { setError(ar ? 'اختر عمودًا وأدخل قيمة رقمية للمتطلب.' : 'Pick a column and a numeric value.'); return; }
    const terms = model.variables
      .map((variable, index) => ({ variable: variable.key, coefficient: column.values[index] || 0 }))
      .filter((t) => t.coefficient !== 0);
    if (!terms.length) { setError(ar ? 'هذا العمود كله أصفار مقابل المتغيّرات — اختر عمودًا آخر.' : 'This column is all zeros.'); return; }
    const next: Requirement = {
      id: `custom-${Date.now()}`,
      label: `${customOp === '<=' ? 'سقف' : customOp === '>=' ? 'حد أدنى' : 'قيمة'} ${customColumn}`,
      op: customOp,
      rhs,
      priority: 'hard',
      terms,
      source: `column:${customColumn}`,
    };
    setModel({ ...model, requirements: [...model.requirements, next] });
    setCustomRhs('');
    setError(null);
  };

  const exportCsv = () => {
    if (!result) return;
    const rows: string[][] = [[ar ? 'المتطلب' : 'Requirement', ar ? 'النوع' : 'Type', ar ? 'المطلوب' : 'Required', ar ? 'المتحقق' : 'Achieved', ar ? 'الفائض' : 'Slack', ar ? 'ملزم' : 'Binding', ar ? 'قيمة الظل' : 'Shadow price']];
    for (const r of result.summary.requirements) {
      rows.push([r.label, r.priority === 'hard' ? (ar ? 'ملزم' : 'Hard') : ar ? 'مرغوب' : 'Soft', String(r.rhs), String(r.achieved), String(r.slack), r.binding ? '1' : '0', r.shadowPrice === null ? '' : String(r.shadowPrice)]);
    }
    rows.push([]);
    rows.push([ar ? 'القرار' : 'Decision', ar ? 'القيمة' : 'Value']);
    for (const d of result.summary.decision) rows.push([d.label, String(d.value)]);
    const csv = '\uFEFF' + rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `decision-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const roleFields = useMemo(() => {
    if (!info) return [] as Array<{ key: string; label: string; options: string[] }>;
    const base = [
      { key: 'labelColumn', label: ar ? 'عمود التسمية' : 'Label column', options: info.labels },
      { key: 'objectiveColumn', label: ar ? 'عمود الهدف (ربح/تكلفة)' : 'Objective column', options: info.numeric },
    ];
    if (template === 'transport' || template === 'assignment' || template === 'procurement') {
      base.splice(1, 0, { key: 'secondaryColumn', label: ar ? 'العمود الثاني (عميل/مهمة)' : 'Second column', options: info.labels });
    }
    if (template === 'transport' || template === 'procurement') {
      base.push(
        { key: 'capacityColumn', label: ar ? 'عمود السعة (اختياري)' : 'Capacity column', options: ['', ...info.numeric] },
        { key: 'demandColumn', label: ar ? 'عمود الطلب (اختياري)' : 'Demand column', options: ['', ...info.numeric] },
        { key: 'quantityColumn', label: ar ? 'عمود الكمية (اختياري)' : 'Quantity column', options: ['', ...info.numeric] }
      );
    }
    return base;
  }, [info, template, ar]);

  const blocking = result?.summary.ranked.find((r) => r.binding && r.shadowPrice);

  return (
    <div className="p-4 md:p-6 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-[var(--cds-interactive-01)]/10 p-2 text-[var(--cds-interactive-01)]"><Scale size={20} /></span>
          <div>
            <h1 className="text-lg font-extrabold text-[var(--cds-text-01)]">{ar ? 'القرارات' : 'Decisions'}</h1>
            <p className="text-[11px] leading-relaxed text-[var(--cds-text-03)] mt-1 max-w-3xl">
              {ar
                ? 'قل ما تريد تحقيقه وما لديك من حدود: نبني المعادلات ونعطيك القرار الأمثل، مع بيان الطلب الذي يحكمه وكم تساوي وحدة إضافية منه.'
                : 'State your goal and your limits: we build the equations, return the optimal decision, and show which limit drives it and what one extra unit is worth.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {health ? (
            health.available ? (
              <Badge tone="ok"><Gauge size={10} /> HiGHS {health.version} · {health.mode === 'worker' ? (ar ? 'عامل منفصل' : 'worker') : ar ? 'مضمّن' : 'inline'}</Badge>
            ) : (
              <Badge tone="bad"><AlertTriangle size={10} /> {ar ? 'المحلّل غير متاح' : 'Solver unavailable'}</Badge>
            )
          ) : null}
          {result ? <Btn tone="ghost" onClick={exportCsv}><Download size={13} /> {ar ? 'تصدير CSV' : 'Export CSV'}</Btn> : null}
        </div>
      </header>

      <div className="flex w-fit items-center gap-1 rounded-lg border border-[var(--cds-border-subtle)] p-1">
        <button
          type="button"
          onClick={() => setMode('guided')}
          aria-pressed={mode === 'guided'}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-bold transition ${
            mode === 'guided' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:bg-[var(--cds-layer-02)]'
          }`}
        >
          <Wand2 size={12} /> {ar ? 'قرار سريع' : 'Guided'}
        </button>
        <button
          type="button"
          onClick={() => setMode('advanced')}
          aria-pressed={mode === 'advanced'}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-bold transition ${
            mode === 'advanced' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:bg-[var(--cds-layer-02)]'
          }`}
        >
          <SlidersHorizontal size={12} /> {ar ? 'الوضع المتقدم (بيانات وقالب)' : 'Advanced (data & template)'}
        </button>
      </div>

      {mode === 'guided' ? (
        <GuidedDecision />
      ) : (
        <>
      {health && !health.available ? (
        <div className="rounded-xl border border-[var(--cds-danger)]/40 bg-[var(--cds-danger)]/5 p-3 text-[11px] text-[var(--cds-text-01)]">
          {ar
            ? 'تعذّر تحميل محلّل HiGHS على هذا النشر، فلا يمكن حلّ النماذج الآن. صحّة المحلّل تُفحص تلقائيًا؛ راجع سجلّ الخادم إن استمرّت المشكلة.'
            : 'HiGHS could not load on this deployment, so models cannot be solved right now.'}
          {health.lastError ? <span className="block mt-1 opacity-70">{health.lastError}</span> : null}
        </div>
      ) : null}

      <ErrorLine message={error} />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* 1 — البيانات */}
        <Card step={1} title={ar ? 'بياناتك' : 'Your data'} hint={ar ? 'المجموعات المحفوظة في المنصة. ارفع ملفًا من صفحة «البيانات» إن لم تجد ما تحتاجه.' : 'Saved datasets. Upload from the Datasets page if needed.'}>
          <Field label={ar ? 'المجموعة' : 'Dataset'}>
            <select className={inputClass} value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
              {datasets.length === 0 ? <option value="">{ar ? 'لا توجد مجموعات' : 'No datasets'}</option> : null}
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>{d.name} · {d.rowCount.toLocaleString('en-US')} {ar ? 'صف' : 'rows'}</option>
              ))}
            </select>
          </Field>
          {info ? (
            <p className="text-[11px] text-[var(--cds-text-03)]">
              {ar ? 'الأعمدة' : 'Columns'}: {info.columns.length} · {ar ? 'التسميات' : 'Labels'}: {info.labels.length} · {ar ? 'الرقمية' : 'Numeric'}: {info.numeric.length}
              {info.truncated ? ` — ${ar ? 'حُلّل جزء من الصفوف' : 'partially analysed'}` : ''}
            </p>
          ) : null}
        </Card>

        {/* 2 — نوع القرار */}
        <Card step={2} title={ar ? 'نوع القرار' : 'Decision type'} hint={ar ? 'القالب يبني النموذج من أعمدتك، وتبقى كل قيمة قابلة للتعديل بعده.' : 'The template builds the model from your columns; every number stays editable.'}>
          <div className="grid gap-2 sm:grid-cols-2">
            {TEMPLATES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTemplate(t.id)}
                aria-pressed={template === t.id}
                className={`flex items-start gap-2 rounded-lg border p-2 text-start transition ${
                  template === t.id
                    ? 'border-[var(--cds-interactive-01)] bg-[var(--cds-interactive-01)]/5'
                    : 'border-[var(--cds-border-subtle)] hover:bg-[var(--cds-layer-02)]'
                }`}
              >
                <t.icon size={14} className="mt-0.5 shrink-0 text-[var(--cds-interactive-01)]" />
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[var(--cds-text-01)]">{ar ? t.ar : t.en}</span>
                  <span className="block text-[10px] text-[var(--cds-text-03)]">{t.hintAr}</span>
                </span>
              </button>
            ))}
          </div>
        </Card>

        {/* 3 — الأعمدة: تلقائي من كامل البيانات، والتخصيص اختياري */}
        <Card step={3} title={ar ? 'الأعمدة المستخدمة (تلقائي)' : 'Columns used (automatic)'} hint={ar ? 'يُبنى النموذج من كامل بياناتك: عمود التصنيف متغيّرات، وعمود الهدف، وكل الأعمدة الرقمية الأخرى سعات — بلا اختيار يدوي.' : 'Built from all your data: a label column, one objective column, and every other numeric column as a capacity.'}>
          {preview ? (
            <ul className="space-y-0.5 text-[11px] leading-relaxed text-[var(--cds-text-02)]">
              <li>• {ar ? 'المتغيّرات' : 'Variables'}: «{preview.roles?.labelColumn || '—'}» ({preview.variables})</li>
              <li>• {ar ? 'الهدف' : 'Objective'}: «{preview.roles?.objectiveColumn || '—'}»</li>
              <li>• {ar ? 'السعات' : 'Capacities'}: {model?.requirements.map((r) => r.unit || r.label).join('، ') || '—'}</li>
            </ul>
          ) : (
            <p className="text-[11px] text-[var(--cds-text-03)]">
              {ar ? 'اختر المجموعة، سيُبنى النموذج ويُحلّ تلقائيًا.' : 'Pick a dataset; the model is built and solved automatically.'}
            </p>
          )}
          <details className="rounded-lg border border-[var(--cds-border-subtle)] p-2">
            <summary className="cursor-pointer text-[11px] font-medium text-[var(--cds-text-02)]">
              {ar ? 'تخصيص الأعمدة (اختياري)' : 'Customize columns (optional)'}
            </summary>
            <div className="mt-2 space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                {roleFields.map((field) => (
                  <Field key={field.key} label={field.label}>
                    <select className={inputClass} value={roles[field.key] || ''} onChange={(e) => setRoles((r) => ({ ...r, [field.key]: e.target.value }))}>
                      {field.options.map((option) => (
                        <option key={option || 'none'} value={option}>{option || (ar ? '— بلا —' : '— none —')}</option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
              <label className="flex items-center gap-2 text-[11px] text-[var(--cds-text-02)]">
                <input type="checkbox" checked={integer} onChange={(e) => setInteger(e.target.checked)} />
                {ar ? 'كميات صحيحة (منتجات غير قابلة للتجزئة)' : 'Integer quantities'}
              </label>
              <Btn tone="ghost" onClick={build} busy={busy === 'preview'} disabled={!datasetId}><Layers size={13} /> {ar ? 'أعد البناء بهذه الأعمدة' : 'Rebuild with these columns'}</Btn>
              <p className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                {ar ? 'الفارغ يعني التلقائي من أنواع الأعمدة — لن يُطلب منك اختيار شيء.' : 'Empty means automatic from column types — nothing is required from you.'}
              </p>
            </div>
          </details>
          {preview ? (
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--cds-text-01)]">{preview.summary}</p>
              {preview.warnings.map((w, index) => (
                <p key={index} className="text-[11px] text-amber-600">• {w}</p>
              ))}
            </div>
          ) : null}
        </Card>

        {/* 4 — الحلّ */}
        <Card step={4} title={ar ? 'القرار' : 'The decision'} hint={ar ? 'الحلّ من محلّل HiGHS مع حالة صريحة وفجوة معلنة.' : 'HiGHS solution with an explicit status and published gap.'}>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={ar ? 'المهلة (ثانية)' : 'Time limit (s)'}>
              <select className={inputClass} value={timeLimit} onChange={(e) => setTimeLimit(Number(e.target.value))}>
                {[2, 5, 10, 30, 60].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </Field>
            <label className="flex items-center gap-2 pb-2 text-[11px] text-[var(--cds-text-02)]">
              <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
              {ar ? 'مقارنة المتطلبات بإعادة الحلّ' : 'Deep requirement comparison'}
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn onClick={solve} busy={busy === 'solve'} disabled={!model}><Play size={13} /> {ar ? 'احلل واعرض القرار' : 'Solve'}</Btn>
            <Btn tone="ghost" onClick={save} busy={busy === 'save'} disabled={!model}><Save size={13} /> {ar ? 'احفظ النموذج' : 'Save model'}</Btn>
          </div>
          <Field label={ar ? 'اسم النموذج' : 'Model name'}>
            <input className={inputClass} value={modelName} onChange={(e) => setModelName(e.target.value)} placeholder={ar ? 'خطة إنتاج آذار' : 'March production plan'} />
          </Field>
          {model ? (
            <p className="text-[11px] text-[var(--cds-text-03)]">
              {model.variables.length.toLocaleString('en-US')} {ar ? 'متغيّر' : 'variables'} · {model.requirements.length.toLocaleString('en-US')} {ar ? 'متطلب' : 'requirements'} · {model.direction === 'max' ? (ar ? 'تعظيم' : 'maximise') : ar ? 'تصغير' : 'minimise'} «{model.objectiveLabel}»
            </p>
          ) : null}
        </Card>
      </div>

      {/* المتطلبات */}
      {model ? (
        <Card icon={ClipboardList} title={ar ? 'متطلباتك' : 'Your requirements'} hint={ar ? 'عدّل القيمة أو النوع أو الأولوية. «ملزم» يقيّد الحلّ، و«مرغوب» يُقاس بعده ولا يمنعه.' : 'Edit value, operator or priority. Hard constrains; soft is measured after the solve.'}>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="text-[var(--cds-text-03)]">
                <tr className="border-b border-[var(--cds-border-subtle)]">
                  <th className="p-2 text-start font-medium">{ar ? 'المتطلب' : 'Requirement'}</th>
                  <th className="p-2 text-start font-medium">{ar ? 'النوع' : 'Op'}</th>
                  <th className="p-2 text-start font-medium">{ar ? 'القيمة' : 'Value'}</th>
                  <th className="p-2 text-start font-medium">{ar ? 'الأولوية' : 'Priority'}</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {model.requirements.map((req) => (
                  <tr key={req.id} className="border-b border-[var(--cds-border-subtle)]/60">
                    <td className="p-2 text-[var(--cds-text-01)]">
                      <input className={inputClass} value={req.label} onChange={(e) => updateRequirement(req.id, { label: e.target.value })} />
                      <span className="mt-1 block text-[10px] text-[var(--cds-text-03)]">{req.terms.length} {ar ? 'متغيّرًا' : 'terms'}{req.source ? ` · ${req.source}` : ''}</span>
                    </td>
                    <td className="p-2">
                      <select className={inputClass} value={req.op} onChange={(e) => updateRequirement(req.id, { op: e.target.value as Requirement['op'] })}>
                        <option value="<=">≤</option>
                        <option value=">=">≥</option>
                        <option value="=">=</option>
                      </select>
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        className={inputClass}
                        value={Number.isFinite(req.rhs) ? req.rhs : ''}
                        onChange={(e) => updateRequirement(req.id, { rhs: Number(e.target.value) })}
                      />
                    </td>
                    <td className="p-2">
                      <select className={inputClass} value={req.priority} onChange={(e) => updateRequirement(req.id, { priority: e.target.value as Requirement['priority'] })}>
                        <option value="hard">{ar ? 'ملزم' : 'Hard'}</option>
                        <option value="soft">{ar ? 'مرغوب' : 'Soft'}</option>
                      </select>
                    </td>
                    <td className="p-2 text-end">
                      <button type="button" onClick={() => removeRequirement(req.id)} title={ar ? 'حذف المتطلب' : 'Delete requirement'} className="rounded p-1 text-[var(--cds-text-03)] hover:text-[var(--cds-danger)]">
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview && preview.columnCoefficients.length ? (
            <div className="grid gap-2 rounded-lg border border-dashed border-[var(--cds-border-subtle)] p-2 sm:grid-cols-4">
              <Field label={ar ? 'عمود المتطلب الجديد' : 'New requirement column'}>
                <select className={inputClass} value={customColumn} onChange={(e) => setCustomColumn(e.target.value)}>
                  {preview.numeric.map((column) => <option key={column} value={column}>{column}</option>)}
                </select>
              </Field>
              <Field label={ar ? 'النوع' : 'Operator'}>
                <select className={inputClass} value={customOp} onChange={(e) => setCustomOp(e.target.value as typeof customOp)}>
                  <option value="<=">≤</option>
                  <option value=">=">≥</option>
                  <option value="=">=</option>
                </select>
              </Field>
              <Field label={ar ? 'القيمة' : 'Value'}>
                <input type="number" className={inputClass} value={customRhs} onChange={(e) => setCustomRhs(e.target.value)} placeholder="0" />
              </Field>
              <div className="flex items-end">
                <Btn tone="ghost" onClick={addCustomRequirement}>{ar ? 'أضف متطلبًا' : 'Add requirement'}</Btn>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      {/* النتيجة */}
      {result ? (
        <div className="space-y-4">
          <Card icon={CheckCircle2} title={ar ? 'النتيجة النهائية — الملخص والقرار' : 'Final result — summary & decision'}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={STATUS_LABEL[result.summary.status].tone}>{STATUS_LABEL[result.summary.status].ar}</Badge>
              <span className="text-xs font-bold text-[var(--cds-text-01)]">
                {result.summary.objectiveLabel} = {nf(result.summary.objective)}
              </span>
              {result.summary.gap !== null ? <Badge tone="warn">{ar ? 'فجوة' : 'gap'} {(result.summary.gap * 100).toFixed(2)}%</Badge> : null}
              <span className="text-[11px] text-[var(--cds-text-03)]">
                {nf(result.summary.ms)} ms · {result.summary.iterations ?? 0} {ar ? 'تكرار' : 'iterations'}
                {result.summary.nodes !== null && result.summary.nodes >= 0 ? ` · ${result.summary.nodes} node` : ''}
                {result.cached ? ` · ${ar ? 'من الذاكرة المؤقتة' : 'cached'}` : ''}
              </span>
            </div>

            <div className="rounded-lg bg-[var(--cds-layer-02)] p-3">
              <p className="text-xs font-bold text-[var(--cds-text-01)]">{result.narrative.headline}</p>
              <p className="mt-1 text-[11px] text-[var(--cds-text-03)]">{result.narrative.status}</p>
              {result.narrative.paragraphs.map((paragraph, index) => (
                <p key={index} className="mt-2 text-[11px] leading-relaxed text-[var(--cds-text-02)]">{paragraph}</p>
              ))}
            </div>

            {result.summary.conflict ? (
              <div className="rounded-lg border border-[var(--cds-danger)]/40 bg-[var(--cds-danger)]/5 p-3 text-[11px] text-[var(--cds-text-01)]">
                <strong className="block mb-1">{ar ? 'تعارض المتطلبات' : 'Requirement conflict'}</strong>
                {result.summary.conflict.text}
              </div>
            ) : null}

            {result.summary.warnings.map((warning, index) => (
              <p key={index} className="text-[11px] text-amber-600">• {warning}</p>
            ))}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card icon={Scale} title={ar ? 'أي متطلب يحكم القرار؟' : 'Which requirement drives it?'} hint={ar ? 'قيمة الظل = تغيّر الهدف مقابل إرخاء المتطلب وحدة واحدة. الأعلى أثرًا أولًا.' : 'Shadow price = objective change per unit of relaxation, highest first.'}>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-[var(--cds-text-03)]">
                    <tr className="border-b border-[var(--cds-border-subtle)]">
                      <th className="p-2 text-start font-medium">{ar ? 'المتطلب' : 'Requirement'}</th>
                      <th className="p-2 text-start font-medium">{ar ? 'المتحقق' : 'Achieved'}</th>
                      <th className="p-2 text-start font-medium">{ar ? 'الفائض' : 'Slack'}</th>
                      <th className="p-2 text-start font-medium">{ar ? 'قيمة الظل' : 'Shadow'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...result.summary.requirements]
                      .sort((a, b) => Math.abs(b.shadowPrice ?? 0) - Math.abs(a.shadowPrice ?? 0))
                      .map((req) => (
                        <tr key={req.id} className="border-b border-[var(--cds-border-subtle)]/60">
                          <td className="p-2">
                            <span className="text-[var(--cds-text-01)]">{req.label}</span>
                            <span className="ms-1">{req.priority === 'hard' ? (req.binding ? <Badge tone="warn">{ar ? 'ملزم' : 'binding'}</Badge> : <Badge tone="info">{ar ? 'غير ملزم' : 'slack'}</Badge>) : <Badge tone="info">{ar ? 'مرغوب' : 'soft'}</Badge>}</span>
                          </td>
                          <td className="p-2 text-[var(--cds-text-02)]">{nf(req.achieved)} / {nf(req.rhs)}</td>
                          <td className={`p-2 ${req.slack < 0 ? 'text-[var(--cds-danger)]' : 'text-[var(--cds-text-02)]'}`}>{nf(req.slack)}</td>
                          <td className="p-2 font-bold text-[var(--cds-text-01)]">{req.shadowPrice === null ? '—' : nf(req.shadowPrice, 4)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {blocking ? (
                <p className="text-[11px] leading-relaxed text-[var(--cds-text-02)]">
                  {ar
                    ? `أكثر متطلب يحدّ القرار: «${blocking.label}» — كل وحدة إضافية منه تغيّر الهدف بمقدار ${nf(Math.abs(blocking.shadowPrice ?? 0), 4)}.`
                    : `Strongest binding requirement: ${blocking.label} at ${nf(Math.abs(blocking.shadowPrice ?? 0), 4)} per unit.`}
                </p>
              ) : null}
              {result.summary.softMissed.length ? (
                <p className="text-[11px] text-amber-600">
                  {ar ? 'طلبات مرغوبة لم تتحقّق: ' : 'Unmet soft requirements: '}
                  {result.summary.softMissed.map((r) => `${r.label} (${nf(r.slack)})`).join('، ')}
                </p>
              ) : null}
            </Card>

            <Card icon={ClipboardList} title={ar ? 'الخطة المقترحة' : 'Recommended plan'} hint={ar ? 'القيم غير الصفرية فقط. الأرقام بوحدة المتغيّر.' : 'Non-zero values only.'}>
              {result.summary.decision.length ? (
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-[11px]">
                    <tbody>
                      {result.summary.decision.map((line) => (
                        <tr key={line.key} className="border-b border-[var(--cds-border-subtle)]/60">
                          <td className="p-1.5 text-[var(--cds-text-02)]">{line.label}</td>
                          <td className="p-1.5 text-end font-bold text-[var(--cds-text-01)]">{nf(line.value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-[11px] text-[var(--cds-text-03)]">{ar ? 'لا قرارات موجبة في هذا الحلّ.' : 'No positive decisions in this solution.'}</p>
              )}
              {result.summary.relaxations?.length ? (
                <div className="mt-2">
                  <p className="text-[11px] font-medium text-[var(--cds-text-01)]">{ar ? 'أثر إرخاء كل متطلب وحدة واحدة' : 'Effect of relaxing each requirement by one unit'}</p>
                  <ul className="mt-1 space-y-0.5 text-[11px] text-[var(--cds-text-02)]">
                    {result.summary.relaxations.map((relax) => (
                      <li key={relax.id}>
                        {relax.label}: {relax.deltaObjective === null ? '—' : `${relax.deltaObjective > 0 ? '+' : ''}${nf(relax.deltaObjective)}`}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {result.summary.notes.length ? (
                <ul className="mt-2 space-y-1 text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                  {result.summary.notes.map((note, index) => <li key={index}>• {note}</li>)}
                </ul>
              ) : null}
            </Card>
          </div>

          <Card icon={CheckCircle2} title={ar ? 'الخطوة التالية' : 'Next steps'}>
            <ol className="list-decimal space-y-1 ps-4 text-[11px] leading-relaxed text-[var(--cds-text-02)]">
              {result.narrative.nextSteps.map((step, index) => <li key={index}>{step}</li>)}
            </ol>
          </Card>
        </div>
      ) : null}

      {/* يقين القرار */}
      {model ? (
        <Card
          icon={Gauge}
          title={ar ? 'يقين القرار: هل يصمد لو تغيّرت عيّنتك؟' : 'Decision certainty'}
          hint={ar
            ? 'المحلّل يعيد بناء نموذجك على نسخ معاينة من صفوفك ويحلّها: توزيع الهدف، ثبات القيود، حدود تحمّل كل معامل ومتطلب، وثمن أي تعارض. لا رقم بلا حلّ.'
            : 'The solver rebuilds and re-solves your model on resampled rows: objective distribution, binding stability, load-bearing ranges, and the price of any conflict.'}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={ar ? 'تجميع صفوف القياس حسب (اختياري)' : 'Group measured rows by (optional)'}>
              <select
                className={inputClass}
                value={groupColumn}
                onChange={(e) => { setGroupColumn(e.target.value); setCertaintyScope(null); }}
                disabled={!info}
              >
                <option value="">{ar ? 'بلا تجميع — كل سجل صف' : 'No aggregation — one row per record'}</option>
                {(info?.labels || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
            <Field label={ar ? 'وزن متوسط أعمدة السعر (اختياري)' : 'Weight for price averages (optional)'}>
              <select
                className={inputClass}
                value={weightColumn}
                onChange={(e) => { setWeightColumn(e.target.value); setCertaintyScope(null); }}
                disabled={!info || !groupColumn}
              >
                <option value="">{ar ? 'بلا وزن — متوسط بسيط' : 'No weight — simple mean'}</option>
                {(info?.numeric || []).map((column) => <option key={column} value={column}>{column}</option>)}
              </select>
            </Field>
          </div>
          {groupColumn ? (
            <p className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">
              • {ar
                ? `تُجمَّع الصفوف حسب «${groupColumn}» قبل القياس، وتُعلَن طريقة كل عمود بعده — فيوحّد هذا الاختيار نطاق اليقين مع نطاق التقرير.`
                : `Rows are grouped by “${groupColumn}” before measuring, with each column's method declared afterwards.`}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Btn onClick={measureCertainty} busy={busy === 'certainty'} disabled={!preview}>
              <Gauge size={13} /> {ar ? 'قِس اليقين (إعادة معاينة)' : 'Measure certainty'}
            </Btn>
            {!preview ? (
              <span className="text-[11px] text-amber-600">{ar ? 'ابنِ النموذج من بياناتك أولًا — القياس يعيد المعاينة من صفوفك.' : 'Build the model from your data first.'}</span>
            ) : null}
          </div>
          {certaintyScope ? (
            <div className="space-y-0.5 rounded-lg border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-02)] p-2 text-[10px] leading-relaxed text-[var(--cds-text-02)]">
              <p className="font-bold text-[var(--cds-text-01)]">{ar ? 'نطاق القياس' : 'Measurement scope'}</p>
              <p>
                {certaintyScope.aggregation
                  ? ar
                    ? `قرأنا ${nf(certaintyScope.aggregation.sourceRows, 0)} صفًا من مجموعتك، وجُمّعت على «${certaintyScope.aggregation.groupColumn}» إلى ${nf(certaintyScope.aggregation.groups, 0)} مجموعة، وقيس على الصفوف الداخلة فيها (${nf(certaintyScope.aggregation.groupedRows ?? certaintyScope.aggregation.sourceRows, 0)}).`
                    : `Read ${nf(certaintyScope.aggregation.sourceRows, 0)} rows from your dataset and grouped them by “${certaintyScope.aggregation.groupColumn}” into ${nf(certaintyScope.aggregation.groups, 0)} groups; the rows that entered them (${nf(certaintyScope.aggregation.groupedRows ?? certaintyScope.aggregation.sourceRows, 0)}) were measured.`
                  : ar
                    ? `بلا تجميع: قيس ${nf(certaintyScope.analysedRows, 0)} صفًّا${certaintyScope.rowCount ? ` من ${nf(certaintyScope.rowCount, 0)}` : ''}.`
                    : `No aggregation: ${nf(certaintyScope.analysedRows, 0)} rows measured${certaintyScope.rowCount ? ` of ${nf(certaintyScope.rowCount, 0)}` : ''}.`}
              </p>
              {certaintyScope.aggregation?.methods.length ? (
                <p>
                  {ar ? 'طريقة كل عمود: ' : 'Per-column method: '}
                  {certaintyScope.aggregation.methods
                    .slice(0, 6)
                    .map((item) => `${item.column} (${ar ? AGGREGATION_METHOD[item.method] : item.method})`)
                    .join(' · ')}
                  {certaintyScope.aggregation.methods.length > 6 ? ' …' : ''}
                </p>
              ) : null}
              {(certaintyScope.aggregation?.rowsWithoutGroup ?? 0) > 0 ? (
                <p className="text-amber-600">
                  • {ar
                    ? `${nf(certaintyScope.aggregation!.rowsWithoutGroup!, 0)} صفًا بلا قيمة في «${certaintyScope.aggregation!.groupColumn}» لم يدخل أي مجموعة، فهو خارج نطاق القياس.`
                    : `${nf(certaintyScope.aggregation!.rowsWithoutGroup!, 0)} rows have no value in “${certaintyScope.aggregation!.groupColumn}”; they are outside the measured scope.`}
                </p>
              ) : null}
              {certaintyScope.aggregation?.notes.map((note, index) => <p key={index}>• {note}</p>)}
              {certaintyScope.truncated || certaintyScope.aggregation?.sourceTruncated ? (
                <p className="text-amber-600">
                  • {ar
                    ? `الملف أكبر من سقف القراءة (${nf(certaintyScope.limit, 0)} صف) — القياس على الصفوف المقروءة فقط.`
                    : `File exceeds the ${nf(certaintyScope.limit, 0)}-row read cap; only read rows are measured.`}
                </p>
              ) : null}
              {certaintyScope.sampleNote ? <p>• {certaintyScope.sampleNote}</p> : null}
            </div>
          ) : null}

          {certainty ? (
            <div className="space-y-3 text-[11px]">
              {certainty.bootstrap ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={CERTAINTY_LABEL[certainty.bootstrap.verdict].tone}>
                      {CERTAINTY_LABEL[certainty.bootstrap.verdict][ar ? 'ar' : 'en']}
                    </Badge>
                    <span className="text-[var(--cds-text-03)]">
                      {certainty.bootstrap.used}/{certainty.bootstrap.samples} {ar ? 'نسخة' : 'resamples'} · {certainty.bootstrap.ms} ms
                      {certainty.bootstrap.infeasible ? ` · ${certainty.bootstrap.infeasible} ${ar ? 'غير قابلة للحلّ' : 'infeasible'}` : ''}
                    </span>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {([
                      [ar ? 'نسبة النسخ القابلة للحلّ' : 'Feasible resamples', `${(certainty.bootstrap.feasibleRate * 100).toFixed(1)}%`],
                      [ar ? 'ثبات القيود الملزِمة' : 'Binding stability', `${(certainty.bootstrap.bindingStability * 100).toFixed(1)}%`],
                      [ar ? 'ثبات بنية القرار' : 'Structure stability', `${(certainty.bootstrap.structureStability * 100).toFixed(1)}%`],
                      [ar ? 'تداخل أعلى 5 بنود' : 'Top-5 overlap', `${(certainty.bootstrap.meanTopOverlap * 100).toFixed(1)}%`],
                      [ar ? 'ثبات القرار الأول' : 'Top decision stability', `${(certainty.bootstrap.topStability * 100).toFixed(1)}%`],
                      [ar ? 'متوسط الهدف' : 'Mean objective', nf(certainty.bootstrap.objective.mean)],
                      [ar ? 'الانحراف المعياري' : 'Standard deviation', nf(certainty.bootstrap.objective.sd)],
                      [ar ? 'متوسط انحراف الهدف' : 'Mean deviation', certainty.bootstrap.meanAbsDeviationPct === null ? '—' : `${certainty.bootstrap.meanAbsDeviationPct}%`],
                    ] as Array<[string, string]>).map(([label, value]) => (
                      <div key={label} className="rounded-lg bg-[var(--cds-layer-02)] p-2">
                        <p className="text-[10px] text-[var(--cds-text-03)]">{label}</p>
                        <p className="font-bold text-[var(--cds-text-01)]">{value}</p>
                      </div>
                    ))}
                  </div>

                  <p className="text-[var(--cds-text-02)] leading-relaxed">
                    {ar ? 'نطاق 90% للهدف: ' : '90% range: '}
                    <strong>{nf(certainty.bootstrap.objective.p05)}</strong> — <strong>{nf(certainty.bootstrap.objective.p95)}</strong>
                    {' · '}{ar ? 'أسوأ' : 'worst'} {nf(certainty.bootstrap.objective.worst)} · {ar ? 'أفضل' : 'best'} {nf(certainty.bootstrap.objective.best)}
                  </p>
                  {certainty.bootstrap.notes.map((note, index) => (
                    <p key={index} className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">• {note}</p>
                  ))}
                </>
              ) : (
                <p className="text-[11px] text-[var(--cds-text-03)]">
                  {ar
                    ? 'إعادة المعاينة تحتاج نموذجًا مبنيًّا من مجموعة بيانات محفوظة (لا نموذجًا مفتوحًا فقط).'
                    : 'Bootstrap needs a model built from a saved dataset.'}
                </p>
              )}

              {certainty.rangesMeta ? (
                <p className="text-[10px] text-[var(--cds-text-03)]">
                  • {ar
                    ? `نطاقات محسوبة على ${certainty.rangesMeta.coefficients.shown} من ${certainty.rangesMeta.coefficients.total} متغيّرًا و${certainty.rangesMeta.requirements.shown} من ${certainty.rangesMeta.requirements.total} متطلبًا (الحد ${certainty.rangesMeta.coefficients.limit} و${certainty.rangesMeta.requirements.limit}) — ما خرج لم يُقَس، وليس صفرًا.`
                    : `Ranged ${certainty.rangesMeta.coefficients.shown}/${certainty.rangesMeta.coefficients.total} variables and ${certainty.rangesMeta.requirements.shown}/${certainty.rangesMeta.requirements.total} requirements (limits ${certainty.rangesMeta.coefficients.limit} and ${certainty.rangesMeta.requirements.limit}) — items outside were not measured, not zero.`}
                </p>
              ) : null}

              {certainty.coefficients.length ? (
                <div className="space-y-1">
                  <p className="font-medium text-[var(--cds-text-01)]">
                    {ar ? 'مدى تحمّل معاملات الهدف (ربح/تكلفة الوحدة)' : 'Objective coefficient ranges'}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead className="text-[var(--cds-text-03)]">
                        <tr className="border-b border-[var(--cds-border-subtle)]">
                          <th className="p-1.5 text-start font-medium">{ar ? 'المتغيّر' : 'Variable'}</th>
                          <th className="p-1.5 text-start font-medium">{ar ? 'يمكن أن ينخفض' : 'Can fall'}</th>
                          <th className="p-1.5 text-start font-medium">{ar ? 'يمكن أن يرتفع' : 'Can rise'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {certainty.coefficients.map((row) => (
                          <tr key={row.key} className="border-b border-[var(--cds-border-subtle)]/60">
                            <td className="p-1.5 text-[var(--cds-text-01)]">{row.label}</td>
                            <td className="p-1.5">{row.lowPct === null ? '—' : `${row.lowPct}%`}{row.atLimit === 'low' ? ` (${ar ? 'حدّ البحث' : 'search limit'})` : ''}</td>
                            <td className="p-1.5">{row.highPct === null ? '—' : `+${row.highPct}%`}{row.atLimit === 'high' ? ` (${ar ? 'حدّ البحث' : 'search limit'})` : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[10px] text-[var(--cds-text-03)]">
                    {ar ? 'خارج هذا المدى يتغيّر القرار نفسه (القيود الملزِمة أو الكميات الموجبة)، لا الهدف فقط.' : 'Beyond this range the decision itself changes.'}
                  </p>
                </div>
              ) : null}

              {certainty.requirements.length ? (
                <div className="space-y-1">
                  <p className="font-medium text-[var(--cds-text-01)]">
                    {ar ? 'مدى تحمّل المتطلبات (سعة/حد أدنى)' : 'Requirement ranges'}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead className="text-[var(--cds-text-03)]">
                        <tr className="border-b border-[var(--cds-border-subtle)]">
                          <th className="p-1.5 text-start font-medium">{ar ? 'المتطلب' : 'Requirement'}</th>
                          <th className="p-1.5 text-start font-medium">{ar ? 'يمكن أن ينخفض' : 'Can fall'}</th>
                          <th className="p-1.5 text-start font-medium">{ar ? 'يمكن أن يرتفع' : 'Can rise'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {certainty.requirements.map((row) => (
                          <tr key={row.key} className="border-b border-[var(--cds-border-subtle)]/60">
                            <td className="p-1.5 text-[var(--cds-text-01)]">{row.label}</td>
                            <td className="p-1.5">{row.lowPct === null ? '—' : `${row.lowPct}%`}{row.atLimit === 'low' ? ` (${ar ? 'حدّ البحث' : 'search limit'})` : ''}</td>
                            <td className="p-1.5">{row.highPct === null ? '—' : `+${row.highPct}%`}{row.atLimit === 'high' ? ` (${ar ? 'حدّ البحث' : 'search limit'})` : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              {certainty.repair ? (
                <div className="space-y-1 rounded-lg border border-[var(--cds-danger)]/40 bg-[var(--cds-danger)]/5 p-2">
                  <p className="font-bold text-[var(--cds-text-01)]">{ar ? 'أرخص إصلاح للتعارض (مسعّر)' : 'Cheapest priced repair'}</p>
                  {certainty.repair.feasible ? (
                    <>
                      <table className="w-full text-[11px]">
                        <thead className="text-[var(--cds-text-03)]">
                          <tr className="border-b border-[var(--cds-border-subtle)]">
                            <th className="p-1.5 text-start font-medium">{ar ? 'المتطلب' : 'Requirement'}</th>
                            <th className="p-1.5 text-start font-medium">{ar ? 'الإخلال' : 'Relax'}</th>
                            <th className="p-1.5 text-start font-medium">{ar ? 'من قيمته' : 'of value'}</th>
                            <th className="p-1.5 text-start font-medium">{ar ? 'الثمن' : 'Price'}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {certainty.repair.violations.map((violation) => (
                            <tr key={violation.id} className="border-b border-[var(--cds-border-subtle)]/60">
                              <td className="p-1.5 text-[var(--cds-text-01)]">{violation.label}</td>
                              <td className="p-1.5">{nf(violation.amount)}</td>
                              <td className="p-1.5">{violation.pctOfRhs}%</td>
                              <td className="p-1.5">{nf(violation.penalty, 4)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="text-[var(--cds-text-02)]">
                        {ar ? 'مجموع الثمن ' : 'Total price '}{nf(certainty.repair.penaltyTotal, 4)}
                        {' · '}{ar ? 'هدف القرار عند قبول الإصلاح ' : 'Objective at repair '}{nf(certainty.repair.objectiveAtRepair)}
                      </p>
                    </>
                  ) : (
                    <p className="text-[var(--cds-text-02)]">{ar ? 'لا إصلاح ممكن — تحقّق من حدود المتغيّرات نفسها.' : 'No repair exists; check variable bounds.'}</p>
                  )}
                  {certainty.repair.notes.map((note, index) => (
                    <p key={index} className="text-[10px] text-[var(--cds-text-03)]">• {note}</p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}

      <DecisionStatementsCard
        datasetId={datasetId}
        columns={info?.numeric || []}
        aggregation={groupColumn ? { groupColumn, weightColumn: weightColumn || undefined } : null}
        ar={ar}
      />

      {/* مختبر القرار: الحساسية، المقايضات، المعايرة، الفترات، الحلقة المغلقة، الشهادة */}
      {model ? (
        <DecisionLab
          model={model}
          datasetId={datasetId}
          template={template}
          roles={roles}
          integer={integer}
          info={info ? { labels: info.labels, numeric: info.numeric, name: info.name } : null}
          decision={result?.summary.decision || []}
          ar={ar}
          onModelCorrected={applyCorrectedModel}
        />
      ) : null}

      {/* النماذج المحفوظة */}
      {saved.length ? (
        <Card icon={Save} title={ar ? 'نماذجك المحفوظة' : 'Saved models'}>
          <ul className="space-y-1">
            {saved.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--cds-border-subtle)] px-2 py-1.5">
                <span className="text-[11px] text-[var(--cds-text-01)]">
                  {item.name} <span className="text-[var(--cds-text-03)]">· {item.variables} {ar ? 'متغيّر' : 'vars'} · {item.requirements} {ar ? 'متطلب' : 'rows'}</span>
                </span>
                <span className="flex gap-1">
                  <Btn tone="ghost" onClick={() => loadSaved(item.id)} busy={busy === `load-${item.id}`}>{ar ? 'فتح' : 'Open'}</Btn>
                  <Btn tone="danger" onClick={() => removeSaved(item.id)} busy={busy === `del-${item.id}`}>{ar ? 'حذف' : 'Delete'}</Btn>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
        </>
      )}
    </div>
  );
};

export default DecisionsPage;
