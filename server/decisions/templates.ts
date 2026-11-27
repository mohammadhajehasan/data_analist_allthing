/**
 * قوالب القرار: من أعمدة مجموعة بيانات حقيقية إلى نموذج رياضي مكتمل.
 *
 * لماذا قوالب لا «نموذج يكتبه المستخدم من الصفر»: معظم المستخدمين يعرفون
 * بياناتهم ولا يعرفون صياغة LP. القالب يبني النموذج من أعمدة يختارها المستخدم،
 * ثم يبقى كل رقم في النموذج قابلًا للتعديل في جدول المتطلبات — فيُبنى القرار
 * على بياناته لا على افتراضات مخفية.
 *
 * كل قالب يُرجع `warnings` و`notes` صريحة: ما استُنتج، وما افتُرض، وما ينقص.
 */

import type { DatasetSource, SourceColumn } from '../analyst/sources';
import { labelColumns, numericColumns } from '../analyst/sources';
import type { DecisionModel, DecisionRequirement, DecisionVariable, RequirementTerm } from './model';

export type DecisionTemplateId = 'production-mix' | 'transport' | 'assignment' | 'blend' | 'procurement';

export interface TemplateRoles {
  /** الصنف / المصنع / العامل / المكوّن. */
  labelColumn?: string;
  /** العميل / المهمة / المورّد. */
  secondaryColumn?: string;
  /** الربح أو التكلفة لكل وحدة. */
  objectiveColumn?: string;
  /** الكمية المشحونة (لوزن الأسعار في قوالب النقل). */
  quantityColumn?: string;
  /** سعة المصنع / المورّد. */
  capacityColumn?: string;
  /** طلب العميل / الصنف. */
  demandColumn?: string;
  /** توفّر المكوّن (قالب الخلط). */
  availabilityColumn?: string;
  /** متغيّرات صحيحة بدل كسرية. */
  integer?: boolean;
}

export interface ColumnCoefficient {
  column: string;
  values: number[];
}

export interface TemplatePreview {
  template: DecisionTemplateId;
  datasetId: string;
  datasetName: string;
  rowCount: number;
  truncated: boolean;
  variables: number;
  requirements: number;
  model: DecisionModel;
  roles: Required<Pick<TemplateRoles, 'labelColumn' | 'objectiveColumn'>> & TemplateRoles;
  columns: SourceColumn[];
  numeric: string[];
  labels: string[];
  /** معاملات الأعمدة الرقمية مقابل المتغيّرات — لبناء متطلب مخصّص في الواجهة. */
  columnCoefficients: ColumnCoefficient[];
  warnings: string[];
  summary: string;
}

export const TEMPLATE_LABELS: Record<DecisionTemplateId, { ar: string; en: string }> = {
  'production-mix': { ar: 'مزيج الإنتاج', en: 'Production mix' },
  transport: { ar: 'التوزيع والنقل', en: 'Transportation' },
  assignment: { ar: 'التكليف', en: 'Assignment' },
  blend: { ar: 'الخلط والتركيب', en: 'Blending' },
  procurement: { ar: 'الشراء والتوريد', en: 'Procurement' },
};

const toNumber = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
};
const text = (value: unknown): string => String(value ?? '').trim();
const round = (value: number, digits = 2): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const keyOf = (value: string): string =>
  value
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .slice(0, 60) || 'v';

/** تجميع الصفوف حسب مفتاح، مع متوسط الأعمدة الرقمية عند التكرار. */
function groupRows(rows: Array<Record<string, unknown>>, keyColumn: string) {
  const groups = new Map<string, { label: string; rows: Array<Record<string, unknown>> }>();
  for (const row of rows) {
    const label = text(row[keyColumn]);
    if (!label) continue;
    if (!groups.has(label)) groups.set(label, { label, rows: [] });
    groups.get(label)!.rows.push(row);
  }
  return [...groups.values()];
}

const average = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

function defaultNumeric(source: DatasetSource, preferred?: string): string | undefined {
  const numeric = numericColumns(source).map((c) => c.name);
  if (preferred && numeric.includes(preferred)) return preferred;
  return numeric[0];
}

