/**
 * مسارات صفحة القرارات — رقيقة عمدًا.
 *
 * كل الحساب في server/decisions/* (نموذج، محلّل، تقييم، شرح). هنا: مصادقة،
 * حدود استهلاك، تحقّق مدخلات، ثم إرجاع نتيجة قابلة للتدقيق.
 */

import type { Express, Request } from 'express';
import { consumeAnalystBudget } from './analyst/guard';
import {
  MAX_DECISION_ROWS,
  labelColumns,
  listDatasetSummaries,
  loadDatasetSource,
  numericColumns,
  type DatasetSource,
} from './analyst/sources';
import { compileModel, validateDecisionModel, MAX_TERMS, MAX_VARIABLES } from './decisions/model';
import { solveCompiled, solverHealth, type SolveOptions } from './decisions/solver';
import { evaluateDecision, findConflict, relaxationImpact } from './decisions/compare';
import {
  bootstrapDecision,
  coefficientRanges,
  elasticRepair,
  requirementRanges,
  resampleRows,
  seededRandom,
} from './decisions/uncertainty';
import { explainDecision } from './decisions/explain';
import { paretoFrontier } from './decisions/pareto';
import { calibrateCoefficients, type CalibrationReport } from './decisions/calibration';
import { tornadoAnalysis } from './decisions/tornado';
import { buildMultiPeriodPlan } from './decisions/multiPeriod';
import { applyOutcomeAdjustments, calibrationFromOutcome, compareOutcome, type OutcomeReport } from './decisions/outcomes';
import { buildCertificate, verifyCertificate, type DecisionCertificate } from './decisions/certificate';
import { buildDecisionReport } from './decisions/narrative';
import { aggregateSource, type AggregationSpec } from './decisions/aggregate';
import { evaluateDecisionSpecs, evaluateStatements, parseDecisionStatement, type DecisionSpec } from './decisions/statements';
import type { BootstrapReport } from './decisions/uncertainty';
import type { DecisionSummary } from './decisions/compare';
import type { DecisionModel } from './decisions/model';
import { previewTemplate, TEMPLATE_LABELS, type DecisionTemplateId, type TemplateRoles } from './decisions/templates';
import {
  appendCertificate,
  decisionHash,
  deleteDecisionModel,
  getCachedDecision,
  getCertificate,
  getDecisionModel,
  lastCertificateHash,
  listCertificates,
  listDecisionModels,
  listDecisionOutcomes,
  listDecisionRuns,
  putCachedDecision,
  recordDecisionOutcome,
  recordDecisionRun,
  saveDecisionModel,
} from './decisions/store';

type AuthUser = { id: string; email?: string; role?: string };

/** وصف المجموعة كما وُجدت في المخزن — لا كما صارت بعد التجميع. */
interface DatasetMeta {
  id: string;
  name: string;
  rowCount: number;
  analysedRows: number;
  truncated: boolean;
  /** سقف الصفوف المعلن الذي قُرئت وفقه المجموعة. */
  limit: number;
}
type AuthResolver = (req: Request) => Promise<AuthUser | null>;

interface Deps {
  authUserFromReq: AuthResolver;
}

const TEMPLATES = Object.keys(TEMPLATE_LABELS) as DecisionTemplateId[];

const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

