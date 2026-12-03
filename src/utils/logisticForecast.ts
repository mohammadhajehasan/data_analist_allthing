import { FittedLogistic, ForecastPeriod, logisticProbability } from './logisticRegression';

export interface LogisticForecastPoint {
  label: string;
  probability: number;
}

export interface LogisticForecast {
  available: boolean;
  reasonAr?: string;
  reasonEn?: string;
  history: { label: string; probability: number; observedRate: number; count: number }[];
  future: LogisticForecastPoint[];
  horizon: number;
  threshold: number;
  slopePerPeriod: number;
  direction: 'up' | 'down' | 'flat';
  lastProbability: number;
  atHorizon: number;
  peak: LogisticForecastPoint | null;
  periodsAbove: number;
  timeColumn: string | null;
  summaryAr: string;
  summaryEn: string;
  caveatsAr: string[];
  caveatsEn: string[];
}

interface LinearTrend {
  slope: number;
  intercept: number;
}

const linearTrend = (values: number[]): LinearTrend => {
  const n = values.length;
  if (n === 0) return { slope: 0, intercept: 0 };
  if (n === 1) return { slope: 0, intercept: values[0] };
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  values.forEach((value, index) => {
    const dx = index - meanX;
    numerator += dx * (value - meanY);
    denominator += dx * dx;
  });
  const slope = denominator > 0 ? numerator / denominator : 0;
  return { slope, intercept: meanY - slope * meanX };
};

const periodsAr = (count: number): string =>
  count === 1 ? 'فترة واحدة' : count === 2 ? 'فترتين' : count >= 3 && count <= 10 ? `${count} فترات` : `${count} فترة`;

const formatFutureLabel = (series: ForecastPeriod[], stepIndex: number): string => {
  const last = series[series.length - 1];
  const previous = series[series.length - 2];
  if (!last) return `+${stepIndex}`;
  const lastNumeric = Number(String(last.label).replace(/,/g, ''));
  const prevNumeric = previous ? Number(String(previous.label).replace(/,/g, '')) : Number.NaN;
  if (Number.isFinite(lastNumeric) && Number.isFinite(prevNumeric) && lastNumeric !== prevNumeric) {
    const step = lastNumeric - prevNumeric;
    const next = lastNumeric + step * stepIndex;
    return Number.isInteger(next) ? String(next) : next.toFixed(2);
  }

  // تسميات شهرية (YYYY-MM أو YYYY-MM-DD بخطوة ~شهر): أضف أشهرًا تقويمية
  // بدل 30 يومًا، حتى لا تنزلق الأيام (كان يوليو يظهر 2 والديسمبر 4).
  const monthPattern = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;
  const lastMonth = monthPattern.exec(String(last.label));
  const previousMonth = previous ? monthPattern.exec(String(previous.label)) : null;
  if (lastMonth && previousMonth) {
    const lastStamp = Date.UTC(Number(lastMonth[1]), Number(lastMonth[2]) - 1, Number(lastMonth[3] || 1));
    const previousStamp = Date.UTC(Number(previousMonth[1]), Number(previousMonth[2]) - 1, Number(previousMonth[3] || 1));
    const diffDays = Math.abs(lastStamp - previousStamp) / 86400000;
    if (diffDays >= 25 && diffDays <= 35) {
      const day = Number(lastMonth[3] || 1);
      const shifted = new Date(Date.UTC(Number(lastMonth[1]), Number(lastMonth[2]) - 1 + stepIndex, day));
      return lastMonth[3] ? shifted.toISOString().slice(0, 10) : shifted.toISOString().slice(0, 7);
    }
  }

  const lastDate = Date.parse(last.label);
  const previousDate = previous ? Date.parse(previous.label) : Number.NaN;
  if (Number.isFinite(lastDate) && Number.isFinite(previousDate) && lastDate !== previousDate) {
    const step = lastDate - previousDate;
    const next = new Date(lastDate + step * stepIndex);
    return Number.isNaN(next.getTime()) ? `+${stepIndex}` : next.toISOString().slice(0, 10);
  }

  return `+${stepIndex}`;
};

/**
 * توقع مستقبلي للاحتمال: يستمر اتجاه كل ميزة خطيًا من الفترات المجمّعة،
 * ثم يمرّر الميزات المتوقعة عبر نفس أوزان النموذج. سيناريو اتجاهي لا سببي.
 */