/** أسماء الأعمدة التي تعني «ربح/قيمة» — تُقدَّم على مجرد أول عمود رقمي. */
const PROFIT_LIKE = /profit|margin|revenue|income|benefit|sales|ربح|هامش|إيراد|عائد|مبيعات|قيمة/i;

/**
 * عمود الهدف: العمود الربحي إن وُجد. اختيار أول عمود رقمي كان يجعل الهدف
 * «أقصى كمية» حين يأتي عمود الكمية أولاً — رقم يُحلّ لكنه ليس القرار المطلوب.
 */
function defaultObjectiveColumn(source: DatasetSource, preferred?: string): string | undefined {
  const numeric = numericColumns(source).map((c) => c.name);
  if (preferred && numeric.includes(preferred)) return preferred;
  return numeric.find((name) => PROFIT_LIKE.test(name)) || numeric[0];
}

function defaultLabel(source: DatasetSource, preferred?: string): string | undefined {
  const labels = labelColumns(source).map((c) => c.name);
  if (preferred && labels.includes(preferred)) return preferred;
  return labels[0] || source.columns[0]?.name;
}

/** متطلبات «الموارد» في قالب مزيج الإنتاج: كل عمود رقمي غير الهدف يصبح سعة. */
function productionTemplate(source: DatasetSource, roles: TemplateRoles): TemplatePreview {
  const warnings: string[] = [];
  const notes: string[] = [];
  const labelColumn = defaultLabel(source, roles.labelColumn);
  const objectiveColumn = defaultObjectiveColumn(source, roles.objectiveColumn);
  if (!labelColumn || !objectiveColumn) {
    throw new Error('تحتاج مجموعة البيانات عمود تسمية (صنف) وعمودًا رقميًا (ربح أو تكلفة للوحدة).');
  }

  const numeric = numericColumns(source).map((c) => c.name);
  // كل الأعمدة الرقمية غير عمود الهدف تصبح سعات: القرار على كامل بياناتك لا
  // على عمودين اختارهما التخمين. السقف هنا لحماية حجم النموذج فقط، ويُعلن.
  const allResources = roles.capacityColumn ? [roles.capacityColumn] : numeric.filter((c) => c !== objectiveColumn);
  const MAX_RESOURCE_COLUMNS = 12;
  const resourceColumns = allResources.slice(0, MAX_RESOURCE_COLUMNS);
  if (allResources.length > resourceColumns.length) {
    warnings.push(`استُخدمت أول ${resourceColumns.length} أعمدة رقمية من ${allResources.length} كسعات؛ الباقي لم يدخل النموذج.`);
  }
  if (!resourceColumns.length) {
    warnings.push('لا يوجد عمود موارد غير عمود الربح — النموذج بلا قيود سعة. أضف متطلبًا مخصّصًا أو استخدم عمودًا رقميًا كموارد.');
  }

  const groups = groupRows(source.rows, labelColumn);
  if (!groups.length) throw new Error(`العمود «${labelColumn}» لا يحتوي قيمًا صالحة — اختر عمود أصناف آخر.`);

  const variables: DecisionVariable[] = [];
  const terms: RequirementTerm[][] = resourceColumns.map(() => []);
  const objectiveTerms: RequirementTerm[] = [];

  for (const group of groups) {
    const key = keyOf(group.label);
    const profit = average(group.rows.map((r) => toNumber(r[objectiveColumn])).filter(Number.isFinite));
    if (!Number.isFinite(profit)) {
      warnings.push(`الصنف «${group.label}» بلا قيمة رقمية في «${objectiveColumn}» — استُبعد.`);
      continue;
    }
    if (group.rows.length > 1) notes.push(`الصنف «${group.label}» تكرّر في ${group.rows.length} صفوف — جُمعت قيمه بالمتوسط.`);
    variables.push({
      key,
      label: group.label,
      integer: roles.integer === true,
      lower: 0,
      upper: Number.POSITIVE_INFINITY,
    });
    objectiveTerms.push({ variable: key, coefficient: round(profit, 4) });
    resourceColumns.forEach((column, index) => {
      const usage = average(group.rows.map((r) => toNumber(r[column])).filter(Number.isFinite));
      if (Number.isFinite(usage) && usage !== 0) terms[index].push({ variable: key, coefficient: round(usage, 6) });
    });
  }

  if (!variables.length) throw new Error(`كل صفوف «${labelColumn}» بلا قيم رقمية في «${objectiveColumn}».`);

  const requirements: DecisionRequirement[] = resourceColumns.map((column, index) => {
    const usage = terms[index];
    const current = usage.reduce((sum, t) => sum + t.coefficient, 0);
    return {
      id: `resource-${index}`,
      label: `سعة ${column}`,
      op: '<=',
      rhs: Math.ceil(current) || 1,
      unit: column,
      priority: 'hard',
      terms: usage,
      source: `column:${column}`,
    };
  });

  notes.push(
    `الأعمدة المستخدمة: «${labelColumn}» متغيّرات، «${objectiveColumn}» هدفًا، و${resourceColumns.length} عمودًا رقميًا كسعات (${resourceColumns.join('، ')}).`
  );
  notes.push('سعة كل مورد = مجموع الاستهلاك الحالي في بياناتك. عدّلها في جدول المتطلبات لتسأل: ماذا لو زادت السعة؟');
  if (roles.integer !== true) notes.push('الكميات كسرية. فعّل «وحدات صحيحة» إن كانت المنتجات غير قابلة للتجزئة.');

  const model: DecisionModel = {
    name: `${TEMPLATE_LABELS['production-mix'].ar} — ${source.name}`,
    direction: 'max',
    objectiveLabel: `أقصى ${objectiveColumn}`,
    objectiveTerms,
    variables,
    requirements,
    notes,
  };

  return finish(source, 'production-mix', model, {
    labelColumn,
    objectiveColumn,
    roles: { ...roles, labelColumn, objectiveColumn },
    warnings,
    numeric,
  });
}

