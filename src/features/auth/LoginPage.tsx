/**
 * Login / Register page — gate for the whole platform.
 * Talks to /api/auth/*; stores the session token in localStorage ('carbon_auth_token').
 * The first registered account automatically becomes admin (server-side rule).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Lock, Mail, User as UserIcon, LogIn, UserPlus, ShieldCheck, Database, BarChart3, Eye, EyeOff, Languages, KeyRound, Smartphone, FileText, Table } from 'lucide-react';
import { ResetPasswordPanel, PhoneWithCountryCode } from './ResetPasswordPanel';
import { PHONE_COUNTRIES, validatePhoneNational } from '../../utils/phoneCountries';


type LoginLanguage = 'ar' | 'en';

/** Language preference — same localStorage key AppContext reads after login, so the choice carries over. */
function readLoginLanguage(): LoginLanguage {
  try {
    const saved = localStorage.getItem('carbon_language');
    if (saved === 'ar' || saved === 'en') return saved;
  } catch { /* noop */ }
  return 'ar';
}

interface LoginPageProps {
  onAuthSuccess: (user: { id: string; email: string; name: string; role: string }) => void;
}

/**
 * يشغّل فيديو الخلفية فقط عندما يسمح الجهاز بذلك:
 *  - prefers-reduced-motion → صورة ثابتة.
 *  - Save-Data أو اتصال بطيء → صورة ثابتة.
 * الفيديو إضافة جمالية، ولا يجوز أن يستهلك بيانات مستخدم لا يريدها.
 */
/** سطح المكتب (lg = 1024px): على الموبايل لا نضع عنصر <video> في الصفحة أصلًا. */
function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktop(query.matches);
    update();
    // كلاهما: change لا يُطلق دائمًا عند تغيير مقاس النافذة برمجيًا.
    query.addEventListener('change', update);
    window.addEventListener('resize', update);
    return () => {
      query.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return isDesktop;
}

function useAmbientMediaAllowed(): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const connection = (navigator as any).connection;
      if (connection?.saveData) return;
      if (connection?.effectiveType && /(^|-)2g$/.test(connection.effectiveType)) return;
    } catch {
      return;
    }
    setAllowed(true);
  }, []);
  return allowed;
}

const AUTH_TOKEN_KEY = 'carbon_auth_token';

export function getStoredToken(): string | null {
  try { return localStorage.getItem(AUTH_TOKEN_KEY); } catch { return null; }
}
export function clearStoredToken(): void {
  try { localStorage.removeItem(AUTH_TOKEN_KEY); } catch { /* noop */ }
}

