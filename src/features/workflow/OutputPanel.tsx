import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Table as TableIcon,
  BarChart3,
  Bot,
  AlertTriangle,
  Code2,
  Download,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  X,
  Search,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ShieldCheck,
  CheckCircle2,
  Clock,
  ArrowUpRight,
  Sparkles,
  Database,
  Layers,
  TrendingUp,
  AlertCircle,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  LineChart as LineChartIcon,
  PieChart as PieChartIcon,
  AreaChart as AreaChartIcon,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from 'recharts';
import { CustomWorkflowNode, ExecutionRunResult, WorkflowNodeOutputData } from './types';
import {
  ExportColumn,
  buildWorkflowReportHtml,
  exportElementPng,
  exportJson,
  exportRowsCsv,
  exportWorkbook,
  openPrintableReport,
} from './workflowExport';

interface OutputPanelProps {
  nodes: CustomWorkflowNode[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  lastRunResult: ExecutionRunResult | null;
  isOpen: boolean;
  onClose: () => void;
  isAr?: boolean;
}

type OutputTab = 'table' | 'charts' | 'ai' | 'errors' | 'raw';
type ChartKind = 'bar' | 'line' | 'area' | 'pie';

// ألوان ثابتة (hex) لأن المتغيرات CSS لا تُحفظ عند تصدير الرسم كصورة.
const CHART_COLORS = ['#78a9ff', '#be95ff', '#08bdba', '#42be65', '#ff7eb6', '#f1c21b', '#fa4d56'];

const CHART_TYPE_LABEL: Record<ChartKind, { ar: string; en: string }> = {
  bar: { ar: 'أعمدة', en: 'Bar' },
  line: { ar: 'خط', en: 'Line' },
  area: { ar: 'مساحة', en: 'Area' },
  pie: { ar: 'دوائر', en: 'Pie' },
};

const isNumericValue = (value: any) =>
  value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

const isIdentifier = (name: string) =>
  /^id$/i.test(name) || /_id$/i.test(name) || /(^|_)(no|number|num|seq|code)$/i.test(name);

const looksLikeDate = (value: any) => {
  const text = String(value ?? '').trim();
  if (!text) return false;
  if (/^\d{4}-\d{2}(-\d{2})?([T ].*)?$/.test(text)) return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(text)) return true;
  return /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر)/i.test(text);
};

/** Discover what the node's rows actually contain: identifiers, dimensions and measures. */
function analyzeRows(rows: Record<string, any>[], columns: ExportColumn[]) {
  const cols: ExportColumn[] = columns.length
    ? columns
    : (rows[0] ? Object.keys(rows[0]).map((name) => ({ name, type: typeof rows[0][name] })) : []);
  const sample = rows.slice(0, 80);
  const measures: string[] = [];
  const dimensions: string[] = [];
  const identifiers: string[] = [];

  for (const col of cols) {
    const values = sample.map((row) => row?.[col.name]).filter((value) => value !== null && value !== undefined && value !== '');
    if (values.length === 0) continue;
    const numeric = values.every(isNumericValue);
    if (numeric && isIdentifier(col.name)) identifiers.push(col.name);
    else if (numeric) measures.push(col.name);
    else dimensions.push(col.name);
  }
  return { columns: cols, measures, dimensions, identifiers };
}

/** Sum measures per dimension value (safe for repeated categories and duplicate dates). */
function aggregateRows(
  rows: Record<string, any>[],
  dimension: string,
  measures: string[],
  limit = 60,
): Record<string, any>[] {
  const buckets = new Map<string, Record<string, any>>();
  const order: string[] = [];
  rows.forEach((row, index) => {
    const rawLabel = dimension === '__index__' ? String(index + 1) : String(row?.[dimension] ?? '—');
    const label = rawLabel.length > 26 ? `${rawLabel.slice(0, 24)}…` : rawLabel;
    let bucket = buckets.get(label);
    if (!bucket) {
      bucket = { name: label };
      for (const measure of measures) bucket[measure] = 0;
      buckets.set(label, bucket);
      order.push(label);
    }
    for (const measure of measures) {
      const value = Number(row?.[measure]);
      if (Number.isFinite(value)) bucket[measure] = Number(bucket[measure]) + value;
    }
  });
  let result = order.map((label) => buckets.get(label)!);

  // Dates read best in chronological order; categories keep the data's own order.
  if (dimension !== '__index__' && rows.some((row) => looksLikeDate(row?.[dimension]))) {
    result = [...result].sort((a, b) => {
      const left = new Date(String(a.name)).getTime();
      const right = new Date(String(b.name)).getTime();
      if (Number.isFinite(left) && Number.isFinite(right)) return left - right;
      return String(a.name).localeCompare(String(b.name));
    });
  }
  return result.slice(0, limit);
}

const formatNumber = (value: any) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value ?? '');
  if (Math.abs(number) >= 1000) return number.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return String(Math.round(number * 100) / 100);
};

interface ChartCardProps {
  title: string;
  subtitle?: string;
  data: Record<string, any>[];
  xKey: string;
  series: { key: string; label?: string }[];
  kind: ChartKind;
  isAr: boolean;
  height?: number;
  onExportPng?: () => void;
  exportLabel?: string;
  icon?: React.ReactNode;
}