/** قالبان يشتركان في البنية: مصدر × وجهة (نقل) أو مورّد × صنف (شراء). */
function matrixTemplate(
  source: DatasetSource,
  roles: TemplateRoles,
  template: 'transport' | 'procurement'
): TemplatePreview {
  const warnings: string[] = [];
  const notes: string[] = [];
  const fromColumn = defaultLabel(source, roles.labelColumn);
  const labels = labelColumns(source).map((c) => c.name);
  const toColumn = roles.secondaryColumn || labels.find((c) => c !== fromColumn);
  const costColumn = defaultNumeric(source, roles.objectiveColumn);
  if (!fromColumn || !toColumn || !costColumn) {
    throw new Error('هذا القالب يحتاج عمودين للتصنيف (مثل المصنع والعميل) وعمود تكلفة رقميًا.');
  }

  const numeric = numericColumns(source).map((c) => c.name);
  const capacityColumn = roles.capacityColumn && numeric.includes(roles.capacityColumn) ? roles.capacityColumn : undefined;
  const demandColumn = roles.demandColumn && numeric.includes(roles.demandColumn) ? roles.demandColumn : undefined;
  const quantityColumn = roles.quantityColumn && numeric.includes(roles.quantityColumn) ? roles.quantityColumn : undefined;

  // مسارات متميّزة: مصدر × وجهة، بتكلفة متوسطة إن تكرّر المسار.
  const lanes = new Map<string, { from: string; to: string; costs: number[]; quantities: number[] }>();
  for (const row of source.rows) {
    const from = text(row[fromColumn]);
    const to = text(row[toColumn]);
    const cost = toNumber(row[costColumn]);
    if (!from || !to || !Number.isFinite(cost)) continue;
    const id = `${from}||${to}`;
    if (!lanes.has(id)) lanes.set(id, { from, to, costs: [], quantities: [] });
    const lane = lanes.get(id)!;
    lane.costs.push(cost);
    if (quantityColumn) {
      const q = toNumber(row[quantityColumn]);
      if (Number.isFinite(q)) lane.quantities.push(q);
    }
  }
  if (!lanes.size) throw new Error(`لا يوجد مسار صالح: تحقّق من «${fromColumn}» و«${toColumn}» و«${costColumn}».`);

  const fromKeys = new Map<string, string>();
  const toKeys = new Map<string, string>();
  const variables: DecisionVariable[] = [];
  const objectiveTerms: RequirementTerm[] = [];
  for (const lane of lanes.values()) {
    if (!fromKeys.has(lane.from)) fromKeys.set(lane.from, keyOf(lane.from));
    if (!toKeys.has(lane.to)) toKeys.set(lane.to, keyOf(lane.to));
    const key = `${fromKeys.get(lane.from)}__${toKeys.get(lane.to)}`;
    variables.push({
      key,
      label: `${lane.from} ← ${lane.to}`,
      integer: roles.integer === true,
      lower: 0,
      upper: Number.POSITIVE_INFINITY,
    });
    objectiveTerms.push({ variable: key, coefficient: round(average(lane.costs), 4) });
  }

  // سعة كل مصدر: من عمود السعة، وإلا مجموع الطلب موزّعًا بالتساوي (افتراض معلن).
  const capacityByFrom = new Map<string, number>();
  if (capacityColumn) {
    for (const row of source.rows) {
      const from = text(row[fromColumn]);
      const value = toNumber(row[capacityColumn]);
      if (!from || !Number.isFinite(value)) continue;
      capacityByFrom.set(from, Math.max(capacityByFrom.get(from) || 0, value));
    }
  }

  // طلب كل وجهة: من عمود الطلب، وإلا مجموع الكميات المشحونة، وإلا عدد المسارات.
  const demandByTo = new Map<string, number>();
  if (demandColumn) {
    for (const row of source.rows) {
      const to = text(row[toColumn]);
      const value = toNumber(row[demandColumn]);
      if (!to || !Number.isFinite(value)) continue;
      demandByTo.set(to, Math.max(demandByTo.get(to) || 0, value));
    }
  } else if (quantityColumn) {
    for (const lane of lanes.values()) {
      const shipped = lane.quantities.length ? average(lane.quantities) : 0;
      demandByTo.set(lane.to, (demandByTo.get(lane.to) || 0) + shipped);
    }
    notes.push(`الطلب لكل وجهة حُسب من «${quantityColumn}» (مجموع الكميات المشحونة).`);
  } else {
    for (const lane of lanes.values()) demandByTo.set(lane.to, (demandByTo.get(lane.to) || 0) + 1);
    warnings.push('لا يوجد عمود طلب أو كمية: الطلب الافتراضي = عدد المسارات لكل وجهة. عدّله في جدول المتطلبات.');
  }

  const requirements: DecisionRequirement[] = [];
  for (const [from, key] of fromKeys) {
    const terms = [...lanes.values()]
      .filter((lane) => lane.from === from)
      .map((lane) => ({ variable: `${key}__${toKeys.get(lane.to)}`, coefficient: 1 }));
    const totalDemand = [...demandByTo.values()].reduce((a, b) => a + b, 0) || terms.length;
    const capacity = capacityByFrom.get(from) ?? Math.ceil(totalDemand / fromKeys.size);
    if (!capacityColumn) warnings.push(`سعة «${from}» مفترضة ${capacity} (توزيع الطلب بالتساوي). عدّلها في المتطلبات.`);
    requirements.push({
      id: `capacity-${keyOf(from)}`,
      label: `سعة ${from}`,
      op: '<=',
      rhs: capacity,
      unit: 'وحدة',
      priority: 'hard',
      terms,
      source: capacityColumn ? `column:${capacityColumn}` : 'assumed',
    });
  }
  for (const [to, key] of toKeys) {
    const terms = [...lanes.values()]
      .filter((lane) => lane.to === to)
      .map((lane) => ({ variable: `${fromKeys.get(lane.from)}__${key}`, coefficient: 1 }));
    requirements.push({
      id: `demand-${keyOf(to)}`,
      label: `طلب ${to}`,
      op: '=',
      rhs: demandByTo.get(to) || terms.length,
      unit: 'وحدة',
      priority: 'hard',
      terms,
      source: demandColumn ? `column:${demandColumn}` : quantityColumn ? `column:${quantityColumn}` : 'assumed',
    });
  }

  notes.push('الهدف تصغير تكلفة النقل/الشراء لكل وحدة. تكلفة المسار = متوسط التكاليف المسجّلة له.');

  const model: DecisionModel = {
    name: `${TEMPLATE_LABELS[template].ar} — ${source.name}`,
    direction: 'min',
    objectiveLabel: `أدنى ${costColumn}`,
    objectiveTerms,
    variables,
    requirements,
    notes,
  };

  return finish(source, template, model, {
    labelColumn: fromColumn,
    objectiveColumn: costColumn,
    roles: { ...roles, labelColumn: fromColumn, secondaryColumn: toColumn, objectiveColumn: costColumn },
    warnings,
    numeric,
  });
}

