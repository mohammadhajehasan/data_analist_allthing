/**
 * «قرارك في ثلاث خطوات» — الواجهة المبسّطة لصفحة القرارات.
 *
 * الصفحة المتقدمة تبدأ من مجموعة بيانات وقالب. هذا المسار يبدأ من سؤال المستخدم
 * نفسه: ما الأعمدة (المتغيّرات)؟ ماذا يريد أن يعظّم أو يقلّل؟ وما الطلبات؟
 * ثم يبني نموذج البرمجة الخطية صريحًا — هدف ومعاملات واتجاهات متباينات — ويعرضه
 * للمستخدم قبل الحلّ، لأن قرارًا لا تُرى معادلته لا يمكن الوثوق به.
 *
 * اتجاه المتباينة لا يختاره المستخدم برمز رياضي: يختار معنى الطلب (متاح / مطلوب /
 * مطابقة) ويُشتق الرمز (≤ / ≥ / =) من ذلك المعنى. هذا هو الفرق بين «أدخل معادلة»
 * و«قل ما تحتاجه».
 */
import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, ArrowRight, Bookmark, CheckCircle2, FileDown, FileText, HelpCircle, Plus, Printer, RotateCcw, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { api } from './api';
import { Badge, Btn, Card, ErrorLine, Field, inputClass, nf } from './ui';
import { exportDecisionHtml, exportDecisionWord, printDecision, type DecisionExportInput } from './decisionExport';
import { SCENARIO_DEFINITIONS, bindingChanges, buildScenarioModel, type ScenarioDefinition } from './scenarios';

// ---------------------------------------------------------------------------
// الأنواع
// ---------------------------------------------------------------------------
type RuleKind = 'available' | 'required' | 'exact';
type Direction = 'max' | 'min';

interface VarRow {
  id: string;
  label: string;
  unit: string;
  value: string;
  upper: string;
  integer: boolean;
}

interface RuleRow {
  id: string;
  label: string;
  kind: RuleKind;
  limit: string;
  unit: string;
  usage: Record<string, string>;
}

interface SolverOutcome {
  id: string;
  label: string;
  op: string;
  rhs: number;
  unit?: string;
  required: number;
  achieved: number;
  slack: number;
  binding: boolean;
  shadowPrice: number | null;
  met: boolean;
}

interface SolverSummary {
  modelName: string;
  direction: Direction;
  objectiveLabel: string;
  status: 'optimal' | 'feasible' | 'infeasible' | 'unbounded' | 'time_limit' | 'error';
  objective: number | null;
  ms: number;
  requirements: SolverOutcome[];
  ranked: SolverOutcome[];
  decision: Array<{ key: string; label: string; unit?: string; value: number; share: number }>;
  bindingCount: number;
  hardCount: number;
  conflict: { requirements: string[]; text: string } | null;
}

interface SolverResponse {
  summary: SolverSummary;
  narrative?: { headline?: string; paragraphs?: string[]; nextSteps?: string[] };
}

/** نتيجة سيناريو واحد: تعريف التغيير والحلّ المقابل، أو سبب فشله. */
interface ScenarioOutcome {
  definition: ScenarioDefinition;
  summary: SolverSummary | null;
  error?: string;
}

/** نسخة مُجمّدة من قرار محلول: تُقارن معها بعد تغيير رقم أو طلب واحد. */
interface DecisionSnapshot {
  savedAt: string;
  decisionName: string;
  objectiveLabel: string;
  objectiveValue: number | null;
  statusText: string;
  variables: { id: string; label: string; unit?: string; value: number }[];
  requirements: {
    id: string;
    label: string;
    equation: string;
    binding: boolean;
    slack: number | null;
    shadowPrice: number | null;
  }[];
}

const KIND_LABEL: Record<RuleKind, { ar: string; en: string; op: '<=' | '>=' | '='; hintAr: string; hintEn: string }> = {
  available: {
    ar: 'متاح (لا نتجاوز)', en: 'Available (at most)', op: '<=',
    hintAr: 'سعة أو ميزانية أو مخزون محدود — لا يمكن استهلاك أكثر منه.',
    hintEn: 'A capacity, budget or stock you cannot exceed.',
  },
  required: {
    ar: 'مطلوب (لا يقل عن)', en: 'Required (at least)', op: '>=',
    hintAr: 'التزام أو حد أدنى يجب تلبيته — طلب عملاء أو تغطية وردية.',
    hintEn: 'A commitment or minimum that must be met.',
  },
  exact: {
    ar: 'مطابقة تامة', en: 'Exactly', op: '=',
    hintAr: 'الكمية المطلوبة بالضبط، لا أكثر ولا أقل.',
    hintEn: 'The exact amount required — no more, no less.',
  },
};

const uid = () => Math.random().toString(36).slice(2, 9);

const num = (value: string): number => {
  const parsed = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : NaN;
};

const emptyVar = (label: string, value = ''): VarRow => ({ id: uid(), label, unit: '', value, upper: '', integer: false });
const emptyRule = (label: string, limit = ''): RuleRow => ({ id: uid(), label, kind: 'available', limit, unit: '', usage: {} });

// ---------------------------------------------------------------------------
// أمثلة جاهزة: تملأ النموذج كاملًا بضغطة واحدة بدل شرح طويل
// ---------------------------------------------------------------------------
interface Preset {
  id: string;
  titleAr: string;
  titleEn: string;
  nameAr: string;
  direction: Direction;
  objectiveAr: string;
  objectiveEn: string;
  vars: Array<{ label: string; unit: string; value: string; upper?: string; integer?: boolean }>;
  rules: Array<{ label: string; kind: RuleKind; limit: string; unit: string; usage: number[] }>;
}

const PRESETS: Preset[] = [
  {
    id: 'production',
    titleAr: 'مزيج الإنتاج',
    titleEn: 'Production mix',
    nameAr: 'أقصى ربح من مزيج الإنتاج',
    direction: 'max',
    objectiveAr: 'إجمالي الربح',
    objectiveEn: 'Total profit',
    vars: [
      { label: 'لابتوب', unit: 'جهاز', value: '100' },
      { label: 'هاتف', unit: 'جهاز', value: '60' },
    ],
    rules: [
      { label: 'ساعات التجميع المتاحة', kind: 'available', limit: '1200', unit: 'ساعة', usage: [3, 2] },
      { label: 'الشاشات المتاحة', kind: 'available', limit: '800', unit: 'شاشة', usage: [1, 1] },
      { label: 'أدنى كمية مطلوبة من الهواتف', kind: 'required', limit: '150', unit: 'جهاز', usage: [0, 1] },
    ],
  },
  {
    id: 'budget',
    titleAr: 'توزيع ميزانية',
    titleEn: 'Budget allocation',
    nameAr: 'أعلى عائد على ميزانية التسويق',
    direction: 'max',
    objectiveAr: 'العائد المتوقع',
    objectiveEn: 'Expected return',
    vars: [
      { label: 'حملات البحث', unit: 'ألف', value: '5' },
      { label: 'وسائل التواصل', unit: 'ألف', value: '4' },
      { label: 'البريد الإلكتروني', unit: 'ألف', value: '6' },
    ],
    rules: [
      { label: 'الميزانية المتاحة', kind: 'available', limit: '60', unit: 'ألف', usage: [1, 1, 1] },
      { label: 'أدنى إنفاق على البحث', kind: 'required', limit: '10', unit: 'ألف', usage: [1, 0, 0] },
      { label: 'أدنى إنفاق على البريد', kind: 'required', limit: '5', unit: 'ألف', usage: [0, 0, 1] },
    ],
  },
  {
    id: 'shifts',
    titleAr: 'جدولة ورديات',
    titleEn: 'Shift staffing',
    nameAr: 'أقل تكلفة لتغطية الورديات',
    direction: 'min',
    objectiveAr: 'إجمالي التكلفة',
    objectiveEn: 'Total cost',
    vars: [
      { label: 'وردية صباحية', unit: 'موظف', value: '1800' },
      { label: 'وردية مسائية', unit: 'موظف', value: '2100' },
      { label: 'وردية ليلية', unit: 'موظف', value: '2600' },
    ],
    rules: [
      { label: 'تغطية الصباح المطلوبة', kind: 'required', limit: '8', unit: 'موظف', usage: [1, 0, 0] },
      { label: 'تغطية المساء المطلوبة', kind: 'required', limit: '6', unit: 'موظف', usage: [0, 1, 0] },
      { label: 'تغطية الليل المطلوبة', kind: 'required', limit: '4', unit: 'موظف', usage: [0, 0, 1] },
      { label: 'إجمالي الموظفين المتاحين', kind: 'available', limit: '20', unit: 'موظف', usage: [1, 1, 1] },
    ],
  },
];

