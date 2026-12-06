/**
 * Shared assistant action-block utilities.
 *
 * The AI agent replies with a conversational message followed (optionally) by a
 * ```json … ``` block that encodes a UI action (CREATE_REPORT / CREATE_DASHBOARD /
 * NAVIGATE). Both AssistantPage and CopilotDrawer used to duplicate this parsing
 * inline; it lives here now so it can be unit-tested across providers.
 */

export type AssistantActionKind = 'CREATE_REPORT' | 'UPDATE_REPORT' | 'CREATE_DASHBOARD' | 'NAVIGATE' | 'unknown' | 'none';

export interface AssistantAction {
  action?: string;
  tab?: string;
  report?: any;
  dashboard?: any;
  [key: string]: any;
}

export interface ParsedAssistantReply {
  /** The reply text with the successfully-parsed JSON block stripped. */
  replyContent: string;
  /** Parsed action object, or null when absent or unparsable. */
  action: AssistantAction | null;
}

/** Known navigation tabs advertised in the agent system prompt. */
export const KNOWN_TABS = ['datasets', 'datamodeling', 'profiling', 'dashboards', 'nl2sql', 'models', 'reports', 'guide'];

/** Widget types supported by the dashboard renderer (permissive superset). */
export const KNOWN_WIDGET_TYPES = [
  'bar', 'line', 'area', 'pie', 'radar', 'scatter', 'geo', 'table', 'metric',
  'kpi', 'heatmap', 'timeseries', 'histogram', 'donut', 'treemap', 'funnel', 'pivot',
  'hologram', 'volume', 'globe',
];

/**
 * Extract the ```json action block from an assistant reply.
 *
 * Behaviour preserved from the original inline implementations:
 * - no block, or block that fails JSON.parse → action stays null and the
 *   ORIGINAL reply text (block included) is returned untouched.
 * - parse success → the block is removed from the returned reply text.
 */
export interface ParsedAssistantActions {
  /** Reply text with every successfully-parsed JSON block removed. */
  replyContent: string;
  /** Every action object found, in emission order. */
  actions: AssistantAction[];
}

/**
 * Extract ALL ```json action blocks, not just the first.
 *
 * Local and routed models often emit several blocks in one reply
 * (CREATE_DASHBOARD, UPDATE_DASHBOARD, NAVIGATE). Stripping only the first one
 * left the rest visible to the user as raw JSON, and silently dropped the
 * action they described. Blocks that fail to parse stay in the text so nothing
 * is lost silently.
 */
export function parseAssistantActions(replyContent: string): ParsedAssistantActions {
  const text = replyContent || '';
  const blockPattern = /```json\s*([\s\S]+?)\s*```/gi;
  const actions: AssistantAction[] = [];
  const spans: Array<{ start: number; end: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = blockPattern.exec(text)) !== null) {
    let parsed: any;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      continue;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      spans.push({ start: match.index, end: match.index + match[0].length });
      if (typeof parsed.action === 'string') actions.push(parsed as AssistantAction);
    }
  }

  let cleaned = text;
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    cleaned = cleaned.slice(0, spans[i].start) + cleaned.slice(spans[i].end);
  }

  return {
    replyContent: cleaned.replace(/\n{3,}/g, '\n\n').trim(),
    actions,
  };
}

/**
 * Backwards-compatible single-action helper.
 *
 * - no block, or a block that fails JSON.parse → original text, null action
 * - parse success → every block is stripped and the first action returned
 */
export function parseAssistantAction(replyContent: string): ParsedAssistantReply {
  const text = replyContent || '';
  const { replyContent: cleaned, actions } = parseAssistantActions(text);
  if (cleaned === text) return { replyContent: text, action: null };
  return { replyContent: cleaned, action: actions[0] || null };
}

export interface AssistantActionValidation {
  kind: AssistantActionKind;
  valid: boolean;
  /** Blocking structural errors — data loss if dispatched as-is. */
  errors: string[];
  /** Non-blocking quality warnings. */
  warnings: string[];
}

const isNonEmptyString = (v: any) => typeof v === 'string' && v.trim().length > 0;

/**
 * Validate the structure of a parsed agent action.
 * Real LLM output varies wildly across providers (self-hosted 3B models,
 * routed free gateways, cloud flash models), so validation must be strict
 * on what the UI consumes and tolerant on cosmetics (labels, extra keys).
 */