/** التكليف: كل عامل مهمة واحدة، وكل مهمة عامل واحد — متغيّرات ثنائية. */
function assignmentTemplate(source: DatasetSource, roles: TemplateRoles): TemplatePreview {
  const warnings: string[] = [];
  const notes: string[] = [];
  const workerColumn = defaultLabel(source, roles.labelColumn);
  const labels = labelColumns(source).map((c) => c.name);
  const taskColumn = roles.secondaryColumn || labels.find((c) => c !== workerColumn);
  const costColumn = defaultNumeric(source, roles.objectiveColumn);
  if (!workerColumn || !taskColumn) {
    throw new Error('التكليف يحتاج عمودين للتصنيف: العامل والمهمة.');
  }
  if (!costColumn) warnings.push('لا يوجد عمود تكلفة رقمي: كل تكليف بكلفة 1، فالحلّ يقلّل عدد التكليفات فقط.');

  const pairs = new Map<string, { worker: string; task: string; costs: number[] }>();
  for (const row of source.rows) {
    const worker = text(row[workerColumn]);
    const task = text(row[taskColumn]);
    if (!worker || !task) continue;
    const id = `${worker}||${task}`;
    if (!pairs.has(id)) pairs.set(id, { worker, task, costs: [] });
    if (costColumn) {
      const cost = toNumber(row[costColumn]);
      if (Number.isFinite(cost)) pairs.get(id)!.costs.push(cost);
    }
  }
  if (!pairs.size) throw new Error('لا يوجد أي زوج عامل/مهمة صالح في البيانات.');

  const workers = new Map<string, string>();
  const tasks = new Map<string, string>();
  const variables: DecisionVariable[] = [];
  const objectiveTerms: RequirementTerm[] = [];
  for (const pair of pairs.values()) {
    if (!workers.has(pair.worker)) workers.set(pair.worker, keyOf(pair.worker));
    if (!tasks.has(pair.task)) tasks.set(pair.task, keyOf(pair.task));
    const key = `${workers.get(pair.worker)}__${tasks.get(pair.task)}`;
    variables.push({ key, label: `${pair.worker} ← ${pair.task}`, integer: true, lower: 0, upper: 1 });
    objectiveTerms.push({ variable: key, coefficient: round(average(pair.costs.length ? pair.costs : [1]), 4) });
  }

  const requirements: DecisionRequirement[] = [];
  for (const [worker, key] of workers) {
    requirements.push({
      id: `worker-${key}`,
      label: `مهمة واحدة لـ${worker}`,
      op: '=',
      rhs: 1,
      priority: 'hard',
      terms: [...pairs.values()]
        .filter((p) => p.worker === worker)
        .map((p) => ({ variable: `${key}__${tasks.get(p.task)}`, coefficient: 1 })),
      source: 'template',
    });
  }
  for (const [task, key] of tasks) {
    requirements.push({
      id: `task-${key}`,
      label: `مكلَّف واحد لـ${task}`,
      op: '=',
      rhs: 1,
      priority: 'hard',
      terms: [...pairs.values()]
        .filter((p) => p.task === task)
        .map((p) => ({ variable: `${workers.get(p.worker)}__${key}`, coefficient: 1 })),
      source: 'template',
    });
  }

  notes.push('النموذج يفرض تخصيصًا واحدًا لكل عامل وواحدًا لكل مهمة. إن زاد عدد العمال على المهام فلن يوجد حل — عدّل المتطلبات إلى «>=» أو «<=» حسب واقعك.');
  if (workers.size !== tasks.size) {
    warnings.push(`عدد العمال (${workers.size}) لا يساوي عدد المهام (${tasks.size}) — التخصيص الكامل قد يكون غير ممكن.`);
  }

  const model: DecisionModel = {
    name: `${TEMPLATE_LABELS.assignment.ar} — ${source.name}`,
    direction: 'min',
    objectiveLabel: costColumn ? `أدنى ${costColumn}` : 'أقل تكاليف تكليف',
    objectiveTerms,
    variables,
    requirements,
    notes,
  };

  return finish(source, 'assignment', model, {
    labelColumn: workerColumn,
    objectiveColumn: costColumn || workerColumn,
    roles: { ...roles, labelColumn: workerColumn, secondaryColumn: taskColumn, objectiveColumn: costColumn },
    warnings,
    numeric: numericColumns(source).map((c) => c.name),
  });
}

