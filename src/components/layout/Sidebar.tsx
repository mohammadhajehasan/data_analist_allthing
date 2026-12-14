import React from 'react';
import { useApp } from '../../context/AppContext';
import {
  Compass,
  Database,
  Workflow,
  BarChart2,
  Table,
  LayoutDashboard,
  Terminal,
  Bot,
  FileText,
  ShieldAlert,
  Settings,
  Activity,
  HelpCircle,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  Cpu,
  MessagesSquare,
  X,
  Shapes,
  Contact,
  Inbox,
  Server,
  BookOpen,
  Scale,
} from 'lucide-react';
import { DiscussionsBadge } from './DiscussionsBadge';
import { SnapshotBadge } from './SnapshotBadge';

/** الحد الأدنى لعرض الشاشة الذي يتحول عنده الـ Sidebar من Drawer منزلق إلى عمود ثابت (Tailwind: md) */
export const MOBILE_SIDEBAR_BREAKPOINT = 768;

/** حدث عام يُفتح به الـ Drawer على الموبايل — يرسله زر الهمبرغر في الهيدر */
export const OPEN_MOBILE_SIDEBAR_EVENT = 'carbon-open-mobile-sidebar';

/**
 * قائمة التنقل المشتركة — تُستخدم مرتين:
 *  1) العمود الثابت على الشاشات >= md
 *  2) الـ Drawer المنزلق على الموبايل (< md)
 */
