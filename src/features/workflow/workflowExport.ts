/**
 * تصدير مخرجات سير العمل — طبقة واحدة يستخدمها لوحة المخرجات وسجل التشغيل.
 *
 * المشكلة التي تعالجها: كانت المخرجات محبوسة داخل الواجهة (أيقونة CSV صغيرة
 * في تبويب الجدول فقط). هنا تصدير حقيقي: CSV، Excel بعدة أوراق، JSON، تقرير
 * HTML قابل للطباعة/PDF، وصورة PNG لأي رسم.
 *
 * كل الأرقام تأتي من صفوف التشغيل نفسها — لا رقم مكتوب يدويًا ولا ملخص مُفترض.
 */
import * as XLSX from 'xlsx';

export interface ExportColumn {
  name: string;
  type?: string;
}

export interface ExportSheet {
  name: string;
  columns: ExportColumn[];
  rows: Record<string, any>[];
}

const sanitizeName = (value: string, fallback = 'output') =>
  (value || fallback)
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60) || fallback;

const sheetName = (value: string, used: Set<string>) => {
  let base = (value || 'Sheet').replace(/[\\/:*?[\]|]+/g, ' ').trim().slice(0, 28) || 'Sheet';
  let candidate = base;
  let index = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 25)}_${index++}`;
  }
  used.add(candidate);
  return candidate;
};

/** Ensure a column list exists even when a node returned rows without metadata. */
export function inferColumns(rows: Record<string, any>[] = [], columns?: ExportColumn[]): ExportColumn[] {
  if (columns && columns.length > 0) return columns;
  if (rows.length === 0) return [];
  const keys: string[] = [];
  // Scan several rows: real datasets have optional fields that only appear later.
  for (const row of rows.slice(0, 50)) {
    for (const key of Object.keys(row || {})) {
      if (!keys.includes(key)) keys.push(key);
    }
  }
  return keys.map((name) => ({ name, type: typeof rows[0]?.[name] === 'number' ? 'number' : 'string' }));
}

export function toCsv(columns: ExportColumn[], rows: Record<string, any>[]): string {
  const cols = inferColumns(rows, columns);
  const escape = (value: any) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.map((c) => escape(c.name)).join(',')];
  for (const row of rows) {
    lines.push(cols.map((c) => escape(row?.[c.name])).join(','));
  }
  // BOM keeps Arabic columns readable when Excel opens the file directly.
  return `\ufeff${lines.join('\r\n')}`;
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(filename: string, content: string, mime: string): void {
  downloadBlob(filename, new Blob([content], { type: `${mime};charset=utf-8` }));
}

export function exportRowsCsv(baseName: string, columns: ExportColumn[], rows: Record<string, any>[]): boolean {
  if (!rows.length) return false;
  downloadText(`${sanitizeName(baseName)}.csv`, toCsv(columns, rows), 'text/csv');
  return true;
}

export function exportJson(baseName: string, payload: unknown): void {
  downloadText(`${sanitizeName(baseName)}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

/** Real Excel workbook (xlsx) — one sheet per node when exporting a whole run. */
export function exportWorkbook(baseName: string, sheets: ExportSheet[]): boolean {
  const usable = sheets.filter((sheet) => sheet.rows.length > 0 && inferColumns(sheet.rows, sheet.columns).length > 0);
  if (usable.length === 0) return false;
  const workbook = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const sheet of usable) {
    const cols = inferColumns(sheet.rows, sheet.columns);
    const aoa: any[][] = [cols.map((c) => c.name), ...sheet.rows.map((row) => cols.map((c) => row?.[c.name] ?? ''))];
    const worksheet = XLSX.utils.aoa_to_sheet(aoa);
    worksheet['!cols'] = cols.map((c) => ({ wch: Math.max(12, Math.min(38, c.name.length + 6)) }));
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName(sheet.name, used));
  }
  XLSX.writeFile(workbook, `${sanitizeName(baseName)}.xlsx`);
  return true;
}

/** Snapshot a chart card (title + svg) to PNG via the same renderer used by dashboards. */
export async function exportElementPng(element: HTMLElement | null, baseName: string, background = '#161616'): Promise<boolean> {
  if (!element) return false;
  const html2canvas = (await import('html2canvas-pro')).default;
  const canvas = await html2canvas(element, { backgroundColor: background, scale: 2, useCORS: true, logging: false });
  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  if (!blob) return false;
  downloadBlob(`${sanitizeName(baseName)}.png`, blob);
  return true;
}

