/**
 * صياغة القرار بالعربية: من أرقام المحلّل إلى جملة يمكن العمل بها.
 *
 * القاعدة: كل جملة تحمل رقمها ومصدره. لا «الحل الأمثل» إن كانت هناك فجوة،
 * ولا «تكلفة صفر» لمتطلب ملزِم بلا أثر، بل «لا يقيّد القرار الآن».
 */

import type { DecisionModel } from './model';
import type { DecisionSummary, RequirementOutcome } from './compare';

const nf = (value: number, digits = 2) =>
  value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });

const signed = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${nf(value, digits)}`;

function describeStatus(summary: DecisionSummary): string {
  switch (summary.status) {
    case 'optimal':
      return summary.gap !== null && summary.gap > 0
        ? `حلّ أمثل مُثبَت ضمن فجوة ${(summary.gap * 100).toFixed(2)}%`
        : 'حلّ أمثل مُثبَت';
    case 'feasible':
      return 'حلّ ممكن — لم تُثبَت أمثليته';
    case 'infeasible':
      return 'لا يوجد حلّ يفي بكل المتطلبات';
    case 'unbounded':
      return 'الهدف غير محدود — يوجد اتجاه يزيد الربح/يقلّل التكلفة بلا سقف';
    case 'time_limit':
      return 'توقّف الحلّ عند المهلة قبل إثبات الأمثلية';
    default:
      return 'تعذّر الحلّ';
  }
}

function bindingSentence(req: RequirementOutcome): string {
  const unit = req.unit ? ` ${req.unit}` : ' وحدة';
  if (!req.shadowPrice) {
    return `«${req.label}» ملزِم عند ${nf(req.achieved)}: استُنفد بالكامل، لكن أثره على الهدف صفر حاليًا — تخفيفه لا يزيد الربح ولا يقلّل التكلفة قبل أن يتحول متطلب آخر إلى القيد الحاكم.`;
  }
  const direction = req.shadowPrice > 0 ? 'يزيد' : 'يقلّل';
  return `«${req.label}» ملزِم عند ${nf(req.achieved)}${unit ? ` ${unit.trim()}` : ''}. كل وحدة إضافية منه ${direction} الهدف بمقدار ${nf(Math.abs(req.shadowPrice))} — هذا هو الثمن الحقيقي لهذا المتطلب.`;
}

function freeSentence(req: RequirementOutcome): string {
  const slack = Math.abs(req.slack);
  return `«${req.label}» غير ملزِم: فائض ${nf(slack)}${req.unit ? ` ${req.unit}` : ''} — يمكن تشديده بهذا المقدار دون أي خسارة في الهدف.`;
}

export interface DecisionNarrative {
  headline: string;
  status: string;
  paragraphs: string[];
  nextSteps: string[];
}

export function explainDecision(model: DecisionModel, summary: DecisionSummary): DecisionNarrative {
  const paragraphs: string[] = [];
  const nextSteps: string[] = [];
  const unitWord = model.direction === 'max' ? 'ربحًا' : 'تكلفة';

  if (summary.status === 'infeasible') {
    return {
      headline: summary.conflict?.text || 'المتطلبات لا تجتمع معًا.',
      status: describeStatus(summary),
      paragraphs: summary.conflict?.requirements.length
        ? [`المتطلبات المتعارضة: ${summary.conflict.requirements.map((r) => `«${r}»`).join('، ')}.`]
        : [],
      nextSteps: [
        'ارخِ أحد المتطلبات المتعارضة: ارفع سقف سعة، أو اخفض حدًا أدنى، ثم أعد الحلّ.',
        'أو اجعل أحد المتطلبين «مرغوبًا» بدل «ملزِم» لتقيس أثره بلا أن يمنع الحلّ.',
      ],
    };
  }

  if (summary.status === 'unbounded') {
    return {
      headline: 'الهدف مفتوح بلا سقف: المتغيّرات غير محدودة من الأعلى ولا يوجد متطلب يقيّدها.',
      status: describeStatus(summary),
      paragraphs: ['مثال: منتج بربح موجب وسعة غير محدودة سيُنتَج بلا نهاية.'],
      nextSteps: ['أضف سقفًا (سعة خط، ميزانية، حد طلب) ثم أعد الحلّ.'],
    };
  }

  if (summary.status === 'time_limit') {
    paragraphs.push('لم تُغلق فجوة الأمثلية داخل المهلة، فالنتيجة أفضل حلّ تم إثباته حتى لحظة الإيقاف.');
  }

  if (summary.objective !== null) {
    paragraphs.push(
      `${describeStatus(summary)}: ${model.objectiveLabel} = ${nf(summary.objective)}${model.direction === 'max' ? '' : ' (تكلفة)'}، بعد ${nf(summary.ms)} مللي ثانية.`
    );
  }

  const top = summary.ranked.filter((r) => r.binding).slice(0, 3);
  for (const req of top) paragraphs.push(bindingSentence(req));

  const free = summary.requirements.filter((r) => r.priority === 'hard' && !r.binding).slice(0, 3);
  for (const req of free) paragraphs.push(freeSentence(req));

  if (!summary.ranked.length) {
    paragraphs.push('لا توجد متطلبات ملزِمة — النموذج بلا قيود، فأي كمية موجبة تحقق الهدف.');
  }

  if (summary.softMissed.length) {
    paragraphs.push(
      `متطلبات مرغوبة لم تتحقّق: ${summary.softMissed.map((r) => `«${r.label}» (${signed(r.slack)})`).join('، ')} — لم تُقيِّد الحلّ، لكنها تكشف فرقًا بين ما تريده وما يسمح به النموذج.`
    );
  }

  if (summary.decision.length) {
    const topLines = [...summary.decision].sort((a, b) => b.value - a.value).slice(0, 3);
    paragraphs.push(`أكبر قرارات الخطة: ${topLines.map((l) => `${l.label} = ${nf(l.value)}`).join('، ')}.`);
  }

  const zero = summary.zeroShadow;
  if (zero.length) {
    paragraphs.push(
      `متطلبات ملزِمة بلا أثر رقمي الآن: ${zero.map((r) => `«${r.label}»`).join('، ')} — مشبعة لكنها ليست عنق الزجاجة.`
    );
  }

  nextSteps.push('ارفع قيمة المتطلب الأكثر أثرًا بوحدة واحدة، أو اخفضها، وأعد الحلّ لترى الفرق في الهدف مباشرة.');
  if (summary.gap !== null && summary.gap > 0) {
    nextSteps.push('لتقليل الفجوة: ارفع المهلة أو شدّد الفجوة المقبولة في خيارات الحلّ.');
  }
  if (summary.decision.length > 1) {
    nextSteps.push('قارن خطتك الحالية بالحلّ: الفرق في الهدف هو قيمة التحسين، لا مجرد رقم آخر.');
  }

  return {
    headline:
      summary.bindingCount > 0
        ? `القرار يحقّق ${model.objectiveLabel} = ${nf(summary.objective ?? 0)}، ويحكمه ${summary.bindingCount} متطلبًا من ${summary.hardCount}.`
        : `القرار يحقّق ${model.objectiveLabel} = ${nf(summary.objective ?? 0)} بلا متطلب ملزِم.`,
    status: describeStatus(summary),
    paragraphs,
    nextSteps,
  };
}