export function registerDecisionRoutes(app: Express, deps: Deps): void {
  const guard = async (req: Request, res: any): Promise<AuthUser | null> => {
    const user = await deps.authUserFromReq(req);
    if (!user) res.status(401).json({ error: 'جلسة غير صالحة — سجّل الدخول أولاً' });
    return user;
  };

  const wrap = (handler: (req: Request, res: any, user: AuthUser) => Promise<void> | void) =>
    async (req: Request, res: any) => {
      const user = await guard(req, res);
      if (!user) return;
      const heavy = req.method !== 'GET';
      const budget = consumeAnalystBudget(user.id, heavy ? 'compute' : 'read', 1, heavy ? 25 : 120, 60_000);
      if (!budget.ok) {
        res.setHeader('Retry-After', String(Math.ceil(budget.retryAfterMs / 1000)));
        res.status(429).json({
          error: `عدد الحلول في الدقيقة تجاوز الحد — أعد المحاولة بعد ${Math.ceil(budget.retryAfterMs / 1000)} ثانية.`,
          retryAfterMs: budget.retryAfterMs,
        });
        return;
      }
      try {
        await handler(req, res, user);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        res.status(400).json({ error: message });
      }
    };

  /**
   * تحميل صفوف القرار: سقف التحليل العام (5,000) كان يقصّ 60 ألف صف بلا إعلان،
   * فصار اليقين والشهادة يقيسان على كل الصفوف (حتى سقف الذاكرة المعلن).
   * والتجميع الاختياري يجري قبل بناء النموذج لا بعده.
   */
  const loadDecisionSource = async (
    userId: string,
    datasetId: string | undefined,
    aggregation: AggregationSpec | undefined
  ): Promise<{ source: DatasetSource | null; dataset: DatasetMeta | null; aggregation: Record<string, unknown> | null }> => {
    const source = await loadDatasetSource(userId, datasetId, MAX_DECISION_ROWS);
    if (!source) return { source: null, dataset: null, aggregation: null };
    // وصف المجموعة يُبنى قبل التجميع: بعد التجميع يصبح عدد «صفوف» المصدر هو عدد
    // المجموعات، فيتناقض الملخّص مع sourceRows داخل الاستجابة نفسها.
    const dataset: DatasetMeta = {
      id: source.id,
      name: source.name,
      rowCount: source.rowCount,
      analysedRows: source.rows.length,
      truncated: source.truncated,
      // السقف يُعلن مع القصّ: بلا رقمه يقرأ المستخدم «200,000 من 250,000» بلا سبب.
      limit: MAX_DECISION_ROWS,
    };
    if (!aggregation?.groupColumn) return { source, dataset, aggregation: null };
    const result = aggregateSource(source, aggregation);
    return {
      source: result.source,
      dataset,
      aggregation: {
        groupColumn: aggregation.groupColumn,
        groups: result.groups,
        sourceRows: result.sourceRows,
        groupedRows: result.groupedRows,
        rowsWithoutGroup: result.rowsWithoutGroup,
        // القصّ يحدث قبل التجميع: بدونه يبدو عدد الصفوف كاملًا وهو مقروء فقط.
        sourceTruncated: source.truncated,
        methods: result.methods,
        notes: result.notes,
      },
    };
  };

  const datasetMeta = (source: DatasetSource | null): DatasetMeta | null =>
    source
      ? {
          id: source.id,
          name: source.name,
          rowCount: source.rowCount,
          analysedRows: source.rows.length,
          truncated: source.truncated,
          limit: MAX_DECISION_ROWS,
        }
      : null;

  const issueCertificate = async (
    userId: string,
    model: DecisionModel,
    summary: DecisionSummary,
    dataset: DatasetMeta | null,
    certainty: BootstrapReport | null,
    calibration: CalibrationReport | null
  ): Promise<DecisionCertificate> => {
    let previousHash: string | null = null;
    try {
      previousHash = await lastCertificateHash(userId);
    } catch {
      previousHash = null;
    }
    const certificate = buildCertificate({ model, summary, previousHash, dataset, certainty, calibration });
    try {
      await appendCertificate(userId, certificate);
    } catch {
      // سجل الشهادات تدقيق لا شرط للحساب: الحلّ يُعاد حتى لو تعذّرت الكتابة.
    }
    return certificate;
  };

  /** معايرة من نفس المصدر: عمود التسمية والهدف يأتيان من الأدوار أو من أنواع الأعمدة. */
  const calibrateSource = (
    source: DatasetSource,
    body: Record<string, any>,
    roles: TemplateRoles
  ): CalibrationReport | null => {
    const labels = labelColumns(source).map((c) => c.name);
    const numeric = numericColumns(source).map((c) => c.name);
    const labelColumn = String(body.labelColumn || roles.labelColumn || labels[0] || '');
    const objectiveColumn = String(body.objectiveColumn || roles.objectiveColumn || numeric[0] || '');
    if (!labelColumn || !objectiveColumn) return null;
    return calibrateCoefficients({
      rows: source.rows,
      labelColumn,
      objectiveColumn,
      periodColumn: body.periodColumn ? String(body.periodColumn) : undefined,
      driverColumn: body.driverColumn ? String(body.driverColumn) : undefined,
      limit: Number(body.limit) || 40,
    });
  };

  /** بنود الخطة/الفعلي كما ترسلها الواجهة — تُنقّى مرة واحدة قبل أي مقارنة أو تصحيح. */
  const castOutcomeLines = (list: unknown) =>
    (Array.isArray(list) ? list : [])
      .map((line: any) => ({
        key: String(line?.key ?? ''),
        label: String(line?.label ?? line?.key ?? ''),
        value: Number(line?.value),
      }))
      .filter((line) => line.key && Number.isFinite(line.value));

  const secondaryTermsOf = (model: DecisionModel, raw: unknown) => {
    const keys = new Set(model.variables.map((variable) => variable.key));
    return (Array.isArray(raw) ? raw : [])
      .map((term: any) => ({ variable: String(term?.variable ?? ''), coefficient: Number(term?.coefficient) }))
      .filter((term) => keys.has(term.variable) && Number.isFinite(term.coefficient) && term.coefficient !== 0);
  };

  // -------------------------------------------------------------------------
  // صحة المحلّل: هل HiGHS يعمل فعلًا على هذا النشر؟
  // -------------------------------------------------------------------------
  app.get('/api/decisions/health', wrap(async (_req, res) => {
    const health = await solverHealth();
    res.status(health.available ? 200 : 503).json(health);
  }));

  // -------------------------------------------------------------------------
  // البيانات: قائمة المجموعات وأعمدة مجموعة واحدة
  // -------------------------------------------------------------------------
  app.get('/api/decisions/datasets', wrap(async (_req, res, user) => {
    res.json({ datasets: await listDatasetSummaries(user.id), templates: TEMPLATE_LABELS });
  }));

  app.get('/api/decisions/dataset', wrap(async (req, res, user) => {
    const id = String(req.query.id || '').trim() || undefined;
    // نفس سقف الحلّ (200 ألف): السقف التحليلي 5,000 كان يُعلن «مقطوعة» عن مجموعة
    // 25,000 صف يقيس عليها المحرّك فعلًا بكل صفوفها.
    const source = await loadDatasetSource(user.id, id, MAX_DECISION_ROWS);
    if (!source) {
      res.status(404).json({ error: 'لا توجد مجموعة بيانات — ارفع ملفًا من صفحة البيانات أولًا.' });
      return;
    }
    res.json({
      dataset: {
        id: source.id,
        name: source.name,
        rowCount: source.rowCount,
        truncated: source.truncated,
        updatedAt: source.updatedAt,
        columns: source.columns,
        labels: labelColumns(source).map((c) => c.name),
        numeric: numericColumns(source).map((c) => c.name),
      },
    });
  }));

  // -------------------------------------------------------------------------
  // معاينة النموذج قبل الحلّ: القالب يبني المتغيّرات والمتطلبات من الأعمدة
  // -------------------------------------------------------------------------
  app.post('/api/decisions/preview', wrap(async (req, res, user) => {
    const template = String(req.body?.template || 'production-mix') as DecisionTemplateId;
    if (!TEMPLATES.includes(template)) {
      res.status(400).json({ error: `قالب غير معروف: ${template}` });
      return;
    }
    const datasetId = String(req.body?.datasetId || '').trim() || undefined;
    // المعاينة تُبنى من نفس صفوف الحلّ (كاملة أو مجمّعة): نموذج معاينة على 5,000
    // صف ثم حلّ على 60,000 ينتج نموذجين مختلفين ويسمّى الأول «معاينة».{}
    const loaded = await loadDecisionSource(
      user.id,
      datasetId,
      req.body?.aggregation as AggregationSpec | undefined
    );
    const source = loaded.source;
    if (!source) {
      res.status(404).json({ error: 'لا توجد مجموعة بيانات — ارفع ملفًا من صفحة البيانات أولًا.' });
      return;
    }
    const preview = previewTemplate(source, template, (req.body?.roles || {}) as TemplateRoles);
    res.json({ preview, aggregation: loaded.aggregation, data: loaded.dataset });
  }));

  // -------------------------------------------------------------------------
  // حلّ النموذج
  // -------------------------------------------------------------------------
  const solve = async (req: Request, res: any, user: AuthUser, forceDeep: boolean) => {
    const body = req.body || {};
    const model = validateDecisionModel(body.model);
    const options: SolveOptions = {
      timeLimitSec: clamp(body.options?.timeLimitSec, 1, 120, 10),
      mipGap: clamp(body.options?.mipGap, 0, 0.5, 1e-4),
      presolve: body.options?.presolve === 'off' ? 'off' : 'on',
    };
    // الواجهة ترسل الخيار داخل options، وواجهة API قد ترسله في الجذر — نقبل الاثنين.
    const deep = forceDeep || body.deepCompare === true || body.options?.deepCompare === true;
    const hash = decisionHash(model, { options, deep });

    if (body.noCache !== true) {
      const cached = await getCachedDecision(user.id, hash);
      if (cached) {
        res.json({ ...(cached as object), cached: true });
        return;
      }
    }

    const compiled = compileModel(model);
    const result = await solveCompiled(compiled, options);
    const summary = evaluateDecision(model, result);

    if (result.status === 'infeasible') {
      // عزل التعارض: تعطيل المتطلبات واحدًا واحدًا حتى يصبح النموذج قابلًا للحلّ.
      summary.conflict = await findConflict(model, (next) =>
        solveCompiled(compileModel(next), { ...options, timeLimitSec: Math.min(options.timeLimitSec || 10, 4) })
      );
    }

    if (deep && (result.status === 'optimal' || result.status === 'feasible' || result.status === 'time_limit')) {
      summary.relaxations = await relaxationImpact(model, result.objective, (next) =>
        solveCompiled(compileModel(next), { ...options, timeLimitSec: Math.min(options.timeLimitSec || 10, 10) })
      );
    }

    const narrative = explainDecision(model, summary);
    const payload = {
      summary,
      narrative,
      solver: {
        name: 'HiGHS',
        version: result.solverVersion,
        via: result.via,
        code: result.code,
        limit: {
          maxVariables: MAX_VARIABLES,
          maxTerms: MAX_TERMS,
          timeLimitSec: options.timeLimitSec,
          mipGap: options.mipGap,
        },
      },
      model: {
        name: model.name,
        direction: model.direction,
        objectiveLabel: model.objectiveLabel,
        variables: model.variables.length,
        requirements: model.requirements.length,
        integers: model.variables.some((v) => v.integer),
      },
    };

    await putCachedDecision(user.id, hash, payload);
    // ننتظر كتابة السجل: قرار بلا أثر في سجل القرارات ليس قرارًا قابلًا للتدقيق.
    await recordDecisionRun(user.id, {
      modelName: model.name,
      status: result.status,
      objective: summary.objective,
      gap: result.mipGap,
      ms: result.ms,
      payload: { requirements: model.requirements.length, variables: model.variables.length, deep },
    }).catch((error) => {
      // السجل جزء من التدقيق: لا يُسقط الطلب، لكنه لا يُخفى عند التشخيص.
      if (process.env.DECISIONS_DEBUG_SOLVER === '1') console.error('[decisions] run log failed', error);
    });

    res.json({ ...payload, cached: false });
  };

  app.post('/api/decisions/solve', wrap(async (req, res, user) => solve(req, res, user, false)));
  app.post('/api/decisions/compare', wrap(async (req, res, user) => solve(req, res, user, true)));

  // -------------------------------------------------------------------------
  // يقين القرار: عدم يقين البيانات + حدود الصلاحية + إصلاح التعارض المسعّر
  // -------------------------------------------------------------------------
  app.post('/api/decisions/certainty', wrap(async (req, res, user) => {
    const body = req.body || {};
    const model = validateDecisionModel(body.model);
    const hasIntegers = model.variables.some((v) => v.integer);
    const samples = clamp(body.samples, 10, 60, hasIntegers ? 15 : 30);
    const options: SolveOptions = {
      timeLimitSec: clamp(body.options?.timeLimitSec, 1, 10, hasIntegers ? 2 : 3),
      mipGap: 1e-4,
      presolve: 'on',
    };
    const template = String(body.template || '') as DecisionTemplateId;
    const roles = (body.roles || {}) as TemplateRoles;
    const loaded = await loadDecisionSource(
      user.id,
      body.datasetId ? String(body.datasetId) : undefined,
      body.aggregation as AggregationSpec | undefined
    );
    const source = loaded.source;
    const seed = Number.isFinite(Number(body.seed)) ? Number(body.seed) : 20231123;
    // قياس حقيقي على 60 ألف صف: 8 نسخ = 9.5 ثانية، فـ30 نسخة تتجاوز نصف دقيقة
    // في طلب واحد. نقلّل النسخ على البيانات الكبيرة ونعلن الرقم المطلوب والفِعلي.
    const requestedSamples = samples;
    const effectiveSamples = source && source.rows.length > 20_000 ? Math.min(samples, 12) : samples;

    const base = await solveCompiled(compileModel(model), options);
    const certainty: Record<string, unknown> = {};
    let bootstrap: BootstrapReport | null = null;

    if (source && TEMPLATES.includes(template)) {
      const random = seededRandom(seed);
      bootstrap = await bootstrapDecision({
        model,
        samples: effectiveSamples,
        timeLimitSec: options.timeLimitSec,
        rebuild: () => {
          const rows = resampleRows(source.rows, random);
          try {
            // نفس القالب ونفس الأدوار على عيّنة معادة: يتغيّر ما تحمله البيانات
            // (معاملات وسعات)، وتبقى قرارات المستخدم كما هي عبر rebaseModel.
            const rebuilt = previewTemplate(
              { ...source, rows, rowCount: rows.length, truncated: false },
              template,
              roles
            );
            return rebuilt.model;
          } catch {
            return null;
          }
        },
      });
    }
    certainty.bootstrap = bootstrap;

    certainty.repair = base.status === 'infeasible' ? await elasticRepair(model, options) : null;
    const measurable = base.status !== 'infeasible';
    const coefficients = measurable ? await coefficientRanges(model, base, options, hasIntegers ? 4 : 6) : [];
    const requirements = measurable ? await requirementRanges(model, base, options, hasIntegers ? 4 : 5) : [];
    certainty.coefficients = coefficients;
    certainty.requirements = requirements;
    // كم متغيّرًا/متطلبًا دخل النطاق فعلًا من إجماليه: النطاقات محدودة العدد كلفةً،
    // والحدّ يجب أن يُعلن حتى لا يُقرأ الجدول كأنه يغطّي النموذج كله.
    certainty.rangesMeta = {
      coefficients: { shown: coefficients.length, limit: hasIntegers ? 4 : 6, total: model.variables.length },
      requirements: {
        shown: requirements.length,
        limit: hasIntegers ? 4 : 5,
        total: model.requirements.filter((requirement) => requirement.priority === 'hard' && Math.abs(requirement.rhs) > 1e-9).length,
      },
    };
    const tornado = measurable
      ? await tornadoAnalysis({
          model,
          baseObjective: base.objective,
          coefficients,
          requirements,
          options: { ...options, timeLimitSec: Math.min(options.timeLimitSec || 3, 2) },
          limit: hasIntegers ? 6 : 10,
        })
      : null;
    certainty.tornado = tornado;
    const calibration = source ? calibrateSource(source, body, roles) : null;
    certainty.calibration = calibration;

    const summary = evaluateDecision(model, base);
    const certificate = body.certificate === false ? null : await issueCertificate(user.id, model, summary, loaded.dataset, bootstrap, calibration);

    res.json({
      certainty,
      certificate,
      base: { status: base.status, objective: base.objective, ms: base.ms, via: base.via },
      solver: { name: 'HiGHS', version: base.solverVersion },
      data: {
        ...(loaded.dataset || { id: null, name: null, rowCount: null, analysedRows: null, truncated: false }),
        aggregation: loaded.aggregation,
        limit: MAX_DECISION_ROWS,
        sampleNote:
          effectiveSamples < requestedSamples
            ? `طلبت ${requestedSamples} نسخة؛ نُفّذت ${effectiveSamples} لأن ${source?.rows.length.toLocaleString('en-US')} صفًا تحتاج ~1.2 ثانية للنسخة الواحدة. القياس على كل الصفوف، والنسخ أقل لا الصفوف.`
            : null,
      },
      limits: { samples: effectiveSamples, requestedSamples, timeLimitSec: options.timeLimitSec, seed },
    });
  }));

  // -------------------------------------------------------------------------
  // باريتو: المقايضة بين هدفين بحدود ε، لا بأوزان مخترعة
  // -------------------------------------------------------------------------
  app.post('/api/decisions/pareto', wrap(async (req, res) => {
    const body = req.body || {};
    const model = validateDecisionModel(body.model);
    const secondaryTerms = secondaryTermsOf(model, body.secondaryTerms);
    if (!secondaryTerms.length) {
      res.status(400).json({ error: 'الهدف الثاني يحتاج معاملات صالحة على متغيّرات النموذج نفسه.' });
      return;
    }
    const report = await paretoFrontier({
      model,
      secondaryTerms,
      secondaryLabel: String(body.secondaryLabel || 'الهدف الثاني').slice(0, 120),
      secondaryDirection: body.secondaryDirection === 'min' ? 'min' : 'max',
      steps: clamp(body.steps, 3, 20, 8),
      options: { timeLimitSec: clamp(body.options?.timeLimitSec, 2, 20, 6), mipGap: 1e-4 },
    });
    res.json({ pareto: report });
  }));

  // -------------------------------------------------------------------------
  // Tornado: أي معامل أو متطلب، إن تحرّك داخل مداه، يغيّر الهدف أكثر؟
  // -------------------------------------------------------------------------
  app.post('/api/decisions/tornado', wrap(async (req, res) => {
    const body = req.body || {};
    const model = validateDecisionModel(body.model);
    const hasIntegers = model.variables.some((v) => v.integer);
    const options: SolveOptions = {
      timeLimitSec: clamp(body.options?.timeLimitSec, 1, 10, 3),
      mipGap: 1e-4,
      presolve: 'on',
    };
    const base = await solveCompiled(compileModel(model), options);
    const coefficients = base.status === 'infeasible' ? [] : await coefficientRanges(model, base, options, hasIntegers ? 4 : 6);
    const requirements = base.status === 'infeasible' ? [] : await requirementRanges(model, base, options, hasIntegers ? 4 : 5);
    const barLimit = hasIntegers ? 6 : clamp(body.limit, 3, 20, 10);
    const tornado = await tornadoAnalysis({
      model,
      baseObjective: base.objective,
      coefficients,
      requirements,
      options,
      limit: barLimit,
    });
    res.json({
      tornado,
      base: { status: base.status, objective: base.objective, ms: base.ms },
      ranges: { coefficients, requirements },
      rangesMeta: {
        coefficients: { shown: coefficients.length, limit: hasIntegers ? 4 : 6, total: model.variables.length },
        requirements: {
          shown: requirements.length,
          limit: hasIntegers ? 4 : 5,
          total: model.requirements.filter((requirement) => requirement.priority === 'hard' && Math.abs(requirement.rhs) > 1e-9).length,
        },
        bars: { shown: tornado.bars.length, limit: barLimit },
      },
    });
  }));

  // -------------------------------------------------------------------------
  // المعايرة: تباين المعاملات، فترة الثقة، الانحراف الزمني، والمرونة
  // -------------------------------------------------------------------------
  app.post('/api/decisions/calibration', wrap(async (req, res, user) => {
    const body = req.body || {};
    const source = await loadDatasetSource(user.id, body.datasetId ? String(body.datasetId) : undefined, MAX_DECISION_ROWS);
    if (!source) {
      res.status(404).json({ error: 'لا توجد مجموعة بيانات — ارفع ملفًا من صفحة البيانات أولًا.' });
      return;
    }
    const roles = (body.roles || {}) as TemplateRoles;
    const calibration = calibrateSource(source, body, roles);
    if (!calibration) {
      res.status(400).json({ error: 'المعايرة تحتاج عمود تسمية (صنف/مسار) وعمودًا رقميًّا (ربح/تكلفة).' });
      return;
    }
    const labels = labelColumns(source).map((c) => c.name);
    const numeric = numericColumns(source).map((c) => c.name);
    res.json({ calibration, dataset: datasetMeta(source), columns: { labels, numeric } });
  }));

  // -------------------------------------------------------------------------
  // التخطيط متعدد الفترات: إنتاج ومخزون مترابطان في نموذج MIP واحد
  // -------------------------------------------------------------------------
  app.post('/api/decisions/multi-period', wrap(async (req, res, user) => {
    const body = req.body || {};
    const source = await loadDatasetSource(user.id, body.datasetId ? String(body.datasetId) : undefined, MAX_DECISION_ROWS);
    if (!source) {
      res.status(404).json({ error: 'لا توجد مجموعة بيانات — ارفع ملفًا من صفحة البيانات أولًا.' });
      return;
    }
    const nameOf = (value: unknown) => String(value || '').trim();
    const periodColumn = nameOf(body.periodColumn);
    const demandColumn = nameOf(body.demandColumn);
    const has = (name: string) => source.columns.some((column) => column.name === name);
    if (!periodColumn || !demandColumn || !has(periodColumn) || !has(demandColumn)) {
      res.status(400).json({ error: 'حدّد عمود الفترة وعمود الطلب (يجب أن يكونا موجودين في البيانات).' });
      return;
    }
    const plan = buildMultiPeriodPlan({
      rows: source.rows,
      periodColumn,
      demandColumn,
      costColumn: nameOf(body.costColumn) || undefined,
      capacityColumn: nameOf(body.capacityColumn) || undefined,
      holdingRate: Number.isFinite(Number(body.holdingRate)) ? Number(body.holdingRate) : undefined,
      integer: body.integer === true,
      name: nameOf(body.name) || undefined,
    });
    if (body.previewOnly === true) {
      res.json({
        plan: {
          periods: plan.periods,
          assumptions: plan.assumptions,
          warnings: plan.warnings,
          totalDemand: plan.totalDemand,
          variables: plan.model.variables.length,
          requirements: plan.model.requirements.length,
        },
      });
      return;
    }
    const solved = await solveCompiled(compileModel(validateDecisionModel(plan.model)), {
      timeLimitSec: clamp(body.options?.timeLimitSec, 2, 60, 15),
      mipGap: 1e-4,
      presolve: 'on',
    });
    const summary = evaluateDecision(plan.model, solved);
    const narrative = explainDecision(plan.model, summary);
    const report = buildDecisionReport({ model: plan.model, summary, narrative, dataset: datasetMeta(source) });
    // خطة بلا حلّ ليست خطة: الحالة تُعلن مع سببها بدل جدول يبدو صالحًا.
    const warnings = [...plan.warnings];
    if (solved.status === 'infeasible') {
      warnings.push(
        'المحلّل لم يجد خطة تغطّي الطلب كله داخل السعة المعطاة — ارفع السعة أو اسمح بتأجيل الطلب، وتأكّد أن السعة بنفس وحدة الطلب.'
      );
    }
    res.json({
      plan: { periods: plan.periods, assumptions: plan.assumptions, warnings, totalDemand: plan.totalDemand },
      model: plan.model,
      summary,
      narrative,
      report,
    });
  }));

  // -------------------------------------------------------------------------
  // قرارات مكتوبة بالكلمات: المستخدم يكتب روافعه وأهدافه، والمحرّك يقيس
  // أثرها من صفوفه، يقارنها، ويبرهن الأنسب مع توقّع للفترات القادمة.
  // -------------------------------------------------------------------------
  app.post('/api/decisions/statements', wrap(async (req, res, user) => {
    const body = req.body || {};
    const statements = (Array.isArray(body.statements) ? body.statements : [])
      .map((item: unknown) => String(item || '').trim())
      .filter(Boolean);
    const rawDecisions = Array.isArray(body.decisions) ? body.decisions : null;
    // مسار الصفوف: كل قرار صفوف صريحة (رافعة ← اتجاه ← نسبة ← هدف).
    if (rawDecisions && (rawDecisions.length < 2 || rawDecisions.length > 6)) {
      res.status(400).json({ error: 'أدخل قرارين إلى 6 قرارات للمقارنة — قرار واحد لا يُقارَن بشيء.' });
      return;
    }
    // قراءة الجمل وحدها لا تقارن، فتُقبل جملة واحدة؛ المقارنة تحتاج قرارين.
    const parseOnly = body.parseOnly === true;
    if (!rawDecisions && !parseOnly && (statements.length < 2 || statements.length > 6)) {
      res.status(400).json({ error: 'أدخل قرارين إلى 6 قرارات للمقارنة — قرار واحد لا يُقارَن بشيء.' });
      return;
    }
    if (parseOnly && (statements.length < 1 || statements.length > 6)) {
      res.status(400).json({ error: 'اكتب جملة إلى 6 جمل لقراءتها.' });
      return;
    }
    const loaded = await loadDecisionSource(
      user.id,
      body.datasetId ? String(body.datasetId) : undefined,
      body.aggregation as AggregationSpec | undefined
    );
    if (!loaded.source) {
      res.status(404).json({ error: 'لا توجد مجموعة بيانات — ارفع ملفًا من صفحة البيانات أولًا.' });
      return;
    }
    const columns = loaded.source.columns.map((column) => column.name);
    // المرونة تحتاج أرقامًا: القراءة والقياس على الأعمدة الرقمية وحدها.
    const numeric = numericColumns(loaded.source).map((column) => column.name);
    const horizon = clamp(body.horizon, 2, 24, 6);
    const changePct = clamp(body.changePct, 1, 50, 20);
    const data = { ...(loaded.dataset || {}), aggregation: loaded.aggregation };

    // قراءة الجمل فقط: تملأ الصفوف في الواجهة ولا تحكم على شيء.
    if (parseOnly) {
      if (!statements.length) {
        res.status(400).json({ error: 'اكتب جملة أولًا لقراءتها.' });
        return;
      }
      res.json({
        parsed: statements.slice(0, 6).map((statement) => parseDecisionStatement(statement, numeric, changePct)),
        data,
      });
      return;
    }

    if (rawDecisions) {
      const decisions: DecisionSpec[] = [];
      for (let index = 0; index < rawDecisions.length; index += 1) {
        const item = rawDecisions[index] || {};
        const rows = Array.isArray(item.rows) ? item.rows : [];
        if (!rows.length) {
          res.status(400).json({ error: `القرار ${index + 1} بلا صفوف — أضف رافعة وهدفًا.` });
          return;
        }
        if (rows.length > 8) {
          res.status(400).json({ error: `القرار ${index + 1} يتجاوز 8 صفوف — قسّمه إلى قرارين.` });
          return;
        }
        const spec: DecisionSpec = {
          label: String(item.label ?? '').slice(0, 200),
          rows: rows.map((row: any) => ({
            leverColumn: String(row?.leverColumn ?? ''),
            targetColumn: String(row?.targetColumn ?? ''),
            direction: row?.direction === 'down' ? 'down' : 'up',
            changePct: clamp(row?.changePct, 1, 50, changePct),
          })),
        };
        for (const row of spec.rows) {
          const missing = [row.leverColumn, row.targetColumn].find((column) => !columns.includes(column));
          const notNumeric = [row.leverColumn, row.targetColumn].find((column) => columns.includes(column) && !numeric.includes(column));
          if (missing !== undefined || notNumeric !== undefined) {
            res.status(400).json({
              error: missing
                ? `عمود غير موجود في بياناتك: «${missing || '—'}». اختر عمودًا من أعمدة المجموعة.`
                : notNumeric
                  ? `«${notNumeric}» عمود غير رقمي — المرونة تُقاس على أعمدة رقمية.`
                  : 'حدّد رافعة وهدفًا لكل صف.',
            });
            return;
          }
        }
        decisions.push(spec);
      }
      const report = evaluateDecisionSpecs({ rows: loaded.source.rows, columns: numeric, decisions, horizon, changePct });
      res.json({ report, data });
      return;
    }

    const report = evaluateStatements({
      rows: loaded.source.rows,
      columns: numeric,
      statements,
      horizon,
      changePct,
    });
    res.json({ report, data });
  }));

  // -------------------------------------------------------------------------
  // التجميع الذكي: معاينة ما سيحدث للصفوف قبل بناء النموذج
  // -------------------------------------------------------------------------
  app.post('/api/decisions/aggregate', wrap(async (req, res, user) => {
    const body = req.body || {};
    const source = await loadDatasetSource(user.id, body.datasetId ? String(body.datasetId) : undefined, MAX_DECISION_ROWS);
    if (!source) {
      res.status(404).json({ error: 'لا توجد مجموعة بيانات — ارفع ملفًا من صفحة البيانات أولًا.' });
      return;
    }
    const aggregation = (body.aggregation || body) as AggregationSpec;
    if (!aggregation?.groupColumn) {
      res.status(400).json({ error: 'حدّد عمود التجميع (مثلًا الشهر أو المنطقة بدل اليوم أو المدينة).' });
      return;
    }
    const result = aggregateSource(source, aggregation);
    res.json({
      aggregation: {
        groupColumn: aggregation.groupColumn,
        groups: result.groups,
        sourceRows: result.sourceRows,
        groupedRows: result.groupedRows,
        rowsWithoutGroup: result.rowsWithoutGroup,
        sourceTruncated: source.truncated,
        methods: result.methods,
        notes: result.notes,
      },
      sample: result.source.rows.slice(0, 8),
      columns: result.source.columns.map((column) => column.name),
      rowCount: result.source.rowCount,
    });
  }));

  // -------------------------------------------------------------------------
  // الحلقة المغلقة: مخطّط مقابل فعلي، وحكم بلا تجميل
  // -------------------------------------------------------------------------
  app.post('/api/decisions/outcomes', wrap(async (req, res, user) => {
    const body = req.body || {};
    const planned = Array.isArray(body.planned) ? body.planned : [];
    const actual = Array.isArray(body.actual) ? body.actual : [];
    if (!planned.length) {
      res.status(400).json({ error: 'أرسل بنود الخطة (planned) على الأقل — لا مقارنة بلا خطة.' });
      return;
    }
    if (planned.length > 500 || actual.length > 500) {
      res.status(400).json({ error: 'الحد 500 بند في المقارنة الواحدة — جمّع البنود الأصغر أولًا.' });
      return;
    }
    const outcome: OutcomeReport = compareOutcome({
      planned: castOutcomeLines(planned),
      actual: castOutcomeLines(actual),
      onPlanPct: body.onPlanPct,
      offPlanPct: body.offPlanPct,
    });
    const adjustments = calibrationFromOutcome(outcome);
    let saved: string | null = null;
    if (body.persist !== false) {
      try {
        const stored = await recordDecisionOutcome(user.id, {
          modelName: String(body.modelName || 'قرار'),
          verdict: outcome.verdict,
          mape: outcome.mape,
          payload: { outcome, adjustments },
        });
        saved = stored.id;
      } catch {
        saved = null;
      }
    }
    res.json({ outcome, adjustments, saved });
  }));

  app.get('/api/decisions/outcomes', wrap(async (_req, res, user) => {
    res.json({ outcomes: await listDecisionOutcomes(user.id, 30) });
  }));

  // -------------------------------------------------------------------------
  // تصحيح الفعلي على النموذج: المعامل يُعدّل فعلًا لا يُقترح فقط
  // -------------------------------------------------------------------------
  app.post('/api/decisions/apply-outcome', wrap(async (req, res) => {
    const body = req.body || {};
    const model = validateDecisionModel(body.model);
    const planned = castOutcomeLines(body.planned);
    if (!planned.length) {
      res.status(400).json({ error: 'أرسل بنود الخطة (planned) — التصحيح يُشتق من الفعلي/المخطط، لا من رقم وحده.' });
      return;
    }
    const outcome = compareOutcome({
      planned,
      actual: castOutcomeLines(body.actual),
      onPlanPct: body.onPlanPct,
      offPlanPct: body.offPlanPct,
    });
    const adjustments = calibrationFromOutcome(outcome);
    // النموذج المصحّح يعود كاملًا: الواجهة تحلّه من جديد، وتُعرض قبل/بعد لكل معامل.
    res.json({ application: applyOutcomeAdjustments(model, adjustments, outcome) });
  }));

  // -------------------------------------------------------------------------
  // شهادة القرار: بصمة + سلسلة + بوابات حوكمة + تحقّق
  // -------------------------------------------------------------------------
  app.post('/api/decisions/certificate', wrap(async (req, res, user) => {
    const body = req.body || {};
    const model = validateDecisionModel(body.model);
    const options: SolveOptions = {
      timeLimitSec: clamp(body.options?.timeLimitSec, 1, 60, 10),
      mipGap: 1e-4,
      presolve: 'on',
    };
    const loaded = await loadDecisionSource(
      user.id,
      body.datasetId ? String(body.datasetId) : undefined,
      body.aggregation as AggregationSpec | undefined
    );
    const source = loaded.source;
    const template = String(body.template || '') as DecisionTemplateId;
    const roles = (body.roles || {}) as TemplateRoles;
    const base = await solveCompiled(compileModel(model), options);
    const summary = evaluateDecision(model, base);
    const hasIntegers = model.variables.some((v) => v.integer);
    const requestedSamples = clamp(body.samples, 5, 30, hasIntegers ? 10 : 15);
    const samples = source && source.rows.length > 20_000 ? Math.min(requestedSamples, 10) : requestedSamples;
    let certainty: BootstrapReport | null = null;
    if (source && TEMPLATES.includes(template)) {
      const random = seededRandom(Number(body.seed) || 20231123);
      certainty = await bootstrapDecision({
        model,
        samples,
        timeLimitSec: Math.min(options.timeLimitSec || 10, 3),
        rebuild: () => {
          const rows = resampleRows(source.rows, random);
          try {
            return previewTemplate({ ...source, rows, rowCount: rows.length, truncated: false }, template, roles).model;
          } catch {
            return null;
          }
        },
      });
    }
    const calibration = source ? calibrateSource(source, body, roles) : null;
    const certificate = await issueCertificate(user.id, model, summary, loaded.dataset, certainty, calibration);
    res.json({
      certificate,
      verification: verifyCertificate(certificate),
      certainty,
      calibration,
      summary: { status: summary.status, objective: summary.objective, ms: summary.ms },
      data: loaded.dataset,
      limits: { samples, requestedSamples, timeLimitSec: options.timeLimitSec },
    });
  }));

  app.get('/api/decisions/certificates', wrap(async (_req, res, user) => {
    res.json({ certificates: await listCertificates(user.id, 30) });
  }));

  app.get('/api/decisions/certificates/:id', wrap(async (req, res, user) => {
    const certificate = await getCertificate(user.id, String(req.params.id));
    if (!certificate) {
      res.status(404).json({ error: 'الشهادة غير موجودة.' });
      return;
    }
    // تحقّق السلسلة يحتاج الشهادة السابقة فعلًا: نبحث عن الشهادة التي بصمة
    // سلسلتها تساوي previousHash المخزّنة، لا نثق بالرقم وحده.
    const chain = await listCertificates(user.id, 200);
    const previous = chain.find((item) => item.chainHash === certificate.previousHash) || null;
    res.json({ certificate, verification: verifyCertificate(certificate, previous?.chainHash ?? null) });
  }));

  // -------------------------------------------------------------------------
  // التقرير الكامل: كل القياسات في نص واحد قابل للتسليم
  // -------------------------------------------------------------------------
  app.post('/api/decisions/report', wrap(async (req, res, user) => {
    const body = req.body || {};
    const model = validateDecisionModel(body.model);
    const template = String(body.template || '') as DecisionTemplateId;
    const roles = (body.roles || {}) as TemplateRoles;
    const options: SolveOptions = {
      timeLimitSec: clamp(body.options?.timeLimitSec, 2, 60, 10),
      mipGap: 1e-4,
      presolve: 'on',
    };
    const loaded = await loadDecisionSource(
      user.id,
      body.datasetId ? String(body.datasetId) : undefined,
      body.aggregation as AggregationSpec | undefined
    );
    const source = loaded.source;
    const base = await solveCompiled(compileModel(model), options);
    const summary = evaluateDecision(model, base);
    const narrative = explainDecision(model, summary);
    const hasIntegers = model.variables.some((v) => v.integer);
    const measurable = base.status !== 'infeasible';

    let certainty: BootstrapReport | null = null;
    if (body.includeCertainty !== false && measurable && source && TEMPLATES.includes(template)) {
      const requestedSamples = clamp(body.samples, 5, 30, hasIntegers ? 10 : 15);
      const samples = source.rows.length > 20_000 ? Math.min(requestedSamples, 10) : requestedSamples;
      const random = seededRandom(Number(body.seed) || 20231123);
      certainty = await bootstrapDecision({
        model,
        samples,
        timeLimitSec: Math.min(options.timeLimitSec || 10, 3),
        rebuild: () => {
          const rows = resampleRows(source.rows, random);
          try {
            return previewTemplate({ ...source, rows, rowCount: rows.length, truncated: false }, template, roles).model;
          } catch {
            return null;
          }
        },
      });
    }

    const coefficients = measurable ? await coefficientRanges(model, base, options, hasIntegers ? 4 : 6) : [];
    const requirements = measurable ? await requirementRanges(model, base, options, hasIntegers ? 4 : 5) : [];
    const tornado = measurable
      ? await tornadoAnalysis({ model, baseObjective: base.objective, coefficients, requirements, options, limit: hasIntegers ? 6 : 10 })
      : null;
    const calibration = source ? calibrateSource(source, body, roles) : null;

    let pareto = null;
    const secondaryTerms = secondaryTermsOf(model, body.secondaryTerms);
    if (secondaryTerms.length && measurable) {
      pareto = await paretoFrontier({
        model,
        secondaryTerms,
        secondaryLabel: String(body.secondaryLabel || 'الهدف الثاني').slice(0, 120),
        secondaryDirection: body.secondaryDirection === 'min' ? 'min' : 'max',
        steps: clamp(body.steps, 3, 20, 6),
        options: { timeLimitSec: Math.min(options.timeLimitSec || 10, 4), mipGap: 1e-4 },
      });
    }

    let outcome: OutcomeReport | null = null;
    if (Array.isArray(body.outcome?.planned)) {
      outcome = compareOutcome({
        planned: body.outcome.planned
          .map((line: any) => ({ key: String(line?.key ?? ''), label: String(line?.label ?? ''), value: Number(line?.value) }))
          .filter((line: any) => line.key && Number.isFinite(line.value)),
        actual: (Array.isArray(body.outcome.actual) ? body.outcome.actual : [])
          .map((line: any) => ({ key: String(line?.key ?? ''), label: String(line?.label ?? ''), value: Number(line?.value) }))
          .filter((line: any) => line.key && Number.isFinite(line.value)),
      });
    }

    const certificate = await issueCertificate(user.id, model, summary, loaded.dataset, certainty, calibration);
    const report = buildDecisionReport({
      model,
      summary,
      narrative,
      certainty,
      tornado,
      pareto,
      calibration,
      outcome,
      certificate,
      dataset: loaded.dataset,
    });

    res.json({
      report,
      summary,
      narrative,
      certainty,
      tornado,
      pareto,
      calibration,
      outcome,
      certificate,
      data: { ...(loaded.dataset || {}), aggregation: loaded.aggregation },
    });
  }));

  // -------------------------------------------------------------------------
  // النماذج المحفوظة وسجل الحلول
  // -------------------------------------------------------------------------
  app.get('/api/decisions/models', wrap(async (_req, res, user) => {
    res.json({ models: await listDecisionModels(user.id) });
  }));

  app.post('/api/decisions/models', wrap(async (req, res, user) => {
    const model = validateDecisionModel(req.body?.model);
    const saved = await saveDecisionModel(user.id, {
      name: String(req.body?.name || model.name),
      datasetId: req.body?.datasetId ? String(req.body.datasetId) : null,
      template: req.body?.template ? String(req.body.template) : null,
      model,
    });
    res.json({ ok: true, ...saved });
  }));

  app.get('/api/decisions/models/:id', wrap(async (req, res, user) => {
    const model = await getDecisionModel(user.id, String(req.params.id));
    if (!model) {
      res.status(404).json({ error: 'النموذج غير موجود أو محذوف.' });
      return;
    }
    res.json({ model });
  }));

  app.delete('/api/decisions/models/:id', wrap(async (req, res, user) => {
    const removed = await deleteDecisionModel(user.id, String(req.params.id));
    res.json({ ok: removed });
  }));

  app.get('/api/decisions/runs', wrap(async (req, res, user) => {
    res.json({ runs: await listDecisionRuns(user.id, Number(req.query.limit) || 30) });
  }));
}