/** الخلط: مكوّنات بتكاليف ومواصفات، والهدف تلبية أدنى مواصفة بأقل تكلفة. */
function blendTemplate(source: DatasetSource, roles: TemplateRoles): TemplatePreview {
  const warnings: string[] = [];
  const notes: string[] = [];
  const labelColumn = defaultLabel(source, roles.labelColumn);
  const costColumn = defaultNumeric(source, roles.objectiveColumn);
  if (!labelColumn || !costColumn) {
    throw new Error('الخلط يحتاج عمود مكوّنات وعمود تكلفة رقميًا.');
  }
  const numeric = numericColumns(source).map((c) => c.name);
  const attributeColumns = numeric.filter((c) => c !== costColumn).slice(0, 4);
  if (!attributeColumns.length) warnings.push('لا توجد أعمدة مواصفات (مثل البروتين أو الرطوبة) — النموذج سيقتصر على إجمالي الكمية.');

  const groups = groupRows(source.rows, labelColumn);
  const variables: DecisionVariable[] = [];
  const objectiveTerms: RequirementTerm[] = [];
  const baseByKey = new Map<string, number>();

  for (const group of groups) {
    const key = keyOf(group.label);
    const cost = average(group.rows.map((r) => toNumber(r[costColumn])).filter(Number.isFinite));
    if (!Number.isFinite(cost)) {
      warnings.push(`المكوّن «${group.label}» بلا تكلفة رقمية — استُبعد.`);
      continue;
    }
    const availability = roles.availabilityColumn
      ? average(group.rows.map((r) => toNumber(r[roles.availabilityColumn as string])).filter(Number.isFinite))
      : NaN;
    variables.push({
      key,
      label: group.label,
      integer: roles.integer === true,
      lower: 0,
      upper: Number.isFinite(availability) ? availability : Number.POSITIVE_INFINITY,
    });
    objectiveTerms.push({ variable: key, coefficient: round(cost, 4) });
    baseByKey.set(key, Number.isFinite(availability) ? availability : 1);
  }
  if (!variables.length) throw new Error(`كل مكوّنات «${labelColumn}» بلا تكلفة رقمية.`);

  const totalBase = [...baseByKey.values()].reduce((a, b) => a + b, 0);
  const requirements: DecisionRequirement[] = [
    {
      id: 'total-quantity',
      label: 'إجمالي الكمية',
      op: '<=',
      rhs: round(totalBase, 2),
      unit: 'وحدة',
      priority: 'hard',
      terms: variables.map((v) => ({ variable: v.key, coefficient: 1 })),
      source: roles.availabilityColumn ? `column:${roles.availabilityColumn}` : 'assumed',
    },
  ];

  attributeColumns.forEach((column, index) => {
    const terms: RequirementTerm[] = [];
    let target = 0;
    for (const group of groups) {
      const key = keyOf(group.label);
      if (!variables.some((v) => v.key === key)) continue;
      const value = average(group.rows.map((r) => toNumber(r[column])).filter(Number.isFinite));
      if (!Number.isFinite(value) || value === 0) continue;
      terms.push({ variable: key, coefficient: round(value, 6) });
      target += value * (baseByKey.get(key) || 1);
    }
    requirements.push({
      id: `attribute-${index}`,
      label: `حد ${column}`,
      op: '>=',
      rhs: round(target, 2),
      unit: column,
      priority: 'hard',
      terms,
      source: `column:${column}`,
    });
    notes.push(`حد «${column}» = القيمة الحالية في خلطتك. ارفعه لترى تكلفة الجودة، أو اخفضه لترى التوفير.`);
  });

  return finish(source, 'blend', {
    name: `${TEMPLATE_LABELS.blend.ar} — ${source.name}`,
    direction: 'min',
    objectiveLabel: `أدنى ${costColumn}`,
    objectiveTerms,
    variables,
    requirements,
    notes,
  }, {
    labelColumn,
    objectiveColumn: costColumn,
    roles: { ...roles, labelColumn, objectiveColumn: costColumn },
    warnings,
    numeric,
  });
}

