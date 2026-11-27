/**
 * التقرير التلقائي الكامل: من كل القياسات إلى نص واحد قابل للتسليم.
 *
 * ليس «ملخّصًا بالذكاء الاصطناعي»: كل جملة تُبنى من رقم محسوب في هذا الطلب،
 * وتُذكر حدودها معها. التقرير يُنتج Markdown حتى يُنسخ إلى بريد أو محضر
 * اجتماع بلا إعادة صياغة.
 */

import type { DecisionModel } from './model';
import type { DecisionSummary } from './compare';
import type { DecisionNarrative } from './explain';
import type { BootstrapReport } from './uncertainty';
import type { TornadoReport } from './tornado';
import type { ParetoReport } from './pareto';
import type { CalibrationReport } from './calibration';
import type { OutcomeReport } from './outcomes';
import type { DecisionCertificate } from './certificate';

export interface ReportInput {
  model: DecisionModel;
  summary: DecisionSummary;
  narrative: DecisionNarrative;
  certainty?: BootstrapReport | null;
  tornado?: TornadoReport | null;
  pareto?: ParetoReport | null;
  calibration?: CalibrationReport | null;
  outcome?: OutcomeReport | null;
  certificate?: DecisionCertificate | null;
  dataset?: { name: string; rowCount: number; analysedRows: number; truncated: boolean } | null;
}

export interface ReportSection {
  id: string;
  title: string;
  body: string;
}

export interface DecisionReport {
  markdown: string;
  sections: ReportSection[];
  /** عدد الأرقام المستشهد بها — مقياس «لا جملة بلا رقم». */
  citations: number;
  missing: string[];
}

const nf = (value: number | null | undefined, digits = 2): string =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });

const VERDICT_AR: Record<BootstrapReport['verdict'], string> = {
  stable: 'مستقر',
  moderate: 'مستقر جزئيًّا',
  fragile: 'هشّ',
  infeasible: 'غير جدير',
  insufficient: 'غير كافٍ للحكم',
};