const ChartCard: React.FC<ChartCardProps> = ({
  title,
  subtitle,
  data,
  xKey,
  series,
  kind,
  isAr,
  height = 240,
  onExportPng,
  exportLabel,
  icon,
}) => {
  const hasData = data.length > 0 && series.length > 0;
  const tooltipStyle = {
    backgroundColor: '#161616',
    borderColor: '#393939',
    color: '#fff',
    borderRadius: '8px',
  } as const;

  return (
    <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg flex flex-col">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <span className="text-xs font-bold text-white flex items-center gap-1.5">
            {icon}
            <span className="truncate">{title}</span>
          </span>
          {subtitle && <span className="block text-[10px] text-[var(--cds-text-03)] mt-0.5">{subtitle}</span>}
        </div>
        {onExportPng && hasData && (
          <button
            onClick={onExportPng}
            className="p-1 rounded text-[var(--cds-text-03)] hover:text-white hover:bg-[var(--cds-layer-03)] transition-colors cursor-pointer shrink-0"
            title={exportLabel || (isAr ? 'تنزيل الرسم كصورة PNG' : 'Download chart as PNG')}
          >
            <ImageIcon className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <div className="w-full" style={{ height }}>
        {hasData ? (
          kind === 'pie' ? (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip contentStyle={tooltipStyle} formatter={(value: any) => formatNumber(value)} />
                <Legend wrapperStyle={{ fontSize: '10px' }} />
                <Pie
                  data={data}
                  dataKey={series[0].key}
                  nameKey="name"
                  innerRadius="38%"
                  outerRadius="78%"
                  paddingAngle={1}
                >
                  {data.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              {kind === 'line' ? (
                <LineChart data={data} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
                  <XAxis dataKey={xKey} stroke="#8d8d8d" fontSize={10} interval="preserveStartEnd" />
                  <YAxis stroke="#8d8d8d" fontSize={10} tickFormatter={(value) => formatNumber(value)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: any) => formatNumber(value)} />
                  {series.length > 1 && <Legend wrapperStyle={{ fontSize: '10px' }} />}
                  {series.map((line, index) => (
                    <Line
                      key={line.key}
                      type="monotone"
                      dataKey={line.key}
                      name={line.label || line.key}
                      stroke={CHART_COLORS[index % CHART_COLORS.length]}
                      strokeWidth={2}
                      dot={data.length <= 24 ? { r: 3 } : false}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              ) : kind === 'area' ? (
                <AreaChart data={data} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
                  <XAxis dataKey={xKey} stroke="#8d8d8d" fontSize={10} interval="preserveStartEnd" />
                  <YAxis stroke="#8d8d8d" fontSize={10} tickFormatter={(value) => formatNumber(value)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: any) => formatNumber(value)} />
                  {series.length > 1 && <Legend wrapperStyle={{ fontSize: '10px' }} />}
                  {series.map((area, index) => (
                    <Area
                      key={area.key}
                      type="monotone"
                      dataKey={area.key}
                      name={area.label || area.key}
                      stroke={CHART_COLORS[index % CHART_COLORS.length]}
                      fill={CHART_COLORS[index % CHART_COLORS.length]}
                      fillOpacity={0.22}
                      isAnimationActive={false}
                    />
                  ))}
                </AreaChart>
              ) : (
                <BarChart data={data} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
                  <XAxis dataKey={xKey} stroke="#8d8d8d" fontSize={10} interval={0} angle={data.length > 8 ? -25 : 0} textAnchor={data.length > 8 ? 'end' : 'middle'} height={data.length > 8 ? 48 : 24} />
                  <YAxis stroke="#8d8d8d" fontSize={10} tickFormatter={(value) => formatNumber(value)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: any) => formatNumber(value)} />
                  {series.length > 1 && <Legend wrapperStyle={{ fontSize: '10px' }} />}
                  {series.map((bar, index) => (
                    <Bar
                      key={bar.key}
                      dataKey={bar.key}
                      name={bar.label || bar.key}
                      fill={CHART_COLORS[index % CHART_COLORS.length]}
                      radius={[4, 4, 0, 0]}
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              )}
            </ResponsiveContainer>
          )
        ) : (
          <div className="flex items-center justify-center h-full text-xs text-[var(--cds-text-03)] text-center px-4">
            {isAr ? 'لا توجد أعمدة رقمية كافية في مخرجات هذه الخطوة لبناء رسم.' : 'Not enough numeric columns in this step to draw a chart.'}
          </div>
        )}
      </div>
    </div>
  );
};

export const OutputPanel: React.FC<OutputPanelProps> = ({
  nodes,
  selectedNodeId,
  onSelectNode,
  lastRunResult,
  isOpen,
  onClose,
  isAr = true,
}) => {
  const [activeTab, setActiveTab] = useState<OutputTab>('table');
  const [isExpanded, setIsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [chartKind, setChartKind] = useState<ChartKind>('bar');
  const [xField, setXField] = useState<string>('__index__');
  const [seriesKeys, setSeriesKeys] = useState<string[]>([]);
  const mainChartRef = useRef<HTMLDivElement>(null);

  const activeNode = useMemo(() => {
    if (selectedNodeId) return nodes.find((node) => node.id === selectedNodeId) || null;
    // Default: the last node that actually produced an output, so the panel opens on the result.
    const withOutput = [...nodes].reverse().find((node) => node.data?.outputData);
    return withOutput || nodes.find((node) => node.data.status === 'success' || node.data.status === 'failed') || nodes[0] || null;
  }, [selectedNodeId, nodes]);

  const outputData: WorkflowNodeOutputData | undefined = activeNode?.data?.outputData;
  const status = activeNode?.data?.status || 'idle';
  const errorMessage = activeNode?.data?.errorMessage;
  const executionTimeMs = activeNode?.data?.executionTimeMs;
  const nodeLabel = activeNode ? (isAr ? activeNode.data.labelAr || activeNode.data.label : activeNode.data.label) : '';

  const tableRows = outputData?.rows || [];
  const tableColumns = useMemo<ExportColumn[]>(() => {
    if (outputData?.columns && outputData.columns.length > 0) return outputData.columns;
    if (tableRows.length > 0) {
      return Object.keys(tableRows[0]).map((key) => ({
        name: key,
        type: typeof tableRows[0][key] === 'number' ? 'number' : 'string',
      }));
    }
    return [];
  }, [outputData, tableRows]);

  const analysis = useMemo(() => analyzeRows(tableRows, tableColumns), [tableRows, tableColumns]);

  const filteredRows = useMemo(() => {
    if (!searchQuery.trim()) return tableRows;
    const query = searchQuery.toLowerCase();
    return tableRows.filter((row) => Object.values(row).some((value) => String(value ?? '').toLowerCase().includes(query)));
  }, [tableRows, searchQuery]);

  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * rowsPerPage;
    return filteredRows.slice(start, start + rowsPerPage);
  }, [filteredRows, currentPage, rowsPerPage]);

  const totalPages = Math.ceil(filteredRows.length / rowsPerPage) || 1;

  // Reset per-node view state so a new node never inherits the previous chart config.
  const dataSignature = `${activeNode?.id || 'none'}|${tableRows.length}|${analysis.columns.map((c) => c.name).join(',')}`;
  useEffect(() => {
    setCurrentPage(1);
    setSearchQuery('');
    const dateDimension = analysis.dimensions.find((name) => tableRows.some((row) => looksLikeDate(row?.[name])));
    const primaryDimension = dateDimension || analysis.dimensions[0] || '__index__';
    setXField(primaryDimension);
    setSeriesKeys(analysis.measures.slice(0, dateDimension ? 2 : 2));
    setChartKind(dateDimension ? 'line' : 'bar');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSignature]);

  const measures = analysis.measures;
  const dimensions = analysis.dimensions;

  const selectedSeries = seriesKeys.filter((key) => measures.includes(key));
  const effectiveSeries = selectedSeries.length > 0 ? selectedSeries : measures.slice(0, 1);

  const mainChartData = useMemo(
    () => (effectiveSeries.length > 0 ? aggregateRows(tableRows, xField, effectiveSeries) : []),
    [tableRows, xField, effectiveSeries],
  );

  const autoCharts = useMemo(() => {
    const remaining = measures.filter((measure) => !effectiveSeries.includes(measure)).slice(0, 3);
    return remaining.map((measure) => ({
      measure,
      data: aggregateRows(tableRows, xField, [measure]),
      kind: (xField !== '__index__' && tableRows.some((row) => looksLikeDate(row?.[xField])) ? 'line' : 'bar') as ChartKind,
    }));
  }, [measures, effectiveSeries, tableRows, xField]);

  const fallbackChart = outputData?.chartData || [];

  // مساهمة الفئات: نفس الأرقام بزاوية مختلفة — تُظهر مَن يحمل الإجمالي.
  const shareChartData = useMemo(() => {
    if (xField === '__index__' || mainChartData.length === 0 || mainChartData.length > 12 || effectiveSeries.length === 0) return [];
    return mainChartData.map((row) => ({ name: row.name, value: row[effectiveSeries[0]] }));
  }, [mainChartData, xField, effectiveSeries]);

  // توزيع القيم: كم سجلًا يقع في كل مدى — يكشف التجمّع والشذوذ الذي لا يُظهره المتوسط.
  const histogramData = useMemo(() => {
    const measure = measures[0];
    if (!measure) return [];
    const values = tableRows.map((row) => Number(row[measure])).filter((value) => Number.isFinite(value));
    if (values.length < 3) return [];
    const min = Math.min(...values);
    const max = Math.max(...values);
    if (!(max > min)) return [];
    const binCount = Math.min(8, Math.max(3, Math.ceil(Math.sqrt(values.length))));
    const step = (max - min) / binCount;
    const counts = new Array(binCount).fill(0);
    for (const value of values) {
      let index = Math.floor((value - min) / step);
      if (index >= binCount) index = binCount - 1;
      counts[index] += 1;
    }
    const round = (value: number) => Math.round(value * 100) / 100;
    return counts.map((count, index) => ({
      name: `${round(min + index * step)}–${round(min + (index + 1) * step)}`,
      value: count,
    }));
  }, [tableRows, measures]);

  const notify = (message: string) => {
    setExportNotice(message);
    setTimeout(() => setExportNotice(null), 2600);
  };

  const exportBaseName = `workflow_${(activeNode?.data?.nodeType || 'node').replace(/[^a-zA-Z0-9_]/g, '')}_${new Date().toISOString().slice(0, 10)}`;

  const nodePayload = () => ({
    nodeId: activeNode?.id,
    nodeType: activeNode?.data?.nodeType,
    label: activeNode?.data?.label,
    labelAr: activeNode?.data?.labelAr,
    status,
    executionTimeMs,
    lastOutput: activeNode?.data?.lastOutput,
    metrics: outputData?.metrics,
    stats: outputData?.stats,
    details: outputData?.details,
    columns: tableColumns,
    rowCount: tableRows.length,
    rows: tableRows,
    errorMessage,
    pipelineSummary: lastRunResult?.producedOutputs,
  });

  const nodeReportHtml = () =>
    buildWorkflowReportHtml({
      workflowName: nodeLabel || 'Workflow node',
      datasetName: lastRunResult?.producedOutputs?.cleanedDatasetName,
      runAt: lastRunResult?.finishedAt
        ? new Date(lastRunResult.finishedAt).toLocaleString(isAr ? 'ar' : 'en')
        : new Date().toLocaleString(isAr ? 'ar' : 'en'),
      status: status === 'failed' ? 'failed' : 'success',
      durationMs: executionTimeMs ?? lastRunResult?.totalDurationMs ?? 0,
      nodesExecuted: 1,
      isAr,
      aiSummary: outputData?.summaryText || lastRunResult?.producedOutputs?.aiSummary,
      nodes: [
        {
          id: activeNode?.id || 'node',
          label: nodeLabel || 'Node',
          type: activeNode?.data?.nodeType || 'unknown',
          status,
          durationMs: executionTimeMs,
          output: typeof activeNode?.data?.lastOutput === 'string' ? activeNode.data.lastOutput : undefined,
          error: errorMessage,
          summaryText: outputData?.summaryText,
          metrics: outputData?.metrics,
          columns: tableColumns,
          rows: tableRows,
        },
      ],
    });

  const handleExportCsv = () => {
    if (!exportRowsCsv(exportBaseName, tableColumns, tableRows)) {
      notify(isAr ? 'لا توجد صفوف لتصديرها من هذه الخطوة.' : 'No rows to export from this step.');
      return;
    }
    notify(isAr ? 'تم تنزيل ملف CSV.' : 'CSV downloaded.');
  };

  const handleExportExcel = () => {
    const summaryRows = [
      { البيان: isAr ? 'الخطوة' : 'Step', القيمة: nodeLabel || '—' },
      { البيان: isAr ? 'نوع العقدة' : 'Node type', القيمة: activeNode?.data?.nodeType || '—' },
      { البيان: isAr ? 'الحالة' : 'Status', القيمة: status },
      { البيان: isAr ? 'مدة التنفيذ (ms)' : 'Duration (ms)', القيمة: executionTimeMs ?? '—' },
      { البيان: isAr ? 'عدد السجلات' : 'Rows', القيمة: tableRows.length },
      ...Object.entries(outputData?.metrics || {}).map(([key, value]) => ({ البيان: key, القيمة: value })),
    ];
    const ok = exportWorkbook(exportBaseName, [
      { name: isAr ? 'البيانات' : 'Data', columns: tableColumns, rows: tableRows },
      { name: isAr ? 'الملخص' : 'Summary', columns: [{ name: 'البيان' }, { name: 'القيمة' }], rows: summaryRows },
    ]);
    if (!ok) {
      notify(isAr ? 'لا توجد بيانات لإنشاء ملف Excel.' : 'No data for an Excel file.');
      return;
    }
    notify(isAr ? 'تم تنزيل ملف Excel بورقتين.' : 'Excel workbook downloaded.');
  };

  const handleExportJson = () => {
    exportJson(exportBaseName, nodePayload());
    notify(isAr ? 'تم تنزيل مخرجات العقدة كاملة (JSON).' : 'Full node output downloaded (JSON).');
  };

  const handleExportReport = () => {
    if (!openPrintableReport(nodeReportHtml())) {
      notify(isAr ? 'المتصفح منع فتح نافذة التقرير — اسمح بالنوافذ المنبثقة.' : 'Popup blocked — allow popups for this site.');
      return;
    }
    notify(isAr ? 'فُتح التقرير للطباعة أو الحفظ PDF.' : 'Report opened for printing / Save as PDF.');
  };

  const handleExportChartPng = async () => {
    const ok = await exportElementPng(mainChartRef.current, `${exportBaseName}_chart`);
    notify(ok
      ? (isAr ? 'تم تنزيل الرسم كصورة PNG.' : 'Chart downloaded as PNG.')
      : (isAr ? 'تعذّر توليد الصورة.' : 'Could not render the image.'));
  };

  const handleCopyRaw = () => {
    navigator.clipboard.writeText(JSON.stringify(nodePayload(), null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const toggleSeries = (key: string) => {
    setSeriesKeys((current) => {
      if (current.includes(key)) return current.length === 1 ? current : current.filter((item) => item !== key);
      const next = [...current, key];
      return next.slice(-3);
    });
  };

  if (!isOpen) return null;

  const totalRecords = outputData?.stats?.processedRows ?? outputData?.stats?.initialRows ?? tableRows.length;
  const hasAnyOutput = tableRows.length > 0 || fallbackChart.length > 0 || Boolean(outputData?.summaryText);

  return (
    <div
      id="workflow-output-panel"
      className={`bg-[var(--cds-layer-01)] border-t border-[var(--cds-border-subtle)] flex flex-col z-30 shadow-2xl transition-all duration-300 ${
        isExpanded ? 'h-[580px]' : 'h-80'
      }`}
    >
      {/* Header toolbar */}
      <div className="p-2.5 bg-[var(--cds-layer-02)] border-b border-[var(--cds-border-subtle)] flex flex-wrap items-center justify-between px-4 gap-2">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-white font-mono text-xs font-bold">
            <Layers className="w-4 h-4 text-[#78a9ff]" />
            <span>{isAr ? 'لوحة معاينة المخرجات والنتائج (Output Panel)' : 'Workflow Output Inspector'}</span>
          </div>

          <div className="flex items-center gap-1.5 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg px-2 py-1 text-xs">
            <Database className="w-3.5 h-3.5 text-[var(--cds-text-03)]" />
            <select
              value={activeNode?.id || ''}
              onChange={(event) => onSelectNode(event.target.value || null)}
              className="bg-transparent text-white font-mono text-[11px] focus:outline-none cursor-pointer"
            >
              {nodes.map((node) => (
                <option key={node.id} value={node.id} className="bg-[var(--cds-layer-02)] text-white">
                  {node.data.status === 'success' ? '✅ ' : node.data.status === 'failed' ? '❌ ' : '⚪ '}
                  {isAr ? (node.data.labelAr || node.data.label) : node.data.label} ({node.data.nodeType})
                </option>
              ))}
            </select>
          </div>

          {activeNode && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono">
              {status === 'success' && (
                <span className="flex items-center gap-1 text-[#42be65] bg-[#24a148]/15 px-2 py-0.5 rounded border border-[#24a148]/30">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>{isAr ? 'اكتمل بنجاح' : 'Success'}</span>
                  {executionTimeMs !== undefined && <span className="text-[var(--cds-text-02)] text-[10px]">({executionTimeMs}ms)</span>}
                </span>
              )}
              {status === 'running' && (
                <span className="flex items-center gap-1 text-[#78a9ff] bg-blue-600/15 px-2 py-0.5 rounded border border-blue-600/30 animate-pulse">
                  <Clock className="w-3 h-3 animate-spin" />
                  <span>{isAr ? 'جاري المعالجة...' : 'Processing...'}</span>
                </span>
              )}
              {status === 'failed' && (
                <span className="flex items-center gap-1 text-[#fa4d56] bg-[#da1e28]/15 px-2 py-0.5 rounded border border-[#da1e28]/30">
                  <AlertCircle className="w-3 h-3" />
                  <span>{isAr ? 'تعثرت المعالجة' : 'Failed'}</span>
                </span>
              )}
              {status === 'idle' && (
                <span className="flex items-center gap-1 text-[var(--cds-text-03)] bg-[var(--cds-layer-03)]/30 px-2 py-0.5 rounded border border-[var(--cds-border-subtle)]">
                  <span>{isAr ? 'جاهز للتشغيل' : 'Idle'}</span>
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex gap-1 bg-[var(--cds-layer-01)] p-0.5 rounded-lg border border-[var(--cds-border-subtle)] text-[11px] font-mono">
            <button
              onClick={() => setActiveTab('table')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors cursor-pointer ${
                activeTab === 'table' ? 'bg-[var(--cds-interactive-01)] text-white font-bold' : 'text-[var(--cds-text-02)] hover:text-white'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>{isAr ? 'جدول البيانات' : 'Data Table'}</span>
              {tableRows.length > 0 && <span className="text-[10px] opacity-80">({tableRows.length})</span>}
            </button>

            <button
              onClick={() => setActiveTab('charts')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors cursor-pointer ${
                activeTab === 'charts' ? 'bg-[var(--cds-interactive-01)] text-white font-bold' : 'text-[var(--cds-text-02)] hover:text-white'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{isAr ? 'الرسوم البيانية' : 'Visual Charts'}</span>
            </button>

            {(outputData?.summaryText || activeNode?.data?.nodeType.includes('ai') || lastRunResult?.producedOutputs?.aiSummary) && (
              <button
                onClick={() => setActiveTab('ai')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors cursor-pointer ${
                  activeTab === 'ai' ? 'bg-[var(--cds-interactive-01)] text-white font-bold' : 'text-[var(--cds-text-02)] hover:text-white'
                }`}
              >
                <Bot className="w-3.5 h-3.5 text-[#be95ff]" />
                <span>{isAr ? 'تحليل AI' : 'AI Insights'}</span>
              </button>
            )}

            {status === 'failed' && (
              <button
                onClick={() => setActiveTab('errors')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors cursor-pointer ${
                  activeTab === 'errors' ? 'bg-[#da1e28] text-white font-bold' : 'text-[#fa4d56] hover:bg-[#da1e28]/20'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{isAr ? 'تقرير الخطأ' : 'Error Diagnostics'}</span>
              </button>
            )}

            <button
              onClick={() => setActiveTab('raw')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors cursor-pointer ${
                activeTab === 'raw' ? 'bg-[var(--cds-interactive-01)] text-white font-bold' : 'text-[var(--cds-text-02)] hover:text-white'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'البيانات الخام JSON' : 'Raw JSON'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1 text-[var(--cds-text-03)]">
            {/* Export menu — available on every tab, not only when a table happens to exist. */}
            <div className="relative">
              <button
                onClick={() => setExportOpen((open) => !open)}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                  exportOpen
                    ? 'bg-[#24a148]/20 text-[#42be65] border-[#24a148]/50'
                    : 'bg-[var(--cds-layer-01)] border-[var(--cds-border-subtle)] hover:text-white hover:bg-[var(--cds-layer-03)]'
                }`}
                title={isAr ? 'تصدير مخرجات هذه الخطوة' : 'Export this step output'}
              >
                <Download className="w-4 h-4 text-[#42be65]" />
                <span>{isAr ? 'تصدير' : 'Export'}</span>
                <ChevronDown className="w-3 h-3" />
              </button>

              {exportOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} />
                  <div className="absolute end-0 bottom-full mb-1 w-64 bg-[var(--cds-layer-02)] border border-[var(--cds-border-strong)] rounded-lg shadow-2xl z-50 overflow-hidden">
                    <div className="px-3 py-2 text-[10px] font-mono text-[var(--cds-text-03)] border-b border-[var(--cds-border-subtle)]">
                      {isAr ? 'تصدير مخرجات الخطوة' : 'Export step output'}
                      {tableRows.length > 0 && ` · ${tableRows.length} ${isAr ? 'سجل' : 'rows'}`}
                    </div>
                    <button
                      onClick={() => { handleExportCsv(); setExportOpen(false); }}
                      disabled={tableRows.length === 0}
                      className="w-full flex items-center gap-2 px-3 py-2 text-[11px] text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-03)] disabled:opacity-40 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#42be65]" />
                      {isAr ? 'جدول CSV (Excel مباشرة)' : 'CSV table'}
                    </button>
                    <button
                      onClick={() => { handleExportExcel(); setExportOpen(false); }}
                      disabled={tableRows.length === 0}
                      className="w-full flex items-center gap-2 px-3 py-2 text-[11px] text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-03)] disabled:opacity-40 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#24a148]" />
                      {isAr ? 'Excel (بيانات + ملخص)' : 'Excel (data + summary)'}
                    </button>
                    <button
                      onClick={() => { handleExportJson(); setExportOpen(false); }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-[11px] text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-03)] cursor-pointer"
                    >
                      <Code2 className="w-3.5 h-3.5 text-[#78a9ff]" />
                      {isAr ? 'JSON كامل (مخرجات العقدة)' : 'Full JSON'}
                    </button>
                    <button
                      onClick={() => { handleExportReport(); setExportOpen(false); }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-[11px] text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-03)] cursor-pointer border-t border-[var(--cds-border-subtle)]"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#be95ff]" />
                      {isAr ? 'تقرير HTML / طباعة PDF' : 'HTML report / print PDF'}
                    </button>
                    <button
                      onClick={() => { handleExportChartPng(); setExportOpen(false); }}
                      disabled={!hasAnyOutput}
                      className="w-full flex items-center gap-2 px-3 py-2 text-[11px] text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-03)] disabled:opacity-40 cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-[#f1c21b]" />
                      {isAr ? 'الرسم الرئيسي PNG' : 'Main chart PNG'}
                    </button>
                  </div>
                </>
              )}
            </div>

            <button
              onClick={handleCopyRaw}
              className="p-1.5 hover:bg-[var(--cds-layer-03)] hover:text-white rounded-lg transition-colors cursor-pointer"
              title={isAr ? 'نسخ مخرجات العقدة' : 'Copy Output JSON'}
            >
              {copied ? <Check className="w-4 h-4 text-[#42be65]" /> : <Copy className="w-4 h-4" />}
            </button>

            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="p-1.5 hover:bg-[var(--cds-layer-03)] hover:text-white rounded-lg transition-colors cursor-pointer"
              title={isExpanded ? (isAr ? 'تصغير اللوحة' : 'Minimize') : (isAr ? 'تكبير اللوحة' : 'Maximize')}
            >
              {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              onClick={onClose}
              className="p-1.5 hover:bg-[#da1e28] hover:text-white rounded-lg transition-colors cursor-pointer ml-1"
              title={isAr ? 'إغلاق لوحة المخرجات' : 'Close Output Panel'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {exportNotice && (
        <div className="px-4 py-1.5 text-[11px] bg-[#24a148]/15 text-[#42be65] border-b border-[#24a148]/30 flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5" />
          {exportNotice}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-auto p-4 bg-[var(--cds-background)]">
        {/* TAB: TABLE */}
        {activeTab === 'table' && (
          <div className="space-y-3 h-full flex flex-col">
            {tableRows.length > 0 ? (
              <>
                <div className="flex items-center justify-between gap-4 flex-wrap pb-2 border-b border-[var(--cds-border-subtle)]">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--cds-text-03)]" />
                    <input
                      type="text"
                      placeholder={isAr ? 'بحث في سجلات وقيم الجدول...' : 'Search records...'}
                      value={searchQuery}
                      onChange={(event) => { setSearchQuery(event.target.value); setCurrentPage(1); }}
                      className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg pl-8 pr-3 py-1 text-xs text-white placeholder-[#6f6f6f] focus:outline-none focus:border-[var(--cds-interactive-01)]"
                    />
                  </div>

                  <div className="flex items-center gap-3 text-xs text-[var(--cds-text-02)] font-mono">
                    <span className="bg-[var(--cds-layer-02)] px-2 py-0.5 rounded border border-[var(--cds-border-subtle)]">
                      {isAr ? 'الأعمدة:' : 'Columns:'} <strong className="text-white">{tableColumns.length}</strong>
                    </span>
                    <span className="bg-[var(--cds-layer-02)] px-2 py-0.5 rounded border border-[var(--cds-border-subtle)]">
                      {isAr ? 'السجلات:' : 'Rows:'} <strong className="text-[#42be65]">{filteredRows.length}</strong>
                    </span>
                    {outputData?.stats?.removedRows !== undefined && outputData.stats.removedRows > 0 && (
                      <span className="bg-[#da1e28]/15 text-[#fa4d56] px-2 py-0.5 rounded border border-[#da1e28]/30">
                        {isAr ? 'المستبعد بالتصفية:' : 'Excluded:'} -{outputData.stats.removedRows}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex-1 overflow-auto border border-[var(--cds-border-subtle)] rounded-lg bg-[var(--cds-layer-01)]">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-[var(--cds-layer-02)] text-[var(--cds-text-02)] font-mono border-b border-[var(--cds-border-subtle)] z-10">
                      <tr>
                        <th className="p-2.5 px-3 w-12 text-center text-[var(--cds-text-03)]">#</th>
                        {tableColumns.map((col) => (
                          <th key={col.name} className="p-2.5 px-3 font-semibold whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{col.name}</span>
                              <span className="text-[9px] px-1 py-0.2 rounded bg-[var(--cds-layer-01)] text-[#78a9ff] border border-[var(--cds-border-subtle)]">
                                {col.type}
                              </span>
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--cds-border-subtle)] text-[var(--cds-text-01)] font-sans">
                      {paginatedRows.map((row, rowIndex) => {
                        const rowNumber = (currentPage - 1) * rowsPerPage + rowIndex + 1;
                        return (
                          <tr key={rowIndex} className="hover:bg-[var(--cds-layer-01)] transition-colors">
                            <td className="p-2.5 px-3 text-center text-[11px] font-mono text-[var(--cds-text-03)] bg-[var(--cds-layer-01)]/50">
                              {rowNumber}
                            </td>
                            {tableColumns.map((col) => {
                              const value = row[col.name];
                              const isNull = value === null || value === undefined || value === '';
                              return (
                                <td key={col.name} className="p-2.5 px-3 whitespace-nowrap text-xs">
                                  {isNull ? (
                                    <span className="text-[10px] font-mono italic text-[#fa4d56] bg-[#da1e28]/10 px-1.5 py-0.5 rounded">null</span>
                                  ) : typeof value === 'number' ? (
                                    <span className="font-mono text-[#78a9ff]">{value.toLocaleString()}</span>
                                  ) : typeof value === 'boolean' ? (
                                    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${value ? 'bg-[#24a148]/20 text-[#42be65]' : 'bg-[#da1e28]/20 text-[#fa4d56]'}`}>
                                      {String(value)}
                                    </span>
                                  ) : (
                                    <span className="truncate max-w-xs inline-block">{String(value)}</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between text-xs text-[var(--cds-text-02)] pt-1">
                  <div className="flex items-center gap-2">
                    <span>{isAr ? 'عرض لكل صفحة:' : 'Rows per page:'}</span>
                    <select
                      value={rowsPerPage}
                      onChange={(event) => { setRowsPerPage(Number(event.target.value)); setCurrentPage(1); }}
                      className="bg-[var(--cds-layer-02)] text-white border border-[var(--cds-border-subtle)] rounded px-2 py-0.5 text-xs focus:outline-none"
                    >
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span>
                      {isAr ? 'الصفحة' : 'Page'} {currentPage} {isAr ? 'من' : 'of'} {totalPages}
                    </span>
                    <div className="flex gap-1">
                      <button
                        onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                        disabled={currentPage <= 1}
                        className="p-1 rounded bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] disabled:opacity-40 hover:bg-[var(--cds-layer-03)] transition-colors cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                        disabled={currentPage >= totalPages}
                        className="p-1 rounded bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] disabled:opacity-40 hover:bg-[var(--cds-layer-03)] transition-colors cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-center p-8 space-y-2 text-[var(--cds-text-03)]">
                <TableIcon className="w-10 h-10 text-[var(--cds-text-03)] mb-1" />
                <p className="text-sm font-semibold text-white">{isAr ? 'لا توجد بيانات جدولية لهذه الخطوة' : 'No tabular output for this step'}</p>
                <p className="text-xs max-w-sm">
                  {isAr
                    ? 'اختر خطوة أخرى من القائمة أعلاه، أو اضغط "تشغيل السلسلة الآن" لتوليد المخرجات.'
                    : 'Pick another step above, or run the pipeline to produce outputs.'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* TAB: CHARTS */}
        {activeTab === 'charts' && (
          <div className="space-y-4">
            {/* KPI strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg">
                <div className="text-[10px] font-mono text-[var(--cds-text-03)] uppercase">{isAr ? 'إجمالي السجلات' : 'Total Records'}</div>
                <div className="text-xl font-bold text-white mt-1">{Number(totalRecords || 0).toLocaleString()}</div>
              </div>
              {outputData?.qualityScore !== undefined && (
                <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg">
                  <div className="text-[10px] font-mono text-[var(--cds-text-03)] uppercase">{isAr ? 'مؤشر الجودة والصحة' : 'Quality Score'}</div>
                  <div className="text-xl font-bold text-[#42be65] mt-1 flex items-center gap-1.5">
                    <ShieldCheck className="w-5 h-5" />
                    <span>{outputData.qualityScore}%</span>
                  </div>
                </div>
              )}
              {outputData?.metrics?.sum !== undefined && (
                <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg">
                  <div className="text-[10px] font-mono text-[var(--cds-text-03)] uppercase">{isAr ? 'الإجمالي التراكمي' : 'Metric Sum'}</div>
                  <div className="text-xl font-bold text-[#78a9ff] mt-1">{formatNumber(outputData.metrics.sum)}</div>
                </div>
              )}
              {outputData?.metrics?.average !== undefined && (
                <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg">
                  <div className="text-[10px] font-mono text-[var(--cds-text-03)] uppercase">{isAr ? 'المتوسط الحسابي' : 'Metric Average'}</div>
                  <div className="text-xl font-bold text-[#be95ff] mt-1">{formatNumber(outputData.metrics.average)}</div>
                </div>
              )}
              {outputData?.metrics?.projectedFutureSum !== undefined && (
                <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg">
                  <div className="text-[10px] font-mono text-[var(--cds-text-03)] uppercase">{isAr ? 'التقدير المستقبلي' : 'Projected Value'}</div>
                  <div className="text-xl font-bold text-[#42be65] mt-1 flex items-center gap-1">
                    <TrendingUp className="w-5 h-5" />
                    <span>{formatNumber(outputData.metrics.projectedFutureSum)}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Chart controls — the chart follows the data, not a fixed template */}
            {measures.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 p-2.5 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg">
                <div className="flex items-center gap-1 bg-[var(--cds-layer-02)] p-0.5 rounded-md border border-[var(--cds-border-subtle)]">
                  {(Object.keys(CHART_TYPE_LABEL) as ChartKind[]).map((kind) => (
                    <button
                      key={kind}
                      onClick={() => setChartKind(kind)}
                      className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono transition-colors cursor-pointer ${
                        chartKind === kind ? 'bg-[var(--cds-interactive-01)] text-white font-bold' : 'text-[var(--cds-text-02)] hover:text-white'
                      }`}
                    >
                      {kind === 'bar' ? <BarChart3 className="w-3 h-3" /> : kind === 'line' ? <LineChartIcon className="w-3 h-3" /> : kind === 'area' ? <AreaChartIcon className="w-3 h-3" /> : <PieChartIcon className="w-3 h-3" />}
                      {isAr ? CHART_TYPE_LABEL[kind].ar : CHART_TYPE_LABEL[kind].en}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1.5 text-[10px] font-mono text-[var(--cds-text-02)]">
                  {isAr ? 'المحور الأفقي' : 'X axis'}
                  <select
                    value={xField}
                    onChange={(event) => setXField(event.target.value)}
                    className="bg-[var(--cds-layer-02)] text-white border border-[var(--cds-border-subtle)] rounded px-2 py-1 text-[10px] focus:outline-none cursor-pointer"
                  >
                    <option value="__index__">{isAr ? 'ترتيب الصف' : 'Row order'}</option>
                    {dimensions.map((dimension) => (
                      <option key={dimension} value={dimension}>{dimension}</option>
                    ))}
                  </select>
                </label>

                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-[10px] font-mono text-[var(--cds-text-02)]">{isAr ? 'القيم' : 'Values'}</span>
                  {measures.map((measure) => (
                    <button
                      key={measure}
                      onClick={() => toggleSeries(measure)}
                      className={`px-2 py-0.5 rounded-full border text-[10px] font-mono transition-colors cursor-pointer ${
                        effectiveSeries.includes(measure)
                          ? 'bg-[#78a9ff]/20 border-[#78a9ff]/60 text-[#78a9ff]'
                          : 'border-[var(--cds-border-subtle)] text-[var(--cds-text-02)] hover:text-white'
                      }`}
                    >
                      {measure}
                    </button>
                  ))}
                </div>

                <span className="ms-auto text-[10px] font-mono text-[var(--cds-text-03)]">
                  {isAr
                    ? `${mainChartData.length} فئة · تجميع جمعي حسب ${xField === '__index__' ? 'ترتيب الصف' : xField}`
                    : `${mainChartData.length} categories · summed by ${xField === '__index__' ? 'row order' : xField}`}
                </span>
              </div>
            )}

            {/* Main data-driven chart */}
            <div ref={mainChartRef}>
              <ChartCard
                title={isAr ? 'الرسم الرئيسي (يتغيّر مع بيانات الخطوة)' : 'Primary chart (follows the step data)'}
                subtitle={
                  effectiveSeries.length
                    ? `${effectiveSeries.join(' + ')} × ${xField === '__index__' ? (isAr ? 'ترتيب الصف' : 'row order') : xField}`
                    : undefined
                }
                data={mainChartData}
                xKey="name"
                series={effectiveSeries.map((key) => ({ key }))}
                kind={chartKind}
                isAr={isAr}
                height={300}
                icon={<BarChart3 className="w-4 h-4 text-[#78a9ff]" />}
                onExportPng={handleExportChartPng}
              />
            </div>

            {/* Auto charts: one per remaining measure so every numeric column gets a view */}
            {autoCharts.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {autoCharts.map((chart) => (
                  <ChartCard
                    key={chart.measure}
                    title={chart.measure}
                    subtitle={isAr ? `حسب ${xField === '__index__' ? 'ترتيب الصف' : xField}` : `by ${xField === '__index__' ? 'row order' : xField}`}
                    data={chart.data}
                    xKey="name"
                    series={[{ key: chart.measure }]}
                    kind={chart.kind}
                    isAr={isAr}
                    height={200}
                    icon={<TrendingUp className="w-4 h-4 text-[#42be65]" />}
                  />
                ))}
              </div>
            )}

            {/* Share + distribution views: always available for numeric data, so the panel
                never stops at two fixed charts. */}
            {(shareChartData.length > 0 || histogramData.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {shareChartData.length > 0 && (
                  <ChartCard
                    title={isAr ? 'مساهمة كل فئة في الإجمالي' : 'Share of total by category'}
                    subtitle={`${effectiveSeries[0]} ${isAr ? 'حسب' : 'by'} ${xField}`}
                    data={shareChartData}
                    xKey="name"
                    series={[{ key: 'value', label: effectiveSeries[0] }]}
                    kind="pie"
                    isAr={isAr}
                    height={220}
                    icon={<PieChartIcon className="w-4 h-4 text-[#be95ff]" />}
                  />
                )}
                {histogramData.length > 0 && (
                  <ChartCard
                    title={isAr ? 'توزيع القيم (عدد السجلات في كل مدى)' : 'Value distribution (records per range)'}
                    subtitle={measures[0]}
                    data={histogramData}
                    xKey="name"
                    series={[{ key: 'value', label: isAr ? 'عدد السجلات' : 'Records' }]}
                    kind="bar"
                    isAr={isAr}
                    height={220}
                    icon={<BarChart3 className="w-4 h-4 text-[#08bdba]" />}
                  />
                )}
              </div>
            )}

            {/* Forecast card (only when the step actually produced a forecast) */}
            {outputData?.forecastData && (
              <ChartCard
                title={isAr ? 'مسار التنبؤ المحسوب من البيانات' : 'Forecast computed from the data'}
                subtitle={outputData?.metrics?.targetCol ? `${outputData.metrics.targetCol}` : undefined}
                data={outputData.forecastData}
                xKey="period"
                series={[
                  { key: 'historical', label: isAr ? 'البيانات التاريخية' : 'Historical' },
                  { key: 'projected', label: isAr ? 'المسار المتوقع' : 'Projected' },
                ]}
                kind="line"
                isAr={isAr}
                height={240}
                icon={<TrendingUp className="w-4 h-4 text-[#be95ff]" />}
              />
            )}

            {/* Fallback: nodes that only expose chartData (no rows) */}
            {measures.length === 0 && fallbackChart.length > 0 && (
              <ChartCard
                title={isAr ? 'مؤشرات الخطوة' : 'Step indicators'}
                data={fallbackChart}
                xKey="name"
                series={[{ key: 'value' }]}
                kind="bar"
                isAr={isAr}
                height={240}
                icon={<BarChart3 className="w-4 h-4 text-[#78a9ff]" />}
              />
            )}

            {measures.length === 0 && fallbackChart.length === 0 && (
              <div className="flex flex-col items-center justify-center py-10 text-center text-[var(--cds-text-03)] gap-2">
                <BarChart3 className="w-9 h-9 opacity-40" />
                <p className="text-xs max-w-md">
                  {isAr
                    ? 'هذه الخطوة لا تُخرج صفوفًا رقمية، لذا لا يوجد رسم لها. الخطوات التي تُخرِج بيانات (المشغّل، الفحص، التصفية، التنظيف) ترسم تلقائيًا.'
                    : 'This step returns no numeric rows, so there is nothing to chart. Data-producing steps (trigger, profiling, filter, cleaning) chart automatically.'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* TAB: AI */}
        {activeTab === 'ai' && (
          <div className="space-y-4 max-w-4xl">
            <div className="p-4 bg-[var(--cds-layer-01)] border border-[#8a3ffc]/30 rounded-lg space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#be95ff]">
                <Sparkles className="w-4 h-4" />
                <span>{isAr ? 'التحليل الاستراتيجي وتوصيات الذكاء الاصطناعي:' : 'AI Strategic Insights:'}</span>
              </div>
              <p className="text-xs text-[var(--cds-text-01)] leading-relaxed whitespace-pre-wrap bg-[var(--cds-layer-01)] p-3 rounded-lg border border-[var(--cds-border-subtle)]">
                {outputData?.summaryText ||
                  lastRunResult?.producedOutputs?.aiSummary ||
                  (isAr ? 'لم تُنتج هذه الخطوة تحليلًا نصيًا.' : 'This step produced no narrative analysis.')}
              </p>
              {outputData?.metrics?.aiModelUsed && (
                <p className="text-[10px] font-mono text-[var(--cds-text-03)]">
                  {isAr ? 'المصدر:' : 'Source:'} {String(outputData.metrics.aiModelUsed)}
                </p>
              )}
            </div>

            <div className="p-3 bg-[#009d9a]/10 border border-[#009d9a]/30 rounded-lg flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-[#08bdba]">
                <ShieldCheck className="w-4 h-4" />
                <span>{isAr ? 'ضمان الخصوصية التامة (Zero-Egress Data Security)' : 'Zero-Egress Privacy Enforced'}</span>
              </div>
              <span className="text-[10px] font-mono text-[var(--cds-text-02)]">Local Edge Processing</span>
            </div>
          </div>
        )}

        {/* TAB: ERRORS */}
        {activeTab === 'errors' && (
          <div className="p-4 bg-[#da1e28]/10 border border-[#da1e28]/40 rounded-lg space-y-3 text-xs">
            <div className="flex items-center gap-2 text-[#fa4d56] font-bold">
              <AlertTriangle className="w-5 h-5" />
              <span>{isAr ? 'تفاصيل تعثر المرحلة (Error Diagnostics)' : 'Step Execution Error'}</span>
            </div>
            <div className="bg-[var(--cds-layer-01)] p-3 rounded-lg border border-[#da1e28]/30 font-mono text-[#ff8389] text-[11px]">
              {errorMessage || 'Unknown execution exception encountered.'}
            </div>
            <p className="text-[var(--cds-text-02)]">
              {isAr
                ? 'يرجى مراجعة إعدادات العقدة (Config) والتحقق من صحة أسماء الأعمدة وقيم العتبة المحددة.'
                : 'Please verify node configuration properties, threshold ranges, and dataset column mapping.'}
            </p>
          </div>
        )}

        {/* TAB: RAW */}
        {activeTab === 'raw' && (
          <div className="relative">
            <pre className="p-3 bg-[var(--cds-background)] border border-[var(--cds-border-subtle)] rounded-lg text-[11px] font-mono text-[#42be65] overflow-auto max-h-[420px] leading-relaxed">
              {JSON.stringify(nodePayload(), null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