export function buildLogisticForecast(
  series: ForecastPeriod[],
  model: FittedLogistic,
  options: { horizon: number; threshold: number; language?: 'ar' | 'en'; timeColumn?: string | null },
): LogisticForecast {
  const language = options.language ?? 'ar';
  const threshold = options.threshold;
  const horizon = Math.max(1, Math.min(24, Math.round(options.horizon)));
  const base: LogisticForecast = {
    available: false,
    history: [],
    future: [],
    horizon,
    threshold,
    slopePerPeriod: 0,
    direction: 'flat',
    lastProbability: 0,
    atHorizon: 0,
    peak: null,
    periodsAbove: 0,
    timeColumn: options.timeColumn ?? null,
    summaryAr: '',
    summaryEn: '',
    caveatsAr: [],
    caveatsEn: [],
  };

  if (series.length < 3) {
    return {
      ...base,
      reasonAr: 'يلزم ثلاث فترات على الأقل لبناء اتجاه مستقبلي (اربط عمود تاريخ/فترة أو أضف صفوفًا).',
      reasonEn: 'At least three periods are needed to project a trend (link a date/period column or add rows).',
    };
  }

  const width = model.coefficients.length;
  const featuresByPeriod = new Array(width).fill(0).map((_, j) => series.map((period) => period.meanFeatures[j]));
  const bounds = featuresByPeriod.map((values) => {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const padding = Math.max(1e-6, (max - min) * 0.25);
    return { min: min - padding, max: max + padding };
  });

  const future: LogisticForecastPoint[] = [];
  for (let step = 1; step <= horizon; step += 1) {
    const features = featuresByPeriod.map((values, j) => {
      const trend = linearTrend(values);
      const projected = trend.intercept + trend.slope * (series.length - 1 + step);
      return Math.min(bounds[j].max, Math.max(bounds[j].min, projected));
    });
    future.push({
      label: formatFutureLabel(series, step),
      probability: logisticProbability(features, model),
    });
  }

  const history = series.map((period) => ({
    label: period.label,
    probability: period.meanProbability,
    observedRate: period.observedRate,
    count: period.count,
  }));

  const probabilityTrend = linearTrend(history.map((point) => point.probability));
  const lastProbability = history[history.length - 1]?.probability ?? 0;
  const atHorizon = future[future.length - 1]?.probability ?? lastProbability;
  const horizonDelta = atHorizon - lastProbability;
  // الاتجاه يتبع الفرق المعروض فعليًا (آخر فترة تاريخية → نهاية الأفق)،
  // لا ميل السلسلة التاريخية وحده، حتى لا يتناقض النص مع الرقم.
  const direction: LogisticForecast['direction'] =
    Math.abs(horizonDelta) < 0.01 ? 'flat' : horizonDelta > 0 ? 'up' : 'down';
  const peak = future.reduce<LogisticForecastPoint | null>(
    (best, point) => (!best || point.probability > best.probability ? point : best),
    null,
  );
  const periodsAbove = future.filter((point) => point.probability >= threshold).length;
  const deltaPoints = (atHorizon - lastProbability) * 100;
  const directionAr = direction === 'up' ? 'صعودًا' : direction === 'down' ? 'هبوطًا' : 'بشكل مستقر';
  const directionEn = direction === 'up' ? 'upward' : direction === 'down' ? 'downward' : 'flat';

  return {
    ...base,
    available: true,
    history,
    future,
    slopePerPeriod: probabilityTrend.slope,
    direction,
    lastProbability,
    atHorizon,
    peak,
    periodsAbove,
    summaryAr:
      `احتمال الفئة الموجبة يتجه ${directionAr} من ${(lastProbability * 100).toFixed(1)}% ` +
      `إلى ${(atHorizon * 100).toFixed(1)}% بعد ${periodsAr(horizon)} (${deltaPoints >= 0 ? '+' : ''}${deltaPoints.toFixed(1)} نقطة). ` +
      `أعلى قيمة متوقعة ${peak ? (peak.probability * 100).toFixed(1) : '—'}%` +
      `${peak ? ` في الفترة ${peak.label}` : ''}، ` +
      `${periodsAbove > 0 ? `وتتجاوز العتبة (${threshold.toFixed(2)}) في ${periodsAbove} من ${periodsAr(horizon)}.` : 'ولا تتجاوز العتبة في أي فترة قادمة.'}`,
    summaryEn:
      `Positive-class probability trends ${directionEn} from ${(lastProbability * 100).toFixed(1)}% ` +
      `to ${(atHorizon * 100).toFixed(1)}% after ${horizon} periods.`,
    caveatsAr: [
      'إسقاط اتجاهي: يفترض استمرار اتجاه كل ميزة خطيًا (مقصوصًا ضمن نطاق البيانات ±25%)، وهو ليس تنبؤًا سببيًا.',
      'الاحتمال يتغيّر مع العتبة؛ جرّب رفعها أو خفضها لترى أثرها على عدد الحالات المتوقعة.',
      options.timeColumn
        ? `التجميع حسب عمود الوقت «${options.timeColumn}».`
        : 'لا يوجد عمود وقت، لذلك جُمّعت الصفوف بحسب ترتيبها إلى فترات متساوية.',
    ],
    caveatsEn: [
      'Directional projection: each feature trend is extrapolated linearly (clamped to the observed range ±25%), not a causal forecast.',
    ],
  };
}