export function buildDecisionReport(input: ReportInput): DecisionReport {
  const { model, summary, narrative } = input;
  const sections: ReportSection[] = [];
  const missing: string[] = [];
  let citations = 0;
  const count = (text: string) => {
    citations += (text.match(/\d/g) || []).length;
    return text;
  };

  // 1 — الملخص التنفيذي
  const headline = count(
    `**${model.name}** — ${narrative.status}. ${model.objectiveLabel} = ${nf(summary.objective)}، ` +
      `بعد ${nf(summary.ms, 0)} مللي ثانية على محلّل ${summary.solverVersion ? `HiGHS ${summary.solverVersion}` : 'HiGHS'}، ` +
      `مع ${summary.bindingCount} متطلبًا ملزِمًا من ${summary.hardCount}.`
  );
  sections.push({ id: 'summary', title: 'الملخص التنفيذي', body: `${headline}\n\n${narrative.headline}` });

  // 2 — القرار
  const decisionLines = summary.decision
    .slice()
    .sort((a, b) => b.value - a.value)
    .slice(0, 12)
    .map((line) => `| ${line.label} | ${nf(line.value)} | ${(line.share * 100).toFixed(1)}% |`)
    .join('\n');
  const decisionBody = count(
    summary.decision.length
      ? `| البند | الكمية | الحصة |\n| --- | ---: | ---: |\n${decisionLines}`
      : 'لا بنود موجبة في الحلّ: القرار يقتصر على الصفر في كل المتغيّرات.'
  );
  sections.push({ id: 'decision', title: 'الخطة المقترحة', body: decisionBody });

  // 3 — ما يحكم القرار
  const drivers = summary.ranked
    .filter((req) => req.binding)
    .slice(0, 6)
    .map(
      (req) =>
        `- «${req.label}»: متحقّق ${nf(req.achieved)} من ${nf(req.rhs)}` +
        (req.shadowPrice === null ? '، قيمة الظل غير معرّفة (MIP).' : `، قيمة الظل ${nf(req.shadowPrice, 4)} لكل وحدة.`)
    )
    .join('\n');
  sections.push({
    id: 'drivers',
    title: 'ما يحكم القرار',
    body: count(drivers || 'لا متطلبات ملزِمة — النموذج بلا قيد فعّال، فأي كمية موجبة تحقّق الهدف.'),
  });

  // 4 — اليقين
  if (input.certainty) {
    const c = input.certainty;
    const body = count(
      `الحكم: **${VERDICT_AR[c.verdict]}** على ${c.used} نسخة معاينة من ${c.samples}.\n\n` +
        `- نسبة النسخ القابلة للحلّ: ${(c.feasibleRate * 100).toFixed(1)}%\n` +
        `- ثبات القيود الملزِمة: ${(c.bindingStability * 100).toFixed(1)}%\n` +
        `- ثبات بنية القرار (تداخل أعلى 5 بنود): ${(c.structureStability * 100).toFixed(1)}%\n` +
        `- نطاق الهدف 90%: ${nf(c.objective.p05)} — ${nf(c.objective.p95)} (المتوسط ${nf(c.objective.mean)})` +
        (c.meanAbsDeviationPct === null ? '' : `\n- متوسط انحراف الهدف: ${c.meanAbsDeviationPct}%`) +
        `\n\n${c.notes.map((note) => `> ${note}`).join('\n>\n')}`
    );
    sections.push({ id: 'certainty', title: 'يقين القرار', body });
  } else {
    missing.push('يقين القرار (لم تُطلب إعادة المعاينة أو لا توجد بيانات مرتبطة)');
  }

  // 5 — الحساسية (Tornado)
  if (input.tornado?.bars.length) {
    const bars = input.tornado.bars
      .slice(0, 8)
      .map(
        (bar) =>
          `| ${bar.label} (${bar.kind === 'coefficient' ? 'معامل' : 'متطلب'}) | ${bar.lowPct}% / +${bar.highPct}% | ${nf(bar.swing)} | ${
            bar.swingPct === null ? '—' : `${bar.swingPct}%`
          } |`
      )
      .join('\n');
    sections.push({
      id: 'tornado',
      title: 'أي افتراض يحرّك النتيجة؟',
      body: count(
        `الأثر مرتّب من الأكبر. مجموع الأرجحة ${nf(input.tornado.totalSwing)} من وحدات «${input.tornado.objectiveUnit}».\n\n` +
          `| العامل | المدى | الأرجحة | من الهدف |\n| --- | --- | ---: | ---: |\n${bars}`
      ),
    });
  } else {
    missing.push('مخطط الحساسية (Tornado)');
  }

  // 6 — المقايضات
  if (input.pareto?.frontier.length) {
    const p = input.pareto;
    const rows = p.frontier
      .map((point) => `| ${nf(point.primary)} | ${nf(point.secondary)} |${p.knee === point ? ' ★' : ''}`)
      .join('\n');
    sections.push({
      id: 'pareto',
      title: 'المقايضات على حدّ باريتو',
      body: count(
        `| ${p.primaryLabel} | ${p.secondaryLabel} |\n| ---: | ---: |\n${rows}\n\n` +
          `${p.tradeoffPerUnit === null ? '' : `معدّل المقايضة بين الطرفين: ${nf(p.tradeoffPerUnit)} من «${p.secondaryLabel}» مقابل وحدة من «${p.primaryLabel}». `}` +
          `${p.knee ? 'النقطة ★ هي «الرُكبة»: أكبر مكسب مقابل أقل خسارة.' : ''}`
      ),
    });
  } else {
    missing.push('حدّ باريتو (يتطلب هدفًا ثانيًا)');
  }

  // 7 — المعايرة
  if (input.calibration) {
    const cal = input.calibration;
    const weakest = cal.coefficients
      .slice()
      .sort((a, b) => b.cv - a.cv)
      .slice(0, 5)
      .map((row) => `- «${row.label}»: المتوسط ${nf(row.mean)} ± ${nf(row.ci95)} (n=${row.n}، تباين ${(row.cv * 100).toFixed(1)}%${row.driftPct === null ? '' : `، انحراف زمني ${row.driftPct}%`}).`)
      .join('\n');
    sections.push({
      id: 'calibration',
      title: 'معايرة المعاملات',
      body: count(
        `الحكم: **${cal.verdict}** من ${cal.rowCount.toLocaleString('en-US')} صفًا.\n\n${weakest}` +
          (cal.elasticity
            ? `\n\nالمرونة المقدّرة: ${nf(cal.elasticity.elasticity, 3)} ± ${nf(cal.elasticity.ci95, 3)} (R²=${cal.elasticity.r2}، n=${cal.elasticity.n}) — صالحة فقط ضمن ${nf(cal.elasticity.driverRange.min)}–${nf(cal.elasticity.driverRange.max)}.`
            : '')
      ),
    });
  } else {
    missing.push('معايرة المعاملات (لم تُطلب)');
  }

  // 8 — الحلقة المغلقة
  if (input.outcome) {
    const o = input.outcome;
    sections.push({
      id: 'outcome',
      title: 'الخطة مقابل الواقع',
      body: count(
        `الحكم: **${o.verdict}** — متوسط الخطأ ${o.mape === null ? '—' : `${o.mape}%`} على ${o.matched} بندًا، ` +
          `وإجمالي مخطط ${nf(o.totalPlanned)} مقابل فعلي ${nf(o.totalActual)} (${o.totalDeltaPct === null ? '—' : `${o.totalDeltaPct}%`}).`
      ),
    });
  } else {
    missing.push('الحلقة المغلقة (لا نتيجة فعلية مسجّلة بعد)');
  }

  // 9 — الشهادة
  if (input.certificate) {
    const cert = input.certificate;
    const failed = cert.payload.gates.filter((gate) => !gate.pass);
    sections.push({
      id: 'certificate',
      title: 'شهادة القرار',
      body: count(
        `المعرّف ${cert.id}، بصمة المحتوى ${cert.payloadHash.slice(0, 16)}…، سلسلة ${cert.chainHash.slice(0, 16)}…\n\n` +
          `بوابات الحوكمة: ${cert.payload.gates.length - failed.length}/${cert.payload.gates.length} ناجحة.` +
          (failed.length ? `\n\n${failed.map((gate) => `- **${gate.label}**: ${gate.detail}`).join('\n')}` : '\n\nكل البوابات ناجحة.')
      ),
    });
  } else {
    missing.push('شهادة القرار (لم تُصدر)');
  }

  // 10 — الحدود والافتراضات
  const assumptions = [...(model.notes || []), ...summary.warnings, ...(input.dataset?.truncated ? ['النتيجة على جزء من الصفوف — انظر بوابة «كل الصفوف».'] : [])];
  sections.push({
    id: 'limits',
    title: 'الافتراضات والحدود',
    body: count(
      assumptions.length
        ? assumptions.map((note) => `- ${note}`).join('\n')
        : '- لا افتراضات معلنة في النموذج. غياب الافتراض لا يعني غيابها: راجع مصدر كل عمود قبل التعميم.'
    ),
  });

  const header = `# ${model.name}\n\n> تقرير مولّد من محلّل HiGHS على بياناتك. القسم «الحدود والافتراضات» جزء من التقرير لا ملحق.\n`;
  const markdown = `${header}\n${sections.map((section) => `## ${section.title}\n\n${section.body}`).join('\n\n')}\n`;

  return { markdown, sections, citations, missing };
}
