import React, { Suspense, lazy, useState, useEffect } from 'react';
import { AnimatePresence } from 'motion/react';
import { AppProvider, useApp } from './context/AppContext';
import { LoginPage, getStoredToken, clearStoredToken } from './features/auth/LoginPage';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { NextStepBar } from './components/layout/NextStepBar';
import { FeatureFlagsModal } from './components/layout/FeatureFlagsModal';
import { readTabFromLocation, tabHref } from './utils/appRoutes';
import { SAVE_FAILED_EVENT } from './utils/saveFailure';

// Landing is marketing content, not part of the signed-in workspace shell: load it
// on demand so the entry bundle does not carry it for every login.
const LandingPage = lazy(() => import('./features/landing/LandingPage').then(m => ({ default: m.LandingPage })));

// ---------------------------------------------------------------------------
// Code-splitting: feature pages are loaded on demand. The initial tab is
// 'landing' (kept eager above) and the login page is the first guest screen —
// everything else — and the heavy charting/export libraries each page pulls
// (Plotly, xlsx, jspdf, d3, xyflow, ...) — ships in its own async chunk.
// ---------------------------------------------------------------------------
const DatasetsPage = lazy(() => import('./features/datasets/DatasetsPage').then(m => ({ default: m.DatasetsPage })));
const ProfilingPage = lazy(() => import('./features/profiling/ProfilingPage').then(m => ({ default: m.ProfilingPage })));
const ExplorerPage = lazy(() => import('./features/explorer/ExplorerPage').then(m => ({ default: m.ExplorerPage })));
const DashboardBuilder = lazy(() => import('./features/dashboards/DashboardBuilder').then(m => ({ default: m.DashboardBuilder })));
const NL2SQLPage = lazy(() => import('./features/nl2sql/NL2SQLPage').then(m => ({ default: m.NL2SQLPage })));
const AssistantPage = lazy(() => import('./features/assistant/AssistantPage').then(m => ({ default: m.AssistantPage })));
const ReportsPage = lazy(() => import('./features/reports/ReportsPage').then(m => ({ default: m.ReportsPage })));
const AuditPage = lazy(() => import('./features/audit/AuditPage').then(m => ({ default: m.AuditPage })));
const AdminPage = lazy(() => import('./features/admin/AdminPage').then(m => ({ default: m.AdminPage })));
const ModelConfigPage = lazy(() => import('./features/models/ModelConfigPage').then(m => ({ default: m.ModelConfigPage })));
const AdvancedModelingPage = lazy(() => import('./features/datamodeling/AdvancedModelingPage').then(m => ({ default: m.AdvancedModelingPage })));
const UserGuidePage = lazy(() => import('./features/help/UserGuidePage').then(m => ({ default: m.UserGuidePage })));
const PlatformInfoPage = lazy(() => import('./features/help/PlatformInfoPage').then(m => ({ default: m.PlatformInfoPage })));
const WorkflowStudio = lazy(() => import('./features/workflow/WorkflowStudio').then(m => ({ default: m.WorkflowStudio })));
const SchemaDesignerPage = lazy(() => import('./features/schemadesigner/SchemaDesignerPage').then(m => ({ default: m.SchemaDesignerPage })));
const BackendFactoryPage = lazy(() => import('./features/schemadesigner/BackendFactoryPage'));
const DiscussionsPage = lazy(() => import('./features/discussions/DiscussionsPage').then(m => ({ default: m.DiscussionsPage })));
const JoinGroupPage = lazy(() => import('./features/discussions/JoinGroupPage').then(m => ({ default: m.JoinGroupPage })));
const ContactDeveloperPage = lazy(() => import('./features/developer/ContactDeveloperPage').then(m => ({ default: m.ContactDeveloperPage })));
const SuggestionsAdminPage = lazy(() => import('./features/developer/SuggestionsAdminPage').then(m => ({ default: m.SuggestionsAdminPage })));
const AnalystIntelligencePage = lazy(() => import('./features/intelligence/AnalystIntelligencePage').then(m => ({ default: m.AnalystIntelligencePage })));
const DecisionsPage = lazy(() => import('./features/decisions/DecisionsPage').then(m => ({ default: m.DecisionsPage })));

