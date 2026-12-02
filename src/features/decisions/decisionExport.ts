/**
 * تصدير القرار الناتج من الوضع المبسّط (بحوث العمليات).
 *
 * يستخدم نفس أدوات صفحة التقارير: `downloadReportFile` لتنزيل HTML/Word،
 * و`openPrintableHtml` لفتح نسخة قابلة للطباعة تُحفظ PDF من المتصفح.
 *
 * القاعدة: التقرير يعرض ما حُلّ فعلًا — المعادلة كما بُنيت، القيم المثلى لكل
 * عمود، الطلب الملزِم، وسعر الظل. لا رقم يُعاد حسابه هنا؛ كلها من نتيجة الحل.
 */
import { downloadReportFile, openPrintableHtml } from '../../utils/reportExport';

export interface DecisionExportVariable {
  label: string;
  unit?: string;
  /** معامل الهدف: ربح/تكلفة الوحدة */
  coefficient: number;
  /** القيمة المثلى من الحل (null إذا لم يُحل بعد) */
  value: number | null;
  /** حد أعلى اختياري كنص (فارغ = بلا حد) */
  upper?: string;
  integer: boolean;
}

export interface DecisionExportRequirement {
  label: string;
  /** <= | >= | = كما بُنيت */
  op: string;
  rhs: number | string;
  unit?: string;
  /** نص المتباينة الكامل كما يظهر للمستخدم */
  equation: string;
  kindLabel: string;
  binding: boolean;
  slack: number | null;
  shadowPrice: number | null;
}

export interface DecisionExportInput {
  isAr: boolean;
  title: string;
  direction: 'max' | 'min';
  objectiveLabel: string;
  objectiveEquation: string;
  constraintLines: string[];
  nonNegativityLine: string;
  variables: DecisionExportVariable[];
  requirements: DecisionExportRequirement[];
  objectiveValue: number | null;
  statusText: string;
  narrative?: string[];
  generatedAt?: string;
}

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const fmt = (value: number | string | null | undefined): string => {
  if (value === null || value === undefined || value === '') return '—';
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return escapeHtml(value);
  return number.toLocaleString('en-US', { maximumFractionDigits: 2 });
};

const opSymbol = (op: string) => (op === '<=' ? '≤' : op === '>=' ? '≥' : '=');

export function decisionFileBase(title: string): string {
  const base = (title || 'decision')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return base || 'decision';
}

/**
 * مستند HTML مستقل: يُفتح في أي متصفح، ويُطبع إلى PDF، ويُفتح في Word كملف .doc.
 * الجداول هي الوسيلة الأساسية للعرض — لا SVG ولا اعتماد على خطوط خارجية.
 */
