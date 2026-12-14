import React, { useEffect, useMemo, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { qualityScoreOf } from '../../utils/qualityScore';

const DISMISS_KEY = 'next_step_dismissed_step';
const MODELS_KEY = 'datamodeling_saved_models';

interface NextStep {
  id: 'dataset' | 'profile' | 'model' | 'report';
  tab: string;
  labelAr: string;
  labelEn: string;
  ctaAr: string;
  ctaEn: string;
}

/**
 * شريط «الخطوة التالية»: سطر واحد أعلى مساحة العمل يقترح الخطوة المنطقية
 * حسب حالة المجموعة النشطة. الاختفاء مرتبط بالخطوة نفسها، فإن تقدّم المستخدم
 * ظهرت الخطوة التالية بدل أن يبقى الشريط مخفيًا للأبد.
 */
export const NextStepBar: React.FC = () => {
  const { activeTab, activeDataset, reports, modelingResult, setActiveTab, language } = useApp();
  const isAr = language === 'ar';

  const [dismissed, setDismissed] = useState<string>(() => {
    try { return localStorage.getItem(DISMISS_KEY) || ''; } catch { return ''; }
  });
  const [hasSavedModel, setHasSavedModel] = useState(false);

  // النماذج المحفوظة تعيش في localStorage (مكتبة الاستوديو) لا في الحالة العامة.
  useEffect(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(MODELS_KEY) || '[]');
      setHasSavedModel(Array.isArray(parsed) && parsed.length > 0);
    } catch {
      setHasSavedModel(false);
    }
  }, [activeTab, activeDataset?.id, modelingResult]);

  const step = useMemo<NextStep | null>(() => {
    if (!activeDataset) {
      return {
        id: 'dataset', tab: 'datasets',
        labelAr: 'لم تُختر مجموعة بيانات بعد', labelEn: 'No dataset selected yet',
        ctaAr: 'اختر مجموعة', ctaEn: 'Pick a dataset',
      };
    }
    if (qualityScoreOf(activeDataset) == null) {
      return {
        id: 'profile', tab: 'profiling',
        labelAr: `المجموعة «${activeDataset.name}» لم تُوصف بعد`, labelEn: `"${activeDataset.name}" is not profiled yet`,
        ctaAr: 'شغّل التوصيف', ctaEn: 'Run profiling',
      };
    }
    if (!modelingResult && !hasSavedModel) {
      return {
        id: 'model', tab: 'datamodeling',
        labelAr: 'لا يوجد نموذج مبني على هذه المجموعة', labelEn: 'No model built on this dataset',
        ctaAr: 'ابنِ نموذجًا', ctaEn: 'Build a model',
      };
    }
    if (!reports || reports.length === 0) {
      return {
        id: 'report', tab: 'reports',
        labelAr: 'لا يوجد تقرير بعد', labelEn: 'No report yet',
        ctaAr: 'أنشئ تقريرًا', ctaEn: 'Create a report',
      };
    }
    return null;
  }, [activeDataset, modelingResult, hasSavedModel, reports]);

  if (!step || activeTab === 'landing' || dismissed === step.id) return null;

  const dismiss = () => {
    setDismissed(step.id);
    try { localStorage.setItem(DISMISS_KEY, step.id); } catch { /* private mode */ }
  };

  return (
    <div
      className="mb-3 flex items-center gap-2 rounded-lg border border-[var(--cds-border-subtle,#393939)] bg-[var(--cds-layer-01,#262626)] px-3 py-1.5 text-[11px]"
      dir={isAr ? 'rtl' : 'ltr'}
      role="status"
    >
      <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--cds-interactive-01)]" />
      <span className="shrink-0 font-semibold text-[var(--cds-text-02,#c6c6c6)]">
        {isAr ? 'الخطوة التالية:' : 'Next step:'}
      </span>
      <span className="truncate text-[var(--cds-text-01,#f4f4f4)]">
        {isAr ? step.labelAr : step.labelEn}
      </span>
      <div className="ms-auto flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => setActiveTab(step.tab)}
          className="rounded-md bg-[var(--cds-interactive-01)] px-2 py-0.5 font-semibold text-white hover:opacity-90 transition-opacity"
        >
          {isAr ? step.ctaAr : step.ctaEn}
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label={isAr ? 'إخفاء شريط الخطوة التالية' : 'Hide next step bar'}
          title={isAr ? 'إخفاء' : 'Hide'}
          className="rounded-md p-0.5 text-[var(--cds-text-03,#8d8d8d)] hover:bg-[var(--cds-layer-02)] hover:text-[var(--cds-text-01)] transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
