import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Target,
  Activity,
  Sliders,
  RotateCcw,
  Gauge,
  Download,
  TrendingUp,
  CalendarClock,
  Code2,
  Copy,
  Check,
} from 'lucide-react';
import { buildLogisticCode, LogisticCodeLanguage } from '../../utils/logisticCodeExport';
import { buildLogisticForecast, LogisticForecast } from '../../utils/logisticForecast';
import {
  ClassificationEvaluation,
  ClassificationMetrics,
  LogisticOutcome,
  bestThreshold,
  confusionAt,
  encodeFeatureRow,
  evaluateClassification,
  logisticProbability,
  oddsRatios,
} from '../../utils/logisticRegression';

interface LogisticResultsProps {
  outcome: LogisticOutcome;
  language: 'ar' | 'en';
  threshold: number;
  autoThreshold: boolean;
  onThresholdChange: (value: number) => void;
  onRetune: () => void;
}

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
const fixed = (value: number, digits = 3): string =>
  Number.isFinite(value) ? value.toFixed(digits) : '—';

const oddsText = (value: number): string => {
  if (!Number.isFinite(value)) return '—';
  if (value < 0.01) return '<0.01×';
  if (value > 999) return '>999×';
  return `${value.toFixed(2)}×`;
};

const metricTone = (value: number): string => {
  if (value >= 0.8) return 'text-emerald-600 dark:text-emerald-400';
  if (value >= 0.65) return 'text-blue-600 dark:text-blue-400';
  if (value >= 0.5) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
};

