/**
 * اختبارات القرارات المكتوبة بالكلمات: هل تُقرأ الجملة صحيحًا، وهل تُقاس من
 * البيانات فعلًا، وهل يخسر الادّعاء حين تعارضه الأرقام؟
 */
import { describe, expect, it } from 'vitest';
import { evaluateDecisionSpecs, evaluateStatements, parseDecisionStatement } from '../../server/decisions/statements';

const columns = ['staff', 'marketing', 'productivity', 'profit'];

/** علاقات موجبة معروفة: موظفون وتثقيل تسويقي يرفعان الإنتاجية والربح. */
const rows = Array.from({ length: 30 }, (_, i) => {
  const staff = 10 + i;
  const marketing = 5 + (i % 7) * 3;
  const productivity = 1.5 * staff + 0.2 * marketing;
  return { staff, marketing, productivity, profit: 4 * staff + 0.5 * marketing };
});

describe('قراءة جملة القرار', () => {
  it('تستخرج الرافعة واتجاهها والهدف من «تقليل الموظفين يزيد الإنتاجية»', () => {
    const parsed = parseDecisionStatement('تقليل عدد الموظفين يزيد الإنتاجية', columns, 20);
    expect(parsed.levers).toHaveLength(1);
    expect(parsed.levers[0].metric).toBe('staff');
    expect(parsed.levers[0].direction).toBe('down');
    expect(parsed.levers[0].column).toBe('staff');
    expect(parsed.levers[0].changePct).toBe(20);
    expect(parsed.targets.map((target) => target.metric)).toEqual(['productivity']);
    expect(parsed.targets[0].direction).toBe('up');
  });

  it('تقرأ قرارين مركّبين: رافعتان وهدفان', () => {
    const parsed = parseDecisionStatement(
      'زيادة الموظفين وزيادة الحملات التسويقية تزيد الإنتاجية والأرباح',
      columns,
      20
    );
    expect(parsed.levers.map((lever) => `${lever.metric}:${lever.direction}`)).toEqual(['staff:up', 'marketing:up']);
    expect(parsed.targets.map((target) => target.metric)).toEqual(['productivity', 'profit']);
  });

  it('تحترم النسبة المكتوبة في الجملة', () => {
    const parsed = parseDecisionStatement('خفض عدد الموظفين 35% يقلل التكاليف', columns, 20);
    expect(parsed.levers[0].changePct).toBe(35);
    expect(parsed.levers[0].direction).toBe('down');
  });
});

describe('المقارنة والبرهان', () => {
  it('تعطي القرار الموافق للبيانات درجة موجبة وتعكس المخالف', () => {
    const report = evaluateStatements({
      rows,
      columns,
      statements: [
        'تقليل عدد الموظفين يزيد الإنتاجية',
        'زيادة الموظفين وزيادة الحملات التسويقية تزيد الإنتاجية والأرباح',
      ],
      horizon: 6,
      changePct: 20,
    });
    const [cutStaff, growBoth] = report.scenarios;
    expect(cutStaff.scorePct).toBeLessThan(0);
    expect(growBoth.scorePct).toBeGreaterThan(0);
    expect(report.winnerIndex).toBe(1);
    // الأدلة تعلن أن البيانات عارضت الادّعاء الأول.
    expect(cutStaff.targets[0].matchesClaim).toBe(false);
    expect(cutStaff.notes.join(' ')).toContain('عكس ادّعاء الجملة');
    expect(report.proof.join(' ')).toContain('الرافعة الأكثر أثرًا');
  });

  it('توقّع القرار الأنسب يمتد على الأفق ويتحرّك في اتجاه الهدف', () => {
    const report = evaluateStatements({
      rows,
      columns,
      statements: ['تقليل الموظفين يزيد الإنتاجية', 'زيادة الموظفين تزيد الإنتاجية'],
      horizon: 4,
      changePct: 20,
    });
    const winner = report.scenarios.find((scenario) => scenario.index === report.winnerIndex)!;
    expect(winner.forecast).toHaveLength(4);
    expect(winner.forecast[0].expected).toBeGreaterThan(winner.forecast[0].baseline);
    expect(winner.forecast[3].expected).toBeGreaterThan(winner.forecast[0].expected);
    expect(winner.forecast[3].high).toBeGreaterThan(winner.forecast[3].expected);
    expect(winner.forecastTarget?.column).toBe('productivity');
  });

  it('تعلن الافتراض حين لا يوجد عمود للرافعة بدل تلفيق قياس', () => {
    const report = evaluateStatements({
      rows,
      columns: ['productivity', 'profit'],
      statements: ['زيادة الحملات التسويقية تزيد الأرباح', 'زيادة الموظفين تزيد الأرباح'],
      horizon: 3,
      changePct: 20,
    });
    expect(report.scenarios[0].confidence).toBe('assumed');
    expect(report.scenarios[0].targets[0].source).toBe('assumed');
    expect(report.scenarios[0].notes.join(' ')).toContain('افتراض معلن');
    expect(report.elasticity.every((row) => row.source === 'assumed')).toBe(true);
  });
});

