/**
 * سيناريوهات القرار: «ماذا لو تغيّر رقم واحد؟»
 *
 * بعد حلّ النموذج يسأل صاحب القرار عادةً: ماذا لو قلّت السعة 10%؟ ماذا لو زاد
 * الطلب 10%؟ ماذا لو انخفض ربح الوحدة 5%؟ هذه الوحدة تبني نسخة معدّلة من
 * النموذج نفسه (بلا مساس بالنموذج المعروض) لتحلّها الخدمة وتُقارن:
 * قيمة الهدف، والطلبات التي تصبح ملزِمة أو تتحرّر.
 *
 * التعديل حتمي ومحسوب، لا يُولّده نموذج لغوي — لذا النتائج قابلة للتكرار
 * والمراجعة، وهي الفرق بين سيناريو و«تخمين».
 */

export type ScenarioKind = 'capacity_down' | 'demand_up' | 'margin_down';

export interface ScenarioDefinition {
  id: string;
  kind: ScenarioKind;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
}

export const SCENARIO_DEFINITIONS: ScenarioDefinition[] = [
  {
    id: 'capacity',
    kind: 'capacity_down',
    titleAr: 'سعة أقل',
    titleEn: 'Less capacity',
    descriptionAr: 'خفّض كل طلب «متاح» (سعة، ميزانية، مخزون) بالنسبة المحددة.',
    descriptionEn: 'Reduce every “available” request (capacity, budget, stock) by the chosen percentage.',
  },
  {
    id: 'demand',
    kind: 'demand_up',
    titleAr: 'طلب أعلى',
    titleEn: 'Higher demand',
    descriptionAr: 'ارفع كل طلب «مطلوب» (التزام أو حد أدنى) بالنسبة المحددة.',
    descriptionEn: 'Raise every “required” request (commitment or minimum) by the chosen percentage.',
  },
  {
    id: 'margin',
    kind: 'margin_down',
    titleAr: 'هامش أقل',
    titleEn: 'Thinner margin',
    descriptionAr: 'خفّض ربح أو تكلفة الوحدة في دالة الهدف بالنسبة المحددة.',
    descriptionEn: 'Reduce each unit profit or cost in the objective function by the chosen percentage.',
  },
];

type Op = '<=' | '>=' | '=';

export interface ScenarioModel {
  direction?: 'max' | 'min';
  objectiveTerms: Array<{ variable: string; coefficient: number }>;
  variables: unknown[];
  requirements: Array<{
    id: string;
    label: string;
    op: Op;
    rhs: number;
    terms: unknown[];
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

const round = (value: number): number => Math.round(value * 1e6) / 1e6;

/**
 * نسخة معدّلة من النموذج: كل تعديل يمسّ نوعًا واحدًا فقط من القيود/المعاملات،
 * فلا يختلط أثر عاملين في رقم واحد.
 */
export function buildScenarioModel(model: ScenarioModel, kind: ScenarioKind, percent: number): ScenarioModel {
  const factor = Math.max(0, percent) / 100;
  const requirements = (model.requirements || []).map(requirement => {
    if (kind === 'capacity_down' && requirement.op === '<=') {
      return { ...requirement, rhs: round(requirement.rhs * (1 - factor)) };
    }
    if (kind === 'demand_up' && requirement.op === '>=') {
      return { ...requirement, rhs: round(requirement.rhs * (1 + factor)) };
    }
    return requirement;
  });
  const objectiveTerms = kind === 'margin_down'
    ? (model.objectiveTerms || []).map(term => ({ ...term, coefficient: round(term.coefficient * (1 - factor)) }))
    : model.objectiveTerms;
  return { ...model, requirements, objectiveTerms };
}

export interface BindingChange {
  newlyBinding: string[];
  released: string[];
}

/** الطلبات التي صارت ملزِمة أو فقدت الإلزام بين الأساس والسيناريو. */
export function bindingChanges(
  base: Array<{ id: string; label: string; binding: boolean }>,
  scenario: Array<{ id: string; label: string; binding: boolean }>,
): BindingChange {
  const baseById = new Map(base.map(item => [item.id, item]));
  const newlyBinding: string[] = [];
  const released: string[] = [];
  scenario.forEach(item => {
    const before = baseById.get(item.id);
    if (!before) return;
    if (item.binding && !before.binding) newlyBinding.push(item.label);
    if (!item.binding && before.binding) released.push(item.label);
  });
  return { newlyBinding, released };
}
