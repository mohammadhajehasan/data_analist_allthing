/**
 * اختبارات مسارات «القرارات» من طرف إلى طرف داخليًا:
 * Express حقيقي + قاعدة in-memory + مصادقة وهمية + محلّل HiGHS حقيقي.
 *
 * لماذا: اختبار المحرّك وحده لا يثبت أن المسار يُرجع 200 بالشكل الذي تقرأه
 * الواجهة، ولا أن الحفظ والراحة يعملان. هنا يمرّ الطلب من البداية إلى JSON النهائي.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { createTestClient, useTursoClient } from '../../server/turso';
import { createDatasetsStore } from '../../server/datasetsStore';
import { registerDecisionRoutes } from '../../server/decisionRoutes';
import { shutdownSolver } from '../../server/decisions/solver';

const USER = { id: 'test-user', email: 'test@example.com', role: 'analyst' };
let server: Server;
let base = '';

async function call(path: string, body?: unknown, method: 'GET' | 'POST' | 'DELETE' = body ? 'POST' : 'GET') {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data: data as any };
}

beforeAll(async () => {
  useTursoClient(createTestClient());
  const store = await createDatasetsStore();
  await store.upsert(USER.id, {
    id: 'ds-api',
    name: 'مصنع API',
    columns: [
      { name: 'product', type: 'string' },
      { name: 'profit', type: 'number' },
      { name: 'hours', type: 'number' },
    ],
    rows: [
      { product: 'كرسي', profit: 30, hours: 1 },
      { product: 'طاولة', profit: 50, hours: 2 },
    ],
  });

  // مجموعة فيها تكرار في عمود التجميع وصفّ بلا قيمة فيه: نطاق الطلب (4 صفوف)
  // يختلف عن ناتج التجميع (مجموعتان) وعن الصفوف الداخلة فيه (3).
  await store.upsert(USER.id, {
    id: 'ds-agg',
    name: 'مصنع مجمّع',
    columns: [
      { name: 'product', type: 'string' },
      { name: 'profit', type: 'number' },
      { name: 'hours', type: 'number' },
    ],
    rows: [
      { product: 'كرسي', profit: 10, hours: 1 },
      { product: 'كرسي', profit: 20, hours: 1 },
      { product: 'طاولة', profit: 30, hours: 2 },
      { product: '', profit: 40, hours: 1 },
    ],
  });

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerDecisionRoutes(app, { authUserFromReq: async () => USER });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
}, 60_000);

afterAll(async () => {
  await shutdownSolver();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('مسارات القرارات', () => {
  it('يفحص صحة المحلّل ويعلن الإصدار', async () => {
    const response = await call('/api/decisions/health');
    expect(response.status).toBe(200);
    expect(response.data.solver).toBe('HiGHS');
    expect(response.data.version).toMatch(/^\d+\.\d+/);
  });

  it('يسرد المجموعات المرفوعة', async () => {
    const response = await call('/api/decisions/datasets');
    expect(response.status).toBe(200);
    expect(response.data.datasets.map((d: any) => d.id)).toContain('ds-api');
    expect(Object.keys(response.data.templates)).toContain('production-mix');
  });

  it('يبني نموذج مزيج إنتاج من أعمدة المجموعة', async () => {
    const response = await call('/api/decisions/dataset?id=ds-api');
    expect(response.data.dataset.numeric).toEqual(['profit', 'hours']);

    const preview = await call('/api/decisions/preview', { datasetId: 'ds-api', template: 'production-mix' });
    expect(preview.status).toBe(200);
    expect(preview.data.preview.model.variables.length).toBe(2);
    expect(preview.data.preview.model.requirements[0].rhs).toBe(3);
  });

  it('يحلّ النموذج ويعيد قرارًا وحالة صريحة وأرضية ظل', async () => {
    const preview = await call('/api/decisions/preview', { datasetId: 'ds-api', template: 'production-mix' });
    const model = preview.data.preview.model;
    // سعة الساعات 3: كرسي ساعة، طاولة ساعتان ⇒ ثلاث كراسٍ (90) أفضل من طاولة + كرسي (80).
    const response = await call('/api/decisions/solve', {
      model,
      options: { timeLimitSec: 5, deepCompare: true },
      noCache: true,
    });
    expect(response.status).toBe(200);
    expect(response.data.summary.status).toBe('optimal');
    expect(response.data.summary.objective).toBe(90);
    expect(response.data.summary.bindingCount).toBeGreaterThan(0);
    expect(response.data.summary.requirements[0].shadowPrice).not.toBeNull();
    expect(response.data.summary.relaxations.length).toBeGreaterThan(0);
    expect(response.data.solver.name).toBe('HiGHS');
    expect(response.data.narrative.headline).toMatch(/90/);
  });

  it('يرفض نموذجًا ناقصًا برسالة عربية واضحة', async () => {
    const response = await call('/api/decisions/solve', { model: { variables: [] } });
    expect(response.status).toBe(400);
    expect(response.data.error).toMatch(/لا توجد متغيّرات/);
  });

  it('يعلن صفوف المجموعة لا عدد المجموعات حين يُقاس على تجميع', async () => {
    const response = await call('/api/decisions/preview', {
      datasetId: 'ds-agg',
      template: 'production-mix',
      aggregation: { groupColumn: 'product' },
    });
    expect(response.status).toBe(200);
    // وصف المجموعة يبقى وصفها: أربعة صفوف مرفوعة، لا مجموعتان.
    expect(response.data.data.rowCount).toBe(4);
    expect(response.data.data.analysedRows).toBe(4);
    expect(response.data.aggregation.sourceRows).toBe(4);
    // صفّ بلا «product» لا يدخل أي مجموعة، فلا يُدّعى أنه قيس.
    expect(response.data.aggregation.groupedRows).toBe(3);
    expect(response.data.aggregation.rowsWithoutGroup).toBe(1);
    expect(response.data.aggregation.groups).toBe(2);
  });

  it('يقارن قرارات مكتوبة بالكلمات ويعيد توقّعًا للأنسب', async () => {
    const response = await call('/api/decisions/statements', {
      datasetId: 'ds-agg',
      statements: ['تقليل عدد الموظفين يزيد الأرباح', 'زيادة ساعات العمل تزيد الأرباح'],
      horizon: 4,
      changePct: 20,
    });
    expect(response.status).toBe(200);
    expect(response.data.report.scenarios).toHaveLength(2);
    expect(response.data.report.winnerIndex === null || typeof response.data.report.winnerIndex === 'number').toBe(true);
    const winner = response.data.report.scenarios.find((scenario: any) => scenario.index === response.data.report.winnerIndex);
    expect(winner.forecast).toHaveLength(4);
    expect(response.data.report.basis.rows).toBe(4);
  });

  it('يقرأ الجملة إلى صفوف دون حكم، ويقارن قرارات كصفوف صريحة', async () => {
    const parsed = await call('/api/decisions/statements', {
      datasetId: 'ds-agg',
      statements: ['زيادة ساعات العمل تزيد الأرباح'],
      parseOnly: true,
    });
    expect(parsed.status).toBe(200);
    expect(parsed.data.parsed[0].levers[0].direction).toBe('up');
    expect(parsed.data.parsed[0].targets[0].column).toBe('profit');

    const compared = await call('/api/decisions/statements', {
      datasetId: 'ds-agg',
      decisions: [
        { label: 'خفض الساعات', rows: [{ leverColumn: 'hours', direction: 'down', changePct: 20, targetColumn: 'profit' }] },
        { label: 'زيادة الساعات', rows: [{ leverColumn: 'hours', direction: 'up', changePct: 20, targetColumn: 'profit' }] },
      ],
      horizon: 4,
    });
    expect(compared.status).toBe(200);
    expect(compared.data.report.winnerIndex).toBe(1);
    expect(compared.data.report.scenarios[1].forecast).toHaveLength(4);
    expect(compared.data.report.basis.rows).toBe(4);
  });

  it('يرفض صفًّا على عمود غير موجود بدل قياسه على عمود آخر', async () => {
    const response = await call('/api/decisions/statements', {
      datasetId: 'ds-agg',
      decisions: [
        { label: 'أ', rows: [{ leverColumn: 'staff', direction: 'up', changePct: 20, targetColumn: 'profit' }] },
        { label: 'ب', rows: [{ leverColumn: 'hours', direction: 'up', changePct: 20, targetColumn: 'profit' }] },
      ],
    });
    expect(response.status).toBe(400);
    expect(String(response.data.error)).toContain('staff');
  });

  it('يرفض عمودًا غير رقمي لأن المرونة لا تُقاس على نصوص', async () => {
    const response = await call('/api/decisions/statements', {
      datasetId: 'ds-agg',
      decisions: [
        { label: 'أ', rows: [{ leverColumn: 'product', direction: 'up', changePct: 20, targetColumn: 'profit' }] },
        { label: 'ب', rows: [{ leverColumn: 'hours', direction: 'up', changePct: 20, targetColumn: 'profit' }] },
      ],
    });
    expect(response.status).toBe(400);
    expect(String(response.data.error)).toContain('غير رقمي');
  });

  it('يحفظ النموذج ويعيد فتحه ثم يحذفه', async () => {
    const preview = await call('/api/decisions/preview', { datasetId: 'ds-api', template: 'production-mix' });
    const model = preview.data.preview.model;
    const saved = await call('/api/decisions/models', { model, name: 'خطة اختبار', datasetId: 'ds-api', template: 'production-mix' });
    expect(saved.data.id).toBeTruthy();

    const list = await call('/api/decisions/models');
    expect(list.data.models.map((m: any) => m.name)).toContain('خطة اختبار');

    const reopened = await call(`/api/decisions/models/${saved.data.id}`);
    expect(reopened.data.model.variables.length).toBe(2);

    const removed = await call(`/api/decisions/models/${saved.data.id}`, undefined, 'DELETE');
    expect(removed.data.ok).toBe(true);
  });

  it('يسجّل كل حلّ في سجل القرارات', async () => {
    const runs = await call('/api/decisions/runs');
    expect(runs.status).toBe(200);
    expect(runs.data.runs.length).toBeGreaterThan(0);
    expect(runs.data.runs[0].status).toBeTruthy();
  });
});