const ViewFallback: React.FC = () => (
  <div className="flex items-center justify-center py-24" dir="rtl">
    <div className="text-center space-y-3">
      <div className="w-8 h-8 mx-auto border-2 border-[var(--cds-interactive-01)] border-t-transparent rounded-full animate-spin" />
      <p className="text-xs text-[var(--cds-text-03,#8d8d8d)]">جاري تحميل القسم...</p>
    </div>
  </div>
);
import { ToastContainer } from './components/common/ToastContainer';
import { AppErrorBoundary } from './components/common/ErrorBoundary';
import {
  ANALYTICS_EVENTS,
  captureAnalyticsEvent,
  captureFeatureViewed,
  identifyAnalyticsUser,
  initAnalytics,
  resetAnalytics,
} from './services/analyticsService';
import { BackgroundMonitor } from './components/common/BackgroundMonitor';
import { SystemStatusBanner } from './components/common/SystemStatusBanner';
import { CopilotDrawer } from './components/layout/CopilotDrawer';
import { LiquidCopilotOrb } from './components/ai/LiquidCopilotOrb';
import { ZenFocusMode } from './components/common/ZenFocusMode';
import { OnboardingTour } from './components/common/OnboardingTour';
import { ProjectSnapshotModal } from './components/common/ProjectSnapshotModal';
import { DataRefreshScheduleModal } from './components/datasets/DataRefreshScheduleModal';
import { ExplainModelModal } from './components/models/ExplainModelModal';

/** بديل صريح بدل عرض صفحة مدير لغير المدير (الخادم يحمي الـAPI، والواجهة
 *  كانت تعرض الشاشة ثم تفشل كل طلباتها بـ403). */
const AccessDenied: React.FC<{ isAr: boolean }> = ({ isAr }) => (
  <div className="max-w-lg mx-auto mt-16 text-center space-y-3" dir={isAr ? 'rtl' : 'ltr'}>
    <h2 className="text-lg font-semibold text-[var(--cds-text-01,#f4f4f4)]">
      {isAr ? 'لا تملك صلاحية لهذا القسم' : 'You do not have access to this section'}
    </h2>
    <p className="text-sm text-[var(--cds-text-03,#8d8d8d)]">
      {isAr
        ? 'هذه الصفحة مخصّصة لمدير المنصة. اطلب من مديرك ترقية دورك إن كنت تحتاجها.'
        : 'This page is for platform admins. Ask your admin to elevate your role if you need it.'}
    </p>
  </div>
);

