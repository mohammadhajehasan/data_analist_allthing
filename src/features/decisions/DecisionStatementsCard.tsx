/**
 * قراراتك كصفوف صريحة: رافعة، اتجاه، نسبة، هدف.
 *
 * الجملة المكتوبة تُقرأ إلى صفوف يراجعها المستخدم؛ الحساب يجري على الصفوف
 * وحدها. وكل رقم معروض يعود بمصدره: مقيس من صفوف المستخدم (log-log مع R² وn)
 * أو افتراض معلن +0.25%، مع اتجاه التحسّن لكل هدف.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Scale, Trash2 } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from './api';
import { Badge, Btn, Card, ErrorLine, Field, inputClass, nf } from './ui';

interface TargetEffect {
  metric: string;
  label: string;
  direction: 'up' | 'down';
  desired: 'up' | 'down';
  changePct: number;
  alignedPct: number;
  source: 'measured' | 'partial' | 'assumed';
  matchesClaim: boolean;
  column: string | null;
}
interface Scenario {
  index: number;
  text: string;
  targets: TargetEffect[];
  scorePct: number;
  confidence: 'measured' | 'partial' | 'assumed';
  feasible: boolean;
  notes: string[];
  levers?: Array<{ label: string; direction: 'up' | 'down'; changePct: number; contributionPct: number; source: 'measured' | 'assumed' }>;
  forecast: Array<{ period: number; baseline: number; expected: number; low: number; high: number }>;
  forecastTarget: { metric: string; label: string; column: string } | null;
}
interface Report {
  winnerIndex: number | null;
  scenarios: Scenario[];
  proof: string[];
  elasticity: Array<{ lever: string; target: string; value: number; r2: number; n: number; source: 'measured' | 'assumed'; note: string }>;
  basis: { rows: number; columns: string[]; horizon: number; changePct: number };
  notes: string[];
}
interface SpecRow { id: string; leverColumn: string; direction: 'up' | 'down'; changePct: number; targetColumn: string }
interface Decision { id: string; label: string; rows: SpecRow[] }
interface ParsedResponse {
  parsed: Array<{
    text: string;
    levers: Array<{ label: string; column: string | null; direction: 'up' | 'down'; changePct: number }>;
    targets: Array<{ label: string; column: string | null; direction: 'up' | 'down' }>;
    notes: string[];
  }>;
}

const SOURCE_LABEL: Record<'measured' | 'partial' | 'assumed', { ar: string; en: string; tone: 'ok' | 'warn' | 'info' }> = {
  measured: { ar: 'مقيس من بياناتك', en: 'Measured', tone: 'ok' },
  partial: { ar: 'قياس جزئي', en: 'Partly measured', tone: 'warn' },
  assumed: { ar: 'افتراض معلن', en: 'Declared assumption', tone: 'info' },
};

let seq = 0;
const rowId = () => `row-${++seq}`;

/** عزل ثنائي الاتجاه: بدونه يُعرض «-13.54%» كـ«13.54%-» و«65.56 — 66.97» معكوسًا في RTL. */
const iso = (text: string) => `\u2066${text}\u2069`;
const pct = (value: number) => iso(`${value > 0 ? '+' : ''}${nf(value)}%`);
const isolateNumbers = (text: string) =>
  text.replace(/([-+]?\d[\d,.]*\s*%|\d[\d,.]*\s*—\s*\d[\d,.]*)/g, (match) => iso(match));

/**
 * «الملخص»: نتيجة المقارنة كما تُقال في ثلاث جمل — ماذا قارنّا وبأي مصدر،
 * أي قرار هو السليم ولماذا، وما يتوقّعه هو نفسه في الفترات القادمة.
 * لا رقم جديد هنا: كل عدد مأخوذ من تقرير المقارنة نفسه.
 */