export const LoginPage: React.FC<LoginPageProps> = ({ onAuthSuccess }) => {
  const [lang, setLang] = useState<LoginLanguage>(readLoginLanguage);
  const isAr = lang === 'ar';
  const toggleLang = () => {
    const next: LoginLanguage = lang === 'ar' ? 'en' : 'ar';
    setLang(next);
    try { localStorage.setItem('carbon_language', next); } catch { /* noop */ }
  };
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [forgotMode, setForgotMode] = useState(false); // نافذة "نسيت كلمة المرور"
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // حقل الهاتف (اختياري) في التسجيل: منتقي رمز الدولة + رقم وطني يُتحقق بنمط الدولة حيًّا
  const [regCountry, setRegCountry] = useState(PHONE_COUNTRIES[0]); // سوريا افتراضيًا
  const [regNational, setRegNational] = useState('');
  const [showPhone, setShowPhone] = useState(false); // إظهار حقل الهاتف عند الطلب
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // تحقق البريد عند التسجيل: خطوة البيانات ← خطوة رمز التحقق المُرسل للبريد
  const [regStep, setRegStep] = useState<'details' | 'verify'>('details');
  const [regCode, setRegCode] = useState('');
  const [verification, setVerification] = useState<{ email?: string; devCode?: string; message?: string; uncertain?: boolean } | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  // خلفية الصفحة: صورة دائمة، وفيديو قصير فقط عندما يسمح الجهاز.
  const mediaAllowed = useAmbientMediaAllowed();
  const isDesktop = useIsDesktop();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!mediaAllowed) return;
    // إيقاف الفيديو عند ترك التبويب: لا CPU ولا بطارية بلا مشاهدة.
    const onVisibility = () => {
      const video = videoRef.current;
      if (!video) return;
      if (document.hidden) video.pause();
      else void video.play().catch(() => { /* المتصفح قد يرفض التشغيل التلقائي */ });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [mediaAllowed]);

  /** يطلب رمز تحقق لبريد التسجيل — مستخدم في الإرسال الأول وإعادة الإرسال. */
  const sendRegisterCode = async (): Promise<boolean> => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/register/request-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      // لم نتأكد من الإرسال (انقطاع مؤقت عند المزوّد): ننتقل إلى خطوة الرمز
      // مع تحذير، فالرسالة قد تكون وصلت والرمز صالح فعلاً.
      if (data.deliveryUncertain) {
        setVerification({ email: data.email, message: data.message, uncertain: true });
        setRegStep('verify');
        setRegCode('');
        setResendIn(Math.ceil((data.retryAfterMs || 60_000) / 1000));
        return true;
      }
      if (!res.ok || data.ok === false) throw new Error(data.message || data.error || 'فشل إرسال رمز التحقق');
      setVerification({ email: data.email, devCode: data.devCode, message: data.message });
      setRegStep('verify');
      setRegCode('');
      setResendIn(Math.ceil((data.retryAfterMs || 60_000) / 1000));
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    // حقل الهاتف اختياري لكن إن كتب فيه المستخدم رقمًا فلا بد أن يطابق نمط دولته
    // (نفس قواعد الخادم عبر الوحدة المشتركة — لا مفاجآت عند النقر على "إنشاء الحساب").
    let phoneE164: string | undefined;
    if (mode === 'register' && regNational.trim()) {
      const v = validatePhoneNational(regCountry.dial, regNational);
      if (!v.valid) {
        setError(isAr ? `رقم الهاتف لا يطابق نمط ${regCountry.nameAr} (مثال: ${regCountry.example})` : `Number doesn't match ${regCountry.name} format (e.g. ${regCountry.example})`);
        return;
      }
      phoneE164 = `+${regCountry.dial}${v.nationalDigits}`;
    }
    // توافق مباشر مع سياسة الخادم (الحد الأدنى 8 أحرف مع حرف ورقم) — رسالة
    // inline واضحة فوراً بدل نموذج معلّق دون تفسير
    if (mode === 'register') {
      if (password.length < 8) {
        setError(isAr ? 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' : 'Password must be at least 8 characters');
        return;
      }
      if (!/[a-zA-Z\u0600-\u06FF]/.test(password) || !/\d/.test(password)) {
        setError(isAr ? 'أضف حرفاً واحداً ورقماً واحداً على الأقل لكلمة المرور' : 'Add at least one letter and one number to the password');
        return;
      }
    }
    // خطوة التسجيل الأولى: لا ننشئ الحساب هنا — نرسل رمزاً إلى البريد أولاً
    if (mode === 'register' && regStep === 'details') {
      await sendRegisterCode();
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'login'
          ? { email, password }
          : { email, name, password, phone: phoneE164, code: regCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل الطلب');
      localStorage.setItem(AUTH_TOKEN_KEY, data.token);
      onAuthSuccess(data.user);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const inputCls = 'w-full ps-9 pe-3 py-2.5 text-sm bg-white/10 text-[var(--cds-text-01,#f4f4f4)] placeholder:text-white/55 border border-white/15 rounded-lg focus:border-[var(--cds-interactive-01)] focus:outline-hidden focus:ring-1 focus:ring-blue-600/40 transition-colors backdrop-blur-sm';

  // Bilingual copy for the login gate
  const T = isAr
    ? {
        title: 'منصة تحليل البيانات الذكية',
        subtitle: 'منصة ذكاء وتحليل البيانات — سجّل الدخول للوصول إلى مساحة عملك',
        login: 'تسجيل الدخول', register: 'حساب جديد',
        forgot: 'نسيت كلمة المرور؟', forgotTitle: 'استعادة كلمة المرور',
        phoneOptional: 'رقم الهاتف (اختياري)', addPhone: '+ إضافة رقم هاتف للاستعادة عبر SMS',
        name: 'الاسم الكامل', email: 'البريد الإلكتروني', password: 'كلمة المرور',
        showPass: 'إظهار كلمة المرور',
        processing: 'جاري المعالجة...', enter: 'دخول', create: 'إرسال رمز التحقق',
        verifyTitle: 'تحقق من بريدك الإلكتروني', codeSentTo: 'أرسلنا رمزاً مكوّناً من 6 أرقام إلى',
        codeHint: 'الرمز صالح 10 دقائق — تحقق من مجلد الرسائل غير المرغوبة إن تأخر.',
        confirmCreate: 'تأكيد وإنشاء الحساب', resend: 'إعادة إرسال الرمز', changeEmail: 'تعديل البريد',
        devCodeNote: 'وضع التطوير — الرمز ظاهر هنا للاختبار:',

        local: 'بياناتك محفوظة في حسابك ولا تُنشر للعامة', bcrypt: 'كلمات المرور مشفرة bcrypt',
      }
    : {
        title: 'Smart Data Analytics Platform',
        subtitle: 'AI-powered data & analytics — sign in to reach your workspace',
        login: 'Sign in', register: 'New account',
        forgot: 'Forgot password?', forgotTitle: 'Reset your password',
        phoneOptional: 'Phone number (optional)', addPhone: '+ Add a phone number for SMS recovery',
        name: 'Full name', email: 'Email address', password: 'Password',
        showPass: 'Show password',
        processing: 'Processing...', enter: 'Sign in', create: 'Send verification code',
        verifyTitle: 'Verify your email', codeSentTo: 'We sent a 6-digit code to',
        codeHint: 'The code is valid for 10 minutes — check spam too if it is delayed.',
        confirmCreate: 'Confirm & create account', resend: 'Resend code', changeEmail: 'Change email',
        devCodeNote: 'Dev mode — the code is shown here for testing:',

        local: 'Your data stays in your account — never public', bcrypt: 'Passwords hashed with bcrypt',
      };

  // ثلاث نقاط فقط: ماذا يفعل المستخدم هنا، لا شعارات تسويقية.
  const highlights = isAr
    ? [
        { icon: Table, label: 'استيراد CSV أو SQL ثم تصفية وفحص فوري' },
        { icon: BarChart3, label: 'توصيف إحصائي ونموذج تنبؤي في دقائق' },
        { icon: FileText, label: 'تقرير كل رقم فيه مسند إلى بياناتك' },
      ]
    : [
        { icon: Table, label: 'Import CSV or SQL, then filter and inspect instantly' },
        { icon: BarChart3, label: 'Statistical profiling and a predictive model in minutes' },
        { icon: FileText, label: 'A report where every number traces back to your data' },
      ];

  return (
    <div
      className="relative min-h-screen bg-[#0b0f18]"
      dir={isAr ? 'rtl' : 'ltr'}
      lang={lang}
    >
      {/* خلفية كاملة الشاشة: الفيديو يغطي الصفحة كلها، والنموذج يطفو فوقه. */}
      <div className="absolute inset-0" aria-hidden="true">
        <img
          src="/media/login-promo-poster.jpg"
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
        {mediaAllowed && isDesktop && (
          <video
            ref={videoRef}
            className="absolute inset-0 h-full w-full object-cover object-center"
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            poster="/media/login-promo-poster.jpg"
            tabIndex={-1}
          >
            <source src="/media/login-promo.webm" type="video/webm" />
            <source src="/media/login-promo.mp4" type="video/mp4" />
          </video>
        )}
        {/* تعتيم للنص: أغمق في الوسط حيث البطاقة، وأفتح عند الحواف. */}
        <div className="absolute inset-0 bg-[#0b0f18]/20" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(11,15,24,0.45)_0%,rgba(11,15,24,0.30)_45%,rgba(11,15,24,0.15)_100%)]" />
      </div>

      <div className="relative z-10 flex min-h-screen items-center justify-center p-4 py-10">
        <div className="relative w-full max-w-md">
        {/* Language toggle — choice persists into the post-login workspace via carbon_language */}
        <div className="absolute -top-2 end-0">
          <button
            type="button" onClick={toggleLang}
            className="flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border border-[var(--cds-border-subtle,#393939)] bg-[var(--cds-layer-02,#161616)] text-[var(--cds-text-02,#c6c6c6)] hover:text-[var(--cds-text-01,#f4f4f4)] hover:border-[var(--cds-interactive-01)] transition-colors"
            aria-label={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
            title={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
          >
            <Languages className="w-3.5 h-3.5 text-[var(--cds-interactive-01)]" />
            <span dir="ltr">{isAr ? 'EN' : 'ع'}</span>
          </button>
        </div>
        {/* Brand header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[var(--cds-interactive-01)] shadow-lg shadow-blue-600/30 mb-3">
            <BarChart3 className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
            {T.title}
          </h1>
          <p className="text-xs text-[#c6c6c6] mt-1.5 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
            {T.subtitle}
          </p>
        </div>

        {/* Card — زجاجية: شبه شفافة مع تمويه خلفها ليبقى الفيديو ظاهرًا. */}
        <div className="bg-[#141a26]/30 backdrop-blur-lg border border-white/15 rounded-2xl shadow-2xl shadow-black/40 p-6">
          {/* Mode tabs — مخفية داخل نافذة الاستعادة */}
          {forgotMode ? (
            <div className="text-center mb-5">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-600/15 border border-blue-600/30 mb-2">
                <KeyRound className="w-5 h-5 text-[#78a9ff]" />
              </div>
              <h2 className="text-base font-bold text-[var(--cds-text-01,#f4f4f4)]">{T.forgotTitle}</h2>
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-1 p-1 bg-white/10 border border-white/10 rounded-lg mb-5">
            {(['login', 'register'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => { setMode(m); setError(null); setRegStep('details'); setRegCode(''); }}
                className={`py-2 text-xs font-semibold rounded-md transition-all ${
                  mode === m
                    ? 'bg-[var(--cds-interactive-01)] text-white shadow-sm'
                    : 'text-[var(--cds-text-03,#8d8d8d)] hover:text-[var(--cds-text-01,#f4f4f4)]'
                }`}
              >
                {m === 'login' ? T.login : T.register}
              </button>
            ))}
          </div>
          )}

          {forgotMode ? (
            <ResetPasswordPanel
              lang={lang}
              initialEmail={email} // ما كتبه المستخدم في حقل الدخول — لا نطلب إعادة كتابته
              onBack={() => { setForgotMode(false); setError(null); }}
              onSuccess={() => setForgotMode(false)}
              switchToLogin={(identifier) => {
                // الدخول مباشرة بهوية الاستعادة (بريد أو +هاتف) — الخادم يقبل الاثنين
                setMode('login');
                setEmail(identifier);
                setPassword('');
              }}
            />
          ) : mode === 'register' && regStep === 'verify' ? (
          <form onSubmit={submit} className="space-y-4">
            <div className="text-center space-y-1">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-emerald-600/15 border border-emerald-600/30 mb-1">
                <ShieldCheck className="w-5 h-5 text-[#42be65]" />
              </div>
              <h2 className="text-base font-bold text-[var(--cds-text-01,#f4f4f4)]">{T.verifyTitle}</h2>
              <p className="text-xs text-[var(--cds-text-03,#8d8d8d)]">
                {T.codeSentTo} <b className="text-[var(--cds-text-01,#f4f4f4)]" dir="ltr">{verification?.email || email}</b>
              </p>
            </div>

            {verification?.devCode && (
              <div className="text-[11px] font-mono text-[#f1c21b] bg-[#f1c21b]/10 border border-[#f1c21b]/40 rounded-lg px-3 py-2 flex items-center justify-between gap-2" dir="auto">
                <span>{T.devCodeNote}</span>
                <b className="text-sm tracking-widest">{verification.devCode}</b>
              </div>
            )}

            {verification?.uncertain && (
              <div className="text-[11px] leading-relaxed text-[#f1c21b] bg-[#f1c21b]/10 border border-[#f1c21b]/40 rounded-lg px-3 py-2" dir="auto">
                {verification.message}
              </div>
            )}

            <div className="relative">
              <KeyRound className="w-4 h-4 absolute top-3.5 start-3 text-[var(--cds-text-03,#8d8d8d)]" />
              <input
                type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                value={regCode}
                onChange={(e) => setRegCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="••••••" aria-label={T.verifyTitle} required dir="ltr" autoFocus
                className={`${inputCls} text-center tracking-[0.5em] text-lg font-mono`}
              />
            </div>
            <p className="text-[11px] text-[var(--cds-text-03,#8d8d8d)]" dir="auto">{T.codeHint}</p>

            {error && (
              <div role="alert" aria-live="assertive" className="text-xs text-[#ff8389] bg-[#da1e28]/15 border border-[#da1e28]/40 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit" disabled={busy || regCode.length !== 6}
              className="w-full py-2.5 bg-[var(--cds-interactive-01)] hover:bg-[#0353e9] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 shadow-lg shadow-blue-600/25"
            >
              <UserPlus className="w-4 h-4" />
              {busy ? T.processing : T.confirmCreate}
            </button>

            <div className="flex items-center justify-between text-xs">
              <button
                type="button" onClick={() => { void sendRegisterCode(); }} disabled={busy || resendIn > 0}
                className="text-[#78a9ff] hover:text-[var(--cds-interactive-01)] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {resendIn > 0 ? `${T.resend} (${resendIn})` : T.resend}
              </button>
              <button
                type="button"
                onClick={() => { setRegStep('details'); setRegCode(''); setError(null); }}
                className="text-[var(--cds-text-03,#8d8d8d)] hover:text-[var(--cds-text-01,#f4f4f4)] font-medium"
              >
                {T.changeEmail}
              </button>
            </div>
          </form>
          ) : (
          <form onSubmit={submit} className="space-y-3.5">
            {mode === 'register' && (
              <div className="relative">
                <UserIcon className="w-4 h-4 absolute top-3 start-3 text-[var(--cds-text-03,#8d8d8d)]" />
                <input
                  type="text" value={name} onChange={(e) => setName(e.target.value)}
                  placeholder={T.name} aria-label={T.name}
                  autoComplete="name" required minLength={2}
                  className={inputCls}
                />
              </div>
            )}
            <div className="relative">
              <Mail className="w-4 h-4 absolute top-3 start-3 text-[var(--cds-text-03,#8d8d8d)]" />
              <input
                type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder={T.email} aria-label={T.email}
                autoComplete="username" required dir="ltr"
                className={`${inputCls} text-left`}
              />
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 absolute top-3 start-3 text-[var(--cds-text-03,#8d8d8d)]" />
              {/* الحد الأدنى للتسجيل فقط؛ فرضه في الدخول كان يمنع المتصفح من
                  إرسال كلمة مرور قديمة/مستعادة أقصر بلا أي رسالة من التطبيق. */}
              <input
                type={showPassword ? 'text' : 'password'} value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={T.password} aria-label={T.password}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                required minLength={mode === 'register' ? 8 : undefined} dir="ltr"
                className={`${inputCls} text-left pe-10`}
              />
              <button
                type="button" onClick={() => setShowPassword(v => !v)}
                className="absolute top-2.5 end-3 text-[var(--cds-text-03,#8d8d8d)] hover:text-[var(--cds-text-01,#f4f4f4)]"
                aria-label={T.showPass}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {mode === 'register' && password.length > 0 && password.length < 8 && (
              <p className="text-[11px] text-[#f1c21b]" dir="auto">
                {isAr ? 'كلمة المرور قصيرة — الحد الأدنى 8 أحرف، ويجب أن تحتوي حرفاً ورقماً' : 'Short password — minimum 8 characters with at least one letter and one number'}
              </p>
            )}
            {mode === 'register' && (
              <div className="space-y-1.5">
                {!showPhone && !regNational ? (
                  <button
                    type="button" onClick={() => setShowPhone(true)}
                    className="text-xs text-[#78a9ff] hover:text-[var(--cds-interactive-01)] font-medium flex items-center gap-1"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    {T.addPhone}
                  </button>
                ) : (
                  <>
                    <label className="text-[11px] text-[var(--cds-text-03,#8d8d8d)]">{T.phoneOptional}</label>
                    <PhoneWithCountryCode
                      isAr={isAr}
                      country={regCountry}
                      setCountry={setRegCountry}
                      national={regNational}
                      setNational={setRegNational}
                      invalidMsg={regNational && !validatePhoneNational(regCountry.dial, regNational).valid
                        ? (isAr ? `لا يطابق نمط ${regCountry.nameAr} (مثال: ${regCountry.example})` : `Doesn't match ${regCountry.name} format`)
                        : null}
                    />
                    <button
                      type="button" onClick={() => { setShowPhone(false); setRegNational(''); }}
                      className="text-[10px] text-[var(--cds-text-03,#8d8d8d)] hover:text-[#ff8389]"
                    >
                      {isAr ? 'إزالة' : 'Remove'}
                    </button>
                  </>
                )}
              </div>
            )}
            {mode === 'login' && (
              <div className="text-end">
                <button
                  type="button"
                  onClick={() => { setForgotMode(true); setError(null); }}
                  className="text-xs text-[#78a9ff] hover:text-[var(--cds-interactive-01)] font-medium"
                >
                  {T.forgot}
                </button>
              </div>
            )}

            {error && (
              <div role="alert" aria-live="assertive" className="text-xs text-[#ff8389] bg-[#da1e28]/15 border border-[#da1e28]/40 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit" disabled={busy}
              className="w-full py-2.5 bg-[var(--cds-interactive-01)] hover:bg-[#0353e9] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 shadow-lg shadow-blue-600/25"
            >
              {mode === 'login' ? <LogIn className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
              {busy ? T.processing : mode === 'login' ? T.enter : T.create}
            </button>
          </form>
          )}

          {/* لا نُعلن للزوار أن أول حساب يصبح مديرًا — كان دعوة صريحة للسباق
              نحو صلاحية admin على أي نشر جديد. */}
        </div>

        <div className="mt-5 flex items-center justify-center gap-4 text-[10px] text-[var(--cds-text-03,#8d8d8d)]">
          <span className="flex items-center gap-1"><Database className="w-3 h-3" /> {T.local}</span>
          <span className="flex items-center gap-1"><Lock className="w-3 h-3" /> {T.bcrypt}</span>
        </div>

        <ul className="mt-5 grid gap-2 text-[11px] text-[#d0d0d0] drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
          {highlights.map(item => {
            const Icon = item.icon;
            return (
              <li key={item.label} className="flex items-center gap-2">
                <Icon className="w-3.5 h-3.5 text-[#78a9ff] shrink-0" />
                <span>{item.label}</span>
              </li>
            );
          })}
        </ul>
        </div>
      </div>
    </div>
  );
};
