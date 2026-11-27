/**
 * شهادة القرار: أثر قابل للتحقق لما حدث، لا لقطة شاشة.
 *
 * الشهادة تحمل بصمة النموذج وبصمة المحتوى وبصمة الشهادة السابقة (سلسلة)، فتصبح
 * أي إعادة كتابة لاحقة كاشفة: تغيير رقم في شهادة قديمة يقطع السلسلة. البصمة
 * SHA-256 على JSON قانوني (مفاتيح مرتّبة) حتى يعطي نفس المحتوى نفس البصمة على
 * أي جهاز.
 *
 * وفيها بوابات حوكمة صريحة: لا شهادة «نظيفة» ببيانات مقصوصة أو بلا يقين مقاس
 * أو حلّ غير مُثبت — تُعلن الحالة كما هي بدل أن تُجمَّل.
 */

import crypto from 'node:crypto';
import type { DecisionModel } from './model';
import type { DecisionSummary } from './compare';
import type { BootstrapReport } from './uncertainty';
import type { CalibrationReport } from './calibration';

export interface GovernanceGate {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface CertificatePayload {
  modelName: string;
  modelHash: string;
  solver: {
    name: string;
    version: string | null;
    via: string;
    status: string;
    objective: number | null;
    gap: number | null;
    ms: number;
  };
  model: {
    variables: number;
    requirements: number;
    integers: boolean;
    direction: 'max' | 'min';
    objectiveLabel: string;
  };
  data: {
    datasetId: string | null;
    datasetName: string | null;
    rowCount: number | null;
    analysedRows: number | null;
    truncated: boolean;
  };
  certainty: { verdict: string; samples: number; used: number } | null;
  calibration: { verdict: string; measured: number; total: number; elasticity: number | null } | null;
  gates: GovernanceGate[];
  assumptions: string[];
  warnings: string[];
}

export interface DecisionCertificate {
  id: string;
  issuedAt: string;
  algorithm: 'sha256';
  canonical: 'json-stable-v1';
  payload: CertificatePayload;
  payloadHash: string;
  previousHash: string | null;
  chainHash: string;
}

const round = (value: number, digits = 4): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/** JSON قانوني: مفاتيح مرتّبة في كل المستويات، والمصفوفات بترتيبها. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

const sha256 = (text: string): string => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

export function payloadHashOf(payload: CertificatePayload): string {
  return sha256(canonicalJson(payload));
}

export function chainHashOf(previousHash: string | null, payloadHash: string): string {
  return sha256(`${previousHash ?? 'genesis'}:${payloadHash}`);
}

/** بصمة النموذج مستقلة عن الملاحظات (لا تدخل القرار) ومستقرة عبر الأجهزة. */
export function modelHashOf(model: DecisionModel): string {
  return sha256(
    canonicalJson({
      name: model.name,
      direction: model.direction,
      variables: model.variables,
      objectiveTerms: model.objectiveTerms,
      requirements: model.requirements,
    })
  );
}

export interface CertificateInput {
  model: DecisionModel;
  summary: DecisionSummary;
  previousHash?: string | null;
  dataset?: { id: string; name: string; rowCount: number; analysedRows: number; truncated: boolean } | null;
  certainty?: BootstrapReport | null;
  calibration?: CalibrationReport | null;
}

export function buildCertificate(input: CertificateInput): DecisionCertificate {
  const { model, summary } = input;
  const certainty = input.certainty ?? null;
  const calibration = input.calibration ?? null;
  const dataset = input.dataset ?? null;

  const gates: GovernanceGate[] = [];
  const solved = summary.status === 'optimal' || summary.status === 'feasible';
  gates.push({
    id: 'solved',
    label: 'حلّ من محلّل حقيقي',
    pass: solved && summary.objective !== null,
    detail: solved ? `الحالة ${summary.status} بهدف ${round(summary.objective ?? 0)}.` : `الحالة ${summary.status}: لا شهادة لقرار غير محلول.`,
  });
  gates.push({
    id: 'proven',
    label: 'أمثلية مُثبتة أو فجوة معلنة',
    pass: summary.status === 'optimal' || (summary.gap !== null && summary.gap > 0),
    detail:
      summary.status === 'optimal'
        ? 'المحلّل أثبت الأمثلية على النموذج.'
        : summary.gap !== null
          ? `النتيجة أفضل حلّ بفجوة معلنة ${(summary.gap * 100).toFixed(2)}%.`
          : 'الفجوة غير معروفة للحالة المعلنة.',
  });
  gates.push({
    id: 'solver-version',
    label: 'إصدار المحلّل مسجَّل',
    pass: !!summary.solverVersion,
    detail: summary.solverVersion ? `HiGHS ${summary.solverVersion}.` : 'لم يُعلن إصدار المحلّل — إعادة الإنتاج غير مضمونة.',
  });
  gates.push({
    id: 'full-data',
    label: 'كل الصفوف دخلت النموذج',
    pass: !dataset?.truncated,
    detail: dataset
      ? dataset.truncated
        ? `قُرئت ${dataset.analysedRows.toLocaleString('en-US')} من ${dataset.rowCount.toLocaleString('en-US')} صفًا — نتيجة على جزء من البيانات.`
        : `كل ${dataset.rowCount.toLocaleString('en-US')} صفًا دخلت.`
      : 'بلا مجموعة بيانات مرتبطة: النموذج محفوظ بلا مصدر.',
  });
  gates.push({
    id: 'certainty',
    label: 'عدم اليقين مقيس',
    pass: !!certainty && certainty.verdict !== 'fragile' && certainty.verdict !== 'insufficient',
    detail: certainty
      ? `الحكم ${certainty.verdict} على ${certainty.used}/${certainty.samples} نسخة.`
      : 'لم يُقس عدم اليقين — القرار بلا اختبار عيّنة.',
  });
  gates.push({
    id: 'calibration',
    label: 'المعاملات مقاسة',
    pass: !!calibration && calibration.verdict === 'measured',
    detail: calibration
      ? calibration.verdict === 'measured'
        ? `كل البنود لها تباين كافٍ (${calibration.coefficients.length}).`
        : `${calibration.coefficients.filter((c) => c.reliability !== 'measured').length} بندًا بلا تباين كافٍ.`
      : 'لا معايرة مرتبطة بالشهادة.',
  });

  const payload: CertificatePayload = {
    modelName: model.name,
    modelHash: modelHashOf(model),
    solver: {
      name: 'HiGHS',
      version: summary.solverVersion,
      via: summary.solverVersion ? 'solver' : 'unknown',
      status: summary.status,
      objective: summary.objective,
      gap: summary.gap,
      ms: summary.ms,
    },
    model: {
      variables: model.variables.length,
      requirements: model.requirements.length,
      integers: model.variables.some((variable) => variable.integer),
      direction: model.direction,
      objectiveLabel: model.objectiveLabel,
    },
    data: {
      datasetId: dataset?.id ?? null,
      datasetName: dataset?.name ?? null,
      rowCount: dataset?.rowCount ?? null,
      analysedRows: dataset?.analysedRows ?? null,
      truncated: dataset?.truncated ?? false,
    },
    certainty: certainty ? { verdict: certainty.verdict, samples: certainty.samples, used: certainty.used } : null,
    calibration: calibration
      ? {
          verdict: calibration.verdict,
          measured: calibration.coefficients.filter((c) => c.reliability === 'measured').length,
          total: calibration.coefficients.length,
          elasticity: calibration.elasticity?.elasticity ?? null,
        }
      : null,
    gates,
    assumptions: [...(model.notes || []), ...(certainty?.notes || [])].slice(0, 20),
    warnings: summary.warnings.slice(0, 10),
  };

  const payloadHash = payloadHashOf(payload);
  const previousHash = input.previousHash ?? null;
  return {
    id: `cert-${payloadHash.slice(0, 12)}`,
    issuedAt: new Date().toISOString(),
    algorithm: 'sha256',
    canonical: 'json-stable-v1',
    payload,
    payloadHash,
    previousHash,
    chainHash: chainHashOf(previousHash, payloadHash),
  };
}

export interface VerificationResult {
  valid: boolean;
  payloadIntact: boolean;
  chainIntact: boolean | null;
  passedGates: number;
  totalGates: number;
  reasons: string[];
}

/**
 * التحقق يعيد حساب البصمات من المحتوى. تمرير `expectedPreviousHash` يفحص
 * السلسلة (هل هذه الشهادة تلي الشهادة السابقة فعلًا؟).
 */
export function verifyCertificate(
  certificate: DecisionCertificate,
  expectedPreviousHash?: string | null
): VerificationResult {
  const reasons: string[] = [];
  if (certificate.algorithm !== 'sha256') reasons.push(`خوارزمية غير مدعومة: ${certificate.algorithm}`);
  if (certificate.canonical !== 'json-stable-v1') reasons.push(`صيغة قانونية غير معروفة: ${certificate.canonical}`);

  const recomputedPayload = payloadHashOf(certificate.payload);
  const payloadIntact = recomputedPayload === certificate.payloadHash;
  if (!payloadIntact) reasons.push('محتوى الشهادة تغيّر: بصمة المحتوى لا تطابق المخزَّن.');

  const recomputedChain = chainHashOf(certificate.previousHash, certificate.payloadHash);
  const chainIntactBasic = recomputedChain === certificate.chainHash;
  if (!chainIntactBasic) reasons.push('سلسلة الشهادة مقطوعة: بصمة السلسلة لا تطابق المحسوب.');

  let chainIntact: boolean | null = chainIntactBasic;
  if (expectedPreviousHash !== undefined && chainIntactBasic) {
    if ((certificate.previousHash ?? null) !== (expectedPreviousHash ?? null)) {
      chainIntact = false;
      reasons.push('الشهادة لا تلي الشهادة المتوقعة في السلسلة.');
    }
  }

  const gates = certificate.payload.gates || [];
  const passed = gates.filter((gate) => gate.pass).length;
  const valid = payloadIntact && chainIntact === true && reasons.length === 0;

  return {
    valid,
    payloadIntact,
    chainIntact,
    passedGates: passed,
    totalGates: gates.length,
    reasons,
  };
}