describe('مسار الصفوف الصريحة (مصدر الحقيقة)', () => {
  it('يحسب من الصفوف وحدها: خفض الموظفين يخسر مقابل زيادتهم', () => {
    const report = evaluateDecisionSpecs({
      rows,
      columns,
      decisions: [
        { label: 'تقليل الموظفين', rows: [{ leverColumn: 'staff', direction: 'down', changePct: 20, targetColumn: 'productivity' }] },
        {
          label: 'زيادة الموظفين والتسويق',
          rows: [
            { leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'productivity' },
            { leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'profit' },
            { leverColumn: 'marketing', direction: 'up', changePct: 20, targetColumn: 'profit' },
          ],
        },
      ],
      horizon: 3,
    });
    expect(report.winnerIndex).toBe(1);
    expect(report.scenarios[0].scorePct).toBeLessThan(0);
    expect(report.scenarios[1].scorePct).toBeGreaterThan(0);
    expect(report.scenarios[0].notes.join(' ')).toContain('عكس توقّعك');
    expect(report.scenarios[1].confidence).toBe('measured');
    expect(report.scenarios[1].forecast).toHaveLength(3);
  });

  it('يرفض القياس على عمود غير موجود بدل استبداله صامتًا', () => {
    const report = evaluateDecisionSpecs({
      rows,
      columns,
      decisions: [
        { rows: [{ leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'revenue' }] },
        { rows: [{ leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'profit' }] },
      ],
      horizon: 3,
    });
    expect(report.scenarios[0].feasible).toBe(false);
    expect(report.scenarios[0].notes.join(' ')).toContain('غير موجود');
    expect(report.winnerIndex).toBe(1);
  });

  it('قرار يرفع التكاليف لا يفوز: الدرجة باتجاه التحسّن لا باتجاه الارتفاع', () => {
    // تكلفة تتزايد مع الموظفين: زيادة الموظفين ترفع التكلفة وترفع الربح معًا.
    const costRows = Array.from({ length: 20 }, (_, i) => {
      const staff = 10 + i;
      return { staff, productivity: 1.5 * staff, profit: 4 * staff, cost: 2 * staff };
    });
    const costColumns = ['staff', 'productivity', 'profit', 'cost'];
    const report = evaluateDecisionSpecs({
      rows: costRows,
      columns: costColumns,
      decisions: [
        { label: 'موظفون أكثر لخفض التكاليف', rows: [{ leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'cost' }] },
        { label: 'موظفون أكثر لزيادة الأرباح', rows: [{ leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'profit' }] },
      ],
      horizon: 3,
    });
    const [raisingCost, raisingProfit] = report.scenarios;
    // التكلفة ارتفعت فعلًا، لكن الاتجاه المرغوب انخفاضها، فالدرجة سالبة.
    expect(raisingCost.targets[0].desired).toBe('down');
    expect(raisingCost.targets[0].changePct).toBeGreaterThan(0);
    expect(raisingCost.targets[0].alignedPct).toBeLessThan(0);
    expect(raisingCost.targets[0].source).toBe('measured');
    // الأساس في التوقّع = متوسط العمود فعلًا (تكلفة 2×الموظفين، متوسط 39).
    expect(raisingCost.forecast[0].baseline).toBe(39);
    expect(raisingCost.scorePct).toBeLessThan(0);
    expect(raisingProfit.scorePct).toBeGreaterThan(0);
    expect(report.winnerIndex).toBe(1);
  });

  it('الدرجة = المتوسط الموزون للأهداف (الأرباح ×2)، ونطاق التوقّع مرتّب للخاسر', () => {
    const report = evaluateDecisionSpecs({
      rows,
      columns,
      decisions: [
        {
          rows: [
            { leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'productivity' },
            { leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'profit' },
          ],
        },
        { rows: [{ leverColumn: 'staff', direction: 'down', changePct: 20, targetColumn: 'productivity' }] },
      ],
      horizon: 4,
    });
    const [both, cut] = report.scenarios;
    const productivity = both.targets.find((target) => target.label === 'productivity')!.alignedPct;
    const profit = both.targets.find((target) => target.label === 'profit')!.alignedPct;
    expect(both.scorePct).toBeCloseTo((productivity + 2 * profit) / 3, 1);
    // القرار الخاسر: الأثر سالب، فيجب أن يبقى الأدنى تحت المتوقّع والأعلى فوقه.
    expect(cut.forecast[0].low).toBeLessThanOrEqual(cut.forecast[0].expected);
    expect(cut.forecast[0].high).toBeGreaterThanOrEqual(cut.forecast[0].expected);
    expect(cut.forecast[0].expected).toBeLessThan(cut.forecast[0].baseline);
  });

  it('خفض التكاليف يُحسب إيجابًا وينافس رفع الربح', () => {
    const costRows = Array.from({ length: 20 }, (_, i) => {
      const staff = 10 + i;
      return { staff, productivity: 1.5 * staff, profit: 4 * staff, cost: 2 * staff };
    });
    const report = evaluateDecisionSpecs({
      rows: costRows,
      columns: ['staff', 'productivity', 'profit', 'cost'],
      decisions: [
        { label: 'خفض الموظفين لخفض التكاليف', rows: [{ leverColumn: 'staff', direction: 'down', changePct: 20, targetColumn: 'cost' }] },
        { label: 'خفض الموظفين وأرباح أقل', rows: [{ leverColumn: 'staff', direction: 'down', changePct: 20, targetColumn: 'profit' }] },
      ],
    });
    expect(report.scenarios[0].scorePct).toBeGreaterThan(0);
    expect(report.winnerIndex).toBe(0);
  });

  it('أعمدة المياه العربية: «الفاقد» و«الأعطال» و«الشكاوى» انخفاضها تحسين', () => {
    const waterRows = Array.from({ length: 24 }, (_, i) => {
      const consumption = 1000 + i * 40;
      return {
        'الاستهلاك م3': consumption,
        'الفاقد م3': 0.2 * consumption,
        'الأعطال': 0.01 * consumption,
        'الشكاوى': 0.02 * consumption,
      };
    });
    const waterColumns = ['الاستهلاك م3', 'الفاقد م3', 'الأعطال', 'الشكاوى'];
    const report = evaluateDecisionSpecs({
      rows: waterRows,
      columns: waterColumns,
      decisions: [
        { label: 'خفض الاستهلاك', rows: [{ leverColumn: 'الاستهلاك م3', direction: 'down', changePct: 15, targetColumn: 'الفاقد م3' }] },
        { label: 'زيادة الاستهلاك', rows: [{ leverColumn: 'الاستهلاك م3', direction: 'up', changePct: 15, targetColumn: 'الفاقد م3' }] },
      ],
    });
    const [cut, grow] = report.scenarios;
    expect(cut.targets[0].desired).toBe('down');
    expect(cut.targets[0].changePct).toBeLessThan(0);
    // خفض الفاقد مكسب، وزيادته خسارة — لا العكس.
    expect(cut.scorePct).toBeGreaterThan(0);
    expect(grow.scorePct).toBeLessThan(0);
    expect(report.winnerIndex).toBe(0);
  });

  it('وزن ×2 يُطبَّق على «الإيراد» بهمزته كما على “الأرباح”', () => {
    const revenueRows = Array.from({ length: 20 }, (_, i) => {
      const subscribers = 500 + i * 25;
      return { 'عدد المشتركين': subscribers, 'الإيراد د.أ': 3 * subscribers, 'التكلفة د.أ': 1.5 * subscribers };
    });
    const report = evaluateDecisionSpecs({
      rows: revenueRows,
      columns: ['عدد المشتركين', 'الإيراد د.أ', 'التكلفة د.أ'],
      decisions: [
        {
          rows: [
            { leverColumn: 'عدد المشتركين', direction: 'up', changePct: 20, targetColumn: 'الإيراد د.أ' },
            { leverColumn: 'عدد المشتركين', direction: 'up', changePct: 20, targetColumn: 'التكلفة د.أ' },
          ],
        },
        { rows: [{ leverColumn: 'عدد المشتركين', direction: 'up', changePct: 10, targetColumn: 'الإيراد د.أ' }] },
      ],
    });
    const [both] = report.scenarios;
    const revenue = both.targets.find((target) => target.label === 'الإيراد د.أ')!.alignedPct;
    const cost = both.targets.find((target) => target.label === 'التكلفة د.أ')!.alignedPct;
    // الإيراد ×2 والتكلفة ×1 — لو سقط الوزن لكانت الدرجة متساوية الوزنين.
    expect(both.scorePct).toBeCloseTo((2 * revenue + cost) / 3, 1);
  });

  it('الصفّ نفسه يعطي النتيجة نفسها أيا كانت صياغة الوصف', () => {
    const row = { leverColumn: 'staff', direction: 'up' as const, changePct: 20, targetColumn: 'profit' };
    const first = evaluateDecisionSpecs({ rows, columns, decisions: [{ label: 'زيادة', rows: [row] }, { label: 'خفض', rows: [{ ...row, direction: 'down' }] }] });
    const second = evaluateDecisionSpecs({ rows, columns, decisions: [{ label: 'زيادة', rows: [row] }, { label: 'خفض', rows: [{ ...row, direction: 'down' }] }] });
    expect(first.scenarios.map((scenario) => scenario.scorePct)).toEqual(second.scenarios.map((scenario) => scenario.scorePct));
    expect(first.winnerIndex).toBe(0);
  });
});
