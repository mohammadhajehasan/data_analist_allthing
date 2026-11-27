/** عناصر عرض مشتركة في صفحة القرارات — نفس مفردات تصميم المنصة. */
import React from 'react';
import { AlertTriangle } from 'lucide-react';

export const Card: React.FC<{ title: string; hint?: string; icon?: React.ElementType; children: React.ReactNode; step?: number }> = ({ title, hint, icon: Icon, children, step }) => (
  <section className="rounded-xl border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-01)] p-4 space-y-3">
    <header className="flex items-start gap-2">
      {step ? (
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--cds-interactive-01)] text-[10px] font-bold text-white">{step}</span>
      ) : Icon ? (
        <Icon size={16} className="mt-0.5 text-[var(--cds-interactive-01)] shrink-0" />
      ) : null}
      <div className="min-w-0">
        <h3 className="text-sm font-bold text-[var(--cds-text-01)]">{title}</h3>
        {hint && <p className="text-[11px] leading-relaxed text-[var(--cds-text-03)] mt-1">{hint}</p>}
      </div>
    </header>
    {children}
  </section>
);

export const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block space-y-1">
    <span className="text-[11px] font-medium text-[var(--cds-text-02)]">{label}</span>
    {children}
  </label>
);

export const inputClass =
  'w-full rounded-lg border border-[var(--cds-border-subtle)] bg-[var(--cds-input-bg)] px-3 py-2 text-xs text-[var(--cds-text-01)] placeholder:text-[var(--cds-text-03)] outline-none transition focus:border-[var(--cds-interactive-01)] focus:ring-1 focus:ring-[var(--cds-interactive-01)] disabled:opacity-60 disabled:cursor-not-allowed';

export const Btn: React.FC<{ onClick: () => void; children: React.ReactNode; busy?: boolean; tone?: 'primary' | 'ghost' | 'danger'; disabled?: boolean }> = ({ onClick, children, busy, tone = 'primary', disabled }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={busy || disabled}
    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed ${
      tone === 'primary'
        ? 'bg-[var(--cds-interactive-01)] text-white hover:opacity-90'
        : tone === 'danger'
          ? 'border border-[var(--cds-danger)] text-[var(--cds-danger)] hover:bg-[var(--cds-danger)]/10'
          : 'border border-[var(--cds-border-subtle)] text-[var(--cds-text-02)] hover:bg-[var(--cds-layer-02)]'
    }`}
  >
    {busy ? '…' : children}
  </button>
);

export const Badge: React.FC<{ tone: 'ok' | 'warn' | 'bad' | 'info'; children: React.ReactNode }> = ({ tone, children }) => {
  const map = {
    ok: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30',
    warn: 'bg-amber-500/10 text-amber-600 border-amber-500/30',
    bad: 'bg-red-500/10 text-red-600 border-red-500/30',
    info: 'bg-sky-500/10 text-sky-600 border-sky-500/30',
  } as const;
  return <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${map[tone]}`}>{children}</span>;
};

export const ErrorLine: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <p className="flex items-start gap-1 text-[11px] text-[var(--cds-danger)]">
      <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {message}
    </p>
  ) : null;

export const nf = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
