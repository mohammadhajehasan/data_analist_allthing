/**
 * Standalone report export.
 *
 * The reports page could only print the whole application shell (no print
 * styles existed) or download raw JSON. This builds a self-contained HTML
 * document — charts are drawn as inline SVG from the chapter's real series, so
 * the file works offline, in Word, and when printed to PDF.
 */
import type { DataStory, DataStoryChapter } from '../types';
import type { GroundingReport } from './reportGrounding';

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const fmt = (value: number): string =>
  Number.isFinite(value)
    ? value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : '0';

interface Point {
  name: string;
  value: number;
}

function chapterPoints(chapter: DataStoryChapter): Point[] {
  const rows = Array.isArray(chapter.chartData) ? chapter.chartData : [];
  const xKey = chapter.xAxis || 'name';
  const yKey = chapter.yAxis || 'value';
  return rows
    .map(row => {
      const rawName = row?.[xKey] ?? row?.name ?? row?.label;
      const rawValue = row?.[yKey] ?? row?.value ?? row?.amount;
      const value = typeof rawValue === 'number' ? rawValue : parseFloat(String(rawValue ?? '').replace(/[^0-9.-]/g, ''));
      if (rawName === undefined || rawName === null || String(rawName).trim() === '') return null;
      if (!Number.isFinite(value)) return null;
      return { name: String(rawName), value };
    })
    .filter((p): p is Point => p !== null)
    .slice(0, 16);
}

const SVG_W = 640;
const SVG_H = 280;