function presetToState(preset: Preset): { vars: VarRow[]; rules: RuleRow[] } {
  const vars = preset.vars.map((v) => ({
    id: uid(), label: v.label, unit: v.unit, value: v.value, upper: v.upper || '', integer: v.integer === true,
  }));
  const rules = preset.rules.map((r) => ({
    id: uid(), label: r.label, kind: r.kind, limit: r.limit, unit: r.unit,
    usage: Object.fromEntries(vars.map((v, i) => [v.id, String(r.usage[i] ?? 0)])),
  }));
  return { vars, rules };
}

// ---------------------------------------------------------------------------
// الصفحة
// ---------------------------------------------------------------------------
export const GuidedDecision: React.FC = () => {
  const { language } = useApp();
  const ar = language === 'ar';
  const initial = useMemo(() => presetToState(PRESETS[0]), []);

  const [decision, setDecision] = useState(ar ? PRESETS[0].nameAr : 'Maximum profit from the production mix');
  const [direction, setDirection] = useState<Direction>('max');
  const [objectiveLabel, setObjectiveLabel] = useState(ar ? PRESETS[0].objectiveAr : PRESETS[0].objectiveEn);
  const [vars, setVars] = useState<VarRow[]>(initial.vars);
  const [rules, setRules] = useState<RuleRow[]>(initial.rules);
  const [result, setResult] = useState<SolverResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<string | null>(PRESETS[0].id);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<DecisionSnapshot | null>(null);
  const [scenarioPct, setScenarioPct] = useState('10');
  const [scenarios, setScenarios] = useState<ScenarioOutcome[] | null>(null);
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const [scenarioError, setScenarioError] = useState<string | null>(null);

  const applyPreset = (preset: Preset) => {
    const next = presetToState(preset);
    setVars(next.vars);
    setRules(next.rules);
    setDirection(preset.direction);
    setDecision(ar ? preset.nameAr : preset.titleEn);
    setObjectiveLabel(ar ? preset.objectiveAr : preset.objectiveEn);
    setPresetId(preset.id);
    setResult(null);
    setError(null);
    setScenarios(null);
    setScenarioError(null);
  };

  const addVar = () => {
    const created = emptyVar(ar ? `عمود ${vars.length + 1}` : `Column ${vars.length + 1}`);
    setVars((current) => [...current, created]);
    // A new decision variable starts at zero usage in every existing request.
    setRules((current) => current.map((rule) => ({ ...rule, usage: { ...rule.usage, [created.id]: '0' } })));
  };

  const removeVar = (id: string) => {
    setVars((current) => current.filter((v) => v.id !== id));
    setRules((current) => current.map((rule) => {
      const usage = { ...rule.usage };
      delete usage[id];
      return { ...rule, usage };
    }));
  };

  const updateRule = (id: string, patch: Partial<RuleRow>) =>
    setRules((current) => current.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));

  const ruleToTerms = (rule: RuleRow) =>
    vars.map((v) => ({ variable: v.id, coefficient: num(rule.usage[v.id] ?? '0') }))
      .filter((term) => Number.isFinite(term.coefficient) && term.coefficient !== 0);

  const validation = useMemo(() => {
    if (vars.length === 0) return ar ? 'أضف عمودًا واحدًا على الأقل — كل عمود متغيّر قرار.' : 'Add at least one column.';
    for (const v of vars) {
      if (!v.label.trim()) return ar ? 'كل عمود يحتاج اسمًا واضحًا.' : 'Every column needs a name.';
      if (!Number.isFinite(num(v.value)) || num(v.value) === 0) {
        return ar ? `«${v.label}»: أدخل ربحًا أو تكلفة لكل وحدة (رقم غير صفر).` : `"${v.label}": enter a per-unit profit or cost (non-zero).`;
      }
      if (v.upper.trim() && (!Number.isFinite(num(v.upper)) || num(v.upper) < 0)) {
        return ar ? `«${v.label}»: الحد الأعلى رقم موجب.` : `"${v.label}": the upper limit must be a positive number.`;
      }
    }
    for (const rule of rules) {
      if (!Number.isFinite(num(rule.limit))) {
        return ar ? `«${rule.label || 'طلب'}»: أدخل الكمية المتاحة أو المطلوبة.` : `"${rule.label || 'request'}": enter the available or required amount.`;
      }
      if (ruleToTerms(rule).length === 0) {
        return ar ? `«${rule.label || 'طلب'}»: حدّد استهلاك كل عمود لهذا الطلب.` : `"${rule.label || 'request'}": set how much each column uses.`;
      }
    }
    const terms = vars.filter((v) => num(v.value) !== 0);
    if (terms.length === 0) return ar ? 'الهدف بلا معاملات — لا شيء لتعظيمه.' : 'The objective has no coefficients.';
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vars, rules, ar]);

  const buildModel = () => ({
    name: decision.trim() || (ar ? 'قرار جديد' : 'New decision'),
    direction,
    objectiveLabel: objectiveLabel.trim() || (direction === 'max' ? (ar ? 'القيمة' : 'Value') : (ar ? 'التكلفة' : 'Cost')),
    objectiveTerms: vars.map((v) => ({ variable: v.id, coefficient: num(v.value) })).filter((t) => t.coefficient !== 0),
    variables: vars.map((v, index) => ({
      key: v.id,
      label: v.label.trim() || `x${index + 1}`,
      unit: v.unit.trim() || undefined,
      integer: v.integer,
      lower: 0,
      ...(v.upper.trim() ? { upper: num(v.upper) } : {}),
    })),
    requirements: rules.map((rule, index) => ({
      id: `r${index + 1}`,
      label: rule.label.trim() || (ar ? `طلب ${index + 1}` : `Request ${index + 1}`),
      op: KIND_LABEL[rule.kind].op,
      rhs: num(rule.limit),
      unit: rule.unit.trim() || undefined,
      priority: 'hard' as const,
      terms: ruleToTerms(rule),
      source: 'guided',
    })),
    notes: [ar ? 'نموذج برمجة خطية مبني من أعمدة المستخدم وطلباته؛ الاتجاه مشتق من معنى الطلب.' : 'Linear program built from the user columns and requests; inequality direction is derived from the request meaning.'],
  });

  const solve = async () => {
    if (validation) { setError(validation); return; }
    setBusy(true);
    setError(null);
    try {
      const response = await api<SolverResponse>('/api/decisions/solve', {
        model: buildModel(),
        options: { timeLimitSec: 10, mipGap: 1e-4 },
      });
      setResult(response);
      // أي حلّ جديد يجعل سيناريوهات الحلّ السابق قديمة — لا تُعرض أرقامها.
      setScenarios(null);
      setScenarioError(null);
    } catch (e) {
      setError((e as Error).message);
      setResult(null);
      setScenarios(null);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    const next = presetToState(PRESETS[0]);
    setVars(next.vars);
    setRules(next.rules);
    setDirection('max');
    setDecision(ar ? PRESETS[0].nameAr : PRESETS[0].titleEn);
    setObjectiveLabel(ar ? PRESETS[0].objectiveAr : PRESETS[0].objectiveEn);
    setPresetId(PRESETS[0].id);
    setResult(null);
    setError(null);
    setScenarios(null);
    setScenarioError(null);
  };

  /**
   * حلّ ثلاثة بدائل حتمية للنموذج الحالي (سعة ‑/طلب +/هامش ‑). كل بديل
   * يُحلّ على الخادم بنفس المحرّك، فلا تُخترع أرقام في الواجهة.
   */
  const runScenarios = async () => {
    if (!summary) return;
    const percent = Number(scenarioPct);
    if (!Number.isFinite(percent) || percent <= 0 || percent >= 90) {
      setScenarioError(ar ? 'أدخل نسبة بين 1 و89.' : 'Enter a percentage between 1 and 89.');
      return;
    }
    setScenarioBusy(true);
    setScenarioError(null);
    try {
      const model = buildModel();
      const outcomes = await Promise.all(
        SCENARIO_DEFINITIONS.map(async (definition): Promise<ScenarioOutcome> => {
          try {
            const response = await api<SolverResponse>('/api/decisions/solve', {
              model: buildScenarioModel(model as any, definition.kind, percent),
              options: { timeLimitSec: 10, mipGap: 1e-4 },
            });
            return { definition, summary: response.summary };
          } catch (e) {
            return { definition, summary: null, error: (e as Error).message };
          }
        }),
      );
      setScenarios(outcomes);
    } finally {
      setScenarioBusy(false);
    }
  };

  const directionWord = direction === 'max' ? (ar ? 'نُعظّم' : 'maximize') : (ar ? 'نُقلّل' : 'minimize');
  const varLabel = (id: string) => vars.find((v) => v.id === id)?.label || id;
  const fmtCoef = (coefficient: number) => (coefficient === 1 ? '' : `${nf(coefficient, 4)}×`);
  const opSymbol = (op: '<=' | '>=' | '=') => (op === '<=' ? '≤' : op === '>=' ? '≥' : '=');

  const summary = result?.summary;
  const statusTone = summary?.status === 'optimal' ? 'ok' : summary?.status === 'feasible' || summary?.status === 'time_limit' ? 'warn' : 'bad';
  const statusText = summary
    ? summary.status === 'optimal'
      ? (ar ? 'أمثل مُثبَت' : 'Proven optimal')
      : summary.status === 'infeasible'
        ? (ar ? 'الطلبات متعارضة' : 'Infeasible')
        : summary.status === 'unbounded'
          ? (ar ? 'بلا حد أعلى' : 'Unbounded')
          : summary.status === 'time_limit'
            ? (ar ? 'أفضل حلّ ضمن المهلة' : 'Best within limit')
            : summary.status
    : '';

  const equationText = (rule: RuleRow) => {
    const lhs = ruleToTerms(rule)
      .map((term, index) => `${index ? ' + ' : ''}${fmtCoef(term.coefficient)}${varLabel(term.variable)}`)
      .join('') || '—';
    const rhs = Number.isFinite(num(rule.limit)) ? nf(num(rule.limit)) : '—';
    return `${lhs} ${opSymbol(KIND_LABEL[rule.kind].op)} ${rhs}${rule.unit ? ` ${rule.unit}` : ''}`;
  };

  const notifyExport = (message: string) => {
    setExportNotice(message);
    setTimeout(() => setExportNotice(null), 3200);
  };

  /** Payload one source of truth: the same model + solver result shown on screen. */
  const buildExportInput = (): DecisionExportInput | null => {
    if (!summary) return null;
    const objectiveText = `${direction === 'max' ? (ar ? 'تعظيم' : 'Maximize') : (ar ? 'تقليل' : 'Minimize')} ${objectiveLabel || (ar ? 'الهدف' : 'Objective')} = ${vars
      .map((variable, index) => `${index ? ' + ' : ''}${fmtCoef(num(variable.value) || 0)}${variable.label || `x${index + 1}`}`)
      .join('') || '—'}`;

    return {
      isAr: ar,
      title: decision.trim() || (ar ? 'قرار برمجي' : 'Decision'),
      direction,
      objectiveLabel: summary.objectiveLabel || objectiveLabel,
      objectiveEquation: objectiveText,
      constraintLines: rules.map(equationText),
      nonNegativityLine: `${vars.map((variable) => variable.label || 'x').join(', ')} ≥ 0`,
      variables: vars.map((variable) => ({
        label: variable.label || variable.id,
        unit: variable.unit,
        coefficient: num(variable.value),
        value: summary.decision.find((line) => line.key === variable.id)?.value ?? 0,
        upper: variable.upper,
        integer: variable.integer,
      })),
      requirements: rules.map((rule, index) => {
        const outcome = summary.requirements.find((item) => item.id === `r${index + 1}`);
        return {
          label: rule.label || (ar ? `طلب ${index + 1}` : `Request ${index + 1}`),
          op: KIND_LABEL[rule.kind].op,
          rhs: num(rule.limit),
          unit: rule.unit,
          equation: equationText(rule),
          kindLabel: ar ? KIND_LABEL[rule.kind].ar : KIND_LABEL[rule.kind].en,
          binding: Boolean(outcome?.binding),
          slack: outcome?.slack ?? null,
          shadowPrice: outcome?.shadowPrice ?? null,
        };
      }),
      objectiveValue: summary.objective,
      statusText,
      narrative: result?.narrative?.paragraphs,
      generatedAt: new Date().toLocaleString(ar ? 'ar' : 'en'),
    };
  };

  const handleExportHtml = () => {
    const input = buildExportInput();
    if (!input) return;
    exportDecisionHtml(input);
    notifyExport(ar ? 'تم تنزيل القرار كملف HTML.' : 'Decision downloaded as HTML.');
  };

  const handleExportWord = () => {
    const input = buildExportInput();
    if (!input) return;
    exportDecisionWord(input);
    notifyExport(ar ? 'تم تنزيل نسخة Word قابلة للتحرير.' : 'Editable Word copy downloaded.');
  };

  const handlePrintDecision = () => {
    const input = buildExportInput();
    if (!input) return;
    const opened = printDecision(input);
    notifyExport(opened
      ? (ar ? 'فُتحت نسخة الطباعة — اختر «حفظ PDF».' : 'Print view opened — choose “Save as PDF”.')
      : (ar ? 'حُجب فتح النافذة — نُزّل الملف بدلًا منها.' : 'Popup blocked — the file was downloaded instead.'));
  };

  /** نسخة مجمّدة من القرار الحالي — الحلّ والقيم والطلبات الملزِمة كما هي الآن. */
  const makeSnapshot = (): DecisionSnapshot | null => {
    if (!summary) return null;
    return {
      savedAt: new Date().toLocaleTimeString(ar ? 'ar' : 'en', { hour: '2-digit', minute: '2-digit' }),
      decisionName: decision.trim() || (ar ? 'قرار برمجي' : 'Decision'),
      objectiveLabel: summary.objectiveLabel || objectiveLabel,
      objectiveValue: summary.objective,
      statusText,
      variables: vars.map((variable) => ({
        id: variable.id,
        label: variable.label || variable.id,
        unit: variable.unit,
        value: summary.decision.find((line) => line.key === variable.id)?.value ?? 0,
      })),
      requirements: rules.map((rule, index) => {
        const outcome = summary.requirements.find((item) => item.id === `r${index + 1}`);
        return {
          id: `r${index + 1}`,
          label: rule.label || (ar ? `طلب ${index + 1}` : `Request ${index + 1}`),
          equation: equationText(rule),
          binding: Boolean(outcome?.binding),
          slack: outcome?.slack ?? null,
          shadowPrice: outcome?.shadowPrice ?? null,
        };
      }),
    };
  };

  const handleSaveSnapshot = () => {
    const snapshot = makeSnapshot();
    if (!snapshot) return;
    setBaseline(snapshot);
    notifyExport(ar
      ? 'حُفظت نسخة القرار — غيّر رقمًا أو طلبًا ثم أعد الحلّ للمقارنة.'
      : 'Decision saved — change a number or request, then solve again to compare.');
  };

  // المقارنة تُحسب دائمًا من الحلّ المعروض حاليًا مقابل النسخة المحفوظة.
  const comparison = useMemo(() => {
    if (!baseline) return null;
    const currentValue = (id: string) => summary?.decision.find((line) => line.key === id)?.value ?? null;
    const variableRows = vars.map((variable) => {
      const before = baseline.variables.find((item) => item.id === variable.id)?.value ?? 0;
      const after = currentValue(variable.id);
      return {
        id: variable.id,
        label: variable.label || variable.id,
        unit: variable.unit,
        before,
        after,
        delta: after === null ? null : after - before,
      };
    });
    const requirementRows = rules.map((rule, index) => {
      const id = `r${index + 1}`;
      const before = baseline.requirements.find((item) => item.id === id);
      const after = summary?.requirements.find((item) => item.id === id);
      return {
        id,
        label: rule.label || (ar ? `طلب ${index + 1}` : `Request ${index + 1}`),
        equation: equationText(rule),
        beforeBinding: Boolean(before?.binding),
        afterBinding: Boolean(after?.binding),
        afterShadow: after?.shadowPrice ?? null,
      };
    });
    const objectiveBefore = baseline.objectiveValue;
    const objectiveAfter = summary?.objective ?? null;
    const delta = objectiveBefore !== null && objectiveAfter !== null ? objectiveAfter - objectiveBefore : null;
    return {
      variableRows,
      becameBinding: requirementRows.filter((row) => row.afterBinding && !row.beforeBinding),
      lostBinding: requirementRows.filter((row) => row.beforeBinding && !row.afterBinding),
      objectiveBefore,
      objectiveAfter,
      delta,
      percent: delta !== null && objectiveBefore ? (delta / Math.abs(objectiveBefore)) * 100 : null,
    };
  }, [baseline, summary, vars, rules, ar]);

  const objectiveBetter = comparison?.delta !== null && comparison?.delta !== undefined
    ? (direction === 'max' ? comparison.delta > 0 : comparison.delta < 0)
    : null;
  const signed = (value: number) => `${value > 0 ? '+' : ''}${nf(value, 2)}`;

  const scenarioStatusLabel = (outcome: ScenarioOutcome): string => {
    if (!outcome.summary) return ar ? 'فشل' : 'Failed';
    switch (outcome.summary.status) {
      case 'optimal': return ar ? 'أمثل' : 'Optimal';
      case 'infeasible': return ar ? 'متعارض' : 'Infeasible';
      case 'unbounded': return ar ? 'بلا حد' : 'Unbounded';
      case 'time_limit': return ar ? 'ضمن المهلة' : 'Time limit';
      default: return ar ? 'خطأ' : 'Error';
    }
  };

  /** أشدّ سيناريو أثرًا + الطلب الذي صار ملزمًا بسببه — جملة واحدة قابلة للتنفيذ. */
  const scenarioInsight = useMemo(() => {
    if (!scenarios || !summary || summary.objective === null) return null;
    const solved = scenarios.filter(
      (outcome): outcome is ScenarioOutcome & { summary: SolverSummary } =>
        Boolean(outcome.summary) && outcome.summary!.status === 'optimal' && outcome.summary!.objective !== null,
    );
    if (solved.length === 0) return null;
    const deltas = solved.map(outcome => ({
      outcome,
      delta: (outcome.summary.objective as number) - (summary.objective as number),
    }));
    const worst = deltas.reduce((current, candidate) => {
      if (direction === 'max') return candidate.delta < current.delta ? candidate : current;
      return candidate.delta > current.delta ? candidate : current;
    });
    return {
      title: ar ? worst.outcome.definition.titleAr : worst.outcome.definition.titleEn,
      delta: worst.delta,
      changes: bindingChanges(summary.requirements, worst.outcome.summary.requirements),
    };
  }, [scenarios, summary, direction, ar]);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
      {/* ------------------------------------------------------------------ */}
      {/* باني القرار */}
      {/* ------------------------------------------------------------------ */}
      <div className="space-y-4">
        <div className="rounded-xl border border-[var(--cds-interactive-01)]/30 bg-[var(--cds-interactive-01)]/5 p-3">
          <div className="flex items-start gap-2">
            <Wand2 size={16} className="mt-0.5 shrink-0 text-[var(--cds-interactive-01)]" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-[var(--cds-text-01)]">
                {ar ? 'ثلاث خطوات فقط: الأعمدة ← الطلبات ← القرار' : 'Three steps: columns → requests → decision'}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--cds-text-02)]">
                {ar
                  ? 'كل عمود تضيفه يصبح متغيّرًا في المعادلة. تكتب طلباتك بلغتك (متاح / مطلوب)، والمنصة تحوّلها إلى متباينات باتجاه صحيح وتختار القيم التي تحقّق أفضل نتيجة.'
                  : 'Every column you add becomes a variable. You state requests in plain language (available / required); the platform turns them into inequalities with the right direction and picks the best values.'}
              </p>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                aria-pressed={presetId === preset.id}
                className={`rounded-md border px-2 py-1 text-[10px] font-bold transition ${
                  presetId === preset.id
                    ? 'border-[var(--cds-interactive-01)] bg-[var(--cds-interactive-01)] text-white'
                    : 'border-[var(--cds-border-subtle)] text-[var(--cds-text-02)] hover:bg-[var(--cds-layer-02)]'
                }`}
              >
                {ar ? preset.titleAr : preset.titleEn}
              </button>
            ))}
            <button
              type="button"
              onClick={reset}
              className="ms-auto inline-flex items-center gap-1 rounded-md border border-[var(--cds-border-subtle)] px-2 py-1 text-[10px] text-[var(--cds-text-02)] hover:bg-[var(--cds-layer-02)]"
            >
              <RotateCcw size={10} /> {ar ? 'إعادة الضبط' : 'Reset'}
            </button>
          </div>
        </div>

        {/* 1 — المتغيّرات */}
        <Card
          step={1}
          title={ar ? 'الأعمدة (المتغيّرات)' : 'Columns (variables)'}
          hint={ar ? 'كل صف هو قرار فرعي: منتج، مشروع، قناة، وردية… والرقم هو ما تكسبه أو تدفعه لكل وحدة.' : 'Each row is a sub-decision (product, project, channel, shift); the number is what you earn or pay per unit.'}
        >
          <div className="space-y-2">
            <div className="hidden gap-2 px-1 text-[10px] font-bold text-[var(--cds-text-03)] sm:grid sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.7fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto]">
              <span>{ar ? 'العمود' : 'Column'}</span>
              <span>{ar ? 'الوحدة' : 'Unit'}</span>
              <span>{direction === 'max' ? (ar ? 'الربح/الوحدة' : 'Profit/unit') : (ar ? 'التكلفة/الوحدة' : 'Cost/unit')}</span>
              <span>{ar ? 'حد أعلى (اختياري)' : 'Max (optional)'}</span>
              <span />
            </div>
            {vars.map((v) => (
              <div key={v.id} className="grid gap-2 rounded-lg border border-[var(--cds-border-subtle)] p-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.7fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto] sm:items-center sm:border-0 sm:p-1">
                <input
                  className={inputClass}
                  value={v.label}
                  placeholder={ar ? 'اسم العمود' : 'Column name'}
                  onChange={(e) => setVars((current) => current.map((row) => (row.id === v.id ? { ...row, label: e.target.value } : row)))}
                />
                <input
                  className={inputClass}
                  value={v.unit}
                  placeholder={ar ? 'وحدة' : 'unit'}
                  onChange={(e) => setVars((current) => current.map((row) => (row.id === v.id ? { ...row, unit: e.target.value } : row)))}
                />
                <input
                  className={inputClass}
                  inputMode="decimal"
                  value={v.value}
                  placeholder="0"
                  onChange={(e) => setVars((current) => current.map((row) => (row.id === v.id ? { ...row, value: e.target.value } : row)))}
                />
                <input
                  className={inputClass}
                  inputMode="decimal"
                  value={v.upper}
                  placeholder={ar ? 'بلا حد' : 'no limit'}
                  onChange={(e) => setVars((current) => current.map((row) => (row.id === v.id ? { ...row, upper: e.target.value } : row)))}
                />
                <button
                  type="button"
                  onClick={() => removeVar(v.id)}
                  className="justify-self-end rounded-md p-1.5 text-[var(--cds-text-03)] transition hover:bg-red-500/10 hover:text-red-500"
                  aria-label={ar ? 'حذف العمود' : 'Remove column'}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <Btn tone="ghost" onClick={addVar}><Plus size={13} /> {ar ? 'أضف عمودًا' : 'Add column'}</Btn>
              <label className="flex items-center gap-2 text-[10px] text-[var(--cds-text-02)]">
                <input type="checkbox" checked={vars.every((v) => v.integer && vars.length > 0)} onChange={(e) => setVars((current) => current.map((v) => ({ ...v, integer: e.target.checked })))} />
                {ar ? 'كميات صحيحة (لا تُجزّأ)' : 'Integer quantities'}
              </label>
            </div>
          </div>
        </Card>

        {/* 2 — الطلبات */}
        <Card
          step={2}
          title={ar ? 'الطلبات (القيود)' : 'Requests (constraints)'}
          hint={ar ? 'لا تكتب رموزًا: قل هل الكمية متاحة كحد أعلى، أم مطلوبة كحد أدنى. الاتجاه يُشتق من المعنى.' : 'No symbols to write: say whether the amount is an available maximum or a required minimum. Direction follows the meaning.'}
        >
          <div className="space-y-2">
            {rules.map((rule) => {
              const kind = KIND_LABEL[rule.kind];
              return (
                <div key={rule.id} className="space-y-2 rounded-lg border border-[var(--cds-border-subtle)] p-2">
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,0.6fr)_auto]">
                    <input
                      className={inputClass}
                      value={rule.label}
                      placeholder={ar ? 'اسم الطلب' : 'Request name'}
                      onChange={(e) => updateRule(rule.id, { label: e.target.value })}
                    />
                    <select
                      className={inputClass}
                      value={rule.kind}
                      onChange={(e) => updateRule(rule.id, { kind: e.target.value as RuleKind })}
                    >
                      {(Object.keys(KIND_LABEL) as RuleKind[]).map((key) => (
                        <option key={key} value={key}>{ar ? KIND_LABEL[key].ar : KIND_LABEL[key].en}</option>
                      ))}
                    </select>
                    <input
                      className={inputClass}
                      inputMode="decimal"
                      value={rule.limit}
                      placeholder={ar ? 'الكمية' : 'Amount'}
                      onChange={(e) => updateRule(rule.id, { limit: e.target.value })}
                    />
                    <input
                      className={inputClass}
                      value={rule.unit}
                      placeholder={ar ? 'وحدة' : 'unit'}
                      onChange={(e) => updateRule(rule.id, { unit: e.target.value })}
                    />
                    <button
                      type="button"
                      onClick={() => setRules((current) => current.filter((row) => row.id !== rule.id))}
                      className="justify-self-end rounded-md p-1.5 text-[var(--cds-text-03)] transition hover:bg-red-500/10 hover:text-red-500"
                      aria-label={ar ? 'حذف الطلب' : 'Remove request'}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <p className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">{ar ? kind.hintAr : kind.hintEn}</p>
                  <div className="flex flex-wrap items-end gap-2">
                    {vars.map((v) => (
                      <label key={v.id} className="w-[110px] space-y-1">
                        <span className="block truncate text-[10px] text-[var(--cds-text-03)]" title={v.label}>
                          {ar ? 'استهلاك' : 'uses'} · {v.label || '—'}
                        </span>
                        <input
                          className={inputClass}
                          inputMode="decimal"
                          value={rule.usage[v.id] ?? '0'}
                          onChange={(e) => updateRule(rule.id, { usage: { ...rule.usage, [v.id]: e.target.value } })}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
            <Btn
              tone="ghost"
              onClick={() => setRules((current) => [...current, { ...emptyRule(ar ? `طلب ${current.length + 1}` : `Request ${current.length + 1}`), usage: Object.fromEntries(vars.map((v) => [v.id, '1'])) }])}
            >
              <Plus size={13} /> {ar ? 'أضف طلبًا' : 'Add request'}
            </Btn>
          </div>
        </Card>

        {/* 3 — الهدف */}
        <Card
          step={3}
          title={ar ? 'ما الذي تريد تحقيقه؟' : 'What do you want to achieve?'}
          hint={ar ? 'الهدف هو طلبك الأساسي: أعلى ربح، أقل تكلفة، أعلى تغطية…' : 'The objective is your main request: highest profit, lowest cost, highest coverage…'}
        >
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Field label={ar ? 'اسم القرار' : 'Decision name'}>
              <input className={inputClass} value={decision} onChange={(e) => setDecision(e.target.value)} placeholder={ar ? 'مثال: أقصى ربح من خطوط الإنتاج' : 'e.g. Maximum profit from the production lines'} />
            </Field>
            <Field label={ar ? 'ما نفعله بالهدف' : 'Objective direction'}>
              <select className={inputClass} value={direction} onChange={(e) => setDirection(e.target.value as Direction)}>
                <option value="max">{ar ? 'تعظيم (أعلى ربح / عائد / تغطية)' : 'Maximize (profit / return / coverage)'}</option>
                <option value="min">{ar ? 'تقليل (أقل تكلفة / هدر / زمن)' : 'Minimize (cost / waste / time)'}</option>
              </select>
            </Field>
            <Field label={ar ? 'اسم الهدف كما يظهر في القرار' : 'Objective label shown in the result'}>
              <input className={inputClass} value={objectiveLabel} onChange={(e) => setObjectiveLabel(e.target.value)} placeholder={ar ? 'إجمالي الربح' : 'Total profit'} />
            </Field>
            <div className="flex items-end">
              <p className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                {ar
                  ? `نحن ${directionWord} «${objectiveLabel || 'الهدف'}» مع الالتزام بكل الطلبات أعلاه، ولن تكون أي كمية سالبة.`
                  : `We ${directionWord} "${objectiveLabel || 'the objective'}" subject to every request above, with no negative quantity.`}
              </p>
            </div>
          </div>
        </Card>

        <ErrorLine message={validation || error} />

        <div className="flex flex-wrap items-center gap-2">
          <Btn onClick={solve} busy={busy}>
            <Sparkles size={14} /> {ar ? 'اتخذ القرار' : 'Decide'}
          </Btn>
          <span className="text-[10px] text-[var(--cds-text-03)]">
            {ar ? 'يُحلّ النموذج بمحرّك HiGHS ويُثبت إن كان الحلّ أمثل.' : 'Solved with HiGHS; optimality is proven, not guessed.'}
          </span>
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* النتيجة + المعادلات */}
      {/* ------------------------------------------------------------------ */}
      <div className="space-y-4">
        <Card title={ar ? 'المعادلات التي ستُحلّ' : 'The equations being solved'} icon={HelpCircle}>
          <div className="rounded-lg bg-[var(--cds-layer-02)] p-3 text-[11px] leading-relaxed" dir={ar ? 'rtl' : 'ltr'}>
            <p className="font-bold text-[var(--cds-text-01)]">
              {direction === 'max' ? (ar ? 'تعظيم' : 'Maximize') : (ar ? 'تقليل' : 'Minimize')} {objectiveLabel || '—'} =
              {' '}
              {vars.length === 0
                ? '—'
                : vars.map((v, i) => `${i ? ' + ' : ''}${fmtCoef(num(v.value) || 0)}${v.label || `x${i + 1}`}`).join('')}
            </p>
            <div className="mt-2 space-y-1 text-[var(--cds-text-02)]">
              {rules.length === 0 ? <p>{ar ? 'لا توجد طلبات بعد — القرار بلا قيود.' : 'No requests yet — unconstrained.'}</p> : null}
              {rules.map((rule) => (
                <p key={rule.id}>
                  {ruleToTerms(rule).map((term, i) => `${i ? ' + ' : ''}${fmtCoef(term.coefficient)}${varLabel(term.variable)}`).join('') || '—'}
                  {' '}
                  <strong className="text-[var(--cds-text-01)]">{opSymbol(KIND_LABEL[rule.kind].op)}</strong>{' '}
                  {Number.isFinite(num(rule.limit)) ? nf(num(rule.limit)) : '—'}
                  {rule.unit ? ` ${rule.unit}` : ''}
                  <span className="text-[var(--cds-text-03)]"> · {rule.label || (ar ? 'طلب' : 'request')}</span>
                </p>
              ))}
              <p className="text-[var(--cds-text-03)]">
                {vars.map((v) => v.label || 'x').join(', ')} ≥ 0
              </p>
            </div>
          </div>
        </Card>

        <Card title={ar ? 'القرار' : 'Decision'} icon={CheckCircle2}>
          {!summary ? (
            <p className="text-[11px] leading-relaxed text-[var(--cds-text-03)]">
              {ar
                ? 'املأ الأعمدة والطلبات ثم اضغط «اتخذ القرار». ستظهر هنا الكميات المثلى لكل عمود، والطلب الذي يحدّ القرار، وقيمة كل وحدة إضافية منه.'
                : 'Fill the columns and requests, then press Decide. The optimal quantity per column, the binding request, and the value of one extra unit appear here.'}
            </p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusTone as 'ok' | 'warn' | 'bad'}>{statusText}</Badge>
                <span className="text-[11px] text-[var(--cds-text-02)]">
                  {summary.objectiveLabel}: <strong className="text-[var(--cds-text-01)]">{nf(summary.objective)}</strong>
                </span>
                <span className="text-[10px] text-[var(--cds-text-03)]">{nf(summary.ms, 0)} ms</span>
              </div>

              {/* تصدير القرار: نفس أدوات صفحة التقارير — HTML وWord وطباعة/PDF */}
              <div className="flex flex-wrap items-center gap-1.5 border-y border-[var(--cds-border-subtle)] py-2">
                <span className="text-[10px] font-bold text-[var(--cds-text-03)]">
                  {ar ? 'تصدير القرار:' : 'Export decision:'}
                </span>
                <button
                  type="button"
                  onClick={handlePrintDecision}
                  title={ar ? 'نسخة قابلة للطباعة تُحفظ كـ PDF' : 'Printable copy — Save as PDF'}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--cds-border-subtle)] px-2 py-1 text-[10px] text-[var(--cds-text-01)] transition hover:bg-[var(--cds-layer-02)]"
                >
                  <Printer size={11} /> {ar ? 'PDF / طباعة' : 'PDF / Print'}
                </button>
                <button
                  type="button"
                  onClick={handleExportHtml}
                  title={ar ? 'ملف HTML مستقل بالمعادلات والقيم' : 'Standalone HTML with equations and values'}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--cds-border-subtle)] px-2 py-1 text-[10px] text-[var(--cds-text-01)] transition hover:bg-[var(--cds-layer-02)]"
                >
                  <FileText size={11} /> HTML
                </button>
                <button
                  type="button"
                  onClick={handleExportWord}
                  title={ar ? 'نسخة Word قابلة للتحرير' : 'Editable Word copy'}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--cds-border-subtle)] px-2 py-1 text-[10px] text-[var(--cds-text-01)] transition hover:bg-[var(--cds-layer-02)]"
                >
                  <FileDown size={11} /> Word
                </button>
                {exportNotice && <span className="text-[10px] text-[#42be65]">{exportNotice}</span>}
              </div>

              {/* حفظ نسخة قبل تغيير رقم/طلب، ثم مقارنتها بعد الحلّ الجديد */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSaveSnapshot}
                  title={ar ? 'احفظ القرار الحالي كنسخة مرجعية' : 'Keep the current decision as a reference'}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--cds-border-subtle)] px-2 py-1 text-[10px] text-[var(--cds-text-01)] transition hover:bg-[var(--cds-layer-02)]"
                >
                  <Bookmark size={11} /> {ar ? 'احفظ نسخة للمقارنة' : 'Save snapshot to compare'}
                </button>
                {baseline && (
                  <>
                    <span className="text-[10px] text-[var(--cds-text-03)]">
                      {ar ? `محفوظة ${baseline.savedAt}` : `saved ${baseline.savedAt}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setBaseline(null)}
                      title={ar ? 'إلغاء المقارنة' : 'Clear comparison'}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--cds-border-subtle)] px-2 py-1 text-[10px] text-[var(--cds-text-03)] transition hover:bg-[var(--cds-layer-02)]"
                    >
                      <X size={11} /> {ar ? 'إلغاء المقارنة' : 'Clear'}
                    </button>
                  </>
                )}
              </div>

              {summary.status === 'infeasible' ? (
                <div className="rounded-lg border border-[var(--cds-danger)]/40 bg-[var(--cds-danger)]/5 p-2 text-[11px] text-[var(--cds-text-01)]">
                  {summary.conflict?.text || (ar ? 'الطلبات لا يمكن تحقيقها معًا. خفّف أحد الحدود ثم أعد المحاولة.' : 'The requests cannot all hold. Relax one of them and retry.')}
                </div>
              ) : null}

              {/* كل عمود يظهر — بما فيه العمود الذي قرّر الحلّ عدم استخدامه:
                  «صفر» قرار لا فراغ في القائمة. */}
              {(() => {
                const lines = vars.map((variable) => {
                  const solved = summary.decision.find((line) => line.key === variable.id);
                  return { key: variable.id, label: variable.label || variable.id, unit: variable.unit, value: solved?.value ?? 0 };
                });
                const max = Math.max(...lines.map((line) => Math.abs(line.value)), 1);
                return (
                  <ul className="space-y-2">
                    {lines.map((line) => (
                      <li key={line.key} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-[11px]">
                          <span className={`truncate ${line.value === 0 ? 'text-[var(--cds-text-03)]' : 'text-[var(--cds-text-01)]'}`}>
                            {line.label}
                            {line.value === 0 ? (ar ? ' — لا حاجة له' : ' — not used') : ''}
                          </span>
                          <span className={`font-bold ${line.value === 0 ? 'text-[var(--cds-text-03)]' : 'text-[var(--cds-text-01)]'}`}>
                            {nf(line.value)} {line.unit || ''}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--cds-layer-02)]">
                          <div className="h-full rounded-full bg-[var(--cds-interactive-01)]" style={{ width: `${Math.min(100, (Math.abs(line.value) / max) * 100)}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                );
              })()}

              {summary.ranked.some((r) => r.binding) ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-bold text-[var(--cds-text-01)]">{ar ? 'ما يحدّ هذا القرار' : 'What limits this decision'}</p>
                  {summary.ranked.filter((r) => r.binding).slice(0, 4).map((outcome) => (
                    <p key={outcome.id} className="text-[11px] leading-relaxed text-[var(--cds-text-02)]">
                      • <strong className="text-[var(--cds-text-01)]">{outcome.label}</strong>
                      {outcome.shadowPrice
                        ? (ar
                          ? `: كل وحدة إضافية منه تغيّر «${summary.objectiveLabel}» بمقدار ${nf(Math.abs(outcome.shadowPrice))}.`
                          : `: one extra unit changes "${summary.objectiveLabel}" by ${nf(Math.abs(outcome.shadowPrice))}.`)
                        : (ar ? ': مستنفَد بالكامل، لكن أثره الرقمي على الهدف صفر.' : ': fully used, with zero numeric impact on the objective.')}
                    </p>
                  ))}
                </div>
              ) : null}

              {summary.requirements.some((r) => !r.binding && r.slack > 0) ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-bold text-[var(--cds-text-01)]">{ar ? 'هوامش متاحة' : 'Available headroom'}</p>
                  {summary.requirements.filter((r) => !r.binding && r.slack > 0).slice(0, 4).map((r) => (
                    <p key={r.id} className="text-[11px] text-[var(--cds-text-02)]">
                      • {r.label}: {ar ? 'يتبقّى' : 'left'} {nf(r.slack)} {r.unit || ''}
                    </p>
                  ))}
                </div>
              ) : null}

              {result?.narrative?.paragraphs?.length ? (
                <div className="space-y-1 border-t border-[var(--cds-border-subtle)] pt-2">
                  <p className="text-[11px] font-bold text-[var(--cds-text-01)]">{ar ? 'لماذا هذا القرار؟' : 'Why this decision?'}</p>
                  {result.narrative.paragraphs.slice(0, 2).map((paragraph, index) => (
                    <p key={index} className="text-[11px] leading-relaxed text-[var(--cds-text-02)]">{paragraph}</p>
                  ))}
                </div>
              ) : null}

              <p className="flex items-center gap-1 text-[10px] text-[var(--cds-text-03)]">
                <ArrowRight size={10} /> {ar ? 'غيّر أي رقم أو طلب وأعد الحلّ لتقارن القرارات.' : 'Change any number or request and solve again to compare.'}
              </p>
            </div>
          )}
        </Card>

        {/* المقارنة: النسخة المحفوظة ← الحلّ الحالي */}
        {baseline && summary && comparison ? (
          <Card
            title={ar ? 'المقارنة مع النسخة المحفوظة' : 'Comparison with the saved snapshot'}
            hint={ar
              ? 'النسخة المحفوظة سابقًا، والأرقام الأخرى من الحلّ الحالي. الفرق = الحالي − المحفوظ.'
              : 'Saved snapshot versus the current solve; delta = current − saved.'}
            icon={ArrowLeftRight}
          >
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg border border-[var(--cds-border-subtle)] p-2">
                  <span className="block text-[10px] text-[var(--cds-text-03)]">{ar ? ' قيمة الهدف قبل' : 'Objective before'}</span>
                  <strong className="text-sm text-[var(--cds-text-01)]">
                    {comparison.objectiveBefore === null ? '—' : nf(comparison.objectiveBefore)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--cds-border-subtle)] p-2">
                  <span className="block text-[10px] text-[var(--cds-text-03)]">{ar ? 'قيمة الهدف بعد' : 'Objective after'}</span>
                  <strong className="text-sm text-[var(--cds-text-01)]">
                    {comparison.objectiveAfter === null ? '—' : nf(comparison.objectiveAfter)}
                  </strong>
                </div>
                <div
                  className={`rounded-lg border p-2 ${
                    objectiveBetter === null
                      ? 'border-[var(--cds-border-subtle)]'
                      : objectiveBetter
                        ? 'border-[#24a148]/40 bg-[#24a148]/10'
                        : 'border-[#da1e28]/40 bg-[#da1e28]/10'
                  }`}
                >
                  <span className="block text-[10px] text-[var(--cds-text-03)]">{ar ? 'الفرق' : 'Delta'}</span>
                  <strong
                    dir="ltr"
                    className={`block text-sm ${
                      objectiveBetter === null
                        ? 'text-[var(--cds-text-01)]'
                        : objectiveBetter
                          ? 'text-[#42be65]'
                          : 'text-[#fa4d56]'
                    }`}
                  >
                    {comparison.delta === null ? '—' : signed(comparison.delta)}
                  </strong>
                  {comparison.percent !== null && (
                    <span dir="ltr" className="block text-[10px] text-[var(--cds-text-03)]">
                      {`${comparison.percent > 0 ? '+' : ''}${comparison.percent.toFixed(2)}%`}
                    </span>
                  )}
                </div>
              </div>

              <table className="w-full text-[11px]">
                <thead>
                  <tr className="text-[10px] text-[var(--cds-text-03)]">
                    <th className="text-start font-normal">{ar ? 'العمود' : 'Column'}</th>
                    <th className="text-end font-normal">{ar ? 'قبل' : 'Before'}</th>
                    <th className="text-end font-normal">{ar ? 'بعد' : 'After'}</th>
                    <th className="text-end font-normal">{ar ? 'الفرق' : 'Delta'}</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.variableRows.map((row) => (
                    <tr key={row.id} className="border-t border-[var(--cds-border-subtle)]">
                      <td className="py-1 text-[var(--cds-text-01)]">
                        {row.label}
                        {row.unit ? ` (${row.unit})` : ''}
                      </td>
                      <td className="py-1 text-end font-mono text-[var(--cds-text-02)]">{nf(row.before)}</td>
                      <td className="py-1 text-end font-mono text-[var(--cds-text-01)]">{row.after === null ? '—' : nf(row.after)}</td>
                      <td
                        dir="ltr"
                        className={`py-1 text-end font-mono ${
                          row.delta === null || row.delta === 0 ? 'text-[var(--cds-text-03)]' : 'text-[#78a9ff]'
                        }`}
                      >
                        {row.delta === null ? '—' : signed(row.delta)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="space-y-1 border-t border-[var(--cds-border-subtle)] pt-2">
                <p className="text-[11px] font-bold text-[var(--cds-text-01)]">{ar ? 'الطلبات الملزِمة' : 'Binding requests'}</p>
                {comparison.becameBinding.length === 0 && comparison.lostBinding.length === 0 && (
                  <p className="text-[10px] text-[var(--cds-text-03)]">
                    {ar ? 'لم تتغيّر الطلبات الملزِمة بين النسختين.' : 'No binding request changed between the two.'}
                  </p>
                )}
                {comparison.becameBinding.map((row) => (
                  <p key={`new-${row.id}`} className="text-[11px] leading-relaxed text-[var(--cds-text-01)]">
                    • <strong>{row.label}</strong>{' '}
                    {ar ? 'صار ملزِمًا (يحدّ القرار الآن)' : 'is now binding (limits the decision)'}
                    {row.afterShadow ? ` — ${ar ? 'سعر الظل' : 'shadow price'} ${nf(Math.abs(row.afterShadow))}` : ''}
                    <span className="block text-[10px] text-[var(--cds-text-03)]">{row.equation}</span>
                  </p>
                ))}
                {comparison.lostBinding.map((row) => (
                  <p key={`lost-${row.id}`} className="text-[11px] leading-relaxed text-[var(--cds-text-02)]">
                    • <strong>{row.label}</strong>{' '}
                    {ar ? 'لم يبقَ ملزِمًا — صار له هامش' : 'no longer binding — it now has slack'}
                  </p>
                ))}
              </div>
            </div>
          </Card>
        ) : null}

        {/* السيناريوهات: نفس النموذج بعد تغيير واحد، بلا مساس بالمعروض */}
        {summary ? (
          <Card
            title={ar ? 'السيناريوهات — ماذا لو تغيّر رقم؟' : 'Scenarios — what if one number changes?'}
            hint={ar
              ? 'ثلاثة بدائل حتمية تُحلّ بنفس المحرّك: سعة أقل، طلب أعلى، هامش أقل. النموذج المعروض لا يتغيّر.'
              : 'Three deterministic variants solved by the same engine: less capacity, higher demand, thinner margin. Your displayed model is untouched.'}
            icon={Sparkles}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <Field label={ar ? 'نسبة التغيير %' : 'Change %'}>
                  <input
                    value={scenarioPct}
                    onChange={(event) => setScenarioPct(event.target.value)}
                    inputMode="decimal"
                    className={`${inputClass} w-24`}
                    aria-label={ar ? 'نسبة تغيير السيناريو' : 'Scenario change percentage'}
                  />
                </Field>
                <Btn onClick={runScenarios} busy={scenarioBusy} tone="ghost">
                  {ar ? 'احسب السيناريوهات' : 'Run scenarios'}
                </Btn>
                <span className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                  {ar ? 'سعة − / طلب + / هامش −' : 'capacity − / demand + / margin −'}
                </span>
              </div>

              <ErrorLine message={scenarioError} />

              {scenarios && (
                <div className="space-y-2">
                  <table className="w-full table-fixed text-[11px]">
                    <thead>
                      <tr className="text-[10px] text-[var(--cds-text-03)]">
                        <th className="w-[46%] text-start font-normal">{ar ? 'السيناريو' : 'Scenario'}</th>
                        <th className="w-[18%] text-end font-normal whitespace-nowrap">{ar ? 'الهدف' : 'Objective'}</th>
                        <th className="w-[22%] text-end font-normal whitespace-nowrap">{ar ? 'الفرق' : 'Delta'}</th>
                        <th className="w-[14%] text-end font-normal whitespace-nowrap">{ar ? 'الحالة' : 'Status'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scenarios.map((outcome) => {
                        const objective = outcome.summary?.objective ?? null;
                        const delta = objective !== null && summary.objective !== null ? objective - summary.objective : null;
                        const changes = outcome.summary
                          ? bindingChanges(summary.requirements, outcome.summary.requirements)
                          : null;
                        const percent = summary.objective !== null && delta !== null && summary.objective !== 0
                          ? (delta / Math.abs(summary.objective)) * 100
                          : null;
                        return (
                          <tr key={outcome.definition.id} className="border-t border-[var(--cds-border-subtle)] align-top">
                            <td className="py-2 pe-2 text-[var(--cds-text-01)]">
                              <strong>{ar ? outcome.definition.titleAr : outcome.definition.titleEn}</strong>
                              <span className="block text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                                {ar ? outcome.definition.descriptionAr : outcome.definition.descriptionEn}
                              </span>
                              {outcome.error ? (
                                <span className="mt-0.5 block text-[10px] text-[var(--cds-danger)]">{outcome.error}</span>
                              ) : changes && (changes.newlyBinding.length > 0 || changes.released.length > 0) ? (
                                <span className="mt-0.5 flex flex-wrap gap-1 text-[10px]">
                                  {changes.newlyBinding.length > 0 && (
                                    <span className="rounded border border-[#f1c21b]/40 px-1 py-0.5 text-[#f1c21b]">
                                      + {changes.newlyBinding.join(ar ? '، ' : ', ')}
                                    </span>
                                  )}
                                  {changes.released.length > 0 && (
                                    <span className="rounded border border-[var(--cds-border-subtle)] px-1 py-0.5 text-[var(--cds-text-03)]">
                                      − {changes.released.join(ar ? '، ' : ', ')}
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="mt-0.5 block text-[10px] text-[var(--cds-text-03)]">
                                  {ar ? 'الطلبات الملزِمة: لا تغيير' : 'Binding requests: no change'}
                                </span>
                              )}
                            </td>
                            <td className="py-2 text-end font-mono text-[var(--cds-text-01)]" dir="ltr">{nf(objective)}</td>
                            <td
                              className={`py-2 text-end font-mono ${
                                delta === null || delta === 0
                                  ? 'text-[var(--cds-text-03)]'
                                  : (direction === 'max' ? delta > 0 : delta < 0)
                                    ? 'text-[#42be65]'
                                    : 'text-[#fa4d56]'
                              }`}
                              dir="ltr"
                            >
                              {delta === null ? '—' : signed(delta)}
                              {percent !== null && (
                                <span className="block text-[10px] text-[var(--cds-text-03)]">
                                  {`${percent > 0 ? '+' : ''}${percent.toFixed(1)}%`}
                                </span>
                              )}
                            </td>
                            <td className="py-2 text-end text-[10px] text-[var(--cds-text-02)] whitespace-nowrap">{scenarioStatusLabel(outcome)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {scenarioInsight && (
                    <p className="text-[11px] leading-relaxed text-[var(--cds-text-01)] rounded-lg border border-[#f1c21b]/30 bg-[#f1c21b]/5 px-2.5 py-2">
                      {ar ? 'أشدّ السيناريوهات أثرًا: ' : 'Largest impact: '}
                      <strong>{scenarioInsight.title}</strong>
                      {' — '}
                      {ar ? 'الهدف ' : 'objective '}
                      <span dir="ltr" className="font-mono">{signed(scenarioInsight.delta)}</span>
                      {scenarioInsight.changes.newlyBinding.length > 0 && (
                        <>
                          {' · '}
                          {ar ? 'يصبح ملزِمًا: ' : 'becomes binding: '}
                          <strong>{scenarioInsight.changes.newlyBinding.join(ar ? '، ' : ', ')}</strong>
                        </>
                      )}
                    </p>
                  )}

                  <p className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                    {ar
                      ? 'السيناريوهات تحليلية فقط: لا تُطبَّق على نموذجك. لحفظ نسخة ثم مقارنتها بعد تغيير يدوي، استخدم زر «احفظ نسخة للمقارنة» أعلاه.'
                      : 'Scenarios are analytical only: your model is not modified. To freeze a version and compare after a manual change, use “Save snapshot” above.'}
                  </p>
                </div>
              )}
            </div>
          </Card>
        ) : null}
      </div>
    </div>
  );
};

export default GuidedDecision;
