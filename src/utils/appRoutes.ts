/**
 * عنوان كل قسم في الرابط (`#/datasets` …). كان التنقّل حالة ذاكرة فقط، فزر
 * الرجوع يخرج من التطبيق ولا يمكن مشاركة رابط لقسم أو العودة إليه بعد تحديث.
 * الـhash يحلّ ذلك بلا راوتر خارجي، ويعمل مع أي استضافة ثابتة.
 */
export const APP_TABS = [
  'landing', 'datasets', 'datamodeling', 'profiling', 'explorer', 'dashboards',
  'nl2sql', 'assistant', 'discussions', 'reports', 'intelligence', 'decisions',
  'audit', 'admin', 'models', 'guide', 'platform-info', 'workflow',
  'schemadesigner', 'backend', 'developer', 'suggestions',
] as const;

export type AppTab = (typeof APP_TABS)[number];

export function isAppTab(value: string): value is AppTab {
  return (APP_TABS as readonly string[]).includes(value);
}

/** القسم المطلوب من عنوان الصفحة الحالي، أو null إن لم يكن عنوانًا معروفًا. */
export function readTabFromLocation(): AppTab | null {
  if (typeof window === 'undefined') return null;
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  return isAppTab(raw) ? raw : null;
}

export function tabHref(tab: string): string {
  return `#/${tab}`;
}