const MainLayout: React.FC = () => {
  const { activeTab, setActiveTab, language, user, toast } = useApp();

  // سطح واحد لفشل الحفظ الصامت (مجموعات/لوحات/حالة مساحة العمل). الأحداث تأتي
  // من callbacks لا تصلك إلى toast، ونُخنق التكرار حتى لا تغرق الشاشة.
  useEffect(() => {
    let lastShown = 0;
    const onSaveFailed = (event: Event) => {
      const detail = (event as CustomEvent).detail || {};
      const now = Date.now();
      if (now - lastShown < 8000) return;
      lastShown = now;
      const isAr = language === 'ar';
      toast.error(
        isAr ? (detail.titleAr || 'تعذّر الحفظ') : (detail.titleEn || 'Save failed'),
        isAr ? (detail.messageAr || '') : (detail.messageEn || ''),
      );
    };
    window.addEventListener(SAVE_FAILED_EVENT, onSaveFailed);
    return () => window.removeEventListener(SAVE_FAILED_EVENT, onSaveFailed);
  }, [language, toast]);

  // عنوان القسم في الرابط: الرجوع/التقدّم والتحديث والمشاركة تعمل الآن.
  useEffect(() => {
    const onHashChange = () => {
      const tab = readTabFromLocation();
      if (tab) setActiveTab(tab);
    };
    window.addEventListener('hashchange', onHashChange);
    const initial = readTabFromLocation();
    if (initial && initial !== activeTab) setActiveTab(initial);
    return () => window.removeEventListener('hashchange', onHashChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const target = tabHref(activeTab);
    if (window.location.hash !== target) {
      window.history.pushState(null, '', target);
    }
    // كل قسم يبدأ من أعلاه بدل منتصف الصفحة السابقة
    document.getElementById('app-main')?.scrollTo({ top: 0 });
  }, [activeTab]);
  const [flagsModalOpen, setFlagsModalOpen] = useState(false);
  const [zenOpen, setZenOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if user is typing in an input or textarea
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      
      if (e.ctrlKey || e.metaKey) {
        switch (e.key) {
          case '1':
            e.preventDefault();
            setActiveTab('datasets');
            break;
          case '2':
            e.preventDefault();
            setActiveTab('datamodeling');
            break;
          case '3':
            e.preventDefault();
            setActiveTab('profiling');
            break;
          case '4':
            e.preventDefault();
            setActiveTab('dashboards');
            break;
          case '5':
            e.preventDefault();
            setActiveTab('nl2sql');
            break;
          case '6':
            e.preventDefault();
            setActiveTab('models');
            break;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveTab]);

  // Product-analytics journey: every workspace screen the user opens is one
  // funnel step after sign-in (onboarding → datasets → dashboards → NL2SQL ...).
  useEffect(() => {
    captureFeatureViewed(activeTab);
  }, [activeTab]);

  // Global Zen Mode open event (dispatched from the Header moon button)
  useEffect(() => {
    const openZen = () => setZenOpen(true);
    window.addEventListener('carbon-open-zen', openZen);
    return () => window.removeEventListener('carbon-open-zen', openZen);
  }, []);

  const renderActiveView = () => {
    switch (activeTab) {
      case 'landing':
        return <LandingPage />;
      case 'datasets':
        return <DatasetsPage />;
      case 'datamodeling':
        return <AdvancedModelingPage />;
      case 'profiling':
        return <ProfilingPage />;
      case 'explorer':
        return <ExplorerPage />;
      case 'dashboards':
        return <DashboardBuilder />;
      case 'nl2sql':
        return <NL2SQLPage />;
      case 'assistant':
        return <AssistantPage />;
      case 'discussions':
        return <DiscussionsPage />;
      case 'reports':
        return <ReportsPage />;
      case 'intelligence':
        return <AnalystIntelligencePage />;
      case 'decisions':
        return <DecisionsPage />;
      case 'audit':
        return <AuditPage />;
      case 'admin':
        return user?.role === 'admin' ? <AdminPage /> : <AccessDenied isAr={language === 'ar'} />;
      case 'models':
        return <ModelConfigPage />;
      case 'guide':
        return <UserGuidePage />;
      case 'platform-info':
        return <PlatformInfoPage />;
      case 'workflow':
        return <WorkflowStudio />;
      case 'schemadesigner':
        return <SchemaDesignerPage />;
      case 'backend':
        return <BackendFactoryPage />;
      case 'developer':
        return <ContactDeveloperPage />;
      case 'suggestions':
        return user?.role === 'admin' ? <SuggestionsAdminPage /> : <AccessDenied isAr={language === 'ar'} />;
      default:
        return <LandingPage />;
    }
  };

  return (
    <div className="min-h-screen bg-[var(--cds-background)] text-[var(--cds-text-01)] flex flex-col font-sans selection:bg-[var(--cds-interactive-01)] selection:text-white transition-colors duration-150">
      {/* Top IBM Carbon Shell Header */}
      <Header onOpenFlags={() => setFlagsModalOpen(true)} />

      {/* Main Workspace Container */}
      <div className="flex-1 flex overflow-hidden">
        {/* Carbon Sidenav Navigation */}
        <Sidebar />

        {/* Dynamic View Canvas */}
        <main id="app-main" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[var(--cds-background)] transition-colors duration-150">
          <div className="max-w-7xl mx-auto">
            <NextStepBar />
            <AppErrorBoundary>
              <Suspense fallback={<ViewFallback />}>
                {renderActiveView()}
              </Suspense>
            </AppErrorBoundary>
          </div>
        </main>
      </div>

      {/* Liquid Copilot Orb (hidden while drawer is open) */}
      <LiquidCopilotOrb />

      {/* Zen Focus Mode — distraction-free analytical sanctuary */}
      <AnimatePresence>{zenOpen && <ZenFocusMode isOpen={zenOpen} onClose={() => setZenOpen(false)} />}</AnimatePresence>

      {/* Interactive Onboarding Tour */}
      <OnboardingTour />

      {/* Toast Notification Container */}
      <ToastContainer />
      <SystemStatusBanner />
      <BackgroundMonitor />
      <CopilotDrawer />

      {/* Project Snapshot (Export/Import State JSON) */}
      <ProjectSnapshotModal />

      {/* Scheduled Data Refresh & Live Sync Modal */}
      <DataRefreshScheduleModal />

      {/* Explain Model AI & Statistical Engine Modal */}
      <ExplainModelModal />

      {/* Feature Flags Toggle Modal */}
      <FeatureFlagsModal
        isOpen={flagsModalOpen}
        onClose={() => setFlagsModalOpen(false)}
      />
    </div>
  );
};

export default function App() {
  // Auth gate: check any stored session against the server before rendering the app.
  const [authState, setAuthState] = useState<'checking' | 'guest' | 'authed' | 'error'>('checking');
  // إعادة محاولة فحص الجلسة بعد خطأ شبكة/خادم عابر (بدل هوية وهمية)
  const [sessionRetry, setSessionRetry] = useState(0);
  const [authUser, setAuthUser] = useState<{ id: string; email: string; name: string; role: string } | null>(null);
  // Secret invite link (/join/:code) — survives the login flow
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);

  // Create the PostHog client once; it stays opted out until the user consents.
  useEffect(() => {
    initAnalytics();
  }, []);

  // Keep PostHog linked to the signed-in account (funnels & retention need it).
  useEffect(() => {
    if (authState !== 'authed' || !authUser?.id || authUser.id === 'pending-session') return;
    identifyAnalyticsUser({
      id: authUser.id,
      email: authUser.email,
      name: authUser.name,
      role: authUser.role,
    });
  }, [authState, authUser]);

  useEffect(() => {
    const m = window.location.pathname.match(/^\/join\/([A-Za-z0-9_-]+)$/);
    if (m) setPendingInviteCode(m[1]);
  }, []);

  // --------------------------------------------------------------------------
  // الخروج التلقائي بعد خمول المستخدم — 5 دقائق دون أي تفاعل (نقر، لوحة مفاتيح،
  // تمرير، لمس). عند انتهائها: تُلغى الجلسة على الخادم (حذف من Turso) ويُمسح
  // الرمز المحلي ويُعاد المستخدم إلى صفحة تسجيل الدخول فوراً. الخادم يفرض الحد
  // نفسه أيضاً (SESSION_IDLE_MS في server/auth.ts) كطبقة حماية ثانية.
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (authState !== 'authed') return; // مؤقّت الخمول فقط ولجلسة نشطة
    const IDLE_EVENTS = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'scroll', 'focus'] as const;

    const idleLogout = () => {
      const token = getStoredToken();
      // إبطال الجلسة على الخادم ثم مسح الحالة المحلية — LoginPage يظهر تلقائياً
      // keepalive حتى يُرسل الطلب لو كان الخمول بسبب إغلاق التبويب
      if (token) fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {});
      captureAnalyticsEvent(ANALYTICS_EVENTS.signOut, { reason: 'idle_timeout' });
      resetAnalytics();
      clearStoredToken();
      setAuthUser(null);
      setAuthState('guest');
    };

    let timer = 0;
    let cancelled = false;
    const armTimer = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(idleLogout, ms);
    };
    const onActivity = () => { if (idleMsRef.current) armTimer(idleMsRef.current); };
    for (const evt of IDLE_EVENTS) window.addEventListener(evt, onActivity, { passive: true });

    // المدة الفعالة من الخادم (ما خزّنه المدير، أو 30 دقيقة افتراضياً) — نفس
    // افتراض الخادم. 5 دقائق كانت تقطع العمل أثناء انتظار توليد تقرير.
    let idleMsRef = { current: 0 } as { current: number };
    fetch('/api/auth/idle-config')
      .then(r => (r.ok ? r.json() : { idleMs: 30 * 60 * 1000 }))
      .then((d: { idleMs?: number }) => {
        const ms = Number(d?.idleMs);
        idleMsRef.current = Number.isFinite(ms) && ms >= 10_000 ? ms : 30 * 60 * 1000;
        if (!cancelled) armTimer(idleMsRef.current);
      })
      .catch(() => {
        idleMsRef.current = 30 * 60 * 1000;
        if (!cancelled) armTimer(idleMsRef.current);
      });

    // إغلاق فوري في التبويبات الأخرى إذا أنهى تبويبٌ آخر الجلسة (مسح الرمز مشتركاً)
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'carbon_auth_token' && !e.newValue) idleLogout();
    };
    window.addEventListener('storage', onStorage);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      for (const evt of IDLE_EVENTS) window.removeEventListener(evt, onActivity);
      window.removeEventListener('storage', onStorage);
    };
  }, [authState]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) { setAuthState('guest'); return; }
    let cancelled = false;
    const controller = new AbortController();
    // بلا مهلة كان فحص الجلسة المعلّق يُبقي شاشة الدوران إلى الأبد
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    setAuthState('checking');
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async (res) => {
        if (res.status === 401) {
          // الجلسة منتهية/ملغاة فعلاً — امسح الرمز فقط في هذه الحالة
          clearStoredToken();
          if (!cancelled) setAuthState('guest');
          return;
        }
        if (!res.ok) throw new Error('transient server error');
        const data = await res.json();
        if (cancelled) return;
        setAuthUser(data.user);
        setAuthState('authed');
      })
      .catch(() => {
        // لا هوية مؤقتة: مستخدم وهمي بلا بريد/دور كان يمرّ إلى كل الواجهة عند
        // أي انقطاع شبكة. نُظهر حالة خطأ صريحة مع إعادة محاولة.
        if (!cancelled) setAuthState('error');
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [sessionRetry]);

  if (authState === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--cds-background,#161616)]" dir="rtl">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 mx-auto border-2 border-[var(--cds-interactive-01)] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-[var(--cds-text-03,#8d8d8d)]">جاري التحقق من الجلسة...</p>
        </div>
      </div>
    );
  }

  if (authState === 'error') {
    // شاشة الحجب قبل تحميل مزوّد التطبيق — نقرأ اللغة المحفوظة مباشرة
    const isAr = (() => { try { return (localStorage.getItem('carbon_language') || 'ar') === 'ar'; } catch { return true; } })();
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--cds-background,#161616)] p-6" dir={isAr ? 'rtl' : 'ltr'}>
        <div role="alert" className="max-w-md w-full text-center space-y-4 bg-[var(--cds-layer-02,#262626)] border border-[var(--cds-border-subtle,#393939)] rounded-xl p-6">
          <p className="text-sm font-semibold text-[var(--cds-text-01,#f4f4f4)]">
            {isAr ? 'تعذّر التحقق من جلستك' : 'Could not verify your session'}
          </p>
          <p className="text-xs text-[var(--cds-text-03,#8d8d8d)] leading-6">
            {isAr
              ? 'الخادم لم يستجب. جلستك لم تُحذف — قد تكون المشكلة في الشبكة أو إعادة نشر الخادم.'
              : 'The server did not respond. Your session is still saved — this is likely the network or a server restart.'}
          </p>
          <div className="flex gap-2 justify-center">
            <button
              type="button"
              onClick={() => setSessionRetry(n => n + 1)}
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--cds-interactive-01)] hover:bg-[#0353e9] text-white"
            >
              {isAr ? 'إعادة المحاولة' : 'Try again'}
            </button>
            <button
              type="button"
              onClick={() => { clearStoredToken(); setAuthUser(null); setAuthState('guest'); }}
              className="px-4 py-2 text-sm rounded-lg border border-[var(--cds-border-subtle,#393939)] text-[var(--cds-text-02,#c6c6c6)]"
            >
              {isAr ? 'تسجيل الخروج' : 'Sign out'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (authState === 'guest') {
    return (
      <LoginPage
        onAuthSuccess={(user) => {
          identifyAnalyticsUser({
            id: user.id,
            email: user.email,
            name: user.name,
            role: user.role,
          });
          captureAnalyticsEvent(ANALYTICS_EVENTS.signInCompleted, { method: 'password' });
          setAuthUser(user);
          setAuthState('authed');
        }}
      />
    );
  }

  // Secret invite landing: available once logged in (login form shows first for guests)
  if (pendingInviteCode && authState === 'authed') {
    return (
      <AppProvider authUser={authUser}>
        <Suspense fallback={<ViewFallback />}>
        <JoinGroupPage
          code={pendingInviteCode}
          onJoined={() => {
            window.history.replaceState({}, '', '/');
            setPendingInviteCode(null);
            // Open the discussions tab after joining
            window.dispatchEvent(new CustomEvent('carbon-open-discussions'));
          }}
        />
        </Suspense>
      </AppProvider>
    );
  }

  return (
    <AppProvider authUser={authUser} onLogout={() => {
      const token = getStoredToken();
      // keepalive حتى يُرسل الطلب لو كان الخمول بسبب إغلاق التبويب
      if (token) fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {});
      captureAnalyticsEvent(ANALYTICS_EVENTS.signOut, { reason: 'user_initiated' });
      resetAnalytics();
      clearStoredToken();
      setAuthUser(null);
      setAuthState('guest');
    }}>
      <AppErrorBoundary>
        <MainLayout />
      </AppErrorBoundary>
    </AppProvider>
  );
}
