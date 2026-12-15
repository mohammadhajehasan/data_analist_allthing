/**
 * تصدير مخطط العلاقات التفاعلي (Interactive ERD) إلى ملف draw.io (.drawio)
 * -------------------------------------------------------------------------
 * يحوّل جداول النموذج وعلاقاته إلى XML بصيغة mxfile الرسمية لـ draw.io:
 *  - كل جدول: shape=table + صفوف tableRow (اسم العمود ونوعه مع #pk/#fk).
 *  - كل علاقة: حافة entityRelationEdgeStyle بين صفي العمودين، بسهم ERone/ERmany
 *    حسب نوع العلاقة، وعليها تسمية النوع ونوع الربط (LEFT/INNER/...).
 *  - مواضع الجداول تؤخذ من مواضعها على اللوحة التفاعلية.
 */

import type { DataModelTable, DataModelRelationship } from '../types';

function escapeXml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function edgeArrows(type: DataModelRelationship['relationshipType']): string {
  switch (type) {
    case '1:1':
      return 'startArrow=ERone;endArrow=ERone;';
    case 'M:1':
      return 'startArrow=ERmany;endArrow=ERone;';
    case 'M:M':
      return 'startArrow=ERmany;endArrow=ERmany;';
    case '1:M':
    default:
      return 'startArrow=ERone;endArrow=ERmany;';
  }
}

const ROW_H = 24;
const HEADER_H = 30;

/** أسماء الجداول تُعرض بالترتيب المنطقي (LTR) حتى لا تختلط الأجزاء العربية واللاتينية. */
function tableLabel(name: string): string {
  const safe = escapeXml(name);
  if (/[\u0600-\u06FF]/.test(name)) return escapeXml(`<div dir="ltr">${safe}</div>`);
  return safe;
}

function tableHeight(table: DataModelTable): number {
  return HEADER_H + (table.columns?.length || 0) * ROW_H;
}