/** تجميع المخرجات المشتركة: معاملات الأعمدة، والملخّص، والتحقق النهائي. */
function finish(
  source: DatasetSource,
  template: DecisionTemplateId,
  model: DecisionModel,
  extra: {
    labelColumn: string;
    objectiveColumn: string;
    roles: TemplateRoles;
    warnings: string[];
    numeric: string[];
  }
): TemplatePreview {
  // معاملات كل عمود رقمي مقابل المتغيّرات: تجعل «أضف متطلبًا» في الواجهة ممكنًا
  // بلا إعادة تحليل الملف على الخادم — نفس القيم التي بُني بها النموذج.
  // فهرس واحد للصفوف: `find` لكل متغيّر×عمود كان O(V×N)، وهو ما يجعل بناء
  // نموذج على 60 ألف صف بطيئًا بلا داعٍ. الفهرس يبقي البناء خطّيًّا.
  const rowByLabel = new Map<string, Record<string, unknown>>();
  for (const row of source.rows) {
    const label = text(row[extra.labelColumn]);
    if (label && !rowByLabel.has(label)) rowByLabel.set(label, row);
  }
  const columnCoefficients: ColumnCoefficient[] = extra.numeric.slice(0, 8).map((column) => ({
    column,
    values: model.variables.map((variable) => {
      const row = rowByLabel.get(variable.label);
      const value = row ? toNumber(row[column]) : NaN;
      return Number.isFinite(value) ? round(value, 6) : 0;
    }),
  }));

  return {
    template,
    datasetId: source.id,
    datasetName: source.name,
    rowCount: source.rowCount,
    truncated: source.truncated,
    variables: model.variables.length,
    requirements: model.requirements.length,
    model,
    roles: { ...extra.roles, labelColumn: extra.labelColumn, objectiveColumn: extra.objectiveColumn },
    columns: source.columns,
    numeric: extra.numeric,
    labels: labelColumns(source).map((c) => c.name),
    columnCoefficients,
    warnings: extra.warnings,
    summary: `${TEMPLATE_LABELS[template].ar}: ${model.variables.length.toLocaleString('en-US')} متغيّرًا، ${model.requirements.length.toLocaleString('en-US')} متطلبًا، ${model.direction === 'max' ? 'تعظيم' : 'تصغير'} «${model.objectiveLabel}».`,
  };
}

export function previewTemplate(
  source: DatasetSource,
  template: DecisionTemplateId,
  roles: TemplateRoles = {}
): TemplatePreview {
  switch (template) {
    case 'transport':
    case 'procurement':
      return matrixTemplate(source, roles, template);
    case 'assignment':
      return assignmentTemplate(source, roles);
    case 'blend':
      return blendTemplate(source, roles);
    case 'production-mix':
    default:
      return productionTemplate(source, roles);
  }
}
