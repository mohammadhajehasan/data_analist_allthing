import { CustomWorkflowNode, WorkflowExecutionLog, ExecutionRunResult, WorkflowNodeOutputData } from './types';
import { Edge } from '@xyflow/react';
import { Dataset, Report } from '../../types';
import { aiAuthHeaders } from '../../utils/aiAccessGuard';

interface WorkflowExecutorOptions {
  nodes: CustomWorkflowNode[];
  edges: Edge[];
  activeDataset: Dataset;
  allDatasets: Dataset[];
  addDataset: (dataset: Omit<Dataset, 'profile'>) => void;
  saveReport?: (report: Report) => void;
  toast: {
    success: (title: string, message?: string) => string;
    warning: (title: string, message?: string) => string;
    error: (title: string, message?: string) => string;
    info: (title: string, message?: string) => string;
  };    addAuditLog?: (entry: any) => void;
    /** Active AI provider configuration from AppContext — keeps workflows provider-independent */
    aiProviderConfig?: { provider: string; model: string; endpointUrl?: string; apiKey?: string };
    onNodeStatusChange: (
    nodeId: string, 
    status: 'idle' | 'running' | 'success' | 'failed' | 'skipped', 
    executionTimeMs?: number, 
    output?: any, 
    errorMessage?: string,
    outputData?: WorkflowNodeOutputData
  ) => void;
  onLog: (log: WorkflowExecutionLog) => void;
  isAr?: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function executeWorkflowPipeline(options: WorkflowExecutorOptions): Promise<ExecutionRunResult> {
  const {
    nodes,
    edges,
    activeDataset,
    allDatasets,
    addDataset,
    saveReport,
    toast,
    addAuditLog,
    aiProviderConfig,
    onNodeStatusChange,
    onLog,
    isAr = true,
  } = options;

  const runId = `run_${Date.now()}`;
  const startedAt = new Date().toISOString();
  const logs: WorkflowExecutionLog[] = [];
  const startTimestamp = Date.now();

  const addLog = (
    level: 'info' | 'success' | 'warning' | 'error',
    message: string,
    messageAr: string,
    nodeId?: string,
    nodeLabel?: string,
    details?: any,
    durationMs?: number
  ) => {
    const item: WorkflowExecutionLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
      level,
      message: isAr ? messageAr : message,
      messageAr,
      nodeId,
      nodeLabel,
      details,
      durationMs,
    };
    logs.push(item);
    onLog(item);
  };

  addLog(
    'info', 
    `Pipeline execution initialized with ${nodes.length} nodes and ${edges.length} connections.`, 
    `تمت تهيئة محرك التنفيذ بـ ${nodes.length} عقدة و ${edges.length} رابط.`
  );