export function buildErdDrawioXml(
  tables: DataModelTable[],
  relationships: DataModelRelationship[],
  positions: Record<string, { x: number; y: number }> = {},
): string {
  const idByName = new Map<string, string>();
  tables.forEach((tbl, i) => idByName.set(tbl.name, `erd-t${i + 1}`));

  const cells: string[] = [];

  tables.forEach((table, i) => {
    const id = idByName.get(table.name)!;
    const pos = positions[table.name] || {
      x: 40 + (i % 3) * 340,
      y: 40 + Math.floor(i / 3) * 300,
    };
    const width = 290;
    const height = tableHeight(table);

    cells.push(
      `        <mxCell id="${escapeXml(id)}" value="${tableLabel(table.name)}" ` +
      `style="shape=table;startSize=${HEADER_H};container=1;collapsible=0;childLayout=tableLayout;fixedRows=1;rowLines=1;` +
      `fontSize=13;fontStyle=1;align=center;verticalAlign=middle;resizeLast=1;html=1;textDirection=ltr;` +
      `fillColor=#1f2937;swimlaneFillColor=#111827;strokeColor=#4b5563;fontColor=#f4f4f4;rounded=0;shadow=0;" ` +
      `vertex="1" parent="1">\n` +
      `          <mxGeometry x="${Math.round(pos.x)}" y="${Math.round(pos.y)}" width="${width}" height="${height}" as="geometry" />\n` +
      `        </mxCell>`
    );

    (table.columns || []).forEach((col, r) => {
      const isPk = table.primaryKey?.includes(col.name) || false;
      const isFk = relationships.some(
        rel => rel.sourceTable === table.name && rel.sourceColumn === col.name
      );
      const label = `${col.name} : ${col.type || 'string'}${isPk ? ' #pk' : ''}${isFk ? ' #fk' : ''}`;
      const rowId = `${id}-r${r}`;
      // صف الجدول (tableRow) بقياس صريح، والنص في خلية partialRectangle داخله:
      // هذا هو النمط الذي يعرضه draw.io فعلياً كصفوف جدول (وليس نصاً عمودياً).
      cells.push(
        `        <mxCell id="${escapeXml(rowId)}" value="" ` +
        `style="shape=tableRow;horizontal=0;startSize=0;swimlaneHead=0;swimlaneBody=0;fillColor=none;collapsible=0;dropTarget=0;` +
        `points=[[0,0.5],[1,0.5]];portConstraint=eastwest;fontSize=11;fontColor=#f4f4f4;` +
        `top=0;left=0;right=0;bottom=${r === (table.columns.length - 1) ? 1 : 0};" vertex="1" parent="${escapeXml(id)}">\n` +
        `          <mxGeometry y="${HEADER_H + r * ROW_H}" width="${width}" height="${ROW_H}" as="geometry" />\n` +
        `        </mxCell>`
      );
      cells.push(
        `        <mxCell id="${escapeXml(rowId)}-c1" value="${escapeXml(label)}" ` +
        `style="shape=partialRectangle;connectable=0;fillColor=none;strokeColor=none;top=0;left=0;bottom=0;right=0;` +
        `align=left;verticalAlign=middle;overflow=hidden;html=1;whiteSpace=wrap;spacingLeft=6;fontSize=11;fontColor=#f4f4f4;` +
        `${isPk ? 'fontStyle=1;' : ''}" vertex="1" parent="${escapeXml(rowId)}">\n` +
        `          <mxGeometry width="${width}" height="${ROW_H}" as="geometry">\n` +
        `            <mxRectangle width="${width}" height="${ROW_H}" as="alternateBounds" />\n` +
        `          </mxGeometry>\n` +
        `        </mxCell>`
      );
    });
  });

  relationships.forEach((rel, i) => {
    const sourceId = idByName.get(rel.sourceTable);
    const targetId = idByName.get(rel.targetTable);
    if (!sourceId || !targetId) return;

    const sourceTable = tables.find(t => t.name === rel.sourceTable);
    const targetTable = tables.find(t => t.name === rel.targetTable);
    const sourceColIdx = sourceTable ? sourceTable.columns.findIndex(c => c.name === rel.sourceColumn) : -1;
    const targetColIdx = targetTable ? targetTable.columns.findIndex(c => c.name === rel.targetColumn) : -1;
    const sourceCell = sourceColIdx >= 0 ? `${sourceId}-r${sourceColIdx}` : sourceId;
    const targetCell = targetColIdx >= 0 ? `${targetId}-r${targetColIdx}` : targetId;

    const label = `${rel.relationshipType}${rel.joinType ? ` | ${rel.joinType}` : ''}`;
    const style =
      `edgeStyle=entityRelationEdgeStyle;html=1;rounded=0;fontSize=10;labelBackgroundColor=#ffffff;` +
      `strokeColor=#2563eb;fontColor=#1f2937;${edgeArrows(rel.relationshipType)}`;

    cells.push(
      `        <mxCell id="erd-e${i + 1}" value="${escapeXml(label)}" style="${style}" edge="1" parent="1" ` +
      `source="${escapeXml(sourceCell)}" target="${escapeXml(targetCell)}">\n` +
      `          <mxGeometry relative="1" as="geometry" />\n` +
      `        </mxCell>`
    );
  });

  let maxX = 1100;
  let maxY = 850;
  tables.forEach((tbl, i) => {
    const pos = positions[tbl.name] || { x: 40 + (i % 3) * 340, y: 40 + Math.floor(i / 3) * 300 };
    maxX = Math.max(maxX, pos.x + 290 + 80);
    maxY = Math.max(maxY, pos.y + tableHeight(tbl) + 80);
  });

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<mxfile host="app.diagrams.net" agent="freebuff-erd-export">\n` +
    `  <diagram id="erd-page-1" name="ERD">\n` +
    `    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" page="1" pageWidth="${Math.round(maxX)}" pageHeight="${Math.round(maxY)}" math="0" shadow="0">\n` +
    `      <root>\n` +
    `        <mxCell id="0" />\n` +
    `        <mxCell id="1" parent="0" />\n` +
    cells.join('\n') +
    `\n      </root>\n` +
    `    </mxGraphModel>\n` +
    `  </diagram>\n` +
    `</mxfile>\n`
  );
}

/** ينزّل ملف .drawio في المتصفح مباشرة. */
export function downloadErdDrawio(
  tables: DataModelTable[],
  relationships: DataModelRelationship[],
  positions: Record<string, { x: number; y: number }> = {},
  fileName?: string,
): void {
  const xml = buildErdDrawioXml(tables, relationships, positions);
  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = fileName || `erd-diagram-${stamp}.drawio`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
