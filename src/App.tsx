import React, { Suspense, lazy, useState, useEffect } from 'react';
import { AnimatePresence } from 'motion/react';
import { AppProvider, useApp } from './context/AppContext';
import { LoginPage, getStoredToken, clearStoredToken } from './features/auth/LoginPage';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { FeatureFlagsModal } from './components/layout/FeatureFlagsModal';
import { LandingPage } from './features/landing/LandingPage';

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

const MainLayout: React.FC = () => {
  const { activeTab, setActiveTab, language } = useApp();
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
        return <AdminPage />;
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
        return <SuggestionsAdminPage />;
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
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[var(--cds-background)] transition-colors duration-150">
          <div className="max-w-7xl mx-auto">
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
  const [authState, setAuthState] = useState<'checking' | 'guest' | 'authed'>('checking');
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
      if (token) fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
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

    // المدة الفعالة من الخادم (القيمة التي خزّنها المدير في Turso، أو 5 دقائق افتراضياً)
    // — لو فشل الجلب نستخدم 5 دقائق (نفس افتراض الخادم).
    let idleMsRef = { current: 0 } as { current: number };
    fetch('/api/auth/idle-config')
      .then(r => (r.ok ? r.json() : { idleMs: 5 * 60 * 1000 }))
      .then((d: { idleMs?: number }) => {
        const ms = Number(d?.idleMs);
        idleMsRef.current = Number.isFinite(ms) && ms >= 10_000 ? ms : 5 * 60 * 1000;
        if (!cancelled) armTimer(idleMsRef.current);
      })
      .catch(() => {
        idleMsRef.current = 5 * 60 * 1000;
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
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(async (res) => {
        if (res.status === 401) {
          // الجلسة منتهية/ملغاة فعلاً — امسح الرمز فقط في هذه الحالة
          clearStoredToken();
          setAuthState('guest');
          return;
        }
        if (!res.ok) throw new Error('transient server error');
        const data = await res.json();
        setAuthUser(data.user);
        setAuthState('authed');
      })
      .catch(() => {
        // خطأ شبكة/خادم عابر (mất الاتصال أثناء إعادة النشر مثلاً) — احتفظ بالجلسة
        // وأمِل التحقق بدل الخروج القسري، حتى لا يفقد المستخدم ولاسته بلا سبب.
        setAuthState('authed');
        setAuthUser({ id: 'pending-session', email: '', name: '', role: 'analyst' });
        // إعادة المحاولة من الخلف — عند النجاح نستبدل الهوية المؤقتة بالحقيقية
        fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
          .then(async (res) => {
            if (res.status === 401) { clearStoredToken(); setAuthUser(null); setAuthState('guest'); return; }
            if (!res.ok) return; // نستمر بالهوية المؤقتة حتى المحاولة التالية
            const data = await res.json();
            setAuthUser(data.user);
          })
          .catch(() => {});
      });
  }, []);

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
      if (token) fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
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