export function buildDecisionHtml(input: DecisionExportInput): string {
  const isAr = input.isAr;
  const pick = (ar: string, en: string) => (isAr ? ar : en);
  const bindingCount = input.requirements.filter((requirement) => requirement.binding).length;
  const totalVariables = input.variables.length;

  const variableRows = input.variables
    .map((variable) => {
      const share = input.objectiveValue && variable.value !== null && variable.coefficient
        ? Math.abs((variable.value * variable.coefficient) / input.objectiveValue) * 100
        : null;
      return `<tr>
        <td>${escapeHtml(variable.label)}</td>
        <td>${escapeHtml(variable.unit || '—')}</td>
        <td class="num">${escapeHtml(fmt(variable.coefficient))}</td>
        <td class="num strong">${variable.value === null ? '—' : escapeHtml(fmt(variable.value))}</td>
        <td class="num">${variable.upper ? escapeHtml(variable.upper) : pick('بلا حد', 'none')}</td>
        <td class="num">${variable.integer ? pick('نعم', 'yes') : pick('لا', 'no')}</td>
        <td class="num">${share === null ? '—' : `${share.toFixed(1)}٪`}</td>
      </tr>`;
    })
    .join('');

  const requirementRows = input.requirements
    .map((requirement) => {
      const shadow = requirement.shadowPrice === null || requirement.shadowPrice === undefined
        ? '—'
        : fmt(Math.abs(requirement.shadowPrice));
      const slack = requirement.slack === null || requirement.slack === undefined ? '—' : fmt(requirement.slack);
      return `<tr class="${requirement.binding ? 'binding' : ''}">
        <td>${escapeHtml(requirement.label)}</td>
        <td class="mono">${escapeHtml(requirement.equation)}</td>
        <td>${escapeHtml(requirement.kindLabel)}</td>
        <td>${requirement.binding ? pick('ملزِم (يحدّ القرار)', 'Binding (limits the decision)') : pick('هامش متاح', 'Slack')}</td>
        <td class="num">${slack}${requirement.unit ? ` ${escapeHtml(requirement.unit)}` : ''}</td>
        <td class="num strong">${shadow}</td>
      </tr>`;
    })
    .join('');

  const narrative = (input.narrative || []).filter((paragraph) => String(paragraph || '').trim());
  const generatedAt = input.generatedAt || new Date().toLocaleString(isAr ? 'ar' : 'en');

  return `<!DOCTYPE html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(input.title)}</title>
<style>
  @page { size: A4; margin: 13mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #161616; background: #fff; margin: 0; padding: 26px; line-height: 1.7; }
  header { border-bottom: 3px solid #0f62fe; padding-bottom: 12px; margin-bottom: 18px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .subtitle { color: #0f62fe; margin: 0; font-size: 13px; }
  .meta { color: #6f6f6f; font-size: 11.5px; margin-top: 6px; }
  h2 { font-size: 15.5px; margin: 20px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #e0e0e0; }
  .kpis { width: 100%; border-collapse: collapse; margin: 0 0 6px; }
  .kpis td { border: 1px solid #e0e0e0; padding: 8px 10px; width: 25%; vertical-align: top; }
  .kpis span { display: block; font-size: 10.5px; color: #6f6f6f; }
  .kpis strong { font-size: 15px; }
  .equations { background: #f4f4f4; border-inline-start: 4px solid #0f62fe; padding: 10px 12px; font-family: ui-monospace, "Consolas", monospace; font-size: 12px; white-space: pre-wrap; }
  .equations .objective { font-weight: 700; color: #0f2ea3; }
  table.data { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  table.data th, table.data td { border: 1px solid #e0e0e0; padding: 5px 7px; text-align: start; vertical-align: top; }
  table.data th { background: #f4f4f4; font-size: 11px; }
  table.data tr.binding td { background: #fff8e1; }
  .num { font-family: ui-monospace, "Consolas", monospace; white-space: nowrap; }
  .mono { font-family: ui-monospace, "Consolas", monospace; font-size: 11px; }
  .strong { font-weight: 700; }
  .note { font-size: 10.5px; color: #6f6f6f; margin: 6px 0 0; }
  ul.why { margin: 0; padding-inline-start: 20px; font-size: 12.5px; }
  footer { margin-top: 22px; border-top: 1px solid #e0e0e0; padding-top: 8px; font-size: 10px; color: #8d8d8d; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(input.title)}</h1>
    <p class="subtitle">${pick('قرار برمجة خطية — نتيجة موثّقة', 'Linear programming decision — verified result')}</p>
    <p class="meta">
      ${pick('الهدف', 'Objective')}: ${input.direction === 'max' ? pick('تعظيم', 'maximize') : pick('تقليل', 'minimize')} ${escapeHtml(input.objectiveLabel)} ·
      ${pick('أُنشئ', 'Generated')}: ${escapeHtml(generatedAt)}
    </p>
  </header>

  <table class="kpis">
    <tr>
      <td><span>${pick('قيمة الهدف', 'Objective value')}</span><strong>${escapeHtml(fmt(input.objectiveValue))}</strong></td>
      <td><span>${pick('حالة الحل', 'Solver status')}</span><strong>${escapeHtml(input.statusText)}</strong></td>
      <td><span>${pick('عدد المتغيّرات', 'Variables')}</span><strong>${totalVariables}</strong></td>
      <td><span>${pick('طلبات ملزِمة', 'Binding requests')}</span><strong>${bindingCount}</strong></td>
    </tr>
  </table>

  <h2>${pick('معادلات النموذج', 'Model equations')}</h2>
  <div class="equations"><span class="objective">${escapeHtml(input.objectiveEquation)}</span>
${input.constraintLines.map((line) => escapeHtml(line)).join('\n')}
${escapeHtml(input.nonNegativityLine)}</div>
  <p class="note">${pick(
    'اتجاه المتباينة مشتق من معنى الطلب: «متاح» ≤ (لا نتجاوز)، «مطلوب» ≥ (لا يقل عن)، «مطابقة» = .',
    'Inequality direction follows the request meaning: available ≤, required ≥, exactly =.',
  )}</p>

  <h2>${pick('القيم المثلى', 'Optimal values')}</h2>
  <table class="data">
    <thead>
      <tr>
        <th>${pick('المتغيّر (العمود)', 'Variable (column)')}</th>
        <th>${pick('الوحدة', 'Unit')}</th>
        <th>${pick('المعامل في الهدف', 'Objective coefficient')}</th>
        <th>${pick('القيمة المثلى', 'Optimal value')}</th>
        <th>${pick('حد أعلى', 'Upper bound')}</th>
        <th>${pick('عدد صحيح', 'Integer')}</th>
        <th>${pick('المساهمة في الهدف', 'Share of objective')}</th>
      </tr>
    </thead>
    <tbody>${variableRows || `<tr><td colspan="7">${pick('لا توجد متغيّرات.', 'No variables.')}</td></tr>`}</tbody>
  </table>

  <h2>${pick('الطلبات والقيود وسعر الظل', 'Requests, constraints and shadow prices')}</h2>
  <table class="data">
    <thead>
      <tr>
        <th>${pick('الطلب', 'Request')}</th>
        <th>${pick('المتباينة', 'Inequality')}</th>
        <th>${pick('النوع', 'Type')}</th>
        <th>${pick('الحالة', 'Status')}</th>
        <th>${pick('المتبقّي', 'Slack')}</th>
        <th>${pick('سعر الظل', 'Shadow price')}</th>
      </tr>
    </thead>
    <tbody>${requirementRows || `<tr><td colspan="6">${pick('لا توجد طلبات — القرار بلا قيود.', 'No requests — unconstrained.')}</td></tr>`}</tbody>
  </table>
  <p class="note">${pick(
    'سعر الظل = مقدار تغيّر قيمة الهدف عند إرخاء الطلب الملزِم بمقدار وحدة واحدة. الطلب غير الملزم سعره صفر.',
    'Shadow price = change in the objective when a binding request is relaxed by one unit; non-binding requests are worth zero.',
  )}</p>

  ${narrative.length
    ? `<h2>${pick('لماذا هذا القرار', 'Why this decision')}</h2>
       <ul class="why">${narrative.map((paragraph) => `<li>${escapeHtml(paragraph)}</li>`).join('')}</ul>`
    : ''}

  <footer>${pick(
    'حُلّ النموذج بمحرّك HiGHS؛ حالة «أمثل مُثبت» تعني أنه لا يوجد حلّ آخر يحقّق قيمة أفضل مع الالتزام بكل الطلبات. كل الأرقام أعلاه من نتيجة الحل نفسها.',
    'Solved with HiGHS. “Proven optimal” means no other feasible solution improves the objective. All numbers come from the solver result.',
  )}</footer>
</body>
</html>`;
}

export function exportDecisionHtml(input: DecisionExportInput): void {
  downloadReportFile(`${decisionFileBase(input.title)}.html`, buildDecisionHtml(input), 'text/html');
}

/** .doc قابل للتحرير في Word — نفس المحتوى بجداول (Word لا يعتمد على تنسيقات معقّدة). */
export function exportDecisionWord(input: DecisionExportInput): void {
  downloadReportFile(`${decisionFileBase(input.title)}.doc`, buildDecisionHtml(input), 'application/msword');
}

/** نسخة قابلة للطباعة/الحفظ PDF؛ عند حجب النوافذ يُنزّل الملف نفسه. */
export function printDecision(input: DecisionExportInput): boolean {
  return openPrintableHtml(buildDecisionHtml(input), `${decisionFileBase(input.title)}.html`);
}

export { opSymbol };
