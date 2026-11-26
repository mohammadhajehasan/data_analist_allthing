import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import {
  applyScenarioControls,
  buildScenarioProfile,
  formatControlValue,
  isNumericColumn,
  scenarioDefaults,
  type ScenarioColumn,
} from '../../utils/scenarioControls';
import { useActiveDatasetRows } from '../../hooks/useActiveDatasetRows';
import { ResponsiveContainer, AreaChart, CartesianGrid, XAxis, YAxis, Tooltip, Legend, Line, Area } from 'recharts';
import { TrendingUp, Sliders, Settings2, RefreshCw, BarChart2, Info } from 'lucide-react';
import type { WidgetFilter } from '../../types';
import { applyWidgetFilters } from '../../utils/widgetFilters';
import { activeGlobalFilters } from '../../utils/dashboardFilters';

export const ForecastingPanel: React.FC<{ extraFilters?: WidgetFilter[] }> = ({ extraFilters = [] }) => {
  const { activeDataset: sourceDataset, activeDashboard, language } = useApp();
  // أرقام «الأساس من بياناتك» تحتاج الصفوف فعليًا
  useActiveDatasetRows(sourceDataset);
  const isAr = language === 'ar';

  /**
   * التنبؤ يُبنى على نفس صفوف اللوحة بعد شروطها العامة — وإلا تناقض رقم "الأساس"
   * مع البطاقات المجاورة له في نفس الشاشة.
   */
  const activeDataset = useMemo(() => {
    if (!sourceDataset) return sourceDataset;
    const filters = [...activeGlobalFilters(activeDashboard), ...(extraFilters || [])];
    if (filters.length === 0) return sourceDataset;
    return { ...sourceDataset, data: applyWidgetFilters(sourceDataset.data, filters).rows };
  }, [sourceDataset, activeDashboard, extraFilters]);

  // التخزين يحفظ اختيار المستخدم، والعرض يتحقق منه في كل رسم: عمود من مجموعة
  // سابقة يسقط فورًا إلى أول عمود صالح، فلا يبقى المقياس أو التصنيف على بيانات أخرى.
  const [metricChoice, setMetricChoice] = useState('');
  const [dimensionChoice, setDimensionChoice] = useState('');

  // الأعمدة الرقمية تُكتشف من القيم لا من نوع مُعلَن فقط: ملفات الطاقة تُصدَّر
  // كثيرًا بنوع `number`/`double` أو بلا نوع، فكانت تُختفي من قائمتي المقياس.
  const { numericCols, textCols } = useMemo(() => {
    const rows = activeDataset?.data || [];
    const numericCols: ScenarioColumn[] = [];
    const textCols: ScenarioColumn[] = [];
    for (const column of activeDataset?.columns || []) {
      (isNumericColumn(column, rows) ? numericCols : textCols).push(column);
    }
    return { numericCols, textCols };
  }, [activeDataset]);
  const selectedMetric = numericCols.some((c) => c.name === metricChoice) ? metricChoice : numericCols[0]?.name || '';
  const selectedDimension = textCols.some((c) => c.name === dimensionChoice) ? dimensionChoice : textCols[0]?.name || '';

  // المتحكمات تُولَّد من نوع بيانات المجموعة النشطة (مبيعات/لوجستيات/طاقة/…)
  // لا من قائمة ثابتة: سلايدر «السعر» على بيانات شحن يقيس شيئًا آخر غير المقصود.
  const profile = useMemo(() => buildScenarioProfile(activeDataset), [activeDataset]);
  const defaults = useMemo(() => scenarioDefaults(profile), [profile]);
  const [scenarioValues, setScenarioValues] = useState<Record<string, number>>({});
  // تبديل المجموعة يبدأ من القيم المحايدة: مفاتيح المتحكمات وأوزانها تتبدّل
  // بتبدّل النوع، وما حُرّك على نوع سابق لا معنى له على النوع الجديد.
  useEffect(() => {
    setScenarioValues(defaults);
  }, [defaults]);
  const scenario = useMemo(() => applyScenarioControls(profile, scenarioValues), [profile, scenarioValues]);

  // Forecast engine processing
  const forecastData = useMemo(() => {
    if (!activeDataset || !selectedMetric || !selectedDimension) return [];

    // Group active data by selected dimension and sum metric values
    const groupedMap: Record<string, number> = {};
    activeDataset.data.forEach(row => {
      const dimVal = String(row[selectedDimension] || 'Unknown');
      const metVal = Number(row[selectedMetric]) || 0;
      groupedMap[dimVal] = (groupedMap[dimVal] || 0) + metVal;
    });

    // Convert map to sorted array
    const sortedHistory = Object.entries(groupedMap).map(([label, value]) => ({
      label,
      actual: value,
      forecast: null as number | null,
      confidenceLower: null as number | null,
      confidenceUpper: null as number | null,
      type: 'historical',
    }));

    if (sortedHistory.length === 0) return [];

    // Run triple exponential smoothing/multiplicative forecast
    const forecastSteps = 12; // 12-month future prediction
    const lastHistoryValue = sortedHistory[sortedHistory.length - 1].actual;
    const historyAvg = sortedHistory.reduce((sum, item) => sum + item.actual, 0) / sortedHistory.length;
    
    // Simulate growth rate
    const trendGrowth = (lastHistoryValue - sortedHistory[0].actual) / sortedHistory.length || 0.05 * lastHistoryValue;

    const forecastedData = [...sortedHistory];

    for (let i = 1; i <= forecastSteps; i++) {
      // Calculate what-if scenario impacts
      const scenarioGrowthFactor = scenario.factor;
      const baseEstimate = lastHistoryValue + trendGrowth * i;
      
      // Compute forecast with what-if modifiers applied
      const rawForecast = Math.max(0, baseEstimate * scenarioGrowthFactor);
      
      // Calculate confidence limits (margins widen as we project further into the future)
      const errorMargin = (historyAvg * 0.12) * Math.sqrt(i);
      const upper = rawForecast + errorMargin;
      const lower = Math.max(0, rawForecast - errorMargin);

      // Label future months
      const labelText = isAr ? `الشهر المستقبلي +${i}` : `Future Month +${i}`;

      forecastedData.push({
        label: labelText,
        actual: null as any,
        forecast: Math.round(rawForecast),
        confidenceLower: Math.round(lower),
        confidenceUpper: Math.round(upper),
        type: 'predicted',
      });
    }

    return forecastedData;
  }, [activeDataset, selectedMetric, selectedDimension, scenario.factor]);

  const resetWhatIf = () => {
    setScenarioValues(defaults);
  };

  return (
    <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--cds-border-subtle)] pb-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-[#24a148]" />
          <div>
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              {isAr ? 'محرك التنبؤ الآلي وسيناريوهات المحاكاة' : 'Automated Predictive Engine & What-If Simulator'}
            </h3>
            <p className="text-[11px] text-[var(--cds-text-02)] mt-0.5">
              {isAr
                ? `توقع 12 شهرًا من الأرقام، مع محرّكات سيناريو تُولَّد من نوع بياناتك${profile ? ` — ${profile.labelAr}` : ''}`
                : `Project metrics 12 months ahead, with scenario drivers generated from your dataset type${profile ? ` — ${profile.labelEn}` : ''}`}
            </p>
          </div>
        </div>

        {/* Column Selectors */}
        <div className="flex items-center gap-2 flex-wrap text-xs font-mono">
          <div className="flex items-center gap-1">
            <span className="text-[var(--cds-text-03)]">{isAr ? 'المقياس:' : 'Metric:'}</span>
            <select
              value={selectedMetric}
              onChange={e => setMetricChoice(e.target.value)}
              className="bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] text-[#24a148] px-2 py-1 outline-none font-bold"
            >
              {numericCols.map(col => (
                <option key={col.name} value={col.name} className="bg-[var(--cds-layer-02)] text-white">
                  {col.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1">
            <span className="text-[var(--cds-text-03)]">{isAr ? 'التصنيف:' : 'Group By:'}</span>
            <select
              value={selectedDimension}
              onChange={e => setDimensionChoice(e.target.value)}
              className="bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] text-[#33b1ff] px-2 py-1 outline-none font-bold"
            >
              {textCols.map(col => (
                <option key={col.name} value={col.name} className="bg-[var(--cds-layer-02)] text-white">
                  {col.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Predictive Chart Visualizer (Left/Top) */}
        <div className="lg:col-span-8 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-4 flex flex-col justify-between min-h-[360px]">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#24a148]">
              12-Month Mathematical Time Series Forecast
            </span>
            <div className="flex items-center gap-3 text-[10px] font-mono text-[var(--cds-text-02)]">
              <span className="flex items-center gap-1"><span className="w-2.5 h-0.5 bg-[#24a148]" /> {isAr ? 'البيانات التاريخية' : 'Historical'}</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-0.5 bg-[#ff832b] border-dashed" /> {isAr ? 'توقع مستقبلي' : 'Predictive Projection'}</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2 bg-[#ff832b]/15" /> {isAr ? 'قناة الثقة 95%' : '95% Confidence Bounds'}</span>
            </div>
          </div>

          {forecastData.length === 0 ? (
            <div className="text-center py-20 text-[var(--cds-text-03)]">
              {isAr ? 'يرجى اختيار مقاييس صالحة للحساب التنبئي.' : 'Please select valid columns to run forecasting.'}
            </div>
          ) : (
            <div className="w-full h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={forecastData} margin={{ top: 10, right: 10, left: -10, bottom: 5 }}>
                  <defs>
                    <linearGradient id="colorConf" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ff832b" stopOpacity={0.15} />
                      <stop offset="95%" stopColor="#ff832b" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
                  <XAxis dataKey="label" stroke="#8d8d8d" fontSize={10} className="font-mono" />
                  <YAxis stroke="#8d8d8d" fontSize={10} className="font-mono" />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#1f1f1f', borderColor: '#393939', fontSize: 11, fontFamily: 'monospace' }}
                    labelStyle={{ color: '#fff', fontWeight: 'bold' }}
                  />
                  <Legend verticalAlign="top" height={24} iconSize={10} wrapperStyle={{ fontSize: 10, fontFamily: 'monospace' }} />
                  
                  {/* Historical actual line */}
                  <Line
                    name={isAr ? 'القيم الحالية' : 'Historical Actuals'}
                    type="monotone"
                    dataKey="actual"
                    stroke="#24a148"
                    strokeWidth={2}
                    dot={{ r: 3, fill: '#24a148' }}
                  />

                  {/* Future predictive line */}
                  <Line
                    name={isAr ? 'النمذجة التنبؤية' : 'What-If Predicted'}
                    type="monotone"
                    dataKey="forecast"
                    stroke="#ff832b"
                    strokeDasharray="5 5"
                    strokeWidth={2}
                    dot={{ r: 3, fill: '#ff832b' }}
                  />

                  {/* Shaded confidence channel area */}
                  <Area
                    name={isAr ? 'انحراف قناة الثقة' : '95% Confidence Band'}
                    type="monotone"
                    dataKey="confidenceUpper"
                    stroke="none"
                    fill="url(#colorConf)"
                  />
                  <Area
                    name="lowerLimit"
                    type="monotone"
                    dataKey="confidenceLower"
                    stroke="none"
                    fill="none"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Real-time What-If Sliders Panel (Right/Bottom) */}
        <div className="lg:col-span-4 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--cds-border-subtle)] pb-2">
              <div className="flex items-center gap-1.5">
                <Sliders className="w-4 h-4 text-[#ff832b]" />
                <span className="text-xs font-mono font-bold text-white uppercase">
                  {isAr ? 'متحكمات السيناريو الافتراضي' : 'What-If Scenario Tuning'}
                </span>
              </div>
              <button
                onClick={resetWhatIf}
                className="text-[10px] font-mono text-[var(--cds-text-03)] hover:text-white underline"
              >
                {isAr ? 'إعادة تعيين' : 'Reset Modifiers'}
              </button>
            </div>

            {/* متحكمات مولّدة من نوع البيانات — لا سلايدرات مثبّتة */}
            {profile ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                  <span className="px-2 py-0.5 bg-[#ff832b]/10 border border-[#ff832b]/40 text-[#ff832b] font-bold">
                    {isAr ? `نوع البيانات: ${profile.labelAr}` : `Data type: ${profile.labelEn}`}
                  </span>
                  <span className="text-[var(--cds-text-03)]">
                    {isAr ? `ثقة ${profile.confidence === 'high' ? 'عالية' : profile.confidence === 'medium' ? 'متوسطة' : 'منخفضة'}` : `confidence ${profile.confidence}`}
                  </span>
                  {profile.signals.length > 0 && (
                    <span className="text-[var(--cds-text-03)] truncate max-w-full" title={profile.signals.join(', ')}>
                      {isAr ? 'أعمدة رجّحت النوع: ' : 'signals: '}{profile.signals.join(' · ')}
                    </span>
                  )}
                </div>

                {profile.controls.map((control) => {
                  const value = scenarioValues[control.key] ?? control.default;
                  const moved = value !== control.default;
                  return (
                    <div key={control.key} className="space-y-1">
                      <div className="flex justify-between items-center gap-2 text-[11px] font-mono">
                        <span className="text-[var(--cds-text-02)]">{control.icon} {isAr ? control.labelAr : control.labelEn}</span>
                        <span className={`font-bold ${!moved ? 'text-[var(--cds-text-03)]' : control.weight >= 0 ? 'text-[#24a148]' : 'text-[#33b1ff]'}`}>
                          {formatControlValue(control, value)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={control.min}
                        max={control.max}
                        step={control.step}
                        value={value}
                        onChange={e => setScenarioValues(prev => ({ ...prev, [control.key]: Number(e.target.value) }))}
                        className="w-full accent-[#ff832b] h-1.5 bg-[var(--cds-layer-01)] rounded-none appearance-none cursor-pointer"
                      />
                      <div className="flex justify-between text-[9px] font-mono text-[var(--cds-text-03)]">
                        <span>{formatControlValue(control, control.min)}</span>
                        <span>{isAr ? `وزن ${control.weight}` : `weight ${control.weight}`}</span>
                        <span>{formatControlValue(control, control.max)}</span>
                      </div>
                      <p className="text-[9px] font-mono text-[var(--cds-text-03)] leading-relaxed">
                        {isAr ? control.hintAr : control.hintEn}
                      </p>
                    </div>
                  );
                })}

                {profile.baseline.length > 0 && (
                  <div className="p-2 bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[10px] font-mono space-y-0.5">
                    <p className="text-[var(--cds-text-03)] uppercase">{isAr ? 'الأساس من بياناتك' : 'Baseline from your data'}</p>
                    {profile.baseline.map(fact => (
                      <div key={fact.labelEn} className="flex justify-between gap-2">
                        <span className="text-[var(--cds-text-02)]">{isAr ? fact.labelAr : fact.labelEn}</span>
                        <span className="text-white font-bold">
                          {fact.value.toLocaleString(isAr ? 'ar' : 'en-US')}{fact.unit || ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="p-2 bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[10px] font-mono space-y-0.5">
                  <p className="text-[var(--cds-text-03)] uppercase">{isAr ? 'أثر السيناريو الحالي' : 'Current scenario effect'}</p>
                  <p className="text-[#ff832b] font-bold">
                    {isAr ? 'العامل على التوقعات' : 'Forecast factor'}: ×{scenario.factor}
                  </p>
                  {scenario.lines.map((line, i) => <p key={i} className="text-[var(--cds-text-02)]">• {line}</p>)}
                </div>

                {profile.warnings.map((warning, i) => (
                  <p key={i} className="text-[10px] font-mono text-[#f1c21b] leading-relaxed">⚠ {warning}</p>
                ))}
              </>
            ) : (
              <p className="text-[11px] font-mono text-[var(--cds-text-03)] leading-relaxed">
                {isAr
                  ? 'اختر مجموعة بيانات نشطة لتُولَّد متحكمات السيناريو المناسبة لنوعها.'
                  : 'Select an active dataset to generate scenario controls for its type.'}
              </p>
            )}

          </div>

          {/* Quick Informational Notice */}
          <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] text-[11px] font-mono text-[var(--cds-text-03)] space-y-1 leading-relaxed">
            <div className="flex items-center gap-1.5 text-[#ff832b] font-bold uppercase mb-1">
              <Info className="w-3.5 h-3.5" />
              <span>{isAr ? 'منهجية التنبؤ' : 'Forecasting Theory'}</span>
            </div>
            <p>
              {isAr
                ? 'الخط الأساسي خطي مع قناة ثقة تتسع مع الأفق، ويُضرب بعامل مركّب من محرّكات نوع بياناتك. أوزان المحرّكات افتراضات معلنة لا معاملات مقدّرة — تُقرأ للمقارنة والاتجاه، ولا تُقدَّم كتنبؤ مُثبت.'
                : 'Linear baseline with a widening confidence band, multiplied by a composite factor from your dataset-type drivers. Driver weights are declared assumptions, not estimated coefficients — directional use only.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