const SummaryBlock: React.FC<{ report: Report; winner: Scenario | null; ar: boolean }> = ({ report, winner, ar }) => {
  const feasible = report.scenarios.filter((scenario) => scenario.feasible);
  const bestScore = feasible.length ? Math.max(...feasible.map((scenario) => scenario.scorePct)) : null;
  const worstScore = feasible.length ? Math.min(...feasible.map((scenario) => scenario.scorePct)) : null;
  const fullyMeasured = report.scenarios.filter((scenario) => scenario.confidence === 'measured').length;
  const partly = report.scenarios.length - fullyMeasured;
  const topLever = winner?.levers?.length
    ? [...winner.levers].sort((a, b) => Math.abs(b.contributionPct) - Math.abs(a.contributionPct))[0]
    : null;
  const negativeTargets = winner?.targets.filter((target) => target.alignedPct < 0) ?? [];
  const forecast = winner?.forecast || [];
  const first = forecast[0] || null;
  const last = forecast.length ? forecast[forecast.length - 1] : null;
  const totalChange = first && last && first.baseline !== 0 ? ((last.expected - first.baseline) / first.baseline) * 100 : null;

  const sectionTitle = 'text-[11px] font-bold text-[var(--cds-text-01)]';
  const bullet = 'text-[10px] text-[var(--cds-text-02)]';

  return (
    <div className="space-y-2 rounded-xl border border-[var(--cds-interactive-01)]/50 bg-[var(--cds-interactive-01)]/5 p-3">
      <p className="text-[13px] font-bold text-[var(--cds-text-01)]">{ar ? 'الملخص' : 'Summary'}</p>

      <div className="space-y-1">
        <p className={sectionTitle}>{ar ? '1. ملخص النتائج' : '1. Results summary'}</p>
        <p className={bullet}>
          {ar
            ? `عدد القرارات المقارَنة: ${report.scenarios.length} على ${nf(report.basis.rows, 0)} صفًا · القابلة للتنفيذ: ${feasible.length}.`
            : `Decisions compared: ${report.scenarios.length} on ${nf(report.basis.rows, 0)} rows · feasible: ${feasible.length}.`}
        </p>
        {bestScore !== null && worstScore !== null ? (
          <p className={bullet}>
            {ar ? 'أعلى درجة ' : 'Best score '}
            <b className="text-emerald-600">{pct(bestScore)}</b>
            {ar ? ' وأدنى درجة ' : ' · worst '}
            <b className={worstScore < 0 ? 'text-[var(--cds-danger)]' : 'text-[var(--cds-text-01)]'}>{pct(worstScore)}</b>
            {ar ? ' (باتجاه التحسّن، لا باتجاه الارتفاع).' : ' (improvement-aligned, not raw growth).'}
          </p>
        ) : null}
        <p className={bullet}>
          {ar
            ? partly
              ? `المصدر: ${fullyMeasured} مقيس بالكامل من صفوفك و${partly} بقياس جزئي أو افتراض معلن.`
              : 'المصدر: كل القرارات مقيسة بالكامل من صفوفك.'
            : partly
              ? `Source: ${fullyMeasured} fully measured, ${partly} partly measured or assumed.`
              : 'Source: every decision is fully measured from your rows.'}
        </p>
      </div>

      <div className="space-y-1">
        <p className={sectionTitle}>{ar ? '2. القرار السليم' : '2. The sound decision'}</p>
        {winner ? (
          <>
            <p className="text-[11px] font-bold text-[var(--cds-text-01)]">
              {ar ? `القرار رقم ${winner.index + 1}: «${winner.text}» — ` : `Decision #${winner.index + 1}: «${winner.text}» — `}
              {ar ? 'درجة ' : 'score '}
              <span className={winner.scorePct < 0 ? 'text-[var(--cds-danger)]' : 'text-emerald-600'}>{pct(winner.scorePct)}</span>
              {ar ? ' باتجاه التحسّن' : ' improvement-aligned'}
            </p>
            {topLever ? (
              <p className={bullet}>
                {ar ? 'الرافعة الأكثر أثرًا ' : 'Top lever '}
                «{topLever.label}» {topLever.direction === 'up' ? (ar ? 'زيادة' : 'up') : (ar ? 'خفض' : 'down')} {iso(`${topLever.changePct}%`)}
                {ar ? ' بإسهام ' : ' contributing '}{pct(topLever.contributionPct)}
                {ar ? ' في الدرجة' : ' of the score'}
                {' · '}{ar ? SOURCE_LABEL[topLever.source].ar : SOURCE_LABEL[topLever.source].en}
              </p>
            ) : null}
            <p className={bullet}>
              {ar ? 'الأهداف: ' : 'Goals: '}
              {winner.targets.map((target) => `${target.label} ${pct(target.changePct)}`).join(' · ')}
            </p>
            {negativeTargets.length ? (
              <p className="text-[10px] text-amber-600">
                {ar ? 'ثمن القرار: ' : 'The price of this decision: '}
                {negativeTargets.map((target) => `${target.label} ${pct(target.changePct)}`).join(' · ')}
                {ar ? ' — يتحسّن في أهداف ويسوء في أخرى.' : ' — better on some goals, worse on others.'}
              </p>
            ) : (
              <p className="text-[10px] text-[var(--cds-text-03)]">
                {ar ? 'لا هدف يخالف اتجاهه المرغوب في هذا القرار.' : 'No goal moves against its wanted direction.'}
              </p>
            )}
          </>
        ) : (
          <p className={bullet}>
            {ar ? 'لا قرار قابل للمقارنة — أضف صفًا صالحًا (رافعة، اتجاه، نسبة، هدف) لكل قرار.' : 'No comparable decision — add a valid row (lever, direction, change, goal) to each decision.'}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <p className={sectionTitle}>{ar ? '3. التوقّعات المستقبلية للقرار السليم' : '3. Future outlook of the sound decision'}</p>
        {winner && last && first ? (
          <>
            <p className={bullet}>
              {ar ? 'الهدف المتوقَّع ' : 'Forecast goal '}
              «{winner.forecastTarget?.label || '—'}»
              {ar ? ': من ' : ': from '}
              <b className="text-[var(--cds-text-01)]">{nf(first.baseline)}</b>
              {ar ? ' اليوم إلى ' : ' now to '}
              <b className="text-[var(--cds-text-01)]">{nf(last.expected)}</b>
              {ar
                ? ` بعد ${report.basis.horizon} ${report.basis.horizon >= 11 ? 'فترة' : 'فترات'} (`
                : ` after ${report.basis.horizon} periods (`}
              {totalChange === null ? '—' : pct(totalChange)}
              {ar ? ')، والنطاق عند الأفق ' : '), band at horizon '}
              {iso(`${nf(last.low)} — ${nf(last.high)}`)}
              {' · '}{ar ? SOURCE_LABEL[winner.confidence].ar : SOURCE_LABEL[winner.confidence].en}
            </p>
            <p className="text-[10px] text-[var(--cds-text-03)]">
              {ar
                ? 'التدرّج خطّي افتراضي: أثر القرار يوزّع بالتساوي على الفترات، والنطاق يتّسع حسب مصدر القياس (مقيس ±30%، افتراض ±60%).'
                : 'Default linear ramp: the effect is spread evenly across periods; the band widens with source quality (measured ±30%, assumed ±60%).'}
            </p>
          </>
        ) : (
          <p className={bullet}>
            {ar ? 'لا توقّع: القرار السليم بلا هدف رقمي يمكن توقّعه.' : 'No forecast: the sound decision has no numeric goal to project.'}
          </p>
        )}
      </div>
    </div>
  );
};

interface Props {
  datasetId: string;
  /** الأعمدة الرقمية فقط: المرونة تحتاج أرقامًا. */
  columns: string[];
  aggregation: { groupColumn: string; weightColumn?: string } | null;
  ar: boolean;
}

export const DecisionStatementsCard: React.FC<Props> = ({ datasetId, columns, aggregation, ar }) => {
  const [decisions, setDecisions] = useState<Decision[]>(() => [
    { id: 'd1', label: 'تقليل عدد الموظفين يزيد الإنتاجية', rows: [] },
    { id: 'd2', label: 'زيادة الموظفين وزيادة الحملات التسويقية تزيد الإنتاجية والأرباح', rows: [] },
  ]);
  const [readNotes, setReadNotes] = useState<Record<string, string[]>>({});
  const [horizon, setHorizon] = useState(6);
  const [defaultChange, setDefaultChange] = useState(20);
  const [report, setReport] = useState<Report | null>(null);
  /** نطاق القراءة الذي أعلنه الخادم: صفوف المجموعة كلها مقابل ما قيس فعلًا. */
  const [scope, setScope] = useState<{ rowCount: number | null; analysedRows: number | null; truncated: boolean; limit?: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoParsedFor = useRef('');
  const columnsKey = columns.join('|');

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

  const patchDecision = (id: string, patch: Partial<Decision>) =>
    setDecisions((current) => current.map((decision) => (decision.id === id ? { ...decision, ...patch } : decision)));
  const patchRow = (decisionId: string, id: string, patch: Partial<SpecRow>) =>
    setDecisions((current) => current.map((decision) => (
      decision.id === decisionId ? { ...decision, rows: decision.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) } : decision
    )));

  /** قراءة الجمل إلى صفوف: كل رافعة × هدف تصير صفًا يراه المستخدم ويعدّله. */
  const readDecisions = () => run('parse', async () => {
    if (!datasetId) throw new Error(ar ? 'اختر مجموعة بيانات أولًا.' : 'Pick a dataset first.');
    const readable = decisions.filter((decision) => decision.label.trim());
    if (!readable.length) throw new Error(ar ? 'اكتب جملة قرار واحدة على الأقل.' : 'Write at least one decision sentence.');
    const response = await api<ParsedResponse>('/api/decisions/statements', {
      datasetId,
      statements: readable.map((decision) => decision.label.trim()),
      parseOnly: true,
      changePct: defaultChange,
      ...(aggregation ? { aggregation } : {}),
    });
    setDecisions((current) => current.map((decision) => {
      const position = readable.findIndex((item) => item.id === decision.id);
      const parsed = position < 0 ? undefined : response.parsed[position];
      if (!parsed) return decision;
      const rows: SpecRow[] = [];
      for (const lever of parsed.levers) {
        for (const target of parsed.targets) {
          rows.push({
            id: rowId(),
            leverColumn: lever.column || '',
            direction: lever.direction,
            changePct: Math.round(lever.changePct),
            targetColumn: target.column || '',
          });
        }
      }
      return { ...decision, rows };
    }));
    setReadNotes((current) => {
      const next = { ...current };
      readable.forEach((decision, position) => {
        next[decision.id] = response.parsed[position]?.notes || [];
      });
      return next;
    });
  });

  // ملء أولي مرة واحدة لكل مجموعة: تبقى الصفحة صالحة للاستعمال فورًا.
  useEffect(() => {
    if (!datasetId || !columnsKey) return;
    if (autoParsedFor.current === datasetId) return;
    autoParsedFor.current = datasetId;
    setReport(null);
    setReadNotes({});
    void readDecisions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId, columnsKey]);

  const ready = decisions.length >= 2 && decisions.every(
    (decision) => decision.rows.length > 0 && decision.rows.every((row) => row.leverColumn && row.targetColumn)
  );

  const compare = () => run('compare', async () => {
    const response = await api<{
      report: Report;
      data?: { rowCount: number | null; analysedRows: number | null; truncated: boolean; limit?: number };
    }>('/api/decisions/statements', {
      datasetId,
      decisions: decisions.map((decision) => ({
        label: decision.label.trim() || 'قرار',
        rows: decision.rows.map(({ leverColumn, direction, changePct, targetColumn }) => ({ leverColumn, direction, changePct, targetColumn })),
      })),
      horizon,
      changePct: defaultChange,
      ...(aggregation ? { aggregation } : {}),
    });
    setReport(response.report);
    setScope(response.data ? {
      rowCount: response.data.rowCount ?? null,
      analysedRows: response.data.analysedRows ?? null,
      truncated: response.data.truncated === true,
      limit: response.data.limit,
    } : null);
  });

  const winner = report?.scenarios.find((scenario) => scenario.index === report.winnerIndex) || null;
  const columnOptions = columns.map((column) => <option key={column} value={column}>{column}</option>);

  return (
    <Card
      icon={Scale}
      title={ar ? 'قراراتك: رافعة، اتجاه، نسبة، هدف' : 'Your decisions: lever, direction, change, goal'}
      hint={ar
        ? 'كل قرار صفوف صريحة: ماذا تغيّر (الرافعة)، بأي اتجاه ونسبة، وأي هدف تريد تحريكه. اكتب جملة واضغط «اقرأ الجمل إلى صفوف» فتُملأ الصفوف — راجعها وعدّلها، فالحساب يجري على الصفوف لا على النص.'
        : 'Each decision is explicit rows: what you change, in which direction and by how much, and which goal. Write a sentence and press “Read sentences into rows”, then review and edit them — the maths runs on the rows.'}
    >
      <ErrorLine message={error} />

      <div className="space-y-3">
        {decisions.map((decision, index) => (
          <div key={decision.id} className="space-y-2 rounded-lg border border-[var(--cds-border-subtle)] p-2">
            <div className="flex items-start gap-2">
              <span className="mt-2 w-4 shrink-0 text-center text-[11px] font-bold text-[var(--cds-text-03)]">{index + 1}</span>
              <input
                className={inputClass}
                value={decision.label}
                onChange={(e) => patchDecision(decision.id, { label: e.target.value })}
                placeholder={ar ? 'اكتب القرار بالكلمات (يُستخدم لملء الصفوف وللعرض)' : 'Write the decision in words (fills rows and labels the result)'}
              />
              {decisions.length > 2 ? (
                <button
                  type="button"
                  onClick={() => setDecisions((current) => current.filter((item) => item.id !== decision.id))}
                  className="mt-1 rounded p-1 text-[var(--cds-text-03)] hover:text-[var(--cds-danger)]"
                  title={ar ? 'حذف القرار' : 'Remove decision'}
                >
                  <Trash2 size={13} />
                </button>
              ) : null}
            </div>

            {decision.rows.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-[var(--cds-text-03)]">
                    <tr className="border-b border-[var(--cds-border-subtle)]">
                      <th className="p-1.5 text-start font-medium">{ar ? 'الرافعة (ما نغيّره)' : 'Lever'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الاتجاه' : 'Direction'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'النسبة %' : 'Change %'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الهدف (ما نريد تحريكه)' : 'Goal'}</th>
                      <th className="p-1.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {decision.rows.map((row) => (
                      <tr key={row.id} className="border-b border-[var(--cds-border-subtle)]/60">
                        <td className="p-1.5">
                          <select className={inputClass} value={row.leverColumn} onChange={(e) => patchRow(decision.id, row.id, { leverColumn: e.target.value })}>
                            <option value="">{ar ? 'اختر عمودًا' : 'Pick a column'}</option>
                            {columnOptions}
                          </select>
                        </td>
                        <td className="p-1.5">
                          <select
                            className={inputClass}
                            value={row.direction}
                            onChange={(e) => patchRow(decision.id, row.id, { direction: e.target.value === 'down' ? 'down' : 'up' })}
                          >
                            <option value="up">{ar ? 'زيادة' : 'Increase'}</option>
                            <option value="down">{ar ? 'خفض' : 'Decrease'}</option>
                          </select>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={1}
                            max={50}
                            className={inputClass}
                            value={row.changePct}
                            onChange={(e) => patchRow(decision.id, row.id, { changePct: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })}
                          />
                        </td>
                        <td className="p-1.5">
                          <select className={inputClass} value={row.targetColumn} onChange={(e) => patchRow(decision.id, row.id, { targetColumn: e.target.value })}>
                            <option value="">{ar ? 'اختر عمودًا' : 'Pick a column'}</option>
                            {columnOptions}
                          </select>
                        </td>
                        <td className="p-1.5">
                          <button
                            type="button"
                            onClick={() => patchDecision(decision.id, { rows: decision.rows.filter((item) => item.id !== row.id) })}
                            className="rounded p-1 text-[var(--cds-text-03)] hover:text-[var(--cds-danger)]"
                            title={ar ? 'حذف الصف' : 'Remove row'}
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                {ar ? 'لا صفوف بعد — اضغط «اقرأ الجمل إلى صفوف»، أو أضف صفًا يدويًا.' : 'No rows yet — read the sentences into rows, or add a row manually.'}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Btn
                tone="ghost"
                onClick={() => patchDecision(decision.id, {
                  rows: [...decision.rows, {
                    id: rowId(),
                    leverColumn: columns[0] || '',
                    direction: 'up',
                    changePct: decision.rows[0]?.changePct ?? defaultChange,
                    targetColumn: columns[1] || columns[0] || '',
                  }],
                })}
              >
                {ar ? '+ صف' : '+ Row'}
              </Btn>
              {decision.rows.some((row) => !row.leverColumn || !row.targetColumn) ? (
                <span className="text-[10px] font-bold text-amber-600">{ar ? 'صفّ بلا عمود — لن يُحسب' : 'A row lacks a column'}</span>
              ) : null}
            </div>

            {(readNotes[decision.id] || []).length ? (
              <div className="space-y-0.5">
                {(readNotes[decision.id] || []).map((note, noteIndex) => (
                  <p key={`${decision.id}-n${noteIndex}`} className="text-[10px] text-amber-600">• {note}</p>
                ))}
              </div>
            ) : null}
          </div>
        ))}

        <div className="flex flex-wrap items-center gap-2">
          <Btn onClick={compare} busy={busy === 'compare'} disabled={!datasetId || !ready}>
            <Scale size={13} /> {ar ? 'قارن وبرهن' : 'Compare & prove'}
          </Btn>
          <Btn tone="ghost" onClick={readDecisions} busy={busy === 'parse'} disabled={!datasetId}>
            {ar ? 'اقرأ الجمل إلى صفوف' : 'Read sentences into rows'}
          </Btn>
          <Btn tone="ghost" onClick={() => setDecisions((current) => [...current, { id: `d${++seq}`, label: '', rows: [] }])}>
            {ar ? 'أضف قرارًا' : 'Add decision'}
          </Btn>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={ar ? 'أفق التوقّع (فترات)' : 'Forecast horizon'}>
            <select className={inputClass} style={{ width: 88 }} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
              {[3, 6, 12].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </Field>
          <Field label={ar ? 'النسبة الافتراضية %' : 'Default change %'}>
            <select className={inputClass} style={{ width: 88 }} value={defaultChange} onChange={(e) => setDefaultChange(Number(e.target.value))}>
              {[10, 15, 20, 30].map((value) => <option key={value} value={value}>{value}%</option>)}
            </select>
          </Field>
          <span className="pb-2 text-[10px] text-[var(--cds-text-03)]">
            {ar ? 'تُستخدم للنسبة عند إضافة صف أو قراءة جملة بلا نسبة.' : 'Used when a row or sentence has no explicit change.'}
          </span>
        </div>
        {!ready ? (
          <p className="text-[10px] text-[var(--cds-text-03)]">
            {ar ? 'كل قرار يحتاج صفًا واحدًا على الأقل باختيار رافعة وهدف من أعمدة بياناتك.' : 'Each decision needs at least one row with a lever and a goal from your columns.'}
          </p>
        ) : null}
      </div>

      {report ? (
        <div className="space-y-3 text-[11px]">
          <p className="text-[10px] text-[var(--cds-text-03)]">
            {ar
              ? `محسوب من الصفوف أعلاه على ${nf(report.basis.rows, 0)} صفًا — عدّل صفًا وأعد المقارنة لترى الفرق.`
              : `Computed from the rows above on ${nf(report.basis.rows, 0)} rows — edit a row and compare again.`}
          </p>
          {scope?.truncated ? (
            <p className="text-[10px] font-bold text-amber-600">
              {ar
                ? `قُرئ ${nf(scope.analysedRows ?? report.basis.rows, 0)} صفًا من ${nf(scope.rowCount ?? 0, 0)} في مجموعتك (سقف التحليل ${nf(scope.limit ?? 0, 0)} صف) — القياس على الصفوف المقروءة فقط، والباقي غير محسوب.`
                : `Read ${nf(scope.analysedRows ?? report.basis.rows, 0)} of ${nf(scope.rowCount ?? 0, 0)} rows (analysis cap ${nf(scope.limit ?? 0, 0)}) — only the read rows are measured; the rest are not computed.`}
            </p>
          ) : null}
          <p className="text-[10px] text-[var(--cds-text-03)]">
            {ar
              ? 'الدرجة تُحسب باتجاه التحسّن لكل مقياس: انخفاض التكاليف والمخزون إيجابي، وارتفاع الأرباح والمبيعات والإنتاجية إيجابي. ارتفاع التكاليف لا يُعدّ مكسبًا.'
              : 'Scores are improvement-aligned: lower cost and inventory count positive; higher profit, sales and productivity count positive. Rising cost is never a gain.'}
          </p>

          <SummaryBlock report={report} winner={winner} ar={ar} />

          {winner ? (
            <div className="rounded-lg border border-[var(--cds-interactive-01)]/40 bg-[var(--cds-interactive-01)]/5 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="ok">{ar ? `القرار الأنسب: رقم ${winner.index + 1}` : `Best decision: #${winner.index + 1}`}</Badge>
                <span className="font-bold text-[var(--cds-text-01)]">
                  {pct(winner.scorePct)} {ar ? 'باتجاه التحسّن' : 'improvement-aligned'}
                </span>
                <Badge tone={SOURCE_LABEL[winner.confidence].tone}>
                  {ar ? SOURCE_LABEL[winner.confidence].ar : SOURCE_LABEL[winner.confidence].en}
                </Badge>
              </div>
              <p className="mt-1 text-[var(--cds-text-02)]">«{winner.text}»</p>
              <div className="mt-1 flex flex-wrap gap-3">
                {winner.targets.map((target) => (
                  <span key={`${target.label}-${target.column}`} className={target.alignedPct >= 0 ? 'text-emerald-600' : 'text-[var(--cds-danger)]'}>
                    {target.label}: {pct(target.changePct)}
                    <span className="text-[var(--cds-text-03)]">
                      {' · '}{ar ? 'المطلوب' : 'wanted'} {target.desired === 'up' ? (ar ? 'ارتفاع' : 'up') : (ar ? 'انخفاض' : 'down')}
                      {' · '}{ar ? 'يُحسب' : 'scored'} {pct(target.alignedPct)}
                      {' · '}{ar ? SOURCE_LABEL[target.source].ar : SOURCE_LABEL[target.source].en}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="text-[var(--cds-text-03)]">
                <tr className="border-b border-[var(--cds-border-subtle)]">
                  <th className="p-1.5 text-start font-medium">#</th>
                  <th className="p-1.5 text-start font-medium">{ar ? 'القرار' : 'Decision'}</th>
                  <th className="p-1.5 text-start font-medium">{ar ? 'الدرجة' : 'Score'}</th>
                  <th className="p-1.5 text-start font-medium">{ar ? 'التوقّع لكل هدف' : 'Per-goal'}</th>
                  <th className="p-1.5 text-start font-medium">{ar ? 'المصدر' : 'Source'}</th>
                  <th className="p-1.5 text-start font-medium">{ar ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody>
                {report.scenarios.map((scenario) => (
                  <tr key={scenario.index} className={`border-b border-[var(--cds-border-subtle)]/60 ${scenario.index === report.winnerIndex ? 'bg-[var(--cds-interactive-01)]/5' : ''}`}>
                    <td className="p-1.5 font-bold text-[var(--cds-text-01)]">{scenario.index + 1}</td>
                    <td className="p-1.5 text-[var(--cds-text-02)]">{scenario.text}</td>
                    <td className={`p-1.5 font-bold ${scenario.scorePct < 0 ? 'text-[var(--cds-danger)]' : 'text-emerald-600'}`}>
                      {pct(scenario.scorePct)}
                    </td>
                    <td className="p-1.5">
                      {scenario.targets
                        .map((target) => `${target.label} ${pct(target.changePct)} · ${ar ? 'المطلوب' : 'wanted'} ${target.desired === 'up' ? (ar ? 'ارتفاع' : 'up') : (ar ? 'انخفاض' : 'down')}`)
                        .join(' · ') || '—'}
                    </td>
                    <td className="p-1.5">
                      {ar ? SOURCE_LABEL[scenario.confidence].ar : SOURCE_LABEL[scenario.confidence].en}
                    </td>
                    <td className="p-1.5">
                      {scenario.feasible ? (ar ? 'قابل للتنفيذ' : 'feasible') : <span className="text-[var(--cds-danger)]">{ar ? 'غير قابل' : 'infeasible'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg bg-[var(--cds-layer-02)] p-2">
            <p className="font-bold text-[var(--cds-text-01)]">{ar ? 'البرهان' : 'The proof'}</p>
            {report.proof.map((line, index) => <p key={index} className="text-[var(--cds-text-02)]">• {isolateNumbers(line)}</p>)}
          </div>

          {winner && winner.forecast.length ? (
            <div className="space-y-2 rounded-lg border border-[var(--cds-border-subtle)] p-2">
              <p className="font-bold text-[var(--cds-text-01)]">
                {ar ? 'التوقّع المستقبلي للقرار الأنسب' : 'Forecast for the best decision'}
                {winner.forecastTarget ? ` — «${winner.forecastTarget.label}»` : ''}
              </p>
              <p className="text-[10px] text-amber-600">
                {ar
                  ? `الأساس = متوسط عمود «${winner.forecastTarget?.column || '—'}» في ${nf(report.basis.rows, 0)} صفًا. التدرّج خطّي افتراضي: أثر القرار يوزّع بالتساوي على الفترات حتى الأفق، وليس نموذجًا موسميًا. النطاق يتّسع حسب مصدر القياس (مقيس ±30%، افتراض ±60%).`
                  : `Baseline = mean of «${winner.forecastTarget?.column || '—'}» over ${nf(report.basis.rows, 0)} rows. Default linear ramp: the effect is spread evenly across periods — not a seasonal model. The band widens with source quality (measured ±30%, assumed ±60%).`}
              </p>
              <div className="h-[220px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={winner.forecast}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--cds-border-subtle)" />
                    <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line type="monotone" dataKey="baseline" name={ar ? 'الأساس' : 'Baseline'} stroke="#8d8d8d" dot={false} />
                    <Line type="monotone" dataKey="expected" name={ar ? 'المتوقّع' : 'Expected'} stroke="#0f62fe" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="low" name={ar ? 'حد أدنى' : 'Low'} stroke="#a8c0ff" strokeDasharray="4 4" dot={false} />
                    <Line type="monotone" dataKey="high" name={ar ? 'حد أعلى' : 'High'} stroke="#a8c0ff" strokeDasharray="4 4" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-[var(--cds-text-03)]">
                    <tr className="border-b border-[var(--cds-border-subtle)]">
                      <th className="p-1.5 text-start font-medium">{ar ? 'الفترة' : 'Period'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الأساس' : 'Baseline'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'المتوقّع' : 'Expected'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'النطاق' : 'Range'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {winner.forecast.map((point) => (
                      <tr key={point.period} className="border-b border-[var(--cds-border-subtle)]/60">
                        <td className="p-1.5">{point.period}</td>
                        <td className="p-1.5">{nf(point.baseline)}</td>
                        <td className="p-1.5 font-bold text-[var(--cds-text-01)]">{nf(point.expected)}</td>
                        <td className="p-1.5 text-[var(--cds-text-03)]">{iso(`${nf(point.low)} — ${nf(point.high)}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {report.elasticity.length ? (
            <div className="space-y-1 rounded-lg bg-[var(--cds-layer-02)] p-2">
              <p className="font-bold text-[var(--cds-text-01)]">{ar ? 'مصدر كل رقم: المرونة وأساسها' : 'Source of every number: elasticity and basis'}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-[var(--cds-text-03)]">
                    <tr className="border-b border-[var(--cds-border-subtle)]">
                      <th className="p-1.5 text-start font-medium">{ar ? 'الرافعة' : 'Lever'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'الهدف' : 'Goal'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'لكل 1%' : 'per 1%'}</th>
                      <th className="p-1.5 text-start font-medium">R²</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'صفوف' : 'n'}</th>
                      <th className="p-1.5 text-start font-medium">{ar ? 'المصدر' : 'Source'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.elasticity.map((estimate) => (
                      <tr key={`${estimate.lever}-${estimate.target}`} className="border-b border-[var(--cds-border-subtle)]/60">
                        <td className="p-1.5 text-[var(--cds-text-01)]">{estimate.lever}</td>
                        <td className="p-1.5 text-[var(--cds-text-01)]">{estimate.target}</td>
                        <td className="p-1.5">{nf(estimate.value, 3)}%</td>
                        <td className="p-1.5">{estimate.source === 'measured' ? nf(estimate.r2, 3) : '—'}</td>
                        <td className="p-1.5">{estimate.source === 'measured' ? estimate.n : '—'}</td>
                        <td className="p-1.5">
                          <Badge tone={SOURCE_LABEL[estimate.source].tone}>{ar ? SOURCE_LABEL[estimate.source].ar : SOURCE_LABEL[estimate.source].en}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.elasticity.filter((estimate) => estimate.source === 'assumed').map((estimate) => (
                <p key={`note-${estimate.lever}-${estimate.target}`} className="text-[10px] text-amber-600">
                  • {estimate.lever} → {estimate.target}: {estimate.note}
                </p>
              ))}
              <p className="text-[10px] text-[var(--cds-text-03)]">
                {ar
                  ? `الأوزان: الأرباح والمبيعات ×2 · الأفق ${report.basis.horizon} فترة · النسبة الافتراضية ${report.basis.changePct}% · الصفوف المقيس عليها ${nf(report.basis.rows, 0)}.`
                  : `Weights: profit and sales ×2 · horizon ${report.basis.horizon} · default change ${report.basis.changePct}% · rows ${nf(report.basis.rows, 0)}.`}
              </p>
            </div>
          ) : null}

          {report.scenarios.flatMap((scenario) => scenario.notes.map((note) => ({ key: `s${scenario.index}-${note}`, note }))).map((item) => (
            <p key={item.key} className="text-[10px] text-amber-600">• {isolateNumbers(item.note)}</p>
          ))}
          {report.notes.map((note, index) => <p key={`n${index}`} className="text-[10px] text-[var(--cds-text-03)]">• {isolateNumbers(note)}</p>)}
        </div>
      ) : null}
    </Card>
  );
};

export default DecisionStatementsCard;