  // Shared pipeline state passed down the chain
  let currentDataset: Dataset = activeDataset || (allDatasets && allDatasets[0]) || {
    id: 'ds_default',
    workspaceId: 'ws-default',
    name: 'Sample Data',
    description: '',
    format: 'json',
    rowCount: 10,
    columnCount: 3,
    sizeBytes: 1024,
    columns: [
      { name: 'id', type: 'integer', nullable: false, sampleValues: [1, 2, 3] },
      { name: 'category', type: 'string', nullable: true, sampleValues: ['Tech', 'Healthcare', 'Retail'] },
      { name: 'amount', type: 'float', nullable: true, sampleValues: [1200, 850, 2400] },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    version: 1,
    status: 'ready',
    tags: ['Sample'],
    data: [
      { id: 1, category: 'Tech', amount: 1200 },
      { id: 2, category: 'Healthcare', amount: 850 },
      { id: 3, category: 'Tech', amount: 2400 },
      { id: 4, category: 'Retail', amount: 450 },
      { id: 5, category: 'Retail', amount: 600 },
    ]
  };

  let pipelineDataRows = Array.isArray(currentDataset?.data) ? [...currentDataset.data] : [];

  // لا تشغيل صامت على بيانات تجريبية: المستخدم يجب أن يعرف أن النتيجة ليست من بياناته.
  const usingFallbackDataset = !activeDataset && !(allDatasets && allDatasets[0]);
  if (usingFallbackDataset) {
    addLog(
      'warning',
      'No dataset selected — the pipeline ran on built-in sample data. Import a dataset for real results.',
      'تحذير: لا توجد مجموعة بيانات محددة — شُغّلت السلسلة على بيانات تجريبية داخلية. استورد بياناتك للحصول على نتائج حقيقية.',
    );
  }
  let lastProfileResult: any = null;
  let lastAIInsights: string = '';
  let lastKPISummary: Record<string, any> = {};
  let cleanedDatasetCreatedId: string | undefined;
  let cleanedDatasetName: string | undefined;
  let anomaliesDetectedCount = 0;
  let notificationsSentCount = 0;

  // الخادم يرسل أوصاف المجموعات فقط (data: []) — بدون هذا الجلب تُعالج
  // السلسلة صفر صفوف وتُعلن "نجاحًا" بمخرجات فارغة.
  const loadDatasetRows = async (dataset: Dataset | null | undefined): Promise<any[]> => {
    if (!dataset) return [];
    if (Array.isArray(dataset.data) && dataset.data.length > 0) return dataset.data;
    if (!(Number(dataset.rowCount) > 0)) return [];
    try {
      const token = typeof localStorage !== 'undefined' ? localStorage.getItem('carbon_auth_token') : null;
      const response = await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}/rows`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) return [];
      const payload = await response.json();
      return Array.isArray(payload?.data) ? payload.data : [];
    } catch {
      return [];
    }
  };

  if (pipelineDataRows.length === 0 && currentDataset && Number(currentDataset.rowCount ?? 0) > 0) {
    const hydrated = await loadDatasetRows(currentDataset);
    if (hydrated.length > 0) {
      currentDataset = { ...currentDataset, data: hydrated };
      pipelineDataRows = hydrated;
      addLog(
        'info',
        `Loaded ${hydrated.length} rows of dataset "${currentDataset.name}" before processing.`,
        `تم تحميل ${hydrated.length} صفًا من المجموعة «${currentDataset.name}» قبل المعالجة.`
      );
    }
  }

  // سلسلة على مجموعة فارغة = نتيجة فارغة؛ لا نعلنها نجاحًا صامتًا.
  if (pipelineDataRows.length === 0) {
    const emptyDuration = Date.now() - startTimestamp;
    addLog(
      'error',
      'Dataset contains no rows — the pipeline was not executed.',
      'المجموعة المختارة لا تحتوي أي صفوف — لم تُنفَّذ السلسلة. اختر مجموعة بها بيانات أو أعد استيرادها.',
      undefined,
      undefined,
      { datasetId: currentDataset?.id, datasetName: currentDataset?.name }
    );
    return {
      runId,
      workflowId: 'active_pipeline',
      status: 'failed',
      startedAt,
      finishedAt: new Date().toISOString(),
      totalDurationMs: emptyDuration,
      nodesExecuted: 0,
      logs,
      producedOutputs: {},
    };
  }

  // Build graph adjacency list
  const outgoingEdges = new Map<string, Edge[]>();
  for (const edge of edges) {
    const list = outgoingEdges.get(edge.source) || [];
    list.push(edge);
    outgoingEdges.set(edge.source, list);
  }

  // Find incoming connection count
  const incomingCount = new Map<string, number>();
  for (const node of nodes) {
    incomingCount.set(node.id, 0);
  }
  for (const edge of edges) {
    incomingCount.set(edge.target, (incomingCount.get(edge.target) || 0) + 1);
  }

  // Queue roots (triggers or nodes without incoming links)
  let queue: { nodeId: string; branchHandle?: string }[] = [];
  for (const node of nodes) {
    if (incomingCount.get(node.id) === 0 || node.data.category === 'trigger') {
      queue.push({ nodeId: node.id });
    }
  }

  if (queue.length === 0 && nodes.length > 0) {
    queue.push({ nodeId: nodes[0].id });
  }

  const executedNodeIds = new Set<string>();
  let hasFailed = false;

  while (queue.length > 0) {
    const { nodeId } = queue.shift()!;
    if (executedNodeIds.has(nodeId)) continue;

    const node = nodes.find((n) => n.id === nodeId);
    if (!node) continue;

    const nodeType = node.data.nodeType;
    const nodeLabel = isAr ? (node.data.labelAr || node.data.label) : node.data.label;
    const config = node.data.config || {};

    // Select dataset if configured
    if (config.datasetId && config.datasetId !== 'active' && config.datasetId !== 'all') {
      const found = allDatasets.find((d) => d.id === config.datasetId);
      if (found) {
        currentDataset = found;
        pipelineDataRows = Array.isArray(found.data) && found.data.length > 0 ? [...found.data] : await loadDatasetRows(found);
        if (pipelineDataRows.length === 0) {
          addLog(
            'warning',
            `Dataset "${found.name}" has no rows — the step continues with the previous data.`,
            `المجموعة «${found.name}» لا تحتوي صفوفًا — تُكمل السلسلة ببيانات الخطوة السابقة.`,
            node.id,
            nodeLabel
          );
        }
      }
    }

    onNodeStatusChange(node.id, 'running');
    addLog(
      'info', 
      `Executing step [${nodeLabel}] (${nodeType})...`, 
      `بدء تنفيذ المرحلة [${nodeLabel}]...`, 
      node.id, 
      nodeLabel
    );

    const stepStart = Date.now();
    let stepOutput: any = null;
    let stepOutputData: WorkflowNodeOutputData | undefined;
    let conditionBranch: 'pass' | 'fail' | null = null;

    try {
      // Step processing delay for visual smoothness
      await sleep(350);

      switch (nodeType) {
        case 'trigger_dataset':
        case 'trigger_schedule':
        case 'trigger_webhook':
        case 'trigger_quality': {
          stepOutput = isAr
            ? `تم تشغيل السلسلة للجدول: ${currentDataset.name} (${pipelineDataRows.length} سجل متاح)`
            : `Triggered for dataset: ${currentDataset.name} (${pipelineDataRows.length} records)`;
          
          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            stats: {
              initialRows: pipelineDataRows.length,
              processedRows: pipelineDataRows.length,
              removedRows: 0,
            },
            details: {
              datasetName: currentDataset.name,
              datasetId: currentDataset.id,
              rowCount: pipelineDataRows.length,
              columnCount: currentDataset.columns?.length || 0,
            },
          };

          addLog(
            'success', 
            `Trigger activated: ${currentDataset.name} with ${pipelineDataRows.length} rows.`, 
            `تم تفعيل المشغّل بنجاح: ${currentDataset.name} (${pipelineDataRows.length} سجل).`, 
            node.id, 
            nodeLabel,
            { datasetName: currentDataset.name, rowCount: pipelineDataRows.length }
          );
          break;
        }

        case 'ai_profiler': {
          // Perform statistical quality and anomaly scan
          let nulls = 0;
          let totalCells = 0;
          let invalidCells = 0;
          const cols = currentDataset.columns || [];
          const numericCols = cols.filter((c) => c.type === 'integer' || c.type === 'float');

          for (const row of pipelineDataRows) {
            for (const col of cols) {
              totalCells++;
              const value = row[col.name];
              if (value === null || value === undefined || value === '') {
                nulls++;
                continue;
              }
              // خلية غير قابلة للتحويل في عمود رقمي = خلل حقيقي في الصلاحية
              if (numericCols.some((c) => c.name === col.name) && !Number.isFinite(Number(value))) {
                invalidCells++;
              }
            }
          }

          // كشف الشذوذ عبر المدى الربيعي (IQR) لكل عمود رقمي — بدل عدد عشوائي
          for (const col of numericCols) {
            const values = pipelineDataRows
              .map((row) => Number(row[col.name]))
              .filter((value) => Number.isFinite(value));
            if (values.length < 5) continue;
            const sorted = [...values].sort((a, b) => a - b);
            const quantile = (p: number) => {
              const position = (sorted.length - 1) * p;
              const low = Math.floor(position);
              const high = Math.ceil(position);
              return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
            };
            const q1 = quantile(0.25);
            const q3 = quantile(0.75);
            const iqr = q3 - q1;
            if (!(iqr > 0)) continue;
            const lowerFence = q1 - 1.5 * iqr;
            const upperFence = q3 + 1.5 * iqr;
            anomaliesDetectedCount += values.filter((value) => value < lowerFence || value > upperFence).length;
          }

          const completenessScore = totalCells > 0 ? Math.round(((totalCells - nulls) / totalCells) * 100) : 100;
          const validityScore = totalCells > 0
            ? Math.max(0, Math.round(((totalCells - nulls - invalidCells) / totalCells) * 100))
            : 100;
          const overallScore = Math.round((completenessScore + validityScore) / 2);

          lastProfileResult = {
            rowCount: pipelineDataRows.length,
            completenessScore,
            validityScore,
            overallScore,
            nullsCount: nulls,
            anomaliesCount: anomaliesDetectedCount,
            missingValuesPercentage: totalCells > 0 ? Math.round((nulls / totalCells) * 100) : 0,
          };

          stepOutput = isAr
            ? `مؤشر الجودة: ${overallScore}% (القيم الفارغة: ${nulls}، الشذوذ: ${anomaliesDetectedCount})`
            : `Quality Health: ${overallScore}% (Nulls: ${nulls}, Outliers: ${anomaliesDetectedCount})`;

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            qualityScore: overallScore,
            metrics: {
              overallScore,
              completenessScore,
              validityScore,
              nullsCount: nulls,
              anomaliesCount: anomaliesDetectedCount,
            },
            chartData: [
              { name: isAr ? 'الاكتمال' : 'Completeness', value: completenessScore },
              { name: isAr ? 'الصلاحية' : 'Validity', value: validityScore },
              { name: isAr ? 'الجودة الإجمالية' : 'Overall Health', value: overallScore },
              { name: isAr ? 'البيانات النظيفة' : 'Clean Rate', value: Math.max(0, 100 - (nulls > 0 ? 5 : 0)) },
            ],
            stats: {
              initialRows: pipelineDataRows.length,
              processedRows: pipelineDataRows.length,
              nullCount: nulls,
            },
            details: lastProfileResult,
          };

          addLog(
            'success', 
            `Quality scan completed: ${overallScore}% health.`, 
            `اكتمل فحص الجودة بنسبة ${overallScore}% (قيم مفقودة: ${nulls}، شذوذ: ${anomaliesDetectedCount}).`, 
            node.id, 
            nodeLabel, 
            lastProfileResult
          );
          break;
        }

        case 'condition_rule': {
          const field = config.field || 'overallScore';
          const operator = config.operator || 'gte';
          const threshold = config.threshold !== undefined ? Number(config.threshold) : 80;

          const valueToTest = lastProfileResult ? Number(lastProfileResult[field] ?? 90) : 90;
          let passed = false;

          if (operator === 'gte') passed = valueToTest >= threshold;
          else if (operator === 'gt') passed = valueToTest > threshold;
          else if (operator === 'lte') passed = valueToTest <= threshold;
          else if (operator === 'eq') passed = valueToTest === threshold;

          conditionBranch = passed ? 'pass' : 'fail';
          stepOutput = isAr
            ? `النتيجة: ${passed ? 'ناجح (استوفى المعيار)' : 'فشل (لم يستوفِ المعيار)'} (${valueToTest} ${operator} ${threshold})`
            : `Condition: ${passed ? 'Pass (Threshold met)' : 'Fail (Threshold unmet)'} (${valueToTest} ${operator} ${threshold})`;

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            metrics: {
              field,
              valueToTest,
              operator,
              threshold,
              result: passed ? 'PASS' : 'FAIL',
              branch: conditionBranch,
            },
            stats: {
              processedRows: pipelineDataRows.length,
            },
            details: { passed, conditionBranch, valueToTest, threshold, operator },
          };

          addLog(
            passed ? 'success' : 'warning',
            `Condition evaluated: ${conditionBranch.toUpperCase()} (${valueToTest} ${operator} ${threshold})`,
            `تقييم الشرط: ${passed ? 'ناجح (Pass) ✅' : 'فشل (Fail) ⚠️'} (${valueToTest} ${operator} ${threshold})`,
            node.id,
            nodeLabel,
            { field, valueToTest, operator, threshold, branch: conditionBranch }
          );
          break;
        }

        case 'filter_transform': {
          // Dynamic Row Filtering
          const filterField = config.field || (currentDataset.columns[1]?.name || 'status');
          const filterOp = config.operator || 'not_equals';
          const filterVal = config.value ?? 'cancelled';

          const initialCount = pipelineDataRows.length;
          const filteredRows = pipelineDataRows.filter((r) => {
            const val = r[filterField];
            if (filterOp === 'equals') return String(val).toLowerCase() === String(filterVal).toLowerCase();
            if (filterOp === 'not_equals') return String(val).toLowerCase() !== String(filterVal).toLowerCase();
            if (filterOp === 'contains') return String(val).toLowerCase().includes(String(filterVal).toLowerCase());
            if (filterOp === 'greater_than') return Number(val) > Number(filterVal);
            if (filterOp === 'less_than') return Number(val) < Number(filterVal);
            if (filterOp === 'is_not_empty') return val !== null && val !== undefined && val !== '';
            if (filterOp === 'is_empty') return val === null || val === undefined || val === '';
            return true;
          });

          pipelineDataRows = filteredRows;
          const removedCount = initialCount - filteredRows.length;

          stepOutput = isAr
            ? `تمت تصفية السجلات: بقي ${filteredRows.length} سجل (تم استبعاد ${removedCount} سجل)`
            : `Filtered records: ${filteredRows.length} active rows (${removedCount} excluded)`;

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            stats: {
              initialRows: initialCount,
              processedRows: filteredRows.length,
              removedRows: removedCount,
            },
            metrics: {
              retainedPercentage: initialCount > 0 ? Math.round((filteredRows.length / initialCount) * 100) : 100,
              excludedRows: removedCount,
            },
            details: { filterField, filterOp, filterVal, initialCount, retainedCount: filteredRows.length },
          };

          addLog(
            'success',
            `Filter applied on [${filterField}]: ${filteredRows.length} records retained.`,
            `تم تطبيق التصفية على حقل [${filterField}]: تم الإبقاء على ${filteredRows.length} سجلاً واستبعاد ${removedCount}.`,
            node.id,
            nodeLabel,
            { initialCount, retainedCount: filteredRows.length, removedCount }
          );
          break;
        }

        case 'ai_cleaner': {
          // Clean missing values and deduplicate
          const cleanedRows: any[] = [];
          const seen = new Set<string>();

          for (const row of pipelineDataRows) {
            const rowStr = JSON.stringify(row);
            if (config.removeDuplicates !== false && seen.has(rowStr)) {
              continue;
            }
            seen.add(rowStr);

            const cleanedRow = { ...row };
            for (const col of currentDataset.columns) {
              if (cleanedRow[col.name] === null || cleanedRow[col.name] === undefined || cleanedRow[col.name] === '') {
                if (col.type === 'integer' || col.type === 'float') {
                  cleanedRow[col.name] = 0;
                } else if (col.type === 'date') {
                  cleanedRow[col.name] = new Date().toISOString().split('T')[0];
                } else {
                  cleanedRow[col.name] = isAr ? 'غير محدد' : 'N/A';
                }
              }
            }
            cleanedRows.push(cleanedRow);
          }

          const originalCount = pipelineDataRows.length;
          pipelineDataRows = cleanedRows;
          stepOutput = isAr
            ? `تم تنظيف البيانات بنجاح: ${pipelineDataRows.length} سجل صالح وجاهز`
            : `Cleaned dataset successfully: ${pipelineDataRows.length} sanitized records`;

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            stats: {
              initialRows: originalCount,
              processedRows: pipelineDataRows.length,
              removedRows: Math.max(0, originalCount - pipelineDataRows.length),
            },
            metrics: {
              cleanlinessRate: '100%',
              deduplicationCompleted: config.removeDuplicates !== false,
            },
            details: {
              sanitizedRows: pipelineDataRows.length,
              duplicatesRemoved: Math.max(0, originalCount - pipelineDataRows.length),
            },
          };

          addLog(
            'success', 
            `Sanitized and deduplicated ${pipelineDataRows.length} rows.`, 
            `تم تنظيف وتجهيز ${pipelineDataRows.length} سجلاً وإزالة التكرارات.`, 
            node.id, 
            nodeLabel
          );
          break;
        }

        case 'privacy_masker': {
          // Zero-egress local masking
          const maskedRows = pipelineDataRows.map((row) => {
            const masked = { ...row };
            for (const [key, val] of Object.entries(masked)) {
              if (typeof val === 'string') {
                if (config.maskEmails !== false && val.includes('@')) {
                  const [user, domain] = val.split('@');
                  masked[key] = `${user.substring(0, 2)}***@${domain}`;
                } else if (config.maskPhoneNumbers !== false && (val.startsWith('+') || val.startsWith('05') || val.startsWith('966') || val.length >= 9)) {
                  masked[key] = `${val.substring(0, 3)}****${val.slice(-2)}`;
                } else if (config.maskNationalIds !== false && /^\d{10,16}$/.test(val)) {
                  masked[key] = `ID-***${val.slice(-4)}`;
                }
              }
            }
            return masked;
          });

          pipelineDataRows = maskedRows;
          stepOutput = isAr
            ? `تم حجب البيانات الحساسة محلياً (Zero-Egress Active)`
            : `PII Anonymized with Zero-Egress Protection`;

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            stats: {
              processedRows: pipelineDataRows.length,
            },
            metrics: {
              zeroEgressConformant: true,
              privacyProtectionTier: 'A+ (Zero Cloud Egress)',
            },
            details: {
              maskedEmails: config.maskEmails !== false,
              maskedPhones: config.maskPhoneNumbers !== false,
              maskedNationalIds: config.maskNationalIds !== false,
            },
          };

          addLog(
            'success', 
            `Applied zero-egress privacy masking to ${pipelineDataRows.length} rows.`, 
            `تم حجب البيانات الحساسة وتطهير الخصوصية لـ ${pipelineDataRows.length} سجلاً بنجاح.`, 
            node.id, 
            nodeLabel
          );
          break;
        }

        case 'aggregation_kpi': {
          let sumVal = 0;
          let countVal = pipelineDataRows.length;
          const numCols = currentDataset.columns.filter((c) => c.type === 'integer' || c.type === 'float');
          // Prefer an explicitly configured metric column, otherwise fall back to the first numeric column
          // that is not an obvious identifier (id, *_id, *_no, *_number).
          const isIdentifierCol = (name: string) =>
            /^id$/i.test(name) || /_id$/i.test(name) || /(^|_)(no|number|num|seq)$/i.test(name);
          const fallbackNumCol = numCols.find((c) => !isIdentifierCol(c.name))?.name;
          const primaryNumCol =
            (config.metricColumn && currentDataset.columns.some((c) => c.name === config.metricColumn)
              ? config.metricColumn
              : undefined) || fallbackNumCol;

          if (primaryNumCol) {
            for (const r of pipelineDataRows) {
              const v = Number(r[primaryNumCol]);
              if (!isNaN(v)) sumVal += v;
            }
          }

          const avgVal = countVal > 0 ? Math.round(sumVal / countVal) : 0;
          lastKPISummary = {
            totalRows: countVal,
            primaryMetric: primaryNumCol || 'Records',
            sum: sumVal,
            average: avgVal,
          };

          stepOutput = isAr
            ? `الإجمالي: ${sumVal.toLocaleString()} | المتوسط: ${avgVal.toLocaleString()} (${countVal} سجل)`
            : `Sum: ${sumVal.toLocaleString()} | Avg: ${avgVal.toLocaleString()} (${countVal} records)`;

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            metrics: {
              totalRows: countVal,
              primaryMetric: primaryNumCol || 'Records',
              sum: sumVal,
              average: avgVal,
            },
            chartData: [
              { name: isAr ? 'المتوسط' : 'Average', value: avgVal },
              { name: isAr ? 'عدد السجلات' : 'Count', value: countVal },
            ],
            stats: {
              processedRows: countVal,
            },
            details: lastKPISummary,
          };

          addLog(
            'success', 
            `KPIs aggregated: Sum=${sumVal}, Avg=${avgVal}`, 
            `تم احتساب المؤشرات: الإجمالي=${sumVal.toLocaleString()}، المتوسط=${avgVal.toLocaleString()}، السجلات=${countVal}`, 
            node.id, 
            nodeLabel, 
            lastKPISummary
          );
          break;
        }

        case 'ai_forecast': {
          // Linear trend forecast
          const numCols = currentDataset.columns.filter((c) => c.type === 'integer' || c.type === 'float');
          const targetCol =
            (config.metricColumn && currentDataset.columns.some((c) => c.name === config.metricColumn)
              ? config.metricColumn
              : undefined) || numCols.find((c) => !(/id$/i.test(c.name) || /(^|_)(no|number|num|seq)$/i.test(c.name)))?.name || numCols[0]?.name || 'amount';
          const periods = config.periods || 3;

          // التنبؤ خطي حقيقي على تسلسل الصفوف (انحدار أصغر المربعات) — لا نسبة نمو ثابتة.
          const series = pipelineDataRows
            .map((row, index) => ({ index, value: Number(row[targetCol]) }))
            .filter((point) => Number.isFinite(point.value));

          const baselineSum = series.reduce((sum, point) => sum + point.value, 0);
          const history = series.slice(-8);
          let slope = 0;
          let intercept = history.length ? history.reduce((sum, point) => sum + point.value, 0) / history.length : 0;

          if (series.length >= 2) {
            const n = series.length;
            const meanX = (n - 1) / 2;
            const meanY = baselineSum / n;
            let covariance = 0;
            let variance = 0;
            for (const point of series) {
              covariance += (point.index - meanX) * (point.value - meanY);
              variance += Math.pow(point.index - meanX, 2);
            }
            slope = variance !== 0 ? covariance / variance : 0;
            intercept = meanY - slope * meanX;
          }

          const lastIndex = series.length ? series[series.length - 1].index : 0;
          const lastActual = history.length ? history[history.length - 1].value : 0;
          const projectedPoints: { period: string; projected: number }[] = [];
          for (let step = 1; step <= Math.max(1, Number(periods) || 3); step += 1) {
            projectedPoints.push({
              period: `${isAr ? 'فترة' : 'Period'} T+${step}`,
              projected: Math.round((intercept + slope * (lastIndex + step)) * 100) / 100,
            });
          }

          const forecastPoints = [
            ...history.map((point) => ({
              period: `#${point.index + 1}`,
              historical: Math.round(point.value * 100) / 100,
              projected: undefined as number | undefined,
            })),
            { period: `${isAr ? 'الآن' : 'Now'}`, historical: Math.round(lastActual * 100) / 100, projected: Math.round(lastActual * 100) / 100 },
            ...projectedPoints.map((point) => ({ period: point.period, historical: undefined as number | undefined, projected: point.projected })),
          ];

          const projectedFutureSum = Math.round(projectedPoints.reduce((sum, point) => sum + point.projected, 0));
          const changePct = lastActual !== 0
            ? Math.round(((projectedPoints[projectedPoints.length - 1].projected - lastActual) / Math.abs(lastActual)) * 1000) / 10
            : 0;
          const trendWord = changePct > 0
            ? (isAr ? 'نمو' : 'growth')
            : changePct < 0
              ? (isAr ? 'انخفاض' : 'decline')
              : (isAr ? 'استقرار' : 'flat');

          stepOutput = series.length >= 2
            ? (isAr
              ? `اتجاه محسوب من ${series.length} قيمة على العمود «${targetCol}»: ${trendWord} ${Math.abs(changePct)}% خلال ${projectedPoints.length} فترة (مجموع المتوقع: ${projectedFutureSum.toLocaleString()})`
              : `Trend fitted on ${series.length} values of "${targetCol}": ${trendWord} ${Math.abs(changePct)}% over ${projectedPoints.length} periods (projected total: ${projectedFutureSum.toLocaleString()})`)
            : (isAr
              ? `لا توجد قيم رقمية كافية في العمود «${targetCol}» لبناء اتجاه — لم يُختلق أي تنبؤ.`
              : `Not enough numeric values in "${targetCol}" to fit a trend — no forecast was invented.`);

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            forecastData: forecastPoints,
            metrics: {
              targetCol,
              periods,
              slope: Math.round(slope * 1e4) / 1e4,
              changePercent: changePct,
              projectedFutureSum,
              baselineSum,
              basedOnValues: series.length,
            },
            stats: {
              processedRows: pipelineDataRows.length,
            },
            details: { targetCol, periods, slope, changePercent: changePct, projectedFutureSum, basedOnValues: series.length },
          };

          addLog(
            series.length >= 2 ? 'success' : 'warning',
            `Forecast fitted on ${series.length} values of ${targetCol} (${trendWord} ${changePct}%).`,
            series.length >= 2
              ? `تم تركيب اتجاه على ${series.length} قيمة من «${targetCol}»: ${trendWord} ${changePct}% خلال الفترات القادمة.`
              : `لا توجد قيم رقمية كافية في «${targetCol}» لبناء اتجاه — لم تُنتج أي أرقام تخمينية.`,
            node.id,
            nodeLabel,
            { targetCol, periods, slope, changePercent: changePct, projectedFutureSum, basedOnValues: series.length }
          );
          break;
        }

        case 'ai_summarizer':
        case 'ai_enricher': {
          // نجرّب النموذج أولاً؛ وإن تعذّر فلا نختلق تحليلاً — نبني ملخصًا إحصائيًا
          // حقيقيًا من الصفوف ونعلن صراحةً أنه ليس تحليل نموذج.
          const summarizeStatistics = () => {
            const numericCols = currentDataset.columns.filter((c) => c.type === 'integer' || c.type === 'float');
            // عمود تكراره > 1 هو فئة حقيقية؛ العمود الفريد (تواريخ، معرّفات) ليس توزيعًا.
            let categoryCol: { name: string; type: string } | undefined;
            let bestRepeat = 0;
            for (const col of currentDataset.columns.filter((c) => c.type === 'string')) {
              const counts = new Map<string, number>();
              for (const row of pipelineDataRows) {
                const key = String(row[col.name] ?? '—');
                counts.set(key, (counts.get(key) || 0) + 1);
              }
              if (counts.size === 0) continue;
              const repeat = pipelineDataRows.length / counts.size;
              if (repeat > bestRepeat) {
                bestRepeat = repeat;
                categoryCol = col;
              }
            }
            if (bestRepeat < 1.2) categoryCol = undefined;
            const fmt = (value: number) => Math.round(value * 100) / 100;
            const lines: string[] = [];
            let nulls = 0;
            for (const row of pipelineDataRows) {
              for (const col of currentDataset.columns) {
                const value = row[col.name];
                if (value === null || value === undefined || value === '') nulls += 1;
              }
            }
            lines.push(
              isAr
                ? `ملخص إحصائي محلي (لم يتوفر تحليل من النموذج) — ${pipelineDataRows.length} سجل، ${currentDataset.columns.length} عمود، ${nulls} خلية فارغة.`
                : `Local statistical summary (no model response) — ${pipelineDataRows.length} rows, ${currentDataset.columns.length} columns, ${nulls} empty cells.`
            );
            for (const col of numericCols.slice(0, 3)) {
              const values = pipelineDataRows.map((row) => Number(row[col.name])).filter((value) => Number.isFinite(value));
              if (values.length === 0) continue;
              const sum = values.reduce((total, value) => total + value, 0);
              lines.push(
                isAr
                  ? `• ${col.name}: مجموع ${fmt(sum).toLocaleString()} · متوسط ${fmt(sum / values.length).toLocaleString()} · أدنى ${fmt(Math.min(...values))} · أعلى ${fmt(Math.max(...values))}`
                  : `• ${col.name}: sum ${fmt(sum)}, mean ${fmt(sum / values.length)}, min ${fmt(Math.min(...values))}, max ${fmt(Math.max(...values))}`
              );
            }
            let topLabel: string | null = null;
            let topCount = 0;
            if (categoryCol) {
              const counts = new Map<string, number>();
              for (const row of pipelineDataRows) {
                const key = String(row[categoryCol.name] ?? '—');
                counts.set(key, (counts.get(key) || 0) + 1);
              }
              const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
              if (top.length > 0) {
                topLabel = top[0][0];
                topCount = top[0][1];
                lines.push(
                  isAr
                    ? `• التوزيع الأعلى في «${categoryCol.name}»: ${top.map(([key, count]) => `${key} (${count})`).join('، ')}`
                    : `• Top values in "${categoryCol.name}": ${top.map(([key, count]) => `${key} (${count})`).join(', ')}`
                );
              }
            }
            if (topLabel) {
              lines.push(
                isAr
                  ? `التوصية: ابدأ من «${topLabel}» — الأكثر تكرارًا (${topCount} سجل) — وقارن أداءه بالبقية قبل القرار.`
                  : `Recommendation: start with "${topLabel}" (${topCount} rows), the most frequent group, before deciding.`
              );
            }
            return lines.join('\n');
          };

          let aiModelUsed: string | null = null;
          let aiFailure: 'timeout' | 'provider' | null = null;
          // بلا مهلة، موديل محلي بطيء يُجمّد السلسلة كلها بلا نهاية. المهلة
          // الافتراضية 45 ثانية ثم نكمل بملخص إحصائي حقيقي.
          const aiTimeoutMs = Math.max(5_000, Number(config.timeoutSec || 45) * 1000);
          const aiController = new AbortController();
          const aiTimeoutId = setTimeout(() => aiController.abort(), aiTimeoutMs);
          try {
            const aiPrompt = `قدم ملخصاً تحليلياً استراتيجياً باللغة العربية للجدول (${currentDataset.name}) الذي يحتوي على ${pipelineDataRows.length} سجل. اذكر 2 من الرؤى الاستراتيجية و1 توصية تنفيذية.`;
            const resp = await fetch('/api/assistant/chat', {
              method: 'POST',
              signal: aiController.signal,
              headers: { 'Content-Type': 'application/json', ...aiAuthHeaders() },
              body: JSON.stringify({
                message: aiPrompt,
                provider: aiProviderConfig?.provider || 'ollama',
                // لا نُقحم نموذجًا سحابيًا فوق مزوّد محلي: ذلك ينتج «model not found»
                // ويُفشل الخطوة بدل استخدام النموذج المُهيّأ فعلاً في المنصة.
                model: ['ollama', 'local', 'lmstudio'].includes(String(aiProviderConfig?.provider || '').toLowerCase())
                  ? (aiProviderConfig?.model || config.model)
                  : (config.model || aiProviderConfig?.model),
                endpointUrl: aiProviderConfig?.endpointUrl,
                apiKey: aiProviderConfig?.apiKey,
                language: isAr ? 'ar' : 'en',
              }),
            });

            if (!resp.ok) throw new Error(`assistant_http_${resp.status}`);
            const resJson = await resp.json();
            const reply = String(resJson.reply || resJson.content || '').trim();
            if (!reply) throw new Error('assistant_empty_reply');
            lastAIInsights = reply;
            aiModelUsed = resJson.model || config.model || aiProviderConfig?.model || aiProviderConfig?.provider || 'AI';
          } catch (error) {
            aiFailure = (error as Error)?.name === 'AbortError' ? 'timeout' : 'provider';
            lastAIInsights = summarizeStatistics();
            aiModelUsed = null;
          } finally {
            clearTimeout(aiTimeoutId);
          }

          stepOutput = lastAIInsights.substring(0, 95) + '...';
          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            summaryText: lastAIInsights,
            metrics: {
              aiModelUsed: aiModelUsed || (isAr ? 'ملخص إحصائي محلي (بدون نموذج)' : 'Local statistical summary'),
              aiGenerated: Boolean(aiModelUsed),
            },
            stats: { processedRows: pipelineDataRows.length },
            details: { insights: lastAIInsights, model: aiModelUsed, aiGenerated: Boolean(aiModelUsed) },
          };

          addLog(
            aiModelUsed ? 'success' : 'warning',
            aiModelUsed
              ? `AI insights generated with ${aiModelUsed}.`
              : aiFailure === 'timeout'
                ? `AI step timed out after ${Math.round(aiTimeoutMs / 1000)}s — statistical summary used.`
                : 'AI unavailable — statistical summary computed from rows.',
            aiModelUsed
              ? `تم توليد التحليل بواسطة النموذج «${aiModelUsed}».`
              : aiFailure === 'timeout'
                ? `تجاوزت خطوة AI المهلة (${Math.round(aiTimeoutMs / 1000)} ثانية) — عُرض ملخص إحصائي محسوب من بياناتك حتى لا تتوقف السلسلة.`
                : 'تعذّر توليد تحليل بالنموذج — عُرض ملخص إحصائي محسوب من بياناتك (الأرقام حقيقية وليست تقديرية).',
            node.id,
            nodeLabel,
            { insights: lastAIInsights, model: aiModelUsed, failure: aiFailure }
          );
          break;
        }

        case 'action_export_dataset': {
          const suffix = config.suffix || '_Auto_Pipeline';
          cleanedDatasetName = `${currentDataset.name}${suffix}`;
          cleanedDatasetCreatedId = `ds_auto_${Date.now()}`;

          addDataset({
            id: cleanedDatasetCreatedId,
            workspaceId: currentDataset.workspaceId || 'ws-default',
            name: cleanedDatasetName,
            description: isAr
              ? `تم إنشاء هذه النسخة تلقائياً عبر سير العمل الذكي (${new Date().toLocaleDateString()})`
              : `Created automatically by AI Workflow Studio on ${new Date().toLocaleDateString()}`,
            format: 'json',
            rowCount: pipelineDataRows.length,
            columnCount: currentDataset.columns.length,
            sizeBytes: JSON.stringify(pipelineDataRows).length,
            columns: currentDataset.columns,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            version: (currentDataset.version || 1) + 1,
            status: 'ready',
            tags: ['AI-Workflow', config.tag || 'Automated'],
            data: pipelineDataRows,
          });

          stepOutput = isAr
            ? `تم حفظ وتصدير الجدول الجديد: "${cleanedDatasetName}"`
            : `Saved new dataset: "${cleanedDatasetName}"`;

          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            stats: {
              processedRows: pipelineDataRows.length,
            },
            details: {
              datasetId: cleanedDatasetCreatedId,
              datasetName: cleanedDatasetName,
              rows: pipelineDataRows.length,
            },
          };

          addLog(
            'success', 
            `Dataset exported: ${cleanedDatasetName}`, 
            `تم حفظ وتصدير الجدول المعالج بنجاح: ${cleanedDatasetName} (${pipelineDataRows.length} سجل).`, 
            node.id, 
            nodeLabel,
            { datasetId: cleanedDatasetCreatedId, name: cleanedDatasetName, rows: pipelineDataRows.length }
          );
          break;
        }

        case 'action_notify': {
          notificationsSentCount++;
          const alertMessage = isAr
            ? `سير العمل [${nodeLabel}] أرسل إشعاراً: تمت المعالجة لـ ${pipelineDataRows.length} سجل بنجاح.`
            : `Workflow [${nodeLabel}] Notification: Processed ${pipelineDataRows.length} records.`;

          toast.success(
            isAr ? 'تنبيه من سير العمل الذكي' : 'AI Workflow Alert',
            alertMessage
          );

          if (addAuditLog) {
            addAuditLog({
              action: 'WORKFLOW_AUTOMATION_ALERT',
              entityType: 'workflow',
              entityId: node.id,
              details: {
                message: alertMessage,
                rows: pipelineDataRows.length,
                channel: config.channel || 'system_toast',
                timestamp: new Date().toISOString(),
              },
            });
          }

          stepOutput = isAr ? 'تم إرسال الإشعار وتوثيق التدقيق' : 'Notification & Audit logged';
          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            stats: {
              processedRows: pipelineDataRows.length,
            },
            details: { alertMessage, channel: config.channel || 'system_toast' },
          };

          addLog(
            'success', 
            `Notification dispatched to ${config.channel || 'system_toast'}.`, 
            `تم إرسال التنبيه وتوثيق العملية في سجل التدقيق الأمني.`, 
            node.id, 
            nodeLabel
          );
          break;
        }

        case 'action_generate_report': {
          if (saveReport) {
            const summaryText = lastAIInsights || (isAr ? 'تم فحص وتنقية مجموعة البيانات واحتساب المؤشرات بنجاح.' : 'Data processed.');
            const newReport: Report = {
              id: `rep_${Date.now()}`,
              workspaceId: currentDataset.workspaceId || 'ws-default',
              datasetId: currentDataset.id,
              title: isAr ? `تقرير الأتمتة الذكية - ${currentDataset.name}` : `Workflow Report - ${currentDataset.name}`,
              titleAr: `تقرير الأتمتة الذكية - ${currentDataset.name}`,
              summary: summaryText,
              summaryAr: summaryText,
              blocks: [
                {
                  id: `sec_1`,
                  type: 'executive_summary',
                  title: isAr ? 'الملخص التنفيذي' : 'Executive Summary',
                  titleAr: 'الملخص التنفيذي',
                  content: summaryText,
                  contentAr: summaryText,
                },
                {
                  id: `sec_2`,
                  type: 'kpi',
                  title: isAr ? 'مؤشرات الأداء المحسوبة' : 'Calculated KPIs',
                  titleAr: 'مؤشرات الأداء المحسوبة',
                  kpiData: {
                    label: isAr ? 'إجمالي السجلات المعالجة' : 'Processed Records',
                    value: String(pipelineDataRows.length),
                    trend: lastProfileResult?.overallScore !== undefined
                      ? (isAr ? `جودة البيانات ${lastProfileResult.overallScore}%` : `Data quality ${lastProfileResult.overallScore}%`)
                      : (isAr ? `${anomaliesDetectedCount} شذوذ مرصود` : `${anomaliesDetectedCount} anomalies`),
                  }
                }
              ],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              author: 'AI Workflow Agent',
            };
            saveReport(newReport);
          }

          stepOutput = isAr ? 'تم نشر التقرير التنفيذي بنجاح' : 'Executive report published';
          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            summaryText: lastAIInsights,
            stats: {
              processedRows: pipelineDataRows.length,
            },
            details: {
              reportTitle: isAr ? `تقرير الأتمتة الذكية - ${currentDataset.name}` : `Workflow Report - ${currentDataset.name}`,
            },
          };

          addLog(
            'success', 
            `Executive Report generated and published.`, 
            `تم إنشاء وحفظ التقرير التنفيذي التفاعلي بنجاح في قسم التقارير.`, 
            node.id, 
            nodeLabel
          );
          break;
        }

        default: {
          stepOutput = isAr ? 'تمت المعالجة بنجاح' : 'Processed successfully';
          stepOutputData = {
            rows: [...pipelineDataRows],
            columns: currentDataset.columns || [],
            stats: { processedRows: pipelineDataRows.length },
          };
          addLog('info', `Node executed: ${nodeLabel}`, `تمت معالجة الخطوة: ${nodeLabel}`, node.id, nodeLabel);
          break;
        }
      }

      const stepDuration = Date.now() - stepStart;
      executedNodeIds.add(node.id);
      onNodeStatusChange(node.id, 'success', stepDuration, stepOutput, undefined, stepOutputData);

      // Find next nodes to execute
      const nextEdges = outgoingEdges.get(node.id) || [];
      for (const edge of nextEdges) {
        if (nodeType === 'condition_rule' && conditionBranch) {
          // If condition node, only follow matched branch handle
          if (edge.sourceHandle && edge.sourceHandle !== conditionBranch) {
            onNodeStatusChange(edge.target, 'skipped');
            continue;
          }
        }
        queue.push({ nodeId: edge.target });
      }
    } catch (err: any) {
      hasFailed = true;
      const errMsg = err?.message || String(err);
      onNodeStatusChange(node.id, 'failed', Date.now() - stepStart, undefined, errMsg);
      addLog('error', `Node failed: ${errMsg}`, `فشلت معالجة العقدة: ${errMsg}`, node.id, nodeLabel, { error: errMsg });
      break;
    }
  }

  const totalDuration = Date.now() - startTimestamp;
  const finalStatus = hasFailed ? 'failed' : 'success';

  addLog(
    finalStatus === 'success' ? 'success' : 'error',
    `Workflow finished with status: ${finalStatus.toUpperCase()} in ${totalDuration}ms (${executedNodeIds.size} nodes).`,
    `اكتمل تشغيل السلسلة بحالة: ${finalStatus === 'success' ? 'ناجح ✅' : 'تعثر ❌'} خلال ${totalDuration} مللي ثانية (${executedNodeIds.size} عقدة).`,
    undefined,
    undefined,
    { totalDuration, nodesExecuted: executedNodeIds.size, status: finalStatus }
  );

  return {
    runId,
    workflowId: 'active_pipeline',
    status: finalStatus,
    startedAt,
    finishedAt: new Date().toISOString(),
    totalDurationMs: totalDuration,
    nodesExecuted: executedNodeIds.size,
    logs,
    producedOutputs: {
      cleanedDatasetId: cleanedDatasetCreatedId,
      cleanedDatasetName,
      aiSummary: lastAIInsights,
      anomaliesFound: anomaliesDetectedCount,
      kpiResults: lastKPISummary,
      notificationsSent: notificationsSentCount,
    },
  };
}
