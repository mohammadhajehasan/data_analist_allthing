/**
 * مخطط Tornado: أي افتراض، إن تحرّك داخل مداه المسموح، يغيّر الهدف أكثر؟
 *
 * الأعمدة هنا ليست جمالية: لكل معامل أو متطلب حدّان محسوبان بالمحلّل
 * (coefficientRanges / requirementRanges). نعيد الحلّ عند كل حدّ ونسجّل الهدف،
 * فيصبح طول العمود = مقدار الخطر الحقيقي بالوحدات، مرتّبًا من الأكبر.
 */

import { compileModel, type DecisionModel } from './model';
import { solveCompiled, type SolveOptions } from './solver';
import type { RangeRow } from './uncertainty';

export interface TornadoBar {
  key: string;
  label: string;
  kind: 'coefficient' | 'requirement';
  /** الهدف عند الطرف المنخفض والعالي من المدى. */
  lowObjective: number | null;
  highObjective: number | null;
  baseObjective: number | null;
  /** أقصى فرق عن الأساس (بالقيمة المطلقة). */
  swing: number;
  /** نسبة الفراق من الهدف الأساسي. */
  swingPct: number | null;
  lowPct: number;
  highPct: number;
  /** الطرف الذي يضرّ بالهدف أكثر (منخفض/عالي). */
  worse: 'low' | 'high' | null;
}

export interface TornadoReport {
  bars: TornadoBar[];
  baseObjective: number | null;
  direction: 'max' | 'min';
  /** مجموع الأرجحة — مقياس إجمالي لعدم اليقين الرقمي. */
  totalSwing: number;
  objectiveUnit: string;
  notes: string[];
  ms: number;
}

export interface TornadoInput {
  model: DecisionModel;
  baseObjective: number | null;
  coefficients: RangeRow[];
  requirements: RangeRow[];
  options?: SolveOptions;
  limit?: number;
}

const round = (value: number, digits = 4): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export async function tornadoAnalysis(input: TornadoInput): Promise<TornadoReport> {
  const started = Date.now();
  const options: SolveOptions = { timeLimitSec: 3, mipGap: 1e-4, ...(input.options || {}) };
  const base = input.baseObjective;
  const direction = input.model.direction;
  const limit = Math.max(1, Math.min(20, input.limit ?? 10));

  const bars: TornadoBar[] = [];

  const evaluate = async (model: DecisionModel): Promise<number | null> => {
    try {
      const result = await solveCompiled(compileModel(model), options);
      if (result.status === 'infeasible' || result.status === 'error') return null;
      return result.objective;
    } catch {
      return null;
    }
  };

  const rows: Array<{ row: RangeRow; kind: 'coefficient' | 'requirement' }> = [
    ...input.coefficients.map((row) => ({ row, kind: 'coefficient' as const })),
    ...input.requirements.map((row) => ({ row, kind: 'requirement' as const })),
  ];

  for (const { row, kind } of rows) {
    if (!Number.isFinite(row.lowPct) || !Number.isFinite(row.highPct)) continue;
    const lowFactor = 1 + (row.lowPct as number) / 100;
    const highFactor = 1 + (row.highPct as number) / 100;
    if (lowFactor <= 0) continue;

    const scaled = (factor: number): DecisionModel =>
      kind === 'coefficient'
        ? {
            ...input.model,
            objectiveTerms: input.model.objectiveTerms.map((term) =>
              term.variable === row.key ? { ...term, coefficient: term.coefficient * factor } : term
            ),
          }
        : {
            ...input.model,
            requirements: input.model.requirements.map((req) => (req.id === row.key ? { ...req, rhs: req.rhs * factor } : req)),
          };

    const lowObjective = await evaluate(scaled(lowFactor));
    const highObjective = await evaluate(scaled(highFactor));
    const candidates = [lowObjective, highObjective].filter((value): value is number => value !== null);
    const fallback = base ?? candidates[0] ?? 0;
    const swing = candidates.length ? Math.max(...candidates.map((value) => Math.abs(value - fallback))) : 0;
    if (swing <= 0) continue;

    // «الأسوأ» من منظور الهدف: أصغر قيمة عند التعظيم، وأكبرها عند التصغير.
    let worse: TornadoBar['worse'] = null;
    if (lowObjective !== null && highObjective !== null) {
      worse = direction === 'max' ? (lowObjective <= highObjective ? 'low' : 'high') : lowObjective >= highObjective ? 'low' : 'high';
    }

    bars.push({
      key: row.key,
      label: row.label,
      kind,
      lowObjective: lowObjective === null ? null : round(lowObjective),
      highObjective: highObjective === null ? null : round(highObjective),
      baseObjective: base === null ? null : round(base),
      swing: round(swing),
      swingPct: base !== null && Math.abs(base) > 1e-9 ? round((swing / Math.abs(base)) * 100, 2) : null,
      lowPct: row.lowPct as number,
      highPct: row.highPct as number,
      worse,
    });
  }

  bars.sort((a, b) => b.swing - a.swing);
  const kept = bars.slice(0, limit);
  const notes: string[] = [
    'الطول = أقصى فرق في الهدف بين طرفَي المدى المحسوب، وليس انحرافًا معياريًّا.',
    'المدى نفسه محسوب بشرط «بقاء القرار كما هو»؛ عند طرفه يتغيّر القرار، فالخطر ليس خطّيًّا بعده.',
  ];
  if (bars.length > kept.length) {
    notes.push(`${bars.length - kept.length} عمودًا أصغر أُخفي من الرسم — الأثر الكامل محفوظ في القياس.`);
  }

  return {
    bars: kept,
    baseObjective: base,
    direction,
    totalSwing: round(kept.reduce((sum, bar) => sum + bar.swing, 0)),
    objectiveUnit: input.model.objectiveLabel,
    notes,
    ms: Date.now() - started,
  };
}