const ConfusionGrid: React.FC<{
  evaluation: ClassificationEvaluation;
  labels: [string, string];
  threshold: number;
  language: 'ar' | 'en';
}> = ({ evaluation, labels, threshold, language }) => {
  const { actual, probabilities } = evaluation;
  const matrix = confusionAt(actual, probabilities, threshold);
  const cells = [
    { key: 'tp', value: matrix.tp, label: language === 'ar' ? 'إيجابي صحيح' : 'True positive', tone: 'emerald' },
    { key: 'fn', value: matrix.fn, label: language === 'ar' ? 'موجب فائت' : 'False negative', tone: 'amber' },
    { key: 'fp', value: matrix.fp, label: language === 'ar' ? 'موجب كاذب' : 'False positive', tone: 'rose' },
    { key: 'tn', value: matrix.tn, label: language === 'ar' ? 'سلبي صحيح' : 'True negative', tone: 'blue' },
  ];
  const toneClass: Record<string, string> = {
    emerald: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
    amber: 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300',
    rose: 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300',
    blue: 'bg-blue-500/10 border-blue-500/30 text-blue-700 dark:text-blue-300',
  };

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-[auto_1fr_1fr] gap-1 text-[10px] text-[var(--cds-text-03)]">
        <div />
        <div className="text-center pb-1">{language === 'ar' ? `توقّع: ${labels[1]}` : `Predicted: ${labels[1]}`}</div>
        <div className="text-center pb-1">{language === 'ar' ? `توقّع: ${labels[0]}` : `Predicted: ${labels[0]}`}</div>
        <div className="flex items-center justify-end pe-1 text-[10px]">
          {language === 'ar' ? `فعلي: ${labels[1]}` : `Actual: ${labels[1]}`}
        </div>
        {cells.slice(0, 2).map((cell) => (
          <div key={cell.key} className={`rounded-lg border p-2 text-center ${toneClass[cell.tone]}`}>
            <div className="text-lg font-mono font-bold leading-none">{cell.value}</div>
            <div className="text-[9px] mt-1 opacity-90">{cell.label}</div>
          </div>
        ))}
        <div className="flex items-center justify-end pe-1 text-[10px]">
          {language === 'ar' ? `فعلي: ${labels[0]}` : `Actual: ${labels[0]}`}
        </div>
        {cells.slice(2).map((cell) => (
          <div key={cell.key} className={`rounded-lg border p-2 text-center ${toneClass[cell.tone]}`}>
            <div className="text-lg font-mono font-bold leading-none">{cell.value}</div>
            <div className="text-[9px] mt-1 opacity-90">{cell.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

const RocChart: React.FC<{ points: { fpr: number; tpr: number }[]; auc: number; language: 'ar' | 'en' }> = ({
  points,
  auc,
  language,
}) => {
  const width = 220;
  const height = 220;
  const pad = 26;
  const scaleX = (value: number) => pad + value * (width - pad - 8);
  const scaleY = (value: number) => height - pad - value * (height - pad - 10);
  const path = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${scaleX(point.fpr).toFixed(2)} ${scaleY(point.tpr).toFixed(2)}`)
    .join(' ');

  return (
    <div className="space-y-1">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full max-w-[240px] mx-auto" role="img"
        aria-label={language === 'ar' ? 'منحنى ROC' : 'ROC curve'}>
        <rect x={pad} y={8} width={width - pad - 8} height={height - pad - 8} fill="none" stroke="var(--cds-border-subtle)" />
        <line x1={pad} y1={height - pad} x2={width - 8} y2={8} stroke="var(--cds-border-subtle)" strokeDasharray="4 4" />
        <path d={path} fill="none" stroke="#4589ff" strokeWidth={2} />
        <text x={pad - 4} y={height - pad + 10} fontSize="8" fill="var(--cds-text-03)" textAnchor="middle">0</text>
        <text x={width - 10} y={height - pad + 10} fontSize="8" fill="var(--cds-text-03)" textAnchor="middle">1</text>
        <text x={pad - 10} y={14} fontSize="8" fill="var(--cds-text-03)" textAnchor="end">1</text>
        <text x={width / 2} y={height - 6} fontSize="8" fill="var(--cds-text-03)" textAnchor="middle">
          {language === 'ar' ? 'معدل الإيجابيات الكاذبة' : 'False positive rate'}
        </text>
        <text x={8} y={height / 2} fontSize="8" fill="var(--cds-text-03)" transform={`rotate(-90 8 ${height / 2})`} textAnchor="middle">
          {language === 'ar' ? 'الحساسية' : 'Recall'}
        </text>
      </svg>
      <div className="text-center text-[11px] font-mono text-[var(--cds-text-02)]">
        AUC = <span className="font-bold text-[var(--cds-text-01)]">{fixed(auc, 3)}</span>
      </div>
    </div>
  );
};

const ProbabilityDistribution: React.FC<{
  evaluation: ClassificationEvaluation;
  threshold: number;
  labels: [string, string];
  language: 'ar' | 'en';
}> = ({ evaluation, threshold, labels, language }) => {
  const bins = 10;
  const counts = (label: number) => {
    const result = new Array(bins).fill(0);
    evaluation.actual.forEach((value, index) => {
      if (value !== label) return;
      const bin = Math.min(bins - 1, Math.max(0, Math.floor(evaluation.probabilities[index] * bins)));
      result[bin] += 1;
    });
    return result;
  };
  const positive = counts(1);
  const negative = counts(0);
  const peak = Math.max(1, ...positive, ...negative);
  const width = 260;
  const height = 110;
  const pad = 20;
  const barWidth = (width - pad - 8) / bins;

  return (
    <div className="space-y-1">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img"
        aria-label={language === 'ar' ? 'توزيع الاحتمالات حسب الفئة' : 'Probability distribution by class'}>
        {negative.map((value, index) => (
          <rect
            key={`n-${index}`}
            x={pad + index * barWidth + 0.5}
            y={height - pad - (value / peak) * (height - pad - 12)}
            width={barWidth - 1}
            height={(value / peak) * (height - pad - 12)}
            fill="#4589ff"
            opacity={0.45}
          />
        ))}
        {positive.map((value, index) => (
          <rect
            key={`p-${index}`}
            x={pad + index * barWidth + 0.5}
            y={height - pad - (value / peak) * (height - pad - 12)}
            width={barWidth - 1}
            height={(value / peak) * (height - pad - 12)}
            fill="#42be65"
            opacity={0.85}
          />
        ))}
        <line
          x1={pad + threshold * (width - pad - 8)}
          y1={8}
          x2={pad + threshold * (width - pad - 8)}
          y2={height - pad}
          stroke="#f1c21b"
          strokeWidth={1.5}
          strokeDasharray="3 3"
        />
        <line x1={pad} y1={height - pad} x2={width - 8} y2={height - pad} stroke="var(--cds-border-subtle)" />
        <text x={pad} y={height - 6} fontSize="8" fill="var(--cds-text-03)">0</text>
        <text x={width - 10} y={height - 6} fontSize="8" fill="var(--cds-text-03)">1</text>
      </svg>
      <div className="flex items-center justify-center gap-4 text-[10px] text-[var(--cds-text-03)]">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-sm bg-[#42be65]" />
          {labels[1]} ({evaluation.metrics.positives})
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-sm bg-[#4589ff] opacity-60" />
          {labels[0]} ({evaluation.metrics.negatives})
        </span>
        <span className="flex items-center gap-1 text-[#f1c21b]">
          <span className="w-2 h-2 rounded-full bg-[#f1c21b]" />
          {language === 'ar' ? 'العتبة' : 'Threshold'} {threshold.toFixed(2)}
        </span>
      </div>
    </div>
  );
};

const ForecastChart: React.FC<{
  forecast: LogisticForecast;
  positiveLabel: string;
  language: 'ar' | 'en';
}> = ({ forecast, positiveLabel, language }) => {
  const isAr = language === 'ar';
  const width = 360;
  const height = 170;
  const pad = 30;
  const history = forecast.history;
  const future = forecast.future;
  const total = history.length + future.length;
  if (total === 0) return null;

  const x = (index: number) => pad + (index / Math.max(1, total - 1)) * (width - pad - 12);
  const y = (probability: number) => height - pad - probability * (height - pad - 16);
  const historyPath = history
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(index).toFixed(2)} ${y(point.probability).toFixed(2)}`)
    .join(' ');
  const futurePath = future
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(history.length + index).toFixed(2)} ${y(point.probability).toFixed(2)}`)
    .join(' ');
  const boundaryX = history.length > 0 ? x(history.length - 1) : pad;
  const thresholdY = y(forecast.threshold);

  return (
    <div className="space-y-1.5">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" style={{ direction: 'ltr' }}
        aria-label={isAr ? `توقع احتمال ${positiveLabel}` : `Forecast probability for ${positiveLabel}`}>
        <rect x={pad} y={10} width={width - pad - 12} height={height - pad - 10} fill="none" stroke="var(--cds-border-subtle)" />
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
          <g key={tick}>
            <line x1={pad} y1={y(tick)} x2={width - 12} y2={y(tick)} stroke="var(--cds-border-subtle)" strokeOpacity={0.4} />
            <text x={pad - 4} y={y(tick) + 2.5} fontSize="7" fill="var(--cds-text-03)" textAnchor="end">
              {Math.round(tick * 100)}%
            </text>
          </g>
        ))}
        <line x1={pad} y1={thresholdY} x2={width - 12} y2={thresholdY} stroke="#f1c21b" strokeWidth={1} strokeDasharray="4 3" opacity={0.8} />
        <text x={width - 14} y={thresholdY - 3} fontSize="7" fill="#f1c21b" textAnchor="end">
          {isAr ? 'العتبة' : 'threshold'} {forecast.threshold.toFixed(2)}
        </text>
        {history.length > 0 && <path d={historyPath} fill="none" stroke="#4589ff" strokeWidth={2} />}
        {future.length > 0 && <path d={futurePath} fill="none" stroke="#42be65" strokeWidth={2} strokeDasharray="5 3" />}
        {future.length > 0 && (
          <line x1={boundaryX} y1={10} x2={boundaryX} y2={height - pad} stroke="var(--cds-text-03)" strokeOpacity={0.45} strokeDasharray="2 3" />
        )}
        {history.map((point, index) => (
          <circle key={`h-${index}`} cx={x(index)} cy={y(point.probability)} r={1.6} fill="#4589ff" />
        ))}
        {future.map((point, index) => (
          <circle key={`f-${index}`} cx={x(history.length + index)} cy={y(point.probability)} r={1.8} fill="#42be65" />
        ))}
        {history.length > 0 && (
          <text x={x(0)} y={height - 10} fontSize="7" fill="var(--cds-text-03)" textAnchor="start">
            {history[0].label}
          </text>
        )}
        {future.length > 0 && (
          <text x={x(total - 1)} y={height - 10} fontSize="7" fill="var(--cds-text-03)" textAnchor="end">
            {future[future.length - 1].label}
          </text>
        )}
        <text x={boundaryX} y={height - 10} fontSize="7" fill="var(--cds-text-03)" textAnchor="middle">
          {isAr ? 'الآن' : 'now'}
        </text>
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-3 text-[10px] text-[var(--cds-text-03)]">
        <span className="flex items-center gap-1">
          <span className="w-3 h-0.5 bg-[#4589ff]" />
          {isAr ? 'تاريخي (متوسط الاحتمال)' : 'history'}
        </span>
        <span className="flex items-center gap-1">
          <span className="w-3 h-0.5 bg-[#42be65]" style={{ borderTop: '2px dashed #42be65' }} />
          {isAr ? 'توقع مستقبلي' : 'forecast'}
        </span>
        <span className="flex items-center gap-1 text-[#f1c21b]">
          <span className="w-2 h-2 rounded-full bg-[#f1c21b]" />
          {isAr ? 'العتبة' : 'threshold'}
        </span>
      </div>
    </div>
  );
};

const periodsAr = (count: number): string =>
  count === 1 ? 'فترة واحدة' : count === 2 ? 'فترتين' : count >= 3 && count <= 10 ? `${count} فترات` : `${count} فترة`;

const MetricCard: React.FC<{ label: string; value: string; hint?: string; tone?: string }> = ({
  label,
  value,
  hint,
  tone,
}) => (
  <div className="p-3 bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] rounded-lg">
    <div className="text-[10px] text-[var(--cds-text-03)]">{label}</div>
    <div className={`text-lg font-mono font-bold mt-0.5 ${tone || 'text-[var(--cds-text-01)]'}`}>{value}</div>
    {hint && <div className="text-[10px] text-[var(--cds-text-03)] mt-0.5">{hint}</div>}
  </div>
);

export const LogisticResults: React.FC<LogisticResultsProps> = ({
  outcome,
  language,
  threshold,
  autoThreshold,
  onThresholdChange,
  onRetune,
}) => {
  const isAr = language === 'ar';
  const [forecastHorizon, setForecastHorizon] = useState<number>(6);
  const [codeLanguage, setCodeLanguage] = useState<LogisticCodeLanguage>('python');
  const [copiedCode, setCopiedCode] = useState(false);
  const modelCode = useMemo(
    () => buildLogisticCode(outcome, codeLanguage, threshold),
    [outcome, codeLanguage, threshold],
  );
  const copyModelCode = async () => {
    try {
      await navigator.clipboard.writeText(modelCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      setCopiedCode(false);
    }
  };
  const forecast = useMemo(
    () => buildLogisticForecast(outcome.series, outcome.fit, {
      horizon: forecastHorizon,
      threshold,
      language,
      timeColumn: outcome.timeColumn,
    }),
    [outcome, forecastHorizon, threshold, language],
  );

  const [predictionInputs, setPredictionInputs] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    outcome.encoder.columns.forEach((column) => {
      if (outcome.encoder.numeric[column]) {
        initial[column] = String(Number(outcome.encoder.numeric[column].median.toFixed(4)));
      } else {
        initial[column] = outcome.encoder.reference[column] ?? '';
      }
    });
    return initial;
  });

  const evaluation = useMemo(
    () => evaluateClassification(
      (outcome.test ?? outcome.train).actual,
      (outcome.test ?? outcome.train).probabilities,
      threshold,
    ),
    [outcome, threshold],
  );
  const metrics: ClassificationMetrics = evaluation.metrics;
  const autoPick = useMemo(
    () => bestThreshold((outcome.test ?? outcome.train).actual, (outcome.test ?? outcome.train).probabilities),
    [outcome],
  );

  const coefficients = useMemo(() => {
    return outcome.encoder.features
      .map((feature, index) => ({
        name: feature.name,
        coefficient: outcome.fit.coefficients[index] ?? 0,
        odds: oddsRatios([outcome.fit.coefficients[index] ?? 0])[0],
      }))
      .sort((a, b) => Math.abs(b.coefficient) - Math.abs(a.coefficient));
  }, [outcome]);

  const maxAbs = Math.max(0.001, ...coefficients.map((entry) => Math.abs(entry.coefficient)));
  const predictionProbability = useMemo(() => {
    try {
      const row: Record<string, unknown> = {};
      outcome.encoder.columns.forEach((column) => {
        row[column] = predictionInputs[column];
      });
      return logisticProbability(encodeFeatureRow(row, outcome.encoder), outcome.fit);
    } catch {
      return Number.NaN;
    }
  }, [outcome, predictionInputs]);

  const exportScoredCsv = () => {
    const evaluationData = outcome.test ?? outcome.train;
    const rows = evaluationData.actual.map((actual, index) => {
      const probability = evaluationData.probabilities[index];
      return [
        index + 1,
        actual === 1 ? outcome.positiveLabel : outcome.negativeLabel,
        probability.toFixed(6),
        probability >= threshold ? outcome.positiveLabel : outcome.negativeLabel,
      ];
    });
    const lines = [
      ['row', 'actual', 'probability', 'predicted'].join(','),
      ...rows.map((row) => row.join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `logistic_scores_${outcome.positiveLabel}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const evaluatedOn = outcome.test
    ? (isAr ? `عينة الاختبار (${outcome.split.testCount} صفًا)` : `test split (${outcome.split.testCount} rows)`)
    : (isAr ? `كامل البيانات (${outcome.train.actual.length} صفًا — داخل العينة)` : `full data (in-sample)`);

  return (
    <div className="space-y-5" id="logistic-results-panel">
      {/* الحالة العامة وما اختير تلقائيًا */}
      <div className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--cds-border-subtle)] pb-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-500/10 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[var(--cds-text-01)]">
                {isAr ? 'الانحدار اللوجستي — أوزان مقدَّرة تلقائيًا' : 'Logistic Regression — automatically fitted'}
              </h3>
              <p className="text-xs text-[var(--cds-text-03)]">
                {isAr
                  ? `الفئة الموجبة «${outcome.positiveLabel}» · ${outcome.counts.rows} صفًا · ${outcome.split.enabled ? `تدريب ${outcome.split.trainCount} / اختبار ${outcome.split.testCount}` : 'بدون تقسيم'}`
                  : `Positive class “${outcome.positiveLabel}” · ${outcome.counts.rows} rows`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            <span className="px-2 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
              {isAr ? 'تدريب تلقائي' : 'Auto-fitted'}
            </span>
            <span className="px-2 py-1 rounded-full bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/30">
              {isAr
                ? `متعدد المتغيرات · ${outcome.encoder.columns.length} متغيّر`
                : `Multivariate · ${outcome.encoder.columns.length} variables`}
            </span>
            {outcome.tuning && (
              <span className="px-2 py-1 rounded-full bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                {isAr ? `ضبط تلقائي ${outcome.tuning.folds}-Fold` : `${outcome.tuning.folds}-fold tuning`}
              </span>
            )}
            <span className="px-2 py-1 rounded-full bg-[var(--cds-layer-02)] text-[var(--cds-text-02)] border border-[var(--cds-border-subtle)]">
              {isAr
                ? `λ=${outcome.lambda} · ${outcome.balanced ? 'موازنة فئات' : 'بلا موازنة'}`
                : `λ=${outcome.lambda} · ${outcome.balanced ? 'balanced' : 'unbalanced'}`}
            </span>
            <button
              type="button"
              onClick={onRetune}
              className="px-2 py-1 rounded-full bg-[var(--cds-layer-02)] hover:bg-[var(--cds-hover-ui)] text-[var(--cds-text-02)] border border-[var(--cds-border-subtle)] inline-flex items-center gap-1 cursor-pointer"
              title={isAr ? 'إعادة البحث عن أفضل إعداد' : 'Re-run tuning'}
            >
              <RotateCcw className="w-3 h-3" />
              {isAr ? 'إعادة الضبط' : 'Retune'}
            </button>
            <button
              type="button"
              onClick={exportScoredCsv}
              className="px-2 py-1 rounded-full bg-[var(--cds-layer-02)] hover:bg-[var(--cds-hover-ui)] text-[var(--cds-text-02)] border border-[var(--cds-border-subtle)] inline-flex items-center gap-1 cursor-pointer"
              title={isAr ? 'تنزيل درجات الصفوف المقيَّمة' : 'Download scored rows'}
            >
              <Download className="w-3 h-3" />
              {isAr ? 'درجات CSV' : 'Scores CSV'}
            </button>
          </div>
        </div>

        {/* كيف حُسبت الأوزان */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
          <div className="p-3 rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)]">
            <div className="font-bold text-[var(--cds-text-01)] mb-1">{isAr ? '1) ترميز وتطبيع' : '1) Encode & scale'}</div>
            <p className="text-[var(--cds-text-02)] leading-relaxed">
              {isAr
                ? `${outcome.encoder.features.length} ميزة بعد الترميز، والأرقام طُبّعت (z-score) ليتقارب الحل بسرعة.`
                : `${outcome.encoder.features.length} encoded features, z-scored for stable convergence.`}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)]">
            <div className="font-bold text-[var(--cds-text-01)] mb-1">{isAr ? '2) تقدير الأوزان' : '2) Fit weights'}</div>
            <p className="text-[var(--cds-text-02)] leading-relaxed">
              {isAr
                ? `Newton/IRLS بـ${outcome.fit.iterations} تكرارًا من 100 (${outcome.fit.converged ? 'تقارب تام' : 'تقارب جزئي'}) — بلا إدخال يدوي.`
                : `Newton/IRLS in ${outcome.fit.iterations} of 100 iterations — no manual weights.`}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)]">
            <div className="font-bold text-[var(--cds-text-01)] mb-1">{isAr ? '3) اختيار الإعداد' : '3) Select config'}</div>
            <p className="text-[var(--cds-text-02)] leading-relaxed">
              {outcome.tuning
                ? (isAr ? outcome.tuning.reasonAr : outcome.tuning.reasonEn)
                : (isAr ? 'إعداد يدوي: لم يُشغَّل البحث التلقائي.' : 'Manual settings; tuning was skipped.')}
            </p>
          </div>
        </div>

        {outcome.warnings.length > 0 && (
          <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1">
            {outcome.warnings.map((warning, index) => (
              <div key={index} className="flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>{warning}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* المقاييس */}
      <div className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cds-border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-blue-500" />
            <h3 className="text-sm font-bold text-[var(--cds-text-01)]">
              {isAr ? 'جودة التصنيف عند العتبة الحالية' : 'Classification quality at the current threshold'}
            </h3>
          </div>
          <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
            {isAr ? 'مقيسة على ' : 'Evaluated on '}{evaluatedOn}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <MetricCard label={isAr ? 'الدقة (Accuracy)' : 'Accuracy'} value={pct(metrics.accuracy)} tone={metricTone(metrics.accuracy)} />
          <MetricCard label={isAr ? 'الإحكام (Precision)' : 'Precision'} value={pct(metrics.precision)} tone={metricTone(metrics.precision)} />
          <MetricCard label={isAr ? 'الاستدعاء (Recall)' : 'Recall'} value={pct(metrics.recall)} tone={metricTone(metrics.recall)} />
          <MetricCard label="F1" value={pct(metrics.f1)} tone={metricTone(metrics.f1)} />
          <MetricCard label="ROC-AUC" value={fixed(metrics.auc)} tone={metricTone(metrics.auc)} />
          <MetricCard label="Log-Loss" value={fixed(metrics.logLoss)} hint={isAr ? 'أقل = احتمالات أفضل' : 'lower is better'} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--cds-text-01)]">
              <Target className="w-3.5 h-3.5 text-indigo-500" />
              {isAr ? 'مصفوفة الالتباس' : 'Confusion matrix'}
            </div>
            <ConfusionGrid
              evaluation={outcome.test ?? outcome.train}
              labels={outcome.labels}
              threshold={threshold}
              language={language}
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--cds-text-01)]">
              <Activity className="w-3.5 h-3.5 text-blue-500" />
              {isAr ? 'منحنى ROC' : 'ROC curve'}
            </div>
            <RocChart points={(outcome.test ?? outcome.train).roc} auc={metrics.auc} language={language} />
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--cds-text-01)]">
              <Sliders className="w-3.5 h-3.5 text-amber-500" />
              {isAr ? 'توزيع الاحتمالات' : 'Probability distribution'}
            </div>
            <ProbabilityDistribution
              evaluation={outcome.test ?? outcome.train}
              threshold={threshold}
              labels={outcome.labels}
              language={language}
            />
          </div>
        </div>

        {/* العتبة */}
        <div className="p-3 rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-[var(--cds-text-01)]">
              {isAr ? 'عتبة القرار' : 'Decision threshold'}
              <span className="ms-2 font-mono text-[11px] text-[var(--cds-text-02)]">{threshold.toFixed(2)}</span>
            </div>
            <div className="flex items-center gap-2 text-[10px] text-[var(--cds-text-03)]">
              {autoThreshold ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {isAr ? `اختيرت تلقائيًا (أفضل F1 = ${pct(autoPick.f1)})` : `Auto-selected (best F1 ${pct(autoPick.f1)})`}
                </span>
              ) : (
                <span>{isAr ? 'يدوية' : 'Manual'}</span>
              )}
            </div>
          </div>
          <input
            type="range"
            min={0.05}
            max={0.95}
            step={0.01}
            value={threshold}
            onChange={(event) => onThresholdChange(Number(event.target.value))}
            className="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-lg appearance-none cursor-pointer accent-amber-500"
            aria-label={isAr ? 'عتبة القرار' : 'Decision threshold'}
          />
          <div className="grid grid-cols-3 gap-2 text-[10px] text-center text-[var(--cds-text-02)]">
            <div>
              <span className="block text-[var(--cds-text-03)]">{isAr ? 'الموجب المتوقع' : 'Predicted positive'}</span>
              <span className="font-mono font-bold text-[var(--cds-text-01)]">
                {(metrics.positives * metrics.recall + metrics.negatives * (1 - metrics.specificity)).toFixed(0)}
              </span>
            </div>
            <div>
              <span className="block text-[var(--cds-text-03)]">{isAr ? 'حالات فائتة' : 'Missed positives'}</span>
              <span className="font-mono font-bold text-amber-600">{(metrics.positives * (1 - metrics.recall)).toFixed(0)}</span>
            </div>
            <div>
              <span className="block text-[var(--cds-text-03)]">{isAr ? 'إنذارات كاذبة' : 'False alarms'}</span>
              <span className="font-mono font-bold text-rose-600">{(metrics.negatives * (1 - metrics.specificity)).toFixed(0)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* التوقع المستقبلي */}
      <div className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] p-5 shadow-sm space-y-3" id="logistic-forecast-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cds-border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-[var(--cds-text-01)]">
              {isAr ? 'التوقع المستقبلي — احتمال الفئة الموجبة' : 'Future projection — positive-class probability'}
            </h3>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--cds-text-03)]">
            <span>{isAr ? 'الأفق:' : 'Horizon:'}</span>
            {[3, 6, 12, 24].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setForecastHorizon(value)}
                className={`px-2 py-0.5 rounded-full border font-mono transition-colors cursor-pointer ${
                  forecastHorizon === value
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-[var(--cds-layer-02)] text-[var(--cds-text-02)] border-[var(--cds-border-subtle)] hover:text-[var(--cds-text-01)]'
                }`}
              >
                {value}
              </button>
            ))}
          </div>
        </div>

        {!forecast.available ? (
          <p className="text-[11px] text-[var(--cds-text-03)] border border-dashed border-[var(--cds-border-subtle)] rounded-lg px-3 py-3">
            {isAr ? forecast.reasonAr : forecast.reasonEn}
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            <div className="lg:col-span-2">
              <ForecastChart forecast={forecast} positiveLabel={outcome.positiveLabel} language={language} />
            </div>
            <div className="space-y-2.5">
              <div className={`rounded-lg border p-3 ${
                forecast.direction === 'up'
                  ? 'bg-amber-500/10 border-amber-500/30'
                  : forecast.direction === 'down'
                    ? 'bg-emerald-500/10 border-emerald-500/30'
                    : 'bg-[var(--cds-layer-02)] border-[var(--cds-border-subtle)]'
              }`}>
                <div className="flex items-center gap-1.5 text-[10px] text-[var(--cds-text-03)]">
                  <TrendingUp className={`w-3.5 h-3.5 ${forecast.direction === 'down' ? 'rotate-180' : forecast.direction === 'flat' ? 'rotate-90' : ''}`} />
                  {isAr ? `الاحتمال بعد ${periodsAr(forecast.horizon)}` : `Probability after ${forecast.horizon} periods`}
                </div>
                <div dir="ltr" className="text-2xl font-mono font-bold text-[var(--cds-text-01)] mt-0.5">
                  {pct(forecast.atHorizon)}
                </div>
                <div dir="ltr" className="text-[10px] font-mono text-[var(--cds-text-02)]">
                  {forecast.atHorizon >= forecast.lastProbability ? '+' : ''}
                  {((forecast.atHorizon - forecast.lastProbability) * 100).toFixed(1)} {isAr ? 'نقطة' : 'pts'}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[10px]">
                <div className="rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-2">
                  <span className="block text-[var(--cds-text-03)]">{isAr ? 'أعلى قيمة' : 'Peak'}</span>
                  <span dir="ltr" className="font-mono font-bold text-[var(--cds-text-01)]">
                    {forecast.peak ? pct(forecast.peak.probability) : '—'}
                  </span>
                  <span className="block text-[9px] text-[var(--cds-text-03)] truncate">
                    {forecast.peak ? forecast.peak.label : ''}
                  </span>
                </div>
                <div className="rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-2">
                  <span className="block text-[var(--cds-text-03)]">{isAr ? 'فوق العتبة' : 'Above threshold'}</span>
                  <span dir="ltr" className="font-mono font-bold text-[var(--cds-text-01)]">
                    {forecast.periodsAbove}/{forecast.horizon}
                  </span>
                  <span className="block text-[9px] text-[var(--cds-text-03)]">{isAr ? 'فترة قادمة' : 'periods'}</span>
                </div>
              </div>
              <p className="text-[10px] leading-relaxed text-[var(--cds-text-02)]">
                {isAr ? forecast.summaryAr : forecast.summaryEn}
              </p>
            </div>
          </div>
        )}

        {forecast.available && (
          <ul className="space-y-1 pt-2 border-t border-[var(--cds-border-subtle)]/70">
            {(isAr ? forecast.caveatsAr : forecast.caveatsEn).map((caveat, index) => (
              <li key={index} className="flex items-start gap-1.5 text-[10px] text-[var(--cds-text-03)] leading-relaxed">
                <span className="mt-1 w-1 h-1 rounded-full bg-[var(--cds-text-03)] shrink-0" />
                <span>{caveat}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* نتائج التنبؤ على بيانات التقييم */}
      <div className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] p-5 shadow-sm space-y-3" id="logistic-predictions-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cds-border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold text-[var(--cds-text-01)]">
              {isAr ? 'نتيجة التنبؤ على الصفوف المقيَّمة' : 'Prediction results on evaluated rows'}
            </h3>
          </div>
          <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
            {isAr ? 'مقيسة على ' : 'Evaluated on '}{evaluatedOn}
          </span>
        </div>

        {(() => {
          const data = outcome.test ?? outcome.train;
          const predictedPositive = data.probabilities.filter((value) => value >= threshold).length;
          const predictedNegative = data.probabilities.length - predictedPositive;
          const actualPositive = data.actual.filter((value) => value === 1).length;
          const rows = data.actual.slice(0, 8).map((actual, index) => ({
            row: index + 1,
            actual: actual === 1 ? outcome.positiveLabel : outcome.negativeLabel,
            probability: data.probabilities[index],
            predicted: data.probabilities[index] >= threshold ? outcome.positiveLabel : outcome.negativeLabel,
          }));
          return (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                <span className="px-2 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  {isAr ? `متوقع «${outcome.positiveLabel}»: ${predictedPositive}` : `Predicted positive: ${predictedPositive}`}
                </span>
                <span className="px-2 py-1 rounded-full bg-[var(--cds-layer-02)] text-[var(--cds-text-02)] border border-[var(--cds-border-subtle)]">
                  {isAr ? `متوقع «${outcome.negativeLabel}»: ${predictedNegative}` : `Predicted negative: ${predictedNegative}`}
                </span>
                <span className="px-2 py-1 rounded-full bg-[var(--cds-layer-02)] text-[var(--cds-text-02)] border border-[var(--cds-border-subtle)]">
                  {isAr ? `فعلي «${outcome.positiveLabel}»: ${actualPositive}` : `Actual positive: ${actualPositive}`}
                </span>
                <span className="px-2 py-1 rounded-full bg-[var(--cds-layer-02)] text-[var(--cds-text-02)] border border-[var(--cds-border-subtle)]">
                  {isAr ? `العتبة: ${threshold.toFixed(2)}` : `Threshold: ${threshold.toFixed(2)}`}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="text-[10px] text-[var(--cds-text-03)]">
                      <th className="text-start font-normal py-1">#</th>
                      <th className="text-start font-normal py-1">{isAr ? 'الفعلي' : 'Actual'}</th>
                      <th className="text-end font-normal py-1">{isAr ? 'الاحتمال' : 'Probability'}</th>
                      <th className="text-end font-normal py-1">{isAr ? 'التنبؤ' : 'Prediction'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.row} className="border-t border-[var(--cds-border-subtle)]">
                        <td className="py-1 font-mono text-[var(--cds-text-03)]">{row.row}</td>
                        <td className="py-1 text-[var(--cds-text-02)]">{row.actual}</td>
                        <td dir="ltr" className="py-1 text-end font-mono text-[var(--cds-text-01)]">
                          {(row.probability * 100).toFixed(1)}%
                        </td>
                        <td className={`py-1 text-end font-bold ${
                          row.predicted === outcome.positiveLabel
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[var(--cds-text-02)]'
                        }`}>
                          {row.predicted}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          );
        })()}
      </div>

      {/* المعاملات ونسب الأرجحية */}
      <div className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cds-border-subtle)] pb-3">
          <h3 className="text-sm font-bold text-[var(--cds-text-01)]">
            {isAr ? 'المعاملات ونسب الأرجحية' : 'Coefficients & odds ratios'}
          </h3>
          <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
            {isAr ? 'الأوزان على مقياس موحّد — لا إدخال يدوي' : 'Standardized weights — no manual input'}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-[10px] text-[var(--cds-text-03)]">
                <th className="text-start font-normal py-1">{isAr ? 'الميزة' : 'Feature'}</th>
                <th className="text-end font-normal py-1">{isAr ? 'الوزن w' : 'Weight'}</th>
                <th className="text-end font-normal py-1">{isAr ? 'نسبة الأرجحية e^w' : 'Odds ratio'}</th>
                <th className="text-start font-normal py-1 ps-3 w-[38%]">{isAr ? 'الأثر' : 'Effect'}</th>
              </tr>
            </thead>
            <tbody>
              {coefficients.map((entry) => (
                <tr key={entry.name} className="border-t border-[var(--cds-border-subtle)]">
                  <td className="py-1.5 pe-2 text-[var(--cds-text-01)]">{entry.name}</td>
                  <td dir="ltr" className={`py-1.5 text-end font-mono ${entry.coefficient >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {entry.coefficient >= 0 ? '+' : ''}{fixed(entry.coefficient)}
                  </td>
                  <td dir="ltr" className="py-1.5 text-end font-mono text-[var(--cds-text-02)]">{oddsText(entry.odds)}</td>
                  <td className="py-1.5 ps-3">
                    <div className="h-1.5 rounded-full bg-[var(--cds-layer-02)] overflow-hidden">
                      <div
                        className={`h-full ${entry.coefficient >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
                        style={{ width: `${Math.min(100, (Math.abs(entry.coefficient) / maxAbs) * 100)}%` }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-[var(--cds-text-03)] leading-relaxed">
          {isAr
            ? 'نسبة الأرجحية > 1 تعني أن زيادة الميزة بانحراف معياري واحد ترفع أرجحية الفئة الموجبة؛ < 1 تعني خفضها. هذه قراءة وصفية مشروطة بالميزات المختارة، لا علاقة سببية.'
            : 'An odds ratio above 1 raises the odds of the positive class per one standard deviation; below 1 lowers them.'}
        </p>
      </div>

      {/* كود النموذج للتصدير */}
      <div className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] p-5 shadow-sm space-y-3" id="logistic-code-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cds-border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-blue-500" />
            <h3 className="text-sm font-bold text-[var(--cds-text-01)]">
              {isAr ? 'كود النموذج (تصدير)' : 'Model code (export)'}
            </h3>
            <span className="text-[10px] text-[var(--cds-text-03)]">
              {isAr ? 'يشمل معاملات التطبيع والعتبة وخريطة الفئات' : 'includes scaling parameters, threshold and category map'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[var(--cds-layer-02)] p-0.5 rounded-lg text-xs border border-[var(--cds-border-subtle)]">
              {([
                { key: 'python', label: 'Python' },
                { key: 'javascript', label: 'JavaScript' },
                { key: 'sklearn', label: 'scikit-learn' },
              ] as { key: LogisticCodeLanguage; label: string }[]).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setCodeLanguage(tab.key)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                    codeLanguage === tab.key
                      ? 'bg-[var(--cds-layer-01)] text-[var(--cds-text-01)] shadow-xs'
                      : 'text-[var(--cds-text-02)] hover:text-[var(--cds-text-01)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={copyModelCode}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] bg-[var(--cds-layer-02)] hover:bg-[var(--cds-hover-ui)] text-[var(--cds-text-02)] border border-[var(--cds-border-subtle)] cursor-pointer"
              title={isAr ? 'نسخ الكود' : 'Copy code'}
            >
              {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCode ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ' : 'Copy')}
            </button>
          </div>
        </div>
        <pre
          dir="ltr"
          className="p-4 bg-[var(--cds-layer-02)] text-[var(--cds-text-01)] rounded-lg font-mono text-[11px] leading-relaxed overflow-auto max-h-[420px] text-left select-all border border-[var(--cds-border-subtle)]"
        >
          {modelCode}
        </pre>
        <p className="text-[10px] text-[var(--cds-text-03)] leading-relaxed">
          {isAr
            ? `كود جاهز للتشغيل: ${outcome.encoder.features.length} ميزة بعد الترميز، ${Object.keys(outcome.encoder.numeric).length} عمود رقمي (مع الوسيط للقيم الناقصة)، ${Object.keys(outcome.encoder.levels).length} عمود فئوي (one-hot مع مستوى مرجعي)، والعتبة ${threshold.toFixed(4)}.`
            : `Runnable code: ${outcome.encoder.features.length} encoded features, ${Object.keys(outcome.encoder.numeric).length} numeric columns (median imputation), ${Object.keys(outcome.encoder.levels).length} categorical columns (one-hot with a reference level), threshold ${threshold.toFixed(4)}.`}
        </p>
      </div>

      {/* تجربة صف واحد */}
      <div className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cds-border-subtle)] pb-3">
          <h3 className="text-sm font-bold text-[var(--cds-text-01)]">
            {isAr ? 'احتمال صف جديد' : 'Score a new row'}
          </h3>
          <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
            {isAr ? 'يُطبَّق نفس الترميز والتطبيع والأوزان' : 'Same encoding, scaling and weights'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {outcome.encoder.columns.map((column) => {
            const numeric = outcome.encoder.numeric[column];
            return (
              <label key={column} className="space-y-1 block">
                <span className="text-[10px] font-semibold text-[var(--cds-text-03)] block">{column}</span>
                {numeric ? (
                  <input
                    type="number"
                    value={predictionInputs[column] ?? ''}
                    onChange={(event) => setPredictionInputs((previous) => ({ ...previous, [column]: event.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-xs font-mono text-[var(--cds-text-01)] outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                ) : (
                  <select
                    value={predictionInputs[column] ?? ''}
                    onChange={(event) => setPredictionInputs((previous) => ({ ...previous, [column]: event.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-xs text-[var(--cds-text-01)] outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    {[outcome.encoder.reference[column], ...(outcome.encoder.levels[column] || [])].filter(Boolean).map((level) => (
                      <option key={level} value={level}>{level}</option>
                    ))}
                  </select>
                )}
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] px-4 py-3">
          <div className="text-xs text-[var(--cds-text-02)]">
            {isAr ? 'احتمال الفئة الموجبة' : 'Probability of positive class'}{' '}
            <span className="font-bold text-[var(--cds-text-01)]">«{outcome.positiveLabel}»</span>
          </div>
          <div className="flex items-center gap-3">
            <span dir="ltr" className="text-xl font-mono font-bold text-[var(--cds-text-01)]">
              {Number.isFinite(predictionProbability) ? pct(predictionProbability) : '—'}
            </span>
            <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              predictionProbability >= threshold
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-[var(--cds-layer-01)] text-[var(--cds-text-02)] border-[var(--cds-border-subtle)]'
            }`}>
              {predictionProbability >= threshold ? outcome.positiveLabel : outcome.negativeLabel}
            </span>
          </div>
        </div>
      </div>

      {/* جدول الإعدادات المجرّبة */}
      {outcome.tuning && outcome.tuning.candidates.length > 0 && (
        <details className="bg-[var(--cds-layer-01)] rounded-xl border border-[var(--cds-border-subtle)] shadow-sm">
          <summary className="px-5 py-3 text-xs font-bold text-[var(--cds-text-01)] cursor-pointer">
            {isAr
              ? `الإعدادات التي جُرّبت تلقائيًا (${outcome.tuning.candidates.length}) — والأفضل مُعلَّم`
              : `Automatically tried configurations (${outcome.tuning.candidates.length})`}
          </summary>
          <div className="px-5 pb-4 overflow-x-auto">
            <table className="w-full min-w-[540px] text-[11px]">
              <thead>
                <tr className="text-[10px] text-[var(--cds-text-03)] whitespace-nowrap">
                  <th className="text-start font-normal py-1.5 px-2">λ</th>
                  <th className="text-start font-normal py-1.5 px-2">{isAr ? 'موازنة الفئات' : 'Class weight'}</th>
                  <th className="text-end font-normal py-1.5 px-2">Log-Loss</th>
                  <th className="text-end font-normal py-1.5 px-2">AUC</th>
                  <th className="text-end font-normal py-1.5 px-2">{isAr ? 'العتبة' : 'Threshold'}</th>
                  <th className="text-end font-normal py-1.5 px-2">F1</th>
                  <th className="text-end font-normal py-1.5 px-2">{isAr ? 'الدقة' : 'Accuracy'}</th>
                </tr>
              </thead>
              <tbody>
                {outcome.tuning.candidates.map((candidate) => {
                  const isBest = candidate.lambda === outcome.tuning?.best.lambda &&
                    candidate.balanced === outcome.tuning?.best.balanced;
                  return (
                    <tr key={`${candidate.lambda}-${candidate.balanced}`} className={`border-t border-[var(--cds-border-subtle)] ${isBest ? 'bg-emerald-500/5' : ''}`}>
                      <td className="py-1.5 px-2 font-mono">{candidate.lambda}</td>
                      <td className="py-1.5 px-2 whitespace-nowrap">{candidate.balanced ? (isAr ? 'متوازن' : 'Balanced') : (isAr ? 'بدون' : 'None')}</td>
                      <td dir="ltr" className="py-1.5 px-2 text-end font-mono">{fixed(candidate.logLoss, 4)}</td>
                      <td dir="ltr" className="py-1.5 px-2 text-end font-mono">{fixed(candidate.auc)}</td>
                      <td dir="ltr" className="py-1.5 px-2 text-end font-mono">{candidate.threshold.toFixed(2)}</td>
                      <td dir="ltr" className="py-1.5 px-2 text-end font-mono">{pct(candidate.f1)}</td>
                      <td dir="ltr" className="py-1.5 px-2 text-end font-mono">{pct(candidate.accuracy)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
};

export default LogisticResults;