const SidebarNavList: React.FC<{ isCollapsed?: boolean; isMobile?: boolean; onNavigate?: () => void }> = ({
  isCollapsed = false,
  isMobile = false,
  onNavigate,
}) => {
  const { activeTab, setActiveTab, startTour, language, t, user } = useApp();

  // خمس مجموعات بدل قائمة طويلة واحدة: المستخدم الجديد يعرف من أين يبدأ.
  // الترتيب هو ترتيب العمل: بيانات ← بناء ← تحليل ← مشاركة/إدارة.
  const isAr = language === 'ar';
  const NAV_GROUPS = [
    { id: 'home', label: isAr ? 'الرئيسية' : 'Home' },
    { id: 'data', label: isAr ? 'البيانات' : 'Data' },
    { id: 'build', label: isAr ? 'البناء والنمذجة' : 'Build & Model' },
    { id: 'analyze', label: isAr ? 'التحليل والتقارير' : 'Analyze & Report' },
    { id: 'manage', label: isAr ? 'التعاون والإدارة' : 'Collaborate & Manage' },
  ];

  const navItems = [
    { id: 'landing', label: t.nav.landing, icon: Compass, group: 'home' },

    { id: 'datasets', label: t.nav.datasets, icon: Database, group: 'data' },
    { id: 'profiling', label: t.nav.profiling, icon: BarChart2, group: 'data' },
    { id: 'explorer', label: t.nav.explorer, icon: Table, group: 'data' },

    { id: 'datamodeling', label: t.nav.datamodeling, icon: Workflow, badge: 'AI ERD', group: 'build' },
    { id: 'schemadesigner', label: t.nav.schemadesigner, icon: Shapes, badge: 'draw.io', group: 'build' },
    { id: 'backend', label: t.nav.backend, icon: Server, badge: 'SQL→API', group: 'build' },
    { id: 'models', label: t.nav.models, icon: Cpu, badge: 'Ollama', group: 'build' },

    { id: 'nl2sql', label: t.nav.nl2sql, icon: Terminal, badge: '9-Layer', group: 'analyze' },
    { id: 'dashboards', label: t.nav.dashboards, icon: LayoutDashboard, group: 'analyze' },
    { id: 'reports', label: t.nav.reports, icon: FileText, group: 'analyze' },
    { id: 'assistant', label: t.nav.assistant, icon: Bot, badge: 'AI', group: 'analyze' },
    { id: 'workflow', label: t.nav.workflow, icon: Workflow, badge: 'Agent', group: 'analyze' },
    { id: 'intelligence', label: t.nav.intelligence, icon: Sparkles, badge: '20×', group: 'analyze' },
    { id: 'decisions', label: t.nav.decisions, icon: Scale, badge: 'OR', group: 'analyze' },

    { id: 'discussions', label: t.nav.discussions, icon: MessagesSquare, badge: 'Groups', group: 'manage' },
    { id: 'audit', label: t.nav.audit, icon: ShieldAlert, group: 'manage' },
    { id: 'developer', label: t.nav.developer, icon: Contact, group: 'manage' },
    { id: 'guide', label: t.nav.guide, icon: HelpCircle, badge: 'New', group: 'manage' },
    { id: 'platform-info', label: t.nav.platformInfo, icon: BookOpen, badge: 'Docs', group: 'manage' },
    // الإدارة تظهر للمدير فقط؛ غير المدير كان يفتح صفحة تفشل كل طلباتها بـ403
    ...(user?.role === 'admin' ? [{ id: 'admin', label: t.nav.admin, icon: Settings, group: 'manage' }] : []),
    // صفحة طلبات الاقتراحات — للأدمن فقط
    ...(user?.role === 'admin' ? [{ id: 'suggestions', label: t.nav.suggestions, icon: Inbox, group: 'manage' }] : []),
  ];

  return (
    <div className="space-y-0.5">
      {!isCollapsed && (
        <div className="px-4 py-2 text-[10px] font-mono font-bold text-[var(--cds-text-03)] uppercase tracking-wider">
          {language === 'ar' ? 'مساحة العمل' : 'WORKSPACE'}
        </div>
      )}
      {navItems.map((item, index) => {
        const Icon = item.icon;
        const isActive = activeTab === item.id;
        const previousGroup = index > 0 ? (navItems[index - 1] as { group?: string }).group : undefined;
        const groupChanged = item.group !== previousGroup;
        const groupLabel = NAV_GROUPS.find(group => group.id === item.group)?.label;
        return (
          <React.Fragment key={item.id}>
          {groupChanged && !isCollapsed && groupLabel && (
            <div className="px-4 pt-3 pb-1 text-[10px] font-mono font-bold text-[var(--cds-text-03)] uppercase tracking-wider">
              {groupLabel}
            </div>
          )}
          <button
            onClick={() => {
              setActiveTab(item.id);
              onNavigate?.();
            }}
            title={isCollapsed ? item.label : undefined}
            className={`w-full flex items-center ${
              isCollapsed ? 'justify-center mx-auto w-10 h-10 my-1' : 'justify-between px-3 py-2.5 mx-2 w-[calc(100%-1rem)] my-0.5'
            } text-xs font-sans transition-all relative rounded-lg ${
              isActive
                ? 'bg-[var(--cds-interactive-01)]/10 text-[var(--cds-interactive-01)] font-bold'
                : 'text-[var(--cds-text-02)] hover:text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-01)] font-medium'
            }`}
          >
            <div className={`flex items-center min-w-0 ${isCollapsed ? 'justify-center' : 'gap-3'}`}>
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  isActive ? 'text-[var(--cds-interactive-01)]' : 'text-[var(--cds-text-03)]'
                }`}
              />
              {!isCollapsed && <span className="truncate">{item.label}</span>}
            </div>

            {!isCollapsed && item.badge && (
              <span
                className={`text-[9px] px-1.5 py-0.5 font-mono font-bold shrink-0 rounded-md ${
                  isActive
                    ? 'bg-[var(--cds-interactive-01)] text-white'
                    : 'bg-[var(--cds-layer-02)] text-[var(--cds-text-02)]'
                }`}
              >
                {item.badge}
              </span>
            )}
            {/* Total unread messages across all groups — Discussions tab only */}
            {item.id === 'discussions' && (
              isCollapsed
                ? <DiscussionsBadge className="absolute top-1 end-1" />
                : <DiscussionsBadge />
            )}
            {/* Unread shared-snapshot mini badges — Dashboards & Reports tabs */}
            {(item.id === 'dashboards' || item.id === 'reports') && (
              isCollapsed
                ? <SnapshotBadge source={item.id === 'dashboards' ? 'dashboard' : 'reports'} className="absolute top-1 end-1" />
                : <SnapshotBadge source={item.id === 'dashboards' ? 'dashboard' : 'reports'} />
            )}
            {isMobile && isActive && (
              <span className="absolute inset-y-1 start-0 w-0.5 rounded-full bg-[var(--cds-interactive-01)]" data-testid="mobile-sidebar-active-indicator" />
            )}
          </button>
          </React.Fragment>
        );
      })}

      {/* Interactive Tour Trigger — footer of both variants */}
      {(!isCollapsed || isMobile) && (
        <button
          onClick={() => {
            startTour();
            onNavigate?.();
          }}
          title={language === 'ar' ? 'جولة تعريفية تفاعلية' : 'Interactive Tour'}
          className="w-full flex items-center justify-between px-3 py-2.5 mx-2 w-[calc(100%-1rem)] my-0.5 rounded-lg bg-[var(--cds-layer-01)] hover:bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] hover:border-[var(--cds-interactive-01)] text-xs font-medium text-[var(--cds-text-02)] hover:text-[var(--cds-text-01)] transition-colors"
        >
          <div className="flex items-center gap-2">
            <HelpCircle className="w-3.5 h-3.5 text-[var(--cds-interactive-01)] shrink-0" />
            <span>{language === 'ar' ? 'جولة تعريفية' : 'Platform Tour'}</span>
          </div>
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
        </button>
      )}
    </div>
  );
};

export const Sidebar: React.FC = () => {
  const { layoutSettings, updateLayoutSettings, setActiveTab, language } = useApp();

  const isCollapsed = !!layoutSettings.sidebarCollapsed;

  // ---------------------------------------------------------------
  // الموبايل: Drawer منزلق أقل من 768px — يُفتح بحدث الهمبرغر من الهيدر،
  // ويُغلق بالنقر خارجه أو Escape أو عند اختيار عنصر، ويُقفل scroll الصفحة.
  // ---------------------------------------------------------------
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const isAr = language === 'ar';

  // فتح عبر الحدث العام (زر الهيدر)
  React.useEffect(() => {
    const open = () => setMobileOpen(true);
    window.addEventListener(OPEN_MOBILE_SIDEBAR_EVENT, open);
    return () => window.removeEventListener(OPEN_MOBILE_SIDEBAR_EVENT, open);
  }, []);

  // إغلاق تلقائي عند تجاوز نقطة الفصل (تحوير/تدوير الجهاز)
  React.useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${MOBILE_SIDEBAR_BREAKPOINT}px)`);
    const onChange = (e: MediaQueryListEvent) => { if (e.matches) setMobileOpen(false); };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // إيماءة السحب من حافة الشاشة (swipe-to-open): تبدأ من شريط بعرض 28px عند جهة البداية
  // (يمين الشاشة في RTL / شمالها في LTR) وتمتد نحو داخل الشاشة أفقياً. المستمعات passive
  // ولذلك لا تعترض تمرير الصفحة العادي، والسحب العمودي الصرف لا يفتح القائمة.
  React.useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${MOBILE_SIDEBAR_BREAKPOINT}px)`);
    const EDGE_PX = 28; // عرض شريط الحافة المستشعر للسحب
    const OPEN_PX = 72; // مسافة السحب الأفقية اللازمة لفتح القائمة
    let origin: { x: number; y: number } | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (mq.matches || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!t) return;
      const inStartEdge = isAr ? t.clientX >= window.innerWidth - EDGE_PX : t.clientX <= EDGE_PX;
      origin = inStartEdge ? { x: t.clientX, y: t.clientY } : null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!origin) return;
      const t = e.touches[0];
      // المسافة المقطوعة نحو داخل الشاشة — موجبة فقط بالاتجاه المطلوب
      const inward = isAr ? origin.x - t.clientX : t.clientX - origin.x;
      const vertical = Math.abs(t.clientY - origin.y);
      // سحب بالاتجاه الخاطئ أو لمس إضافي (pinch/zoom) → إلغاء الإيماءة
      if (inward < 0 || e.touches.length !== 1) { origin = null; return; }
      // فتح فوري — السحب الأفقي يتجاوز التمرير العمودي بوضوح (2x)
      if (inward > OPEN_PX && inward > vertical * 2) {
        origin = null;
        setMobileOpen(true);
      }
    };

    const onTouchEnd = () => { origin = null; };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchEnd);
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [isAr]);

  // Escape يغلق الـ Drawer
  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  // قفل تمرير الصفحة الخلفية أثناء فتح الـ Drawer
  React.useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [mobileOpen]);

  return (
    <>
      {/* ============ العمود الثابت — الشاشات >= md فقط ============ */}
      <aside
        className={`hidden md:flex bg-[var(--cds-sidebar-bg)] border-e border-[var(--cds-border-subtle)] flex-col justify-between shrink-0 select-none transition-all duration-200 ${
          isCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="py-2 overflow-y-auto">
          <SidebarNavList isCollapsed={isCollapsed} />
        </div>

        {/* Footer System Status & Collapse Toggle */}
        <div className="p-2.5 border-t border-[var(--cds-border-subtle)] bg-[var(--cds-sidebar-bg)] space-y-2">
          {/* Engine Status */}
          {!isCollapsed && (
            <div className="bg-[var(--cds-layer-01)] p-2 rounded-lg border border-[var(--cds-border-subtle)] flex items-center justify-between text-[11px] text-[var(--cds-text-02)]">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 shadow-xs" />
                <span className="font-medium">OLAP Engine</span>
              </div>
              <span className="text-[var(--cds-interactive-01)] font-mono text-[10px] font-semibold">&lt; 5ms</span>
            </div>
          )}

          {/* Collapse / Expand Toggle Button */}
          <button
            onClick={() => updateLayoutSettings({ sidebarCollapsed: !isCollapsed })}
            title={
              isCollapsed
                ? language === 'ar'
                  ? 'توسيع القائمة الجانبية'
                  : 'Expand Sidebar'
                : language === 'ar'
                ? 'طي القائمة الجانبية'
                : 'Collapse Sidebar'
            }
            className="w-full flex items-center justify-center py-1.5 rounded-lg text-xs text-[var(--cds-text-03)] hover:text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-01)] border border-transparent hover:border-[var(--cds-border-subtle)] transition-colors"
          >
            {isCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <PanelLeftClose className="w-3.5 h-3.5" />
                <span>{language === 'ar' ? 'طي القائمة' : 'Collapse'}</span>
              </div>
            )}
          </button>
        </div>
      </aside>

      {/* ============ الموبايل — Drawer منزلق (< md) ============ */}
      {/* الحالة المرئية لا تعتمد على اكتمال حركة JS: تعطّل rAF (تبويب في الخلفية/طاقة منخفضة)
          كان يُبقي اللوحة عند translateX(110%) خارج الشاشة ويترك Backdrop شفافاً يعترض كل نقرة. */}
      {mobileOpen && (
        <>
          {/* Backdrop */}
          <div
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
            data-testid="mobile-sidebar-backdrop"
            className="fixed inset-0 z-[55] bg-black/60 md:hidden"
          />

          {/* Drawer Panel */}
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={language === 'ar' ? 'قائمة التنقل' : 'Navigation menu'}
            data-testid="mobile-sidebar-drawer"
            className="fixed inset-y-0 start-0 w-[280px] max-w-[85vw] z-[60] md:hidden flex flex-col bg-[var(--cds-sidebar-bg)] border-e border-[var(--cds-border-subtle)] shadow-2xl select-none animate-[mobile-drawer-in_0.25s_ease-out] motion-reduce:animate-none">
              {/* Drawer Header */}
              <div className="px-3 py-3 border-b border-[var(--cds-border-subtle)] flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-[var(--cds-interactive-01)] flex items-center justify-center text-white shrink-0">
                    <Activity className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-bold text-[var(--cds-text-01)] truncate">
                    {language === 'ar' ? 'منصة ذكاء وتحليل البيانات' : 'Enterprise AI Analytics'}
                  </span>
                </div>
                <button
                  onClick={() => setMobileOpen(false)}
                  aria-label={language === 'ar' ? 'إغلاق القائمة' : 'Close menu'}
                  data-testid="mobile-sidebar-close"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--cds-text-02)] hover:text-[var(--cds-text-01)] hover:bg-[var(--cds-layer-01)] transition-colors"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
              </div>

              {/* Drawer Navigation */}
              <div className="flex-1 overflow-y-auto py-2">
                <SidebarNavList isMobile onNavigate={() => setMobileOpen(false)} />
              </div>

              {/* Drawer Footer: quick jump to Admin */}
              <div className="p-2.5 border-t border-[var(--cds-border-subtle)]">
                <button
                  onClick={() => {
                    setActiveTab('admin');
                    setMobileOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium text-[var(--cds-text-03)] hover:text-[var(--cds-text-01)] bg-[var(--cds-layer-01)] hover:bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] transition-colors"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>{language === 'ar' ? 'الإعدادات والإدارة' : 'Settings & Admin'}</span>
                </button>
              </div>
          </aside>
        </>
      )}
    </>
  );
};