function barSvg(points: Point[]): string {
  const max = Math.max(...points.map(p => Math.abs(p.value)), 1);
  const padL = 60;
  const padB = 62;
  const padT = 16;
  const plotW = SVG_W - padL - 16;
  const plotH = SVG_H - padB - padT;
  const slot = plotW / points.length;
  const barW = Math.max(8, Math.min(52, slot * 0.6));
  const bars = points.map((p, i) => {
    const h = Math.max(1, (Math.abs(p.value) / max) * plotH);
    const x = padL + i * slot + (slot - barW) / 2;
    const y = padT + plotH - h;
    const label = escapeHtml(p.name.length > 14 ? `${p.name.slice(0, 13)}…` : p.name);
    return `
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="#0f62fe" />
      <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" font-size="9" text-anchor="middle" fill="#161616">${escapeHtml(fmt(p.value))}</text>
      <text x="${(x + barW / 2).toFixed(1)}" y="${(padT + plotH + 14).toFixed(1)}" font-size="9" text-anchor="end" fill="#525252" transform="rotate(-25 ${(x + barW / 2).toFixed(1)} ${(padT + plotH + 14).toFixed(1)})">${label}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${SVG_W} ${SVG_H}" width="100%" role="img" aria-label="bar chart">
    <line x1="${padL}" y1="${padT + plotH}" x2="${SVG_W - 16}" y2="${padT + plotH}" stroke="#8d8d8d" />
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#8d8d8d" />
    ${bars}
  </svg>`;
}

function lineSvg(points: Point[], area: boolean): string {
  const max = Math.max(...points.map(p => Math.abs(p.value)), 1);
  const padL = 60;
  const padT = 16;
  const padB = 34;
  const plotW = SVG_W - padL - 20;
  const plotH = SVG_H - padB - padT;
  const step = points.length > 1 ? plotW / (points.length - 1) : 0;
  const coords = points.map((p, i) => {
    const x = padL + i * step;
    const y = padT + plotH - (Math.abs(p.value) / max) * plotH;
    return { x, y, p };
  });
  const path = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const fillPath = `${path} L${(padL + plotW).toFixed(1)},${(padT + plotH).toFixed(1)} L${padL},${(padT + plotH).toFixed(1)} Z`;
  return `<svg viewBox="0 0 ${SVG_W} ${SVG_H}" width="100%" role="img" aria-label="line chart">
    <line x1="${padL}" y1="${padT + plotH}" x2="${SVG_W - 20}" y2="${padT + plotH}" stroke="#8d8d8d" />
    ${area ? `<path d="${fillPath}" fill="rgba(15,98,254,0.18)" stroke="none" />` : ''}
    <path d="${path}" fill="none" stroke="#0f62fe" stroke-width="2.5" />
    ${coords.map(c => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="#0f62fe" />
      <text x="${c.x.toFixed(1)}" y="${(padT + plotH + 16).toFixed(1)}" font-size="9" text-anchor="middle" fill="#525252">${escapeHtml(c.p.name.length > 10 ? c.p.name.slice(0, 9) : c.p.name)}</text>`).join('')}
  </svg>`;
}

function pieSvg(points: Point[]): string {
  const total = points.reduce((sum, p) => sum + Math.abs(p.value), 0) || 1;
  const colors = ['#0f62fe', '#009d9a', '#8a3ffc', '#ee5396', '#24a148', '#ff832b', '#1192e8', '#fa4d56'];
  const cx = 190;
  const cy = SVG_H / 2;
  const r = 105;
  let angle = -Math.PI / 2;
  const slices = points.map((p, i) => {
    const share = Math.abs(p.value) / total;
    const end = angle + share * Math.PI * 2;
    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(end);
    const y2 = cy + r * Math.sin(end);
    const large = share > 0.5 ? 1 : 0;
    const path = points.length === 1
      ? ''
      : `M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 ${large} 1 ${x2.toFixed(1)},${y2.toFixed(1)} Z`;
    angle = end;
    return `<path d="${path}" fill="${colors[i % colors.length]}" stroke="#ffffff" stroke-width="1" />`;
  }).join('');
  const legend = points.map((p, i) => `
    <rect x="350" y="${28 + i * 22}" width="10" height="10" fill="${colors[i % colors.length]}" />
    <text x="366" y="${37 + i * 22}" font-size="10" fill="#161616">${escapeHtml(p.name)} — ${escapeHtml(fmt(p.value))}</text>`).join('');
  return `<svg viewBox="0 0 ${SVG_W} ${SVG_H}" width="100%" role="img" aria-label="pie chart">${slices}${legend}</svg>`;
}

function chartSvg(chapter: DataStoryChapter): string {
  const points = chapterPoints(chapter);
  if (points.length === 0) {
    return `<p class="chart-empty">لا توجد نقاط بيانات محسوبة لهذا الرسم.</p>`;
  }
  const type = chapter.chartType || 'bar';
  if (type === 'pie') return pieSvg(points);
  if (type === 'line' || type === 'area') return lineSvg(points, type !== 'line');
  return barSvg(points);
}

/**
 * Word opens the same document, but drops inline <svg> from HTML files. For the
 * .doc export the chart is therefore rendered as its data table, so the numbers
 * a chapter was generated from are never lost in Word.
 */
function chartTable(chapter: DataStoryChapter, isAr: boolean): string {
  const points = chapterPoints(chapter);
  if (points.length === 0) {
    return `<p class="chart-empty">${isAr ? 'لا توجد نقاط بيانات محسوبة لهذا الرسم.' : 'No computed data points for this chart.'}</p>`;
  }
  const yLabel = escapeHtml(chapter.yAxis || (isAr ? 'القيمة' : 'Value'));
  const xLabel = escapeHtml(chapter.xAxis || (isAr ? 'البند' : 'Item'));
  return `<table class="chart-data">
    <thead><tr><th>${xLabel}</th><th>${yLabel}</th></tr></thead>
    <tbody>${points.map(p => `<tr><td>${escapeHtml(p.name)}</td><td>${escapeHtml(fmt(p.value))}</td></tr>`).join('')}</tbody>
  </table>`;
}

export interface ReportHtmlOptions {
  /** Render chart data as a table instead of inline SVG (Word drops SVG). */
  forWord?: boolean;
  /**
   * نتيجة فحص الأرقام. تُطبع كملحق في الملف المصدّر حتى لا يبدو التقرير
   * مُتحقَّقًا منه بينما بعض أرقامه بلا أصل في حسابات المجموعة.
   */
  grounding?: GroundingReport | null;
}

/**
 * Complete standalone HTML document for one data story.
 */
export function buildReportHtml(
  story: DataStory,
  language: 'ar' | 'en' = 'ar',
  options: ReportHtmlOptions = {},
): string {
  const isAr = language === 'ar';
  const chapters = story.chapters || story.sections || [];
  const pick = (ar?: string, en?: string) => (isAr ? (ar || en || '') : (en || ar || ''));
  const summary = pick(story.executiveSummaryAr, story.executiveSummary);
  const recommendations = isAr
    ? (story.recommendationsAr?.length ? story.recommendationsAr : story.recommendations || [])
    : (story.recommendations?.length ? story.recommendations : story.recommendationsAr || []);

  const grounding = options.grounding;
  const groundingHtml = grounding
    ? `<section class="grounding">
        <h2>${isAr ? 'التحقق الرقمي — فحص آلي' : 'Number check — automated'}</h2>
        <p>${isAr
          ? `وُجد ${grounding.supported} من ${grounding.checked} في حسابات المجموعة (عدد الصفوف: ${grounding.rowsUsed.toLocaleString('en-US')}) — جمع، متوسط، وسيط، أدنى/أقصى، أحجام مجموعات وحصص. المطابقة تعني أن الرقم موجود في حساباتك، لا أن الجملة التي ورد فيها صحيحة.`
          : `${grounding.supported} of ${grounding.checked} numbers were found in the computations over ${grounding.rowsUsed.toLocaleString('en-US')} rows (sum, mean, median, min/max, group counts and shares). A match means the number exists in your data, not that the sentence using it is correct.`}</p>
        ${grounding.unsupported.length === 0
          ? `<p class="grounding-ok">${isAr ? 'لم يُعثر على رقم بلا أصل في الحسابات.' : 'No number was left without a computed origin.'}</p>`
          : `<p class="grounding-warn">${isAr ? 'أرقام لم تُطابق أي حساب — راجعها قبل النشر:' : 'Numbers with no computed origin — review before publishing:'}</p>
             <ul>${grounding.unsupported.map(flag => `<li><strong>${escapeHtml(flag.raw)}${flag.percent ? '%' : ''}</strong> — ${escapeHtml(flag.chapter)} <span class="grounding-context">${escapeHtml(flag.context)}</span></li>`).join('')}</ul>`}
      </section>`
    : '';

  const chapterHtml = chapters.map((chapter, index) => {
    const title = pick(chapter.titleAr, chapter.title);
    const narrative = pick(chapter.narrativeAr, chapter.narrative);
    const insights = isAr
      ? (chapter.insightsAr?.length ? chapter.insightsAr : chapter.insights || [])
      : (chapter.insights?.length ? chapter.insights : chapter.insightsAr || []);
    const takeaway = pick(chapter.takeawayAr, chapter.takeaway);
    const metric = chapter.keyMetric
      ? `<div class="metric"><span class="metric-label">${escapeHtml(chapter.keyMetric.labelAr || chapter.keyMetric.label)}</span>
         <strong>${escapeHtml(chapter.keyMetric.value)}</strong>
         ${chapter.keyMetric.context ? `<span class="metric-context">${escapeHtml(chapter.keyMetric.context)}</span>` : ''}</div>`
      : '';
    const insightHtml = insights.length
      ? `<ul class="insights">${insights.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
      : '';
    return `<section class="chapter">
      <div class="chapter-head"><span class="chapter-no">${index + 1}</span><h2>${escapeHtml(title)}</h2>${metric}</div>
      <p class="narrative">${escapeHtml(narrative)}</p>
      ${insightHtml}
      ${takeaway ? `<p class="takeaway"><strong>${isAr ? 'الخلاصة الإجرائية:' : 'Takeaway:'}</strong> ${escapeHtml(takeaway)}</p>` : ''}
      <figure class="chart">
        ${options.forWord ? chartTable(chapter, isAr) : chartSvg(chapter)}
        ${chapter.chartExplanation || chapter.chartExplanationAr
          ? `<figcaption>${escapeHtml(pick(chapter.chartExplanationAr, chapter.chartExplanation))}</figcaption>`
          : ''}
      </figure>
    </section>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(pick(story.titleAr, story.title))}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", "Tahoma", "Arial", sans-serif; color: #161616; background: #fff; margin: 0; padding: 28px; line-height: 1.75; }
  header { border-bottom: 3px solid #0f62fe; padding-bottom: 16px; margin-bottom: 22px; }
  h1 { font-size: 26px; margin: 0 0 6px; }
  .subtitle { color: #0f62fe; margin: 0; font-size: 14px; }
  .meta { color: #6f6f6f; font-size: 12px; margin-top: 8px; }
  .summary { background: #f4f4f4; border-inline-start: 4px solid #0f62fe; padding: 14px 16px; margin: 0 0 24px; font-size: 14px; }
  .chapter { border: 1px solid #e0e0e0; padding: 16px 18px; margin-bottom: 18px; page-break-inside: avoid; }
  .chapter-head { display: flex; align-items: center; gap: 10px; border-bottom: 1px solid #e0e0e0; padding-bottom: 8px; margin-bottom: 12px; flex-wrap: wrap; }
  .chapter-no { background: #0f62fe; color: #fff; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; }
  h2 { font-size: 17px; margin: 0; flex: 1; }
  .metric { font-size: 12px; color: #525252; }
  .metric strong { color: #161616; margin-inline-start: 6px; }
  .metric-context { color: #6f6f6f; margin-inline-start: 6px; }
  .narrative { font-size: 13px; margin: 0 0 10px; }
  .insights { margin: 0 0 10px; padding-inline-start: 20px; font-size: 12.5px; }
  .takeaway { background: #defbe6; border-inline-start: 3px solid #24a148; padding: 8px 10px; font-size: 12.5px; margin: 0 0 12px; }
  .chart { margin: 0; }
  .chart svg { max-width: 100%; height: auto; }
  .chart-data { width: 100%; border-collapse: collapse; font-size: 12px; }
  .chart-data th, .chart-data td { border: 1px solid #e0e0e0; padding: 4px 8px; text-align: start; }
  .chart-data th { background: #f4f4f4; }
  figcaption { font-size: 11px; color: #6f6f6f; margin-top: 4px; }
  .chart-empty { font-size: 12px; color: #8d8d8d; border: 1px dashed #c6c6c6; padding: 18px; text-align: center; }
  .recommendations { border: 1px solid #e0e0e0; padding: 16px 18px; page-break-inside: avoid; }
  .recommendations h2 { font-size: 17px; margin-bottom: 10px; }
  .recommendations ol { margin: 0; padding-inline-start: 22px; font-size: 13px; }
  .grounding { border: 1px solid #e0e0e0; padding: 14px 16px; margin-top: 18px; page-break-inside: avoid; }
  .grounding h2 { font-size: 15px; margin: 0 0 6px; }
  .grounding p { font-size: 12px; color: #525252; margin: 0 0 8px; }
  .grounding ul { margin: 0; padding-inline-start: 20px; font-size: 12px; }
  .grounding li { margin-bottom: 4px; }
  .grounding-ok { color: #24a148 !important; }
  .grounding-warn { color: #b28600 !important; font-weight: 600; }
  .grounding-context { color: #8d8d8d; font-size: 11px; }
  footer { margin-top: 20px; color: #8d8d8d; font-size: 10.5px; border-top: 1px solid #e0e0e0; padding-top: 8px; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(pick(story.titleAr, story.title))}</h1>
    <p class="subtitle">${escapeHtml(pick(story.subtitleAr, story.subtitle))}</p>
    <p class="meta">${escapeHtml(isAr ? 'المجموعة' : 'Dataset')}: ${escapeHtml(story.datasetName || '—')} · ${escapeHtml(story.modelUsed || story.author || 'AI')} · ${escapeHtml(new Date(story.generatedAt).toLocaleString(isAr ? 'ar' : 'en'))}</p>
  </header>
  ${summary ? `<div class="summary">${escapeHtml(summary)}</div>` : ''}
  ${chapterHtml}
  ${recommendations.length
    ? `<section class="recommendations"><h2>${isAr ? 'التوصيات الاستراتيجية' : 'Strategic Recommendations'}</h2><ol>${recommendations.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ol></section>`
    : ''}
  ${groundingHtml}
  <footer>${escapeHtml(isAr ? 'أُنشئ بواسطة منصة التحليلات — الأرقام في الرسوم محسوبة من صفوف المجموعة.' : 'Generated by the analytics platform — chart values are computed from dataset rows.')}</footer>
</body>
</html>`;
}

export function downloadReportFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Open a standalone report document for printing / Save as PDF.
 * Uses a blob URL in a new tab; when the browser blocks pop-ups the same file is
 * downloaded instead, so the document is never lost.
 */
export function openPrintableHtml(html: string, filename = 'report.html'): boolean {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const win = window.open(url, '_blank');
    if (!win) {
      URL.revokeObjectURL(url);
      downloadReportFile(filename, html, 'text/html');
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
    downloadReportFile(filename, html, 'text/html');
    return false;
  }
}

export function reportFileBase(story: DataStory): string {
  const base = (story.title || story.titleAr || 'report')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return base || 'report';
}