// ---------------------------------------------------------------------------
// تقرير مخرجات السلسلة (HTML قابل للطباعة → PDF من المتصفح)
// ---------------------------------------------------------------------------
export interface ReportNode {
  id: string;
  label: string;
  type: string;
  status: string;
  durationMs?: number;
  output?: string;
  error?: string;
  summaryText?: string;
  metrics?: Record<string, any>;
  columns?: ExportColumn[];
  rows?: Record<string, any>[];
}

export interface ReportInput {
  workflowName: string;
  datasetName?: string;
  runAt: string;
  status: string;
  durationMs: number;
  nodesExecuted: number;
  isAr?: boolean;
  nodes: ReportNode[];
  aiSummary?: string;
}

const escapeHtml = (value: any) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const MAX_REPORT_ROWS = 150;

function metricsTable(metrics: Record<string, any> | undefined, isAr: boolean): string {
  if (!metrics) return '';
  const entries = Object.entries(metrics).filter(([, value]) => value !== null && typeof value !== 'object');
  if (entries.length === 0) return '';
  return `<table class="metrics"><tbody>${entries
    .map(([key, value]) => `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join('')}</tbody></table>`;
}

function dataTable(node: ReportNode, isAr: boolean): string {
  const rows = node.rows || [];
  if (rows.length === 0) return '';
  const cols = inferColumns(rows, node.columns);
  const shown = rows.slice(0, MAX_REPORT_ROWS);
  const head = cols.map((c) => `<th>${escapeHtml(c.name)}</th>`).join('');
  const body = shown
    .map((row) => `<tr>${cols.map((c) => `<td>${escapeHtml(row?.[c.name])}</td>`).join('')}</tr>`)
    .join('');
  const note = rows.length > shown.length
    ? `<p class="note">${isAr
      ? `يُعرض ${shown.length} صفًا من ${rows.length} — الملف الكامل عبر تصدير Excel/CSV.`
      : `Showing ${shown.length} of ${rows.length} rows — full data via Excel/CSV export.`}</p>`
    : '';
  return `<table class="data"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${note}`;
}

export function buildWorkflowReportHtml(input: ReportInput): string {
  const isAr = input.isAr !== false;
  const sections = input.nodes
    .map((node, index) => {
      const rowsCount = node.rows?.length || 0;
      return `<section class="node ${node.status === 'failed' ? 'failed' : ''}">
        <div class="node-head">
          <span class="node-no">${index + 1}</span>
          <div class="node-title">
            <h2>${escapeHtml(node.label)}</h2>
            <span class="node-meta">${escapeHtml(node.type)}${node.durationMs !== undefined ? ` · ${node.durationMs}ms` : ''}${
              rowsCount ? ` · ${rowsCount} ${isAr ? 'سجل' : 'rows'}` : ''
            }</span>
          </div>
          <span class="badge ${node.status === 'success' ? 'ok' : node.status === 'failed' ? 'bad' : 'idle'}">
            ${node.status === 'success' ? (isAr ? 'ناجح' : 'Success') : node.status === 'failed' ? (isAr ? 'فشل' : 'Failed') : node.status}
          </span>
        </div>
        ${node.output ? `<p class="summary">${escapeHtml(node.output)}</p>` : ''}
        ${node.error ? `<pre class="error">${escapeHtml(node.error)}</pre>` : ''}
        ${node.summaryText && node.summaryText !== node.output ? `<div class="ai">${escapeHtml(node.summaryText)}</div>` : ''}
        ${metricsTable(node.metrics, isAr)}
        ${dataTable(node, isAr)}
      </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(input.workflowName)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #161616; background: #fff; margin: 0; padding: 26px; line-height: 1.65; }
  header { border-bottom: 3px solid #0f62fe; padding-bottom: 12px; margin-bottom: 18px; }
  h1 { font-size: 23px; margin: 0 0 4px; }
  .subtitle { color: #0f62fe; font-size: 13px; margin: 0; }
  .meta { color: #6f6f6f; font-size: 11.5px; margin-top: 6px; }
  .kpis { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
  .kpi { border: 1px solid #e0e0e0; padding: 8px 12px; min-width: 130px; }
  .kpi span { display: block; font-size: 10.5px; color: #6f6f6f; }
  .kpi strong { font-size: 16px; }
  .ai-summary { background: #f4f4f4; border-inline-start: 4px solid #8a3ffc; padding: 12px 14px; font-size: 13px; margin-bottom: 18px; white-space: pre-wrap; }
  .node { border: 1px solid #e0e0e0; padding: 12px 14px; margin-bottom: 14px; page-break-inside: avoid; }
  .node.failed { border-color: #da1e28; }
  .node-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .node-no { background: #0f62fe; color: #fff; width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; }
  .node-title { flex: 1; }
  .node-title h2 { font-size: 15px; margin: 0; }
  .node-meta { font-size: 10.5px; color: #6f6f6f; font-family: ui-monospace, monospace; }
  .badge { font-size: 10.5px; padding: 2px 8px; border: 1px solid #c6c6c6; }
  .badge.ok { color: #0e6027; border-color: #a7f0ba; background: #defbe6; }
  .badge.bad { color: #a2191f; border-color: #ffb3b8; background: #fff1f1; }
  .summary { font-size: 12.5px; margin: 8px 0; }
  .error { background: #fff1f1; color: #a2191f; padding: 8px; font-size: 11px; white-space: pre-wrap; }
  .ai { background: #f6f2ff; border-inline-start: 3px solid #8a3ffc; padding: 8px 10px; font-size: 12px; margin: 8px 0; white-space: pre-wrap; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  table.metrics { margin: 8px 0; }
  table.metrics th { width: 40%; text-align: start; background: #f4f4f4; }
  table th, table td { border: 1px solid #e0e0e0; padding: 3px 7px; text-align: start; }
  table.data { margin-top: 8px; }
  table.data thead th { background: #f4f4f4; position: static; }
  table.data tbody tr:nth-child(even) { background: #fafafa; }
  .note { font-size: 10px; color: #6f6f6f; margin: 4px 0 0; }
  footer { margin-top: 18px; border-top: 1px solid #e0e0e0; padding-top: 6px; font-size: 10px; color: #8d8d8d; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(input.workflowName)}</h1>
    <p class="subtitle">${isAr ? 'تقرير مخرجات سير العمل' : 'Workflow output report'}</p>
    <p class="meta">
      ${isAr ? 'التشغيل' : 'Run'}: ${escapeHtml(input.runAt)} ·
      ${isAr ? 'المجموعة' : 'Dataset'}: ${escapeHtml(input.datasetName || '—')} ·
      ${isAr ? 'المدة' : 'Duration'}: ${input.durationMs}ms ·
      ${isAr ? 'الخطوات' : 'Steps'}: ${input.nodesExecuted}
    </p>
  </header>
  <div class="kpis">
    <div class="kpi"><span>${isAr ? 'حالة التشغيل' : 'Status'}</span><strong>${input.status === 'success' ? (isAr ? 'ناجح ✅' : 'Success') : (isAr ? 'تعثر ❌' : 'Failed')}</strong></div>
    <div class="kpi"><span>${isAr ? 'الخطوات المنفذة' : 'Steps executed'}</span><strong>${input.nodesExecuted}</strong></div>
    <div class="kpi"><span>${isAr ? 'المدة الكلية' : 'Total duration'}</span><strong>${input.durationMs}ms</strong></div>
  </div>
  ${input.aiSummary ? `<div class="ai-summary"><strong>${isAr ? 'الملخص التنفيذي' : 'Executive summary'}:</strong><br/>${escapeHtml(input.aiSummary)}</div>` : ''}
  ${sections || `<p>${isAr ? 'لا توجد خطوات منفذة في هذا التشغيل.' : 'No executed steps in this run.'}</p>`}
  <footer>${isAr
    ? 'أُنشئ من منصة التحليلات — كل الأرقام والجداول مستخرجة من صفوف التشغيل الفعلية.'
    : 'Generated by the analytics platform — every number and table comes from actual run rows.'}</footer>
</body>
</html>`;
}

/**
 * عرض التقرير للطباعة / الحفظ PDF.
 * نفتح عنوان blob في تبويب جديد بدل document.write في نافذة فارغة (الأخير
 * يمحو محتوى التبويب الحالي في بعض المتصفحات ويُفقد نتائج السلسلة).
 * إن مَنع المتصفح النوافذ المنبثقة يُنزّل الملف بدل لا شيء.
 */
export function openPrintableReport(html: string, fileBase = 'workflow_report'): boolean {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const win = window.open(url, '_blank');
    if (!win) {
      URL.revokeObjectURL(url);
      downloadText(`${sanitizeName(fileBase)}.html`, html, 'text/html');
      return false;
    }
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch { /* يمكن للمستخدم الطباعة يدوياً من التبويب المفتوح */ }
    }, 900);
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
    return true;
  } catch {
    URL.revokeObjectURL(url);
    downloadText(`${sanitizeName(fileBase)}.html`, html, 'text/html');
    return false;
  }
}