export function validateAssistantAction(action: AssistantAction | null): AssistantActionValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!action || typeof action !== 'object' || Array.isArray(action)) {
    return { kind: 'none', valid: false, errors: ['not-an-object'], warnings };
  }

  const kind = (['CREATE_REPORT', 'UPDATE_REPORT', 'CREATE_DASHBOARD', 'NAVIGATE'].includes(action.action)
    ? action.action
    : 'unknown') as AssistantActionKind;

  if (kind === 'unknown') {
    errors.push(`unknown-action:${String(action.action)}`);
    return { kind, valid: false, errors, warnings };
  }

  if (kind === 'NAVIGATE') {
    if (!isNonEmptyString(action.tab)) {
      errors.push('missing-tab');
    } else if (!KNOWN_TABS.includes(action.tab)) {
      warnings.push(`unknown-tab:${action.tab}`);
    }
    return { kind, valid: errors.length === 0, errors, warnings };
  }

  if (kind === 'CREATE_DASHBOARD') {
    const dash = action.dashboard;
    if (!dash || typeof dash !== 'object' || Array.isArray(dash)) {
      errors.push('missing-dashboard');
      return { kind, valid: false, errors, warnings };
    }
    if (!isNonEmptyString(dash.title)) errors.push('dashboard-title-not-string');
    if (!Array.isArray(dash.widgets) || dash.widgets.length === 0) {
      errors.push('widgets-empty-or-missing');
    } else {
      dash.widgets.forEach((w: any, i: number) => {
        if (!w || typeof w !== 'object') errors.push(`widget-${i}-not-object`);
        else {
          if (!isNonEmptyString(w.title)) warnings.push(`widget-${i}-title-not-string`);
          if (!isNonEmptyString(w.type)) warnings.push(`widget-${i}-type-not-string`);
          else if (!KNOWN_WIDGET_TYPES.includes(String(w.type))) warnings.push(`widget-${i}-unknown-type:${w.type}`);
          if (!isNonEmptyString(w.yAxis)) warnings.push(`widget-${i}-missing-yAxis`);
        }
      });
    }
  }

  if (kind === 'UPDATE_REPORT') {
    // تعديل تقرير قائم: يتحقق من الحد الأدنى اللازم لكل نمط تعديل قبل تنفيذه،
    // حتى لا يمسح ردٌّ ناقص فصلًا أو ملخصًا بلا بديل.
    const edit = action.edit;
    if (!edit || typeof edit !== 'object' || Array.isArray(edit)) {
      errors.push('missing-edit');
      return { kind, valid: false, errors, warnings };
    }
    const modes = ['replace_summary', 'replace_section', 'append_section', 'remove_section', 'set_recommendations'];
    const mode = String(edit.mode || '');
    if (!modes.includes(mode)) {
      errors.push(`unknown-edit-mode:${mode || 'none'}`);
      return { kind, valid: false, errors, warnings };
    }
    if (mode === 'replace_summary') {
      if (!isNonEmptyString(edit.executiveSummary) && !isNonEmptyString(edit.executiveSummaryAr)) {
        errors.push('missing-executiveSummary');
      }
    } else if (mode === 'set_recommendations') {
      const list = Array.isArray(edit.recommendationsAr) ? edit.recommendationsAr : edit.recommendations;
      if (!Array.isArray(list) || list.length === 0) errors.push('missing-recommendations');
      else if (list.some((item: any) => !isNonEmptyString(item))) warnings.push('recommendation-not-string');
    } else {
      if (mode !== 'append_section' && !Number.isInteger(edit.sectionIndex)) {
        errors.push('missing-sectionIndex');
      }
      if (mode === 'replace_section' || mode === 'append_section') {
        const section = edit.section;
        if (!section || typeof section !== 'object' || Array.isArray(section)) {
          errors.push('missing-section');
        } else {
          if (!isNonEmptyString(section.narrative) && !isNonEmptyString(section.narrativeAr)) {
            errors.push('section-narrative-empty');
          }
          if (mode === 'append_section' && !isNonEmptyString(section.title) && !isNonEmptyString(section.titleAr)) {
            errors.push('section-title-empty');
          }
        }
      }
    }
  }

  if (kind === 'CREATE_REPORT') {
    const rep = action.report;
    if (!rep || typeof rep !== 'object' || Array.isArray(rep)) {
      errors.push('missing-report');
      return { kind, valid: false, errors, warnings };
    }
    if (!isNonEmptyString(rep.title)) errors.push('report-title-not-string');
    if (!isNonEmptyString(rep.executiveSummary)) warnings.push('missing-executiveSummary');
    if (!Array.isArray(rep.sections) || rep.sections.length === 0) {
      errors.push('sections-empty-or-missing');
    } else {
      rep.sections.forEach((s: any, i: number) => {
        if (!s || typeof s !== 'object') errors.push(`section-${i}-not-object`);
        else {
          if (!isNonEmptyString(s.title)) warnings.push(`section-${i}-title-not-string`);
          if (!isNonEmptyString(s.narrative)) errors.push(`section-${i}-narrative-empty`);
          if (!Array.isArray(s.insights) || s.insights.length === 0) warnings.push(`section-${i}-insights-empty`);
          else if (s.insights.some((x: any) => !isNonEmptyString(x))) warnings.push(`section-${i}-insight-not-string`);
        }
      });
    }
    if (!Array.isArray(rep.recommendations)) warnings.push('recommendations-not-array');
    else if (rep.recommendations.some((x: any) => !isNonEmptyString(x))) warnings.push('recommendation-not-string');
  }

  return { kind, valid: errors.length === 0, errors, warnings };
}
