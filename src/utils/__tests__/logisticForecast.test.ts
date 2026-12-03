import { describe, expect, it } from 'vitest';
import { buildLogisticForecast } from '../logisticForecast';
import { ForecastPeriod, FittedLogistic } from '../logisticRegression';

const modelWith = (coefficient: number, intercept = 0): FittedLogistic => ({
  coefficients: [coefficient],
  intercept,
  standardizer: { means: [0], stds: [1] },
  iterations: 8,
  converged: true,
  separationSuspected: false,
});

const seriesWith = (probabilities: number[], values: number[]): ForecastPeriod[] =>
  probabilities.map((probability, index) => ({
    label: String(2020 + index),
    order: 2020 + index,
    count: 10,
    meanFeatures: [values[index]],
    meanProbability: probability,
    observedRate: probability,
  }));

describe('buildLogisticForecast', () => {
  it('ينتج عدد النقاط المطلوب وتكون الاحتمالات صالحة', () => {
    const forecast = buildLogisticForecast(
      seriesWith([0.2, 0.3, 0.4, 0.45], [1, 2, 3, 4]),
      modelWith(1),
      { horizon: 6, threshold: 0.5 },
    );
    expect(forecast.available).toBe(true);
    expect(forecast.future).toHaveLength(6);
    expect(forecast.future.every((point) => point.probability >= 0 && point.probability <= 1)).toBe(true);
    expect(forecast.direction).toBe('up');
    expect(forecast.atHorizon).toBeGreaterThan(forecast.lastProbability);
  });

  it('يتوقع أرقام الفترات التالية عندما تكون التسميات رقمية', () => {
    const forecast = buildLogisticForecast(
      seriesWith([0.2, 0.25, 0.3], [1, 2, 3]),
      modelWith(0.5),
      { horizon: 3, threshold: 0.5 },
    );
    expect(forecast.future.map((point) => point.label)).toEqual(['2023', '2024', '2025']);
  });

  it('يزيد الأشهر تقويميًا عندما تكون التسميات شهرية', () => {
    const monthly: ForecastPeriod[] = ['2025-01-01', '2025-02-01', '2025-03-01'].map((label, index) => ({
      label,
      order: index,
      count: 5,
      meanFeatures: [index],
      meanProbability: 0.3 + index * 0.05,
      observedRate: 0.3,
    }));
    const forecast = buildLogisticForecast(monthly, modelWith(0.5), { horizon: 3, threshold: 0.5 });
    expect(forecast.future.map((point) => point.label)).toEqual(['2025-04-01', '2025-05-01', '2025-06-01']);
  });

  it('يلتقط الاتجاه الهبوطي ويحسب تجاوز العتبة', () => {
    const forecast = buildLogisticForecast(
      seriesWith([0.8, 0.7, 0.6], [3, 2, 1]),
      modelWith(-1),
      { horizon: 4, threshold: 0.5 },
    );
    expect(forecast.direction).toBe('down');
    expect(forecast.periodsAbove).toBeLessThanOrEqual(4);
    expect(forecast.summaryAr).toContain('هبوطًا');
  });

  it('يعيد نتيجة غير متاحة عند قلة الفترات', () => {
    const forecast = buildLogisticForecast(
      seriesWith([0.4], [1]),
      modelWith(1),
      { horizon: 4, threshold: 0.5 },
    );
    expect(forecast.available).toBe(false);
    expect(forecast.reasonAr).toBeTruthy();
    expect(forecast.future).toHaveLength(0);
  });

  it('يقصّ القيم المتوقعة ضمن نطاق معقول فلا تنفجر', () => {
    const forecast = buildLogisticForecast(
      seriesWith([0.1, 0.2, 0.9], [0, 1, 50]),
      modelWith(4),
      { horizon: 12, threshold: 0.5 },
    );
    expect(forecast.future.every((point) => Number.isFinite(point.probability))).toBe(true);
    expect(forecast.future.every((point) => point.probability <= 1 && point.probability >= 0)).toBe(true);
  });
});
