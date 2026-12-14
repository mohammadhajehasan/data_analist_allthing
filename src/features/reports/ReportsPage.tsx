import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import ActiveAiBadge from '../../components/ai/ActiveAiBadge';
import { DataStory, DataStoryChapter, WidgetConfig } from '../../types';
import { aiAuthHeaders } from '../../utils/aiAccessGuard';
import { useActiveDatasetRows } from '../../hooks/useActiveDatasetRows';
import { buildReportHtml, downloadReportFile, reportFileBase } from '../../utils/reportExport';
import { buildChapterChartFromWidget, importableChartWidgets } from '../../utils/dashboardChartImport';
import { verifyStoryNumbers } from '../../utils/reportGrounding';
import { buildStoryBaseline, diffStoryBaseline, withStoryBaseline } from '../../utils/reportLiveDiff';
import { applyBestVoice } from '../../services/bestVoice';
import { StoryChartRenderer } from '../../components/reports/StoryChartRenderer';
import { AlertsPanel } from '../../components/dashboards/AlertsPanel';
import { EmptyState } from '../../components/common/EmptyState';
import {
  FileText,
  Sparkles,
  Download,
  Printer,
  CheckCircle2,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  Clock,
  BarChart3,
  Layers,
  Database,
  Cpu,
  Settings2,
  Volume2,
  VolumeX,
  Copy,
  Check,
  ChevronRight,
  ChevronLeft,
  BookOpen,
  Presentation,
  ListFilter,
  RefreshCw,
  ExternalLink,
  Zap,
  PenLine,
  Sliders,
  X,
  ShieldCheck,
  RotateCcw,
} from 'lucide-react';

const FOCUS_ANGLES = [
  { id: 'comprehensive', labelAr: 'سرد تنفيذي استراتيجي شامل', labelEn: 'Comprehensive Executive Synthesis', icon: Layers },
  { id: 'financial_growth', labelAr: 'تعظيم الإيرادات وهوامش الربح', labelEn: 'Revenue & Margin Growth Optimization', icon: TrendingUp },
  { id: 'anomaly_risk', labelAr: 'كشف المخاطر والأنماط الشاذة', labelEn: 'Anomaly Audit & Risk Governance', icon: AlertTriangle },
  { id: 'customer_demographics', labelAr: 'ديناميكيات الشرائح وسلوك العملاء', labelEn: 'Customer Segmentation & Behavioral Dynamics', icon: Zap },
  { id: 'operational_efficiency', labelAr: 'الكفاءة التشغيلية وسلاسل الإمداد', labelEn: 'Operational & Supply Chain Velocity', icon: RefreshCw },
];

const TONES = [
  { id: 'executive', labelAr: 'تنفيذي استراتيجي رفيع المستوى', labelEn: 'High-Level Strategic Executive' },
  { id: 'technical', labelAr: 'علم بيانات وإحصاء تحليلي معمق', labelEn: 'Deep Data Science & Statistical' },
  { id: 'journalistic', labelAr: 'سرد قصصي استقصائي تفاعلي', labelEn: 'Journalistic & Scrollytelling' },
  { id: 'action_oriented', labelAr: 'إجرائي موجه للتنفيذ الفوري', labelEn: 'Action-Oriented Playbook' },
];

const PROVIDER_OPTIONS = [
  {
    id: 'gemini',
    name: 'Google Gemini (Cloud)',
    models: [
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash (Ultra Fast & Analytical)' },
      { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro (Deep Strategic Reasoning)' },
      { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite (Low Latency)' },
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama (Private / On-Premise)',
    // Empty on purpose: the model list comes from /api/ai/ollama/tags, i.e. the
    // models actually pulled on this machine. A static list offered models the
    // daemon does not have, so picking one failed on the first request.
    models: [],
  },
  {
    id: 'qwen',
    name: 'Qwen AI (Alibaba Cloud)',
    models: [
      { id: 'qwen/qwen-2.5-coder-32b', name: 'Qwen 2.5 Coder 32B' },
      { id: 'qwen/qwen-max', name: 'Qwen Max (Flagship)' },
      { id: 'qwen/qwen-plus', name: 'Qwen Plus' },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek AI (Cloud)',
    models: [
      { id: 'deepseek/deepseek-chat', name: 'DeepSeek V3 (Enterprise Analytics)' },
      { id: 'deepseek/deepseek-reasoner', name: 'DeepSeek R1 (Advanced Chain-of-Thought)' },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (Multi-Model Gateway)',
    models: [
      { id: 'openrouter/anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5 (Anthropic)' },
      { id: 'openrouter/deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
      { id: 'openrouter/nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning (Free)' },
      { id: 'openrouter/qwen/qwen3.8-27b:free', name: 'Qwen 3.8 27B (Free)' },
    ],
  },
];

export const ReportsPage: React.FC = () => {
  const {
    datasets,
    activeDataset,
    setActiveDataset,
    setActiveDatasetId,
     aiSettings,
    availableAIModels,
    refreshCloudModels,
    user,
    workspace,
    dataStories,
    dashboards,
    saveDataStory,
    loadDatasetRows,
    language,
    setActiveTab: navigateTo,
    t,
    toast,
  } = useApp();

  const isAr = language === 'ar';

  // Reports compute on the full rows: without this the page used to post an
  // empty `data: []` (datasets load lazily) and every generated chart was blank.
  useActiveDatasetRows(activeDataset);

  // Story generation state & parameters
  const [selectedProvider, setSelectedProvider] = useState<string>(aiSettings?.activeProvider || 'gemini');
  const [selectedModel, setSelectedModel] = useState<string>(aiSettings?.activeModel || 'gemini-3.8-flash');
  // رسوم تُستورد من لوحات التحكم وتُضمَّن في قصة الذكاء الاصطناعي (مفاتيح `dashboardId||widgetId`)
  const [pinnedCharts, setPinnedCharts] = useState<string[]>([]);
  const [modelsRefreshing, setModelsRefreshing] = useState(false);
  const [installedOllamaModels, setInstalledOllamaModels] = useState<string[]>([]);
  const [ollamaModelsLoading, setOllamaModelsLoading] = useState(false);
  const [ollamaModelsError, setOllamaModelsError] = useState('');
  const [selectedFocus, setSelectedFocus] = useState<string>('comprehensive');
  const [selectedTone, setSelectedTone] = useState<string>('executive');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStep, setGenerationStep] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'studio' | 'library'>('studio');
  const [viewMode, setViewMode] = useState<'scrolly' | 'slides' | 'markdown'>('scrolly');
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);

  // Manual story builder state (user writes the report by hand instead of using the AI generator)
  const [storyBasis, setStoryBasis] = useState<'ai' | 'manual'>('ai');
  const [manualTitle, setManualTitle] = useState('');
  const [manualSubtitle, setManualSubtitle] = useState('');
  const [manualSummary, setManualSummary] = useState('');
  const [importingChart, setImportingChart] = useState<string | null>(null);
  const [manualChapters, setManualChapters] = useState<DataStoryChapter[]>([
    { id: `ch-${Date.now()}`, chapterNumber: 1, title: '', titleAr: '', narrative: '', narrativeAr: '', chartType: 'bar', chartData: [], insights: [], insightsAr: [], takeaway: '', takeawayAr: '' },
  ]);

  // Active Story selection
  const [activeStory, setActiveStory] = useState<DataStory | null>(
    dataStories.length > 0 ? dataStories[0] : null
  );

  // Audio speech synthesis
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  // Ollama model list must reflect what is actually installed. It is refreshed
  // whenever the local provider is selected, so a model pulled after the page
  // loaded shows up without a reload.
  useEffect(() => {
    if (selectedProvider !== 'ollama') return;
    let alive = true;
    setOllamaModelsLoading(true);
    setOllamaModelsError('');
    fetch('/api/ai/ollama/tags', { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((body: any) => {
        if (!alive) return;
        const names = Array.isArray(body?.models)
          ? body.models.map((m: any) => String(m?.name || '')).filter(Boolean)
          : [];
        setInstalledOllamaModels(names);
        if (names.length === 0) {
          setOllamaModelsError(isAr
            ? 'لا يوجد نموذج Ollama مثبّت. نفّذ ollama pull <model> ثم أعد المحاولة.'
            : 'No Ollama model is installed. Run ollama pull <model> and retry.');
        }
      })
      .catch(() => {
        if (!alive) return;
        setInstalledOllamaModels([]);
        setOllamaModelsError(isAr
          ? 'تعذر الوصول إلى Ollama المحلي. تأكد من تشغيله (ollama serve).'
          : 'Could not reach the local Ollama daemon. Make sure ollama serve is running.');
      })
      .finally(() => { if (alive) setOllamaModelsLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProvider, language]);

  // نماذج السحابة تأتي من اكتشاف المزوّد بمفتاح الحساب (availableAIModels تحمل
  // discoveredModels المحفوظة بعد آخر جلب)، والقائمة الثابتة احتياط فقط حين لم
  // يُكتشف شيء بعد — لا قائمة نماذج مجمّدة تمنع اختيار نموذج متاح فعلًا.
  // المزوّدون الموجودون في إعدادات الحساب يظهرون هنا أيضًا (خادم خاص/FreeLLMAPI)
  // بدل قائمة ثابتة تخفي مزوّدًا ضبط المستخدم مفتاحه فعلًا.
  const providerOptions = useMemo(() => {
    const base = PROVIDER_OPTIONS.map(p => ({ id: p.id, name: p.name }));
    const extras: Array<{ id: string; name: string }> = [];
    for (const id of ['custom_openai', 'freellmapi']) {
      const cfg = (aiSettings?.providers as any)?.[id];
      if (cfg && !base.some(option => option.id === id)) {
        extras.push({ id, name: cfg.nameAr || cfg.name || id });
      }
    }
    return [...base, ...extras];
  }, [aiSettings?.providers]);

  const staticProviderModels = PROVIDER_OPTIONS.find(p => p.id === selectedProvider)?.models || [];
  const discoveredProviderModels = useMemo(
    () => availableAIModels
      .filter(m => m.provider === selectedProvider)
      .map(m => ({ id: m.id, name: m.name })),
    [availableAIModels, selectedProvider],
  );
  const modelsForProvider = selectedProvider === 'ollama'
    ? installedOllamaModels.map(name => ({ id: `ollama/${name}`, name }))
    : (discoveredProviderModels.length > 0 ? discoveredProviderModels : staticProviderModels);
  // Local generation is impossible without a pulled model — say so instead of
  // sending a request that the daemon answers with 404.
  const ollamaWithoutModel = selectedProvider === 'ollama' && modelsForProvider.length === 0;

  // Update selected model when provider changes (or the installed list arrives)
  useEffect(() => {
    if (modelsForProvider.length === 0) return;
    if (!modelsForProvider.some(m => m.id === selectedModel)) {
      setSelectedModel(modelsForProvider[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProvider, installedOllamaModels.length, selectedModel]);

  // A story created by the assistant/copilot lands in the library; open the
  // newest one so its export toolbar is available without an extra click.
  // وكذلك: تعديل المساعد (UPDATE_REPORT) يُحفظ في المكتبة، فيجب أن تُحدّث
  // القصة المعروضة فورًا بدل أن تبقى النسخة القديمة على الشاشة.
  useEffect(() => {
    if (dataStories.length === 0) return;
    if (!activeStory) {
      setActiveStory(dataStories[0]);
      return;
    }
    const latest = dataStories.find(story => story.id === activeStory.id);
    if (latest && latest !== activeStory) setActiveStory(latest);
  }, [dataStories, activeStory]);

  // Handle Speech Synthesis Read-Aloud
  const handleToggleSpeech = () => {
    if (!('speechSynthesis' in window)) {
      toast({
        title: isAr ? 'غير مدعوم' : 'Not Supported',
        description: isAr ? 'ميزة قراءة النصوص الصوتية غير مدعومة في متصفحك.' : 'Speech synthesis is not supported in this browser.',
        variant: 'warning',
      });
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    if (!activeStory) return;

    const narrativeParts = [
      isAr ? (activeStory.titleAr || activeStory.title) : activeStory.title,
      isAr ? (activeStory.executiveSummaryAr || activeStory.executiveSummary) : activeStory.executiveSummary,
      ...(activeStory.chapters || activeStory.sections || []).map(ch =>
        `${isAr ? (ch.titleAr || ch.title) : ch.title}. ${isAr ? (ch.narrativeAr || ch.narrative) : ch.narrative}`
      ),
    ];

    const fullText = narrativeParts.join(' ... ');
    const utterance = new SpeechSynthesisUtterance(fullText);
    const tl: 'ar-SA' | 'en-US' = isAr ? 'ar-SA' : 'en-US';
    utterance.lang = tl;
    // أفضل صوت متاح من النظام لهذه اللغة تلقائياً
    applyBestVoice(utterance, tl);
    utterance.rate = 0.95;

    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
    setIsSpeaking(true);
  };

  // Stop speech when story changes
  useEffect(() => {
    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [activeStory]);

  // جلب نماذج المزوّد فعليًا بمفتاحه المحفوظ (أو بمفتاح البيئة) ثم الظهور في القائمة.
  const handleRefreshModels = async () => {
    if (selectedProvider === 'ollama') return;
    setModelsRefreshing(true);
    try {
      const found = await refreshCloudModels(
        selectedProvider as any,
        undefined,
        aiSettings?.providers?.[selectedProvider as any]?.endpointUrl,
      );
      toast({
        title: found.length > 0
          ? (isAr ? 'تم جلب نماذج المزوّد' : 'Provider models loaded')
          : (isAr ? 'لم تُعد النماذج أي نموذج' : 'No models returned'),
        description: found.length > 0
          ? (isAr ? `${found.length} نموذجًا متاحًا لهذا الحساب — القائمة أعلاه محدّثة.` : `${found.length} models available to this account — the list above is refreshed.`)
          : (isAr ? 'تحقق من مفتاح المزوّد في إعدادات النماذج، ومن الاتصال بالشبكة.' : 'Check the provider key in model settings and the network connection.'),
        variant: found.length > 0 ? 'success' : 'warning',
      });
    } catch (err: any) {
      toast({
        title: isAr ? 'تعذّر جلب النماذج' : 'Could not load models',
        description: err?.message || (isAr ? 'فشل الاتصال بالمزوّد.' : 'Provider request failed.'),
        variant: 'error',
      });
    } finally {
      setModelsRefreshing(false);
    }
  };

  const handleGenerateStory = async () => {
    // حارس: لا توجد مجموعة بيانات نشطة — التوليد يحتاج بيانات حقيقية
    if (!activeDataset) {
      toast({
        title: isAr ? 'لا توجد مجموعة بيانات' : 'No Dataset',
        description: isAr ? 'ارفع مجموعة بيانات أولاً من صفحة المجموعات ثم عد لتوليد التقرير.' : 'Upload a dataset via the Datasets page first, then generate the report.',
        variant: 'warning',
      });
      return;
    }
    if (ollamaWithoutModel) {
      toast({
        title: isAr ? 'لا يوجد نموذج محلي جاهز' : 'No Local Model Ready',
        description: isAr
          ? 'لم يُعثر على أي نموذج Ollama مثبّت. نفّذ ollama pull <model> ثم اختره من القائمة.'
          : 'No installed Ollama model was found. Run ollama pull <model>, then pick it from the list.',
        variant: 'warning',
      });
      return;
    }
    setIsGenerating(true);
    setGenerationStep(isAr ? '1/3: استخراج الخصائص الإحصائية والانحرافات المعيارية...' : '1/3: Extracting statistical variance & data distribution...');

    const stepTimer = setTimeout(() => {
      setGenerationStep(isAr ? `2/3: إرسال الطلب إلى مزود الذكاء الاصطناعي [${selectedModel}]...` : `2/3: Synthesizing narrative with [${selectedModel}]...`);
    }, 1200);

    const stepTimer2 = setTimeout(() => {
      setGenerationStep(isAr ? '3/3: بناء الفصول السردية وإعداد الرسوم البيانية التوضيحية...' : '3/3: Assembling chapters & illustrative chart points...');
    }, 2800);

    try {
      // Rows are required for real chart series. Load them if the analyst came
      // straight to Reports, and cap the payload so large datasets still fit the
      // server body limit (10MB) instead of failing with 413.
      let datasetForStory = activeDataset;
      if (!Array.isArray(datasetForStory.data) || datasetForStory.data.length === 0) {
        setGenerationStep(isAr ? '0/3: تحميل صفوف المجموعة…' : '0/3: Loading dataset rows…');
        const loaded = await loadDatasetRows(activeDataset.id);
        if (loaded && Array.isArray(loaded.data) && loaded.data.length > 0) datasetForStory = loaded;
      }
      if (!Array.isArray(datasetForStory.data) || datasetForStory.data.length === 0) {
        throw new Error(isAr
          ? 'لم تُحمّل صفوف المجموعة، لذلك لن تُبنى رسوم حقيقية. أعد المحاولة بعد فتح المجموعة من صفحة مجموعات البيانات.'
          : 'Dataset rows are not loaded, so real charts cannot be built. Retry after opening the dataset once.');
      }
      const MAX_REPORT_ROWS = 5000;
      const rowsForStory = datasetForStory.data.length > MAX_REPORT_ROWS
        ? datasetForStory.data.slice(0, MAX_REPORT_ROWS)
        : datasetForStory.data;
      const storyDataset = { ...datasetForStory, data: rowsForStory };

      // الرسوم المثبّتة من لوحات التحكم تُعاد حساب سلاسلها من نفس الصفوف (لا نسخ
      // أرقام محفوظة)، ثم يضمّها الخادم فصلًا مستقلًا في القصة المولّدة.
      const pinnedChartPayload = pinnedCharts
        .map(encoded => {
          const [dashboardId, widgetId] = encoded.split('||');
          const dashboard = (dashboards || []).find(d => d.id === dashboardId);
          const widget = dashboard?.widgets?.find(w => w.id === widgetId);
          if (!dashboard || !widget) return null;
          const imported = buildChapterChartFromWidget(widget, dashboard, datasetForStory.data || [], language);
          if (!imported) return null;
          return {
            title: widget.titleAr || widget.title,
            titleAr: widget.titleAr || widget.title,
            chartType: imported.chartType,
            chartData: imported.chartData,
            xAxis: imported.xAxis,
            yAxis: imported.yAxis,
            chartExplanation: imported.explanation,
            chartExplanationAr: imported.explanationAr,
          };
        })
        .filter(Boolean);

      const res = await fetch('/api/datastory/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiAuthHeaders() },
        body: JSON.stringify({
          dataset: storyDataset,
          language,
          provider: selectedProvider,
          model: selectedModel,
          focusAngle: selectedFocus,
          tone: selectedTone,
          endpointUrl: aiSettings?.providers?.[selectedProvider as any]?.endpointUrl,
          pinnedCharts: pinnedChartPayload,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        const errMsg = typeof data?.error === 'string' ? data.error : (isAr ? 'تعذر توليد قصة البيانات' : 'Could not generate data story');
        throw new Error(errMsg);
      }
      if (data.story) {
        // لقطة الأساس هي ما يجعل التقرير «حيًّا» لاحقًا: تُحفظ مع القصة
        // فتُقارن بها بيانات المجموعة عند كل تحديث، دون خادم إضافي.
        // الأساس يُبنى من كامل الصفوف المحمّلة (لا من النسخة المقتطعة للطلب)،
        // حتى تكون المقارنة اللاحقة مع نفس البيانات بنفس التغطية.
        const storyWithBaseline = withStoryBaseline(
          data.story,
          buildStoryBaseline({ columns: datasetForStory.columns || [], data: datasetForStory.data || [] }),
        );
        saveDataStory(storyWithBaseline);
        setActiveStory(storyWithBaseline);
        setActiveSlideIndex(0);
        toast({
          title: isAr ? 'تم توليد قصة البيانات بنجاح' : 'Data Story Synthesized Successfully',
          description: isAr
            ? `تم إنشاء تقرير سردي مدعوم بالرسوم البيانية باستخدام نموذج ${selectedModel}`
            : `Generated multi-chapter narrative with interactive charts via ${selectedModel}`,
          variant: 'success',
        });
      } else {
        toast({
          title: isAr ? 'استجابة غير مكتملة' : 'Incomplete Response',
          description: isAr ? 'رد الخادم لا يحتوّي على قصة بيانات. حاول مجدداً أو اختر نموذجاً آخر.' : 'Server response contained no data story. Try again or pick another model.',
          variant: 'error',
        });
      }
    } catch (err: any) {
      console.error('Report generation error:', err);
      toast({
        title: isAr ? 'خطأ في توليد القصة' : 'Story Generation Error',
        description: err?.message || (isAr ? 'تعذر الاتصال بمزود الذكاء الاصطناعي' : 'Could not reach AI provider'),
        variant: 'error',
      });
    } finally {
      clearTimeout(stepTimer);
      clearTimeout(stepTimer2);
      setIsGenerating(false);
      setGenerationStep('');
    }
  };

  /**
   * حاجز النشر: إن وُجد رقم واحد بلا أصل في الحسابات، لا يخرج التقرير كملف
   * نهائي بلا قرار صريح من المستخدم. التحذير وحده كان يُتجاهل.
   * يعيد true عندما يجب إيقاف العملية.
   */
  const blockedByGrounding = (): boolean => {
    if (!grounding || grounding.unsupported.length === 0) return false;
    const sample = grounding.unsupported
      .slice(0, 5)
      .map(flag => `${flag.raw}${flag.percent ? '%' : ''} (${flag.chapter})`)
      .join('، ');
    const message = isAr
      ? `هذا التقرير يحتوي ${grounding.unsupported.length} رقمًا بلا أصل في حسابات المجموعة:\n${sample}\n\nراجعها أولًا، أو أكّد لتصدير نسخة للمراجعة فقط (غير معتمدة للنشر).`
      : `This report has ${grounding.unsupported.length} number(s) with no computed origin in the dataset:\n${sample}\n\nReview them first, or confirm to export a review copy only (not approved for publishing).`;
    return !window.confirm(message);
  };

  const handlePrint = () => {
    if (blockedByGrounding()) return;
    // Slide and Markdown views render only part of the story, so printing from
    // them would silently drop chapters. Switch to the full narrative first.
    if (viewMode !== 'scrolly') {
      setViewMode('scrolly');
      window.setTimeout(() => window.print(), 250);
      return;
    }
    window.print();
  };

  const handleExportHtml = () => {
    if (!activeStory) return;
    if (blockedByGrounding()) return;
    downloadReportFile(
      `${reportFileBase(activeStory)}.html`,
      buildReportHtml(activeStory, isAr ? 'ar' : 'en', { grounding }),
      'text/html',
    );
    toast({
      title: isAr ? 'تم تصدير التقرير' : 'Report Exported',
      description: isAr ? 'ملف HTML مستقل يحتوي الرسوم والنصوص ويفتح في أي متصفح.' : 'A standalone HTML file with charts and narrative, ready for any browser.',
      variant: 'success',
    });
  };

  const handleExportWord = () => {
    if (!activeStory) return;
    if (blockedByGrounding()) return;
    downloadReportFile(
      `${reportFileBase(activeStory)}.doc`,
      buildReportHtml(activeStory, isAr ? 'ar' : 'en', { forWord: true, grounding }),
      'application/msword',
    );
    toast({
      title: isAr ? 'تم تصدير نسخة Word' : 'Word Copy Exported',
      description: isAr ? 'ملف .doc قابل للتحرير في Word، وكل رسم مرفق بجدول قيمه.' : 'An editable .doc; each chart is included as its values table.',
      variant: 'success',
    });
  };

  const handleExportJson = () => {
    if (!activeStory) return;
    const blob = new Blob([JSON.stringify(activeStory, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Data_Story_${activeStory.id}.json`;
    link.click();
  };

  const handleCopyMarkdown = () => {
    if (!activeStory) return;
    const chapters = activeStory.chapters || activeStory.sections || [];
    const md = `# ${isAr ? (activeStory.titleAr || activeStory.title) : activeStory.title}
*${isAr ? (activeStory.subtitleAr || activeStory.subtitle) : activeStory.subtitle}*

**Dataset**: ${activeStory.datasetName || activeDataset.name} | **Generated by**: ${activeStory.modelUsed || activeStory.author || 'AI Engine'}

## Executive Summary
${isAr ? (activeStory.executiveSummaryAr || activeStory.executiveSummary) : activeStory.executiveSummary}

---
${chapters.map((ch, idx) => `
### Chapter ${idx + 1}: ${isAr ? (ch.titleAr || ch.title) : ch.title}
${isAr ? (ch.narrativeAr || ch.narrative) : ch.narrative}

${ch.keyMetric ? `> **Key Metric**: ${ch.keyMetric.label} = ${ch.keyMetric.value} (${ch.keyMetric.context || ''})` : ''}

**Key Insights:**
${(ch.insights || []).map(ins => `- ${ins}`).join('\n')}

**Actionable Takeaway:** ${isAr ? (ch.takeawayAr || ch.takeaway) : ch.takeaway}
`).join('\n---\n')}

## Strategic Recommendations
${(activeStory.recommendations || []).map((rec, i) => `${i + 1}. ${rec}`).join('\n')}
`;

    navigator.clipboard.writeText(md);
    setCopiedMarkdown(true);
    setTimeout(() => setCopiedMarkdown(false), 2500);
    toast({
      title: isAr ? 'تم نسخ التقرير' : 'Copied to Clipboard',
      description: isAr ? 'تم نسخ التقرير السردي بصيغة Markdown' : 'Narrative markdown copied to clipboard',
      variant: 'info',
    });
  };

  const chapters: DataStoryChapter[] = activeStory
    ? (activeStory.chapters || activeStory.sections || [])
    : [];

  // فحص الأرقام يجري على صفوف المجموعة المحمّلة، لا على نصّ التقرير نفسه؛
  // ولهذا يظهر فقط عندما تكون الصفوف متاحة فعلًا (وإلا فهو ادعاء تحقق وهمي).
  // تقرير من مجموعة أخرى لا يُفحص بصفوف المجموعة النشطة: كانت المقارنة
  // ستُنتج «أرقامًا بلا أصل» أو فروقًا كاذبة لمجرد أن الصفوف تخص بيانات غيرها.
  const storyDatasetMismatch = Boolean(
    activeStory && activeDataset && activeStory.datasetId && activeStory.datasetId !== activeDataset.id,
  );

  const grounding = useMemo(() => {
    if (!activeStory || storyDatasetMismatch) return null;
    const rows = Array.isArray(activeDataset?.data) ? activeDataset!.data : [];
    if (rows.length === 0) return null;
    return verifyStoryNumbers(
      activeStory,
      { columns: activeDataset?.columns || [], data: rows },
      isAr,
    );
  }, [activeStory, activeDataset, isAr, storyDatasetMismatch]);

  // «ما تغيّر»: مقارنة لقطة التوليد ببيانات المجموعة الحالية. تُعاد الحسبة
  // تلقائيًا عند تحديث الصفوف، ويمكن أيضًا طلب تحديث صريح من الزر.
  const liveDiff = useMemo(() => {
    if (!activeStory || storyDatasetMismatch) return null;
    return diffStoryBaseline(activeStory, activeDataset
      ? { columns: activeDataset.columns || [], data: activeDataset.data || [] }
      : null);
  }, [activeStory, activeDataset, storyDatasetMismatch]);

  const fmtLive = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const signedLive = (value: number) => `${value > 0 ? '+' : ''}${fmtLive(value)}`;

  const captureLiveBaseline = () => {
    if (!activeStory) return;
    const baseline = buildStoryBaseline(activeDataset);
    if (!baseline) {
      toast({
        title: isAr ? 'الصفوف غير محمّلة' : 'Rows Not Loaded',
        description: isAr ? 'افتح المجموعة من صفحة مجموعات البيانات ثم عد لالتقاط الأساس.' : 'Open the dataset once, then come back to capture the baseline.',
        variant: 'warning',
      });
      return;
    }
    const next = withStoryBaseline(activeStory, baseline);
    saveDataStory(next);
    setActiveStory(next);
    toast({
      title: isAr ? 'بدأ تتبّع التغييرات' : 'Change Tracking Started',
      description: isAr
        ? `حُفظ أساس من ${baseline.rowCount.toLocaleString('en-US')} صفًا؛ أي تحديث لاحق للمجموعة سيظهر هنا كفرق.`
        : `Captured a ${baseline.rowCount.toLocaleString('en-US')}-row baseline; later dataset updates will show here as a diff.`,
      variant: 'success',
    });
  };

  const refreshLiveData = async () => {
    if (!activeDataset) return;
    // force: الصفوف غالبًا محمّلة مسبقًا، وبدون الإجبار يعيد المخزن نفس النسخة
    // القديمة فلا يظهر أي فرق بعد تحديث البيانات على الخادم.
    const fresh = await loadDatasetRows(activeDataset.id, true);
    if (!fresh) {
      toast({
        title: isAr ? 'تعذر تحديث البيانات' : 'Refresh Failed',
        description: isAr ? 'لم تُحمّل صفوف المجموعة. تحقق من الاتصال ثم أعد المحاولة.' : 'Dataset rows could not be loaded. Check the connection and retry.',
        variant: 'error',
      });
    }
  };

  // ── Manual story builder handlers ──
  const updateManualChapter = (idx: number, patch: Partial<DataStoryChapter>) => {
    setManualChapters(prev => prev.map((c, i) => (i === idx ? { ...c, ...patch, id: c.id || `ch-${idx}-${Date.now()}` } : c)));
  };

  // معرّف متزايد: Date.now() كان يعطي نفس المعرّف عند إضافة فصلين في نفس
  // الملّي ثانية، فيتكرر key الفصل ويتشوّش React على الفصل الخطأ.
  const manualChapterSeq = useRef(0);
  const addManualChapter = () => {
    manualChapterSeq.current += 1;
    const id = `ch-${Date.now()}-${manualChapterSeq.current}`;
    setManualChapters(prev => [
      ...prev,
      { id, chapterNumber: prev.length + 1, title: '', titleAr: '', narrative: '', narrativeAr: '', chartType: 'bar', chartData: [], insights: [], insightsAr: [], takeaway: '', takeawayAr: '' },
    ]);
  };

  const removeManualChapter = (idx: number) => {
    setManualChapters(prev => prev.filter((_, i) => i !== idx).map((c, i) => ({ ...c, chapterNumber: i + 1 })));
  };

  const setChapterChartDataRow = (idx: number, rowIdx: number, key: 'name' | 'value', raw: string) => {
    setManualChapters(prev => prev.map((c, i) => {
      if (i !== idx) return c;
      const rows = [...(c.chartData || [])];
      const row = { ...(rows[rowIdx] || { name: '', value: 0 }) };
      if (key === 'name') row.name = raw;
      else row.value = isNaN(parseFloat(raw)) ? 0 : parseFloat(raw);
      rows[rowIdx] = row;
      return { ...c, chartData: rows, xAxis: 'name', yAxis: 'value' };
    }));
  };

  const addChapterChartDataRow = (idx: number) => {
    setManualChapters(prev => prev.map((c, i) =>
      i === idx ? { ...c, chartData: [...(c.chartData || []), { name: '', value: 0 }], xAxis: 'name', yAxis: 'value' } : c
    ));
  };

  const removeChapterChartDataRow = (idx: number, rowIdx: number) => {
    setManualChapters(prev => prev.map((c, i) =>
      i === idx ? { ...c, chartData: (c.chartData || []).filter((_, j) => j !== rowIdx) } : c
    ));
  };

  // الرسوم المتاحة للاستيراد: عناصر اللوحات المبنية على نفس مجموعة القصة،
  // مجموعة حسب اللوحة حتى يختار المستخدم من قائمة منظمة لا من عشرات العناصر.
  const importableCharts = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; widgets: WidgetConfig[] }>();
    importableChartWidgets(dashboards, activeDataset?.id).forEach(({ dashboard, widget }) => {
      const entry = groups.get(dashboard.id) || {
        id: dashboard.id,
        name: dashboard.nameAr || dashboard.name || dashboard.title,
        widgets: [],
      };
      entry.widgets.push(widget);
      groups.set(dashboard.id, entry);
    });
    return Array.from(groups.values());
  }, [dashboards, activeDataset?.id]);

  /**
   * استيراد رسم من لوحة التحكم: العنصر يحمل مواصفة لا بيانات، فتُعاد حساب سلسلته
   * من صفوف المجموعة الحالية بنفس التجميع والفلاتر — لا نسخ أرقام محفوظة.
   */
  const importChartFromWidget = async (idx: number, encoded: string) => {
    const [dashboardId, widgetId] = encoded.split('||');
    const dashboard = (dashboards || []).find(d => d.id === dashboardId);
    const widget = dashboard?.widgets?.find(w => w.id === widgetId);
    if (!dashboard || !widget) return;

    // الصفوف تُجلب عند الطلب: صفحة التقارير تحمّل ملخصات المجموعات فقط،
    // فكان الاستيراد يفشل دائمًا برسالة «لا توجد صفوف» رغم وجود رسوم جاهزة.
    let rows = Array.isArray(activeDataset?.data) ? activeDataset!.data : [];
    if (rows.length === 0 && activeDataset?.id) {
      setImportingChart(`${dashboardId}||${widgetId}`);
      const loaded = await loadDatasetRows(activeDataset.id);
      rows = Array.isArray(loaded?.data) ? loaded!.data : [];
      setImportingChart(null);
    }
    const imported = buildChapterChartFromWidget(widget, dashboard, rows, isAr ? 'ar' : 'en');
    if (!imported) {
      const xKey = widget.xAxis || widget.categoryField || '';
      const yKey = widget.yAxis || '';
      const columns = Object.keys(rows[0] || {});
      const missingKey = [xKey, yKey].find(key => key !== '' && !columns.includes(key)) || '';
      const columnMissing = rows.length > 0 && missingKey !== '';
      toast({
        title: isAr ? 'تعذّر استيراد الرسم' : 'Chart Not Imported',
        description: columnMissing
          ? (isAr ? `العمود «${missingKey}» غير موجود في المجموعة النشطة — عدّل عنصر اللوحة أو اختر مجموعة أخرى.` : `Column “${missingKey}” is not in the active dataset — edit the widget or switch dataset.`)
          : (isAr
            ? 'لا توجد صفوف للمجموعة أو أن قيم العنصر غير رقمية. افتح المجموعة من صفحة مجموعات البيانات ثم أعد المحاولة.'
            : 'The dataset has no rows, or the widget values are not numeric. Open the dataset once, then retry.'),
        variant: 'warning',
      });
      return;
    }
    updateManualChapter(idx, {
      chartType: imported.chartType,
      chartData: imported.chartData,
      xAxis: imported.xAxis,
      yAxis: imported.yAxis,
      chartExplanation: imported.explanation,
      chartExplanationAr: imported.explanationAr,
      chartConfig: widget,
    });
    toast({
      title: isAr ? 'تم استيراد الرسم' : 'Chart Imported',
      description: isAr
        ? `${imported.chartData.length} فئة أُعيد حسابها من ${imported.rowsUsed.toLocaleString('en-US')} صفًا.`
        : `${imported.chartData.length} categories recomputed from ${imported.rowsUsed.toLocaleString('en-US')} rows.`,
      variant: 'success',
    });
  };

  const handleSaveManualStory = () => {
    const trimmedTitle = manualTitle.trim();
    if (!trimmedTitle) {
      toast({
        title: isAr ? 'العنوان مطلوب' : 'Title Required',
        description: isAr ? 'أدخل عنوانًا للقصة قبل الحفظ.' : 'Enter a title before saving the story.',
        variant: 'warning',
      });
      return;
    }
    // فصل فيه رسم مستورد بلا عنوان لم يكن يُحفظ ويُفقد رسمه؛ نعطيه عنوانًا
    // من اسم عنصر اللوحة بدل إسقاطه.
    const chapterTitle = (c: DataStoryChapter) =>
      (c.title || c.titleAr || '').trim()
      || (c.chartConfig?.titleAr || c.chartConfig?.title || '').trim();
    const validChapters = manualChapters.filter(c => chapterTitle(c) !== '');
    if (validChapters.length === 0) {
      toast({
        title: isAr ? 'لا توجد فصول' : 'No Chapters',
        description: isAr ? 'أضف عنوانًا لفصل واحد على الأقل، أو استورد رسمًا من لوحة تحكم.' : 'Add at least one named chapter, or import a dashboard chart.',
        variant: 'warning',
      });
      return;
    }
    const now = new Date().toISOString();
    const story: DataStory = {
      id: `story-manual-${Date.now()}`,
      datasetId: activeDataset?.id || '',
      datasetName: activeDataset?.name,
      title: trimmedTitle,
      titleAr: trimmedTitle,
      subtitle: manualSubtitle.trim(),
      subtitleAr: manualSubtitle.trim(),
      executiveSummary: manualSummary.trim(),
      executiveSummaryAr: manualSummary.trim(),
      focusAngle: 'manual',
      tone: 'manual',
      chapters: validChapters.map((c, i) => ({
        ...c,
        id: c.id || `ch-${i}-${Date.now()}`,
        title: (c.title || '').trim() || chapterTitle(c),
        titleAr: (c.titleAr || '').trim() || chapterTitle(c),
        chapterNumber: i + 1,
        narrative: c.narrative || '',
        narrativeAr: c.narrativeAr || c.narrative || '',
        chartData: (c.chartData && c.chartData.length > 0) ? c.chartData : undefined,
        xAxis: 'name',
        yAxis: 'value',
        insights: (c.insights && c.insights.some(s => s.trim())) ? c.insights : undefined,
        insightsAr: (c.insightsAr && c.insightsAr.some(s => s.trim())) ? c.insightsAr : undefined,
        takeaway: c.takeaway || '',
        takeawayAr: c.takeawayAr || c.takeaway || '',
      })),
      recommendations: [],
      recommendationsAr: [],
      generatedAt: now,
      author: user?.name || 'Manual Builder',
      modelUsed: undefined,
      durationMs: undefined,
      qualityScore: undefined,
    };
    const storyWithBaseline = withStoryBaseline(story, buildStoryBaseline(activeDataset));
    saveDataStory(storyWithBaseline);
    setActiveStory(storyWithBaseline);
    toast({
      title: isAr ? 'تم حفظ القصة اليدوية' : 'Manual Story Saved',
      description: isAr ? 'تم إنشاء التقرير اليدوي مع الرسوم البيانية المخصصة.' : 'Manual narrative report built with custom charts.',
      variant: 'success',
    });
  };

  // حارس عرض: بلا مجموعة بيانات نشطة — حالة فراغ أنيقة بدل انهيار Page الصامت
  if (!activeDataset) {
    return (
      <EmptyState
        icon={<Database className="w-12 h-12" />}
        title={isAr ? 'لا توجد مجموعة بيانات نشطة' : 'No Active Dataset'}
        description={isAr
          ? 'توليد التقارير السردية يحتاج بيانات حقيقية. ارفع ملف CSV/JSON من صفحة المجموعات ثم عد إلى هنا.'
          : 'Data reports need a real dataset. Upload a CSV/JSON file via the Datasets page, then come back.'}
        ctaLabel={isAr ? 'الذهاب إلى مجموعات البيانات' : 'Go to Datasets'}
        onCta={() => navigateTo('datasets')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* تنبيهات القيم على البيانات المحفوظة — تُفحص خادمياً وتصل بالبريد */}
      <AlertsPanel />

      {/* Top Header Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[var(--cds-border-subtle)] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-[var(--cds-interactive-01)] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI DATA STORYTELLING &amp; EXECUTIVE NARRATIVES</span>
            </span>
            <span className="carbon-tag-teal text-[10px] uppercase font-mono">
              {activeDataset?.name || 'Dataset'}
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--cds-text-01)] tracking-tight mt-1">
            {t.reports.title}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--cds-text-02)] mt-0.5">
            {t.reports.subtitle}
          </p>
        </div>

        {/* Global Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          {/* الشارة تعكس اختيار هذه الصفحة (selects) لا الإعداد العام فقط */}
          <ActiveAiBadge className="hidden md:inline-flex" provider={selectedProvider} model={selectedModel} />
          {/* Navigation Tabs */}
          <div className="flex items-center bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-0.5">
            <button
              onClick={() => setActiveTab('studio')}
              className={`px-3 py-1.5 text-xs font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors ${
                activeTab === 'studio' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>{isAr ? 'استوديو القصص' : 'Story Studio'}</span>
            </button>
            <button
              onClick={() => setActiveTab('library')}
              className={`px-3 py-1.5 text-xs font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors ${
                activeTab === 'library' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:text-white'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>{isAr ? `المكتبة (${dataStories.length})` : `Library (${dataStories.length})`}</span>
            </button>
          </div>

          {activeStory && (
            <>
              {/* Speech Synthesis Narration Button */}
              <button
                onClick={handleToggleSpeech}
                className={`carbon-btn-secondary text-xs font-mono font-bold gap-1.5 ${
                  isSpeaking ? 'border-[var(--cds-interactive-01)] bg-blue-600/20 text-[#33b1ff]' : ''
                }`}
                title={isSpeaking ? (isAr ? 'إيقاف القراءة الصوتية' : 'Stop Narration') : (isAr ? 'قراءة صوتية للتقرير' : 'Read Aloud Story')}
              >
                {isSpeaking ? <VolumeX className="w-3.5 h-3.5 text-[#33b1ff] animate-pulse" /> : <Volume2 className="w-3.5 h-3.5 text-[var(--cds-interactive-01)]" />}
                <span>{isSpeaking ? (isAr ? 'إيقاف القراءة' : 'Stop') : (isAr ? 'قراءة صوتية' : 'Read Aloud')}</span>
              </button>

              {/* Copy Markdown */}
              <button
                onClick={handleCopyMarkdown}
                className="carbon-btn-secondary text-xs font-mono font-bold gap-1.5"
                title="Copy Markdown"
              >
                {copiedMarkdown ? <Check className="w-3.5 h-3.5 text-[#42be65]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedMarkdown ? (isAr ? 'تم النسخ' : 'Copied') : 'Markdown'}</span>
              </button>

              {/* Print / PDF */}
              <button
                onClick={handlePrint}
                className="carbon-btn-secondary text-xs font-mono font-bold gap-1.5"
                title="Print or Save PDF"
              >
                <Printer className="w-3.5 h-3.5 text-[var(--cds-interactive-01)]" />
                <span>PDF / Print</span>
              </button>

              {/* Export HTML (standalone, charts included) */}
              <button
                onClick={handleExportHtml}
                className="carbon-btn-secondary text-xs font-mono font-bold gap-1.5"
                title={isAr ? 'تصدير HTML مستقل بالرسوم' : 'Export standalone HTML with charts'}
                id="report-export-html-btn"
              >
                <Download className="w-3.5 h-3.5" />
                <span>HTML</span>
              </button>

              {/* Export Word (.doc) */}
              <button
                onClick={handleExportWord}
                className="carbon-btn-secondary text-xs font-mono font-bold gap-1.5"
                title={isAr ? 'تصدير Word قابل للتحرير' : 'Export editable Word copy'}
                id="report-export-word-btn"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Word</span>
              </button>

              {/* Export JSON */}
              <button
                onClick={handleExportJson}
                className="carbon-btn-secondary text-xs font-mono font-bold gap-1.5"
                title="Export JSON"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Studio View */}
      {activeTab === 'studio' ? (
        <div className="space-y-6">
          {/* Basis Toggle: AI-generated vs fully manual composition */}
          <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[var(--cds-interactive-01)]" />
                <h3 className="text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-[var(--cds-text-01)]">
                  {isAr ? 'طريقة إنشاء القصة' : 'Story Source'}
                </h3>
              </div>
              <div className="flex items-center bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-0.5">
                <button
                  onClick={() => setStoryBasis('ai')}
                  className={`px-3 py-1.5 text-xs font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors ${
                    storyBasis === 'ai' ? 'bg-[#8a3ffc] text-white' : 'text-[var(--cds-text-02)] hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isAr ? 'توليد بالذكاء الاصطناعي' : 'AI-Generated'}</span>
                </button>
                <button
                  onClick={() => setStoryBasis('manual')}
                  className={`px-3 py-1.5 text-xs font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors ${
                    storyBasis === 'manual' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:text-white'
                  }`}
                >
                  <PenLine className="w-3.5 h-3.5" />
                  <span>{isAr ? 'التوليد اليدوي' : 'Manual Composition'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* AI Generator Configuration Card */}
          {storyBasis === 'ai' && (
          <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-4 sm:p-5">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--cds-border-subtle)]">
              <div className="flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-[var(--cds-interactive-01)]" />
                <h3 className="text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-[var(--cds-text-01)]">
                  {isAr ? 'تخصيص محرك توليد قصة البيانات' : 'Data Story Intelligence Parameters'}
                </h3>
              </div>
              <span className="text-[11px] font-mono text-[var(--cds-text-03)]">
                Active Dataset: <strong className="text-[var(--cds-text-01)]">{activeDataset?.name}</strong> ({activeDataset?.rowCount} rows)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* 1. Provider Picker */}
              <div>
                <label className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider mb-1">
                  {isAr ? 'مزود الخدمة (AI Provider)' : 'AI Provider'}
                </label>
                <select
                  value={selectedProvider}
                  onChange={e => setSelectedProvider(e.target.value)}
                  className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs font-mono px-2.5 py-2 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                >
                  {providerOptions.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Model Picker */}
              <div>
                <label className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider mb-1">
                  {isAr ? 'النموذج المختار (AI Model)' : 'Selected Model'}
                </label>
                <select
                  value={modelsForProvider.some(m => m.id === selectedModel) ? selectedModel : (modelsForProvider[0]?.id || '')}
                  onChange={e => setSelectedModel(e.target.value)}
                  disabled={ollamaWithoutModel}
                  className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs font-mono px-2.5 py-2 focus:border-[var(--cds-interactive-01)] focus:outline-none disabled:opacity-60"
                >
                  {modelsForProvider.length === 0 ? (
                    <option value="">
                      {ollamaModelsLoading
                        ? (isAr ? 'جارٍ قراءة النماذج المثبّتة…' : 'Reading installed models…')
                        : (isAr ? 'لا توجد نماذج مثبّتة' : 'No installed models')}
                    </option>
                  ) : modelsForProvider.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                {selectedProvider === 'ollama' && ollamaModelsError && (
                  <p className="mt-1 text-[10px] font-mono text-[#ff8389] leading-tight">{ollamaModelsError}</p>
                )}
                {selectedProvider !== 'ollama' && (
                  <button
                    type="button"
                    onClick={handleRefreshModels}
                    disabled={modelsRefreshing}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-mono text-[#78a9ff] hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${modelsRefreshing ? 'animate-spin' : ''}`} />
                    {isAr ? 'جلب نماذج المزوّد بمفتاح الحساب' : 'Fetch models with this account key'}
                  </button>
                )}
              </div>

              {/* 3. Focus Angle Picker */}
              <div>
                <label className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider mb-1">
                  {isAr ? 'زاوية التركيز التحليلي' : 'Analytical Focus Angle'}
                </label>
                <select
                  value={selectedFocus}
                  onChange={e => setSelectedFocus(e.target.value)}
                  className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs font-mono px-2.5 py-2 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                >
                  {FOCUS_ANGLES.map(f => (
                    <option key={f.id} value={f.id}>
                      {isAr ? f.labelAr : f.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              {/* 4. Tone / Style Picker */}
              <div>
                <label className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider mb-1">
                  {isAr ? 'أسلوب ونبرة السرد' : 'Narrative Tone & Style'}
                </label>
                <select
                  value={selectedTone}
                  onChange={e => setSelectedTone(e.target.value)}
                  className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs font-mono px-2.5 py-2 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                >
                  {TONES.map(tOption => (
                    <option key={tOption.id} value={tOption.id}>
                      {isAr ? tOption.labelAr : tOption.labelEn}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* استيراد رسوم من لوحات التحكم التفاعلية إلى قصة الذكاء الاصطناعي */}
            <div className="mt-4 pt-3 border-t border-[var(--cds-border-subtle)] space-y-2">
              <span className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider">
                {isAr ? 'رسوم من لوحات التحكم تُضمَّن في القصة (اختياري)' : 'Dashboard charts to include in the story (optional)'}
              </span>
              {importableCharts.length === 0 ? (
                <p className="text-[10px] font-mono text-[var(--cds-text-03)] leading-relaxed">
                  {isAr
                    ? 'لا توجد عناصر رسم في لوحاتك مبنية على هذه المجموعة. أضف عنصر رسم (أعمدة/خطوط/مناطق/دائري) إلى لوحة تحكم على نفس المجموعة ثم عد إلى هنا.'
                    : 'No chart widget on your dashboards uses this dataset. Add a bar/line/area/pie widget to a dashboard built on this dataset, then come back.'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {importableCharts.map(group => group.widgets.map(widget => {
                    const key = `${group.id}||${widget.id}`;
                    const on = pinnedCharts.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setPinnedCharts(prev => (on ? prev.filter(k => k !== key) : [...prev, key]))}
                        title={`${group.name} — ${widget.titleAr || widget.title}`}
                        className={`px-2 py-1 text-[10px] font-mono border transition-colors ${on
                          ? 'bg-[var(--cds-interactive-01)] text-white border-[var(--cds-interactive-01)]'
                          : 'bg-[var(--cds-layer-01)] text-[var(--cds-text-02)] border-[var(--cds-border-subtle)] hover:border-[var(--cds-border-strong)]'}`}
                      >
                        {on ? '✓ ' : '+ '}{widget.titleAr || widget.title}
                      </button>
                    );
                  }))}
                </div>
              )}
            </div>

            {/* Ingestion Dataset Switcher Row */}
            <div className="mt-4 pt-3 border-t border-[var(--cds-border-subtle)] flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Database className="w-3.5 h-3.5 text-[#009d9a]" />
                <span className="text-xs font-mono text-[var(--cds-text-02)]">
                  {isAr ? 'تغيير مجموعة البيانات النشطة:' : 'Switch Active Dataset:'}
                </span>
                <select
                  value={activeDataset.id}
                  onChange={e => {
                    const found = datasets.find(d => d.id === e.target.value);
                    if (found) setActiveDataset(found);
                  }}
                  className="bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs font-mono px-2 py-1 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                >
                  {datasets.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.rowCount} {isAr ? 'سجل' : 'rows'})
                    </option>
                  ))}
                </select>
              </div>

              {/* Generate Trigger Button */}
              <button
                onClick={handleGenerateStory}
                disabled={isGenerating || ollamaWithoutModel}
                className="w-full sm:w-auto carbon-btn-primary text-xs font-mono font-bold uppercase tracking-wider gap-2 px-5 py-2.5 shadow-md disabled:opacity-50"
              >
                <Sparkles className={`w-4 h-4 ${isGenerating ? 'animate-spin text-white' : 'text-white'}`} />
                <span>
                  {isGenerating
                    ? (isAr ? 'جارٍ المعالجة والتوليد...' : 'Synthesizing Story...')
                    : (isAr ? `توليد قصة بيانات عبر [${selectedModel.split('/').pop()}]` : `Generate Story with [${selectedModel.split('/').pop()}]`)}
                </span>
              </button>
            </div>

            {/* Live Progress Bar when Generating */}
            {isGenerating && (
              <div className="mt-4 p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-interactive-01)] space-y-2 animate-pulse">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-[#33b1ff] font-bold flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{generationStep || (isAr ? 'جارٍ تحليل البيانات والتوليد السردي...' : 'Processing dataset insights...')}</span>
                  </span>
                  <span className="text-[var(--cds-text-03)]">Provider: {selectedProvider.toUpperCase()}</span>
                </div>
                <div className="w-full bg-[var(--cds-layer-02)] h-1.5 overflow-hidden">
                  <div className="bg-[var(--cds-interactive-01)] h-full w-2/3 animate-pulse" />
                </div>
              </div>
            )}
          </div>
          )}

          {/* Manual Story Builder Card */}
          {storyBasis === 'manual' && (
            <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[var(--cds-border-subtle)]">
                <div className="flex items-center gap-2">
                  <PenLine className="w-4 h-4 text-[var(--cds-interactive-01)]" />
                  <h3 className="text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-[var(--cds-text-01)]">
                    {isAr ? 'كتابة التقرير يدويًا (بدون ذكاء اصطناعي)' : 'Manual Narrative Composer'}
                  </h3>
                </div>
                {/* المجموعة مرتبطة بالقصة ومحفوظة معها — وتُبدّل من هنا أيضًا */}
                <label className="flex items-center gap-2 text-[11px] font-mono text-[var(--cds-text-03)]">
                  {isAr ? 'المجموعة:' : 'Dataset:'}
                  <select
                    value={activeDataset?.id || ''}
                    onChange={e => {
                      const found = datasets.find(d => d.id === e.target.value);
                      if (found) setActiveDataset(found);
                    }}
                    className="bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-[11px] font-mono px-2 py-1 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                  >
                    {datasets.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.rowCount} {isAr ? 'سجل' : 'rows'})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Story header fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider mb-1">
                    {isAr ? 'عنوان التقرير' : 'Report Title'}
                  </label>
                  <input
                    value={manualTitle}
                    onChange={e => setManualTitle(e.target.value)}
                    placeholder={isAr ? 'مثال: تحليل الإيرادات الربع سنوية' : 'e.g. Quarterly Revenue Analysis'}
                    className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs px-2.5 py-2 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider mb-1">
                    {isAr ? 'العنوان الفرعي' : 'Subtitle'}
                  </label>
                  <input
                    value={manualSubtitle}
                    onChange={e => setManualSubtitle(e.target.value)}
                    placeholder={isAr ? 'سطر تعريفي مختصر' : 'Short descriptive tagline'}
                    className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs px-2.5 py-2 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-mono font-bold text-[var(--cds-text-02)] uppercase tracking-wider mb-1">
                    {isAr ? 'الملخص التنفيذي' : 'Executive Summary'}
                  </label>
                  <textarea
                    value={manualSummary}
                    onChange={e => setManualSummary(e.target.value)}
                    rows={3}
                    placeholder={isAr ? 'خلاصة تحليلية موجزة أعلى التقرير...' : 'Concise analytical summary shown at the top of the report...'}
                    className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-strong)] text-[var(--cds-text-01)] text-xs px-2.5 py-2 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                  />
                </div>
              </div>

              {/* Chapters editor */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#33b1ff]">
                    {isAr ? `الفصول (${manualChapters.length})` : `Chapters (${manualChapters.length})`}
                  </span>
                  <button
                    onClick={addManualChapter}
                    className="carbon-btn-secondary text-[11px] font-mono font-bold gap-1"
                  >
                    <Layers className="w-3 h-3" />
                    <span>{isAr ? 'إضافة فصل' : 'Add chapter'}</span>
                  </button>
                </div>

                {manualChapters.map((ch, idx) => (
                  <div key={ch.id || idx} className="border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-01)] p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="w-6 h-6 bg-[var(--cds-interactive-01)] text-white font-mono text-xs font-bold flex items-center justify-center">{idx + 1}</span>
                      {manualChapters.length > 1 && (
                        <button
                          onClick={() => removeManualChapter(idx)}
                          className="text-[10px] font-mono text-[#ff8389] hover:underline"
                        >
                          {isAr ? 'حذف الفصل' : 'Remove chapter'}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        value={isAr ? ch.titleAr : ch.title}
                        onChange={e => updateManualChapter(idx, isAr ? { titleAr: e.target.value } : { title: e.target.value })}
                        placeholder={isAr ? 'عنوان الفصل' : 'Chapter title'}
                        className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1.5 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                      />
                      <select
                        value={ch.chartType || 'bar'}
                        onChange={e => updateManualChapter(idx, { chartType: e.target.value as DataStoryChapter['chartType'] })}
                        className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1.5 font-mono focus:border-[var(--cds-interactive-01)] focus:outline-none"
                      >
                        <option value="bar">{isAr ? 'رسم أعمدة' : 'Bar chart'}</option>
                        <option value="line">{isAr ? 'رسم خطي' : 'Line chart'}</option>
                        <option value="area">{isAr ? 'رسم منطقة' : 'Area chart'}</option>
                        <option value="pie">{isAr ? 'رسم دائري' : 'Pie chart'}</option>
                      </select>
                      <input
                        value={isAr ? (ch.takeawayAr || '') : (ch.takeaway || '')}
                        onChange={e => updateManualChapter(idx, isAr ? { takeawayAr: e.target.value } : { takeaway: e.target.value })}
                        placeholder={isAr ? 'الخلاصة الإجرائية' : 'Key takeaway'}
                        className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1.5 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                      />
                    </div>
                    <textarea
                      value={isAr ? (ch.narrativeAr || '') : (ch.narrative || '')}
                      onChange={e => updateManualChapter(idx, isAr ? { narrativeAr: e.target.value } : { narrative: e.target.value })}
                      rows={2}
                      placeholder={isAr ? 'نص السرد التحليلي لهذا الفصل...' : 'Analytical narrative text for this chapter...'}
                      className="w-full bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1.5 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                    />

                    {/* استيراد رسم موجود في لوحة التحكم — يُعاد حسابه من الصفوف */}
                    <div className="space-y-1.5 border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-02)] p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--cds-text-02)]">
                          <BarChart3 className="w-3.5 h-3.5 text-[#33b1ff]" />
                          {isAr ? 'رسم بياني من لوحة التحكم' : 'Chart from a dashboard'}
                          {importableCharts.length > 0 && (
                            <span className="px-1.5 py-0.5 border border-[#33b1ff]/40 text-[#33b1ff]">
                              {importableCharts.reduce((total, group) => total + group.widgets.length, 0)}
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigateTo('dashboards')}
                          className="text-[10px] font-mono text-[#33b1ff] hover:underline flex items-center gap-1"
                        >
                          <ExternalLink className="w-3 h-3" />
                          {isAr ? 'لوحات التحكم' : 'Dashboards'}
                        </button>
                      </div>

                      {importableCharts.length === 0 ? (
                        <p className="text-[10px] font-mono text-[var(--cds-text-03)] leading-relaxed">
                          {isAr
                            ? 'لا يوجد رسم بعد في لوحات التحكم على هذه المجموعة — أضف عنصر رسم (أعمدة/خطوط/مناطق/دائري) إلى لوحة تفاعلية على نفس المجموعة ليظهر هنا.'
                            : 'No dashboard chart uses this dataset yet — add a bar/line/area/pie widget to a dashboard on this dataset and it will appear here.'}
                        </p>
                      ) : (
                        <>
                          <select
                            value=""
                            disabled={importingChart !== null}
                            onChange={e => { if (e.target.value) void importChartFromWidget(idx, e.target.value); }}
                            className="w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1.5 font-mono focus:border-[var(--cds-interactive-01)] focus:outline-none disabled:opacity-50"
                          >
                            <option value="">
                              {importingChart !== null
                                ? (isAr ? 'جارٍ حساب الرسم من صفوف المجموعة…' : 'Computing the chart from dataset rows…')
                                : (isAr ? 'اختر عنصر رسم للاستيراد…' : 'Pick a dashboard chart to import…')}
                            </option>
                            {importableCharts.map(group => (
                              <optgroup key={group.id} label={group.name}>
                                {group.widgets.map(w => (
                                  <option key={w.id} value={`${group.id}||${w.id}`}>
                                    {w.titleAr || w.title} — {w.type}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          {ch.chartConfig ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#33b1ff]">
                              <span>
                                {isAr
                                  ? `مستورد: ${ch.chartConfig.titleAr || ch.chartConfig.title} (${(ch.chartData || []).length} فئة)`
                                  : `Imported: ${ch.chartConfig.title} (${(ch.chartData || []).length} categories)`}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateManualChapter(idx, {
                                  chartConfig: undefined,
                                  chartExplanation: undefined,
                                  chartExplanationAr: undefined,
                                  chartData: [],
                                })}
                                className="text-[var(--cds-text-03)] hover:text-[#ff8389]"
                              >
                                {isAr ? 'إزالة الرسم' : 'Remove chart'}
                              </button>
                            </div>
                          ) : (
                            <p className="text-[10px] font-mono text-[var(--cds-text-03)]">
                              {isAr
                                ? 'يُعاد حساب الرسم من صفوف المجموعة الحالية بنفس التجميع والفلاتر، فلا تتجمّد أرقام قديمة.'
                                : 'The chart is recomputed from current dataset rows with the same aggregation and filters.'}
                            </p>
                          )}
                        </>
                      )}
                    </div>

                    {/* Chart data rows */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--cds-text-03)]">
                          {isAr ? 'بيانات الرسم البياني (اسم × قيمة)' : 'Chart data (name × value)'}
                        </span>
                        <button
                          onClick={() => addChapterChartDataRow(idx)}
                          className="text-[10px] font-mono text-[#33b1ff] hover:underline"
                        >
                          + {isAr ? 'صف' : 'Row'}
                        </button>
                      </div>
                      {(ch.chartData || []).map((row, ri) => (
                        <div key={ri} className="flex items-center gap-1.5">
                          <input
                            value={String(row?.name ?? '')}
                            onChange={e => setChapterChartDataRow(idx, ri, 'name', e.target.value)}
                            placeholder={isAr ? 'التسمية' : 'Label'}
                            className="flex-1 bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                          />
                          <input
                            type="number"
                            value={String(row?.value ?? '')}
                            onChange={e => setChapterChartDataRow(idx, ri, 'value', e.target.value)}
                            placeholder="0"
                            className="w-24 bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1 font-mono focus:border-[var(--cds-interactive-01)] focus:outline-none"
                          />
                          <button
                            onClick={() => removeChapterChartDataRow(idx, ri)}
                            className="text-[var(--cds-text-03)] hover:text-[#ff8389] px-1"
                            title={isAr ? 'حذف الصف' : 'Delete row'}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Insights (one per line) */}
                    <textarea
                      value={(isAr ? (ch.insightsAr || []) : (ch.insights || [])).join('\n')}
                      onChange={e => updateManualChapter(idx, isAr
                        ? { insightsAr: e.target.value.split('\n').filter(s => s.trim() !== '') }
                        : { insights: e.target.value.split('\n').filter(s => s.trim() !== '') })}
                      rows={2}
                      placeholder={isAr ? 'رؤى تحليلية، واحدة لكل سطر...' : 'Analytical insights, one per line...'}
                      className="w-full bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] text-[var(--cds-text-01)] text-xs px-2 py-1.5 focus:border-[var(--cds-interactive-01)] focus:outline-none"
                    />
                  </div>
                ))}
              </div>

              {/* Save trigger */}
              <div className="flex justify-end pt-2 border-t border-[var(--cds-border-subtle)]">
                <button
                  onClick={handleSaveManualStory}
                  className="carbon-btn-primary text-xs font-mono font-bold uppercase tracking-wider gap-2 px-5 py-2.5 shadow-md"
                >
                  <CheckCircle2 className="w-4 h-4 text-white" />
                  <span>{isAr ? 'حفظ القصة اليدوية وعرضها' : 'Save Manual Story & Preview'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Rendered Story View */}
          {activeStory ? (
            <div id="report-print-area" className="report-print-area bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-6 sm:p-8 space-y-6">
              {/* Story Meta Header */}
              <div className="border-b border-[var(--cds-border-subtle)] pb-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="carbon-tag-blue uppercase text-[10px] font-mono">
                      {activeDataset?.format?.toUpperCase() || 'CSV'} Dataset Story
                    </span>
                    <span className="carbon-tag-teal uppercase text-[10px] font-mono flex items-center gap-1">
                      <Cpu className="w-3 h-3" />
                      <span>{activeStory.modelUsed || activeStory.author || 'AI Engine'}</span>
                    </span>
                    {activeStory.durationMs && (
                      <span className="text-[11px] font-mono text-[var(--cds-text-03)] flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{activeStory.durationMs}ms latency</span>
                      </span>
                    )}
                  </div>

                  {/* Mode Selector (Scrollytelling vs Slides vs Markdown) */}
                  <div className="flex items-center bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-0.5">
                    <button
                      onClick={() => setViewMode('scrolly')}
                      className={`px-2.5 py-1 text-xs font-mono font-bold gap-1 flex items-center transition-colors ${
                        viewMode === 'scrolly' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:text-white'
                      }`}
                    >
                      <BookOpen className="w-3 h-3" />
                      <span>{isAr ? 'سرد تفاعلي' : 'Scrollytelling'}</span>
                    </button>
                    <button
                      onClick={() => setViewMode('slides')}
                      className={`px-2.5 py-1 text-xs font-mono font-bold gap-1 flex items-center transition-colors ${
                        viewMode === 'slides' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:text-white'
                      }`}
                    >
                      <Presentation className="w-3 h-3" />
                      <span>{isAr ? 'عرض شرائح' : 'Slide Deck'}</span>
                    </button>
                    <button
                      onClick={() => setViewMode('markdown')}
                      className={`px-2.5 py-1 text-xs font-mono font-bold gap-1 flex items-center transition-colors ${
                        viewMode === 'markdown' ? 'bg-[var(--cds-interactive-01)] text-white' : 'text-[var(--cds-text-02)] hover:text-white'
                      }`}
                    >
                      <FileText className="w-3 h-3" />
                      <span>Markdown</span>
                    </button>
                  </div>
                </div>

                <div>
                  <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold text-[var(--cds-text-01)] tracking-tight">
                    {isAr ? activeStory.titleAr || activeStory.title : activeStory.title}
                  </h1>
                  <p className="text-xs sm:text-sm text-[#33b1ff] font-mono mt-1">
                    {isAr ? activeStory.subtitleAr || activeStory.subtitle : activeStory.subtitle}
                  </p>
                </div>

                <div className="flex items-center gap-4 text-xs text-[var(--cds-text-03)] font-mono">
                  <span>Dataset: <strong className="text-[var(--cds-text-02)]">{activeStory.datasetName || activeDataset.name}</strong></span>
                  <span>•</span>
                  <span>Generated: {new Date(activeStory.generatedAt).toLocaleString()}</span>
                  {activeStory.qualityScore && (
                    <>
                      <span>•</span>
                      <span className="text-[#42be65]">Quality Score: {activeStory.qualityScore}%</span>
                    </>
                  )}
                </div>
              </div>

              {/* التقرير الحيّ: ماذا تغيّر في البيانات منذ توليد التقرير. */}
              {activeStory && (
                <div id="report-live-panel" className="border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-01)] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#33b1ff]" />
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--cds-text-01)]">
                        {isAr ? 'التقرير الحيّ — ما تغيّر' : 'Live Report — What Changed'}
                      </h3>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 border border-[#33b1ff]/40 text-[#33b1ff]">
                        {isAr ? 'حيّ' : 'LIVE'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={refreshLiveData}
                        className="carbon-btn-secondary text-[11px] font-mono font-bold gap-1.5"
                        id="report-live-refresh"
                        title={isAr ? 'أعد تحميل صفوف المجموعة ثم احسب الفروق' : 'Reload dataset rows, then recompute the diff'}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{isAr ? 'تحديث الآن' : 'Refresh'}</span>
                      </button>
                      {activeStory.dataBaseline && (
                        <button
                          onClick={captureLiveBaseline}
                          className="carbon-btn-secondary text-[11px] font-mono font-bold gap-1.5"
                          title={isAr ? 'اعتبر البيانات الحالية نقطة البداية للمقارنة' : 'Treat current data as the new comparison baseline'}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{isAr ? 'أساس جديد' : 'New baseline'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {liveDiff ? (
                    !liveDiff.hasChanges ? (
                      <p className="text-[11px] font-mono text-[#42be65]">
                        {isAr
                          ? `لا تغييرات في البيانات منذ ${new Date(liveDiff.capturedAt).toLocaleString('ar')} — التقرير مطابق لبياناته (عدد الصفوف: ${liveDiff.rowCountNow.toLocaleString('en-US')}).`
                          : `No data changes since ${new Date(liveDiff.capturedAt).toLocaleString('en')} — the report still matches its dataset (${liveDiff.rowCountNow.toLocaleString('en-US')} rows).`}
                      </p>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] px-3 py-2">
                            <span className="block text-[10px] font-mono text-[var(--cds-text-03)]">{isAr ? 'الصفوف' : 'Rows'}</span>
                            <span className="text-xs font-bold text-[var(--cds-text-01)]">{fmtLive(liveDiff.rowCountBefore)} → {fmtLive(liveDiff.rowCountNow)}</span>
                            <span dir="ltr" className={`ms-2 text-[10px] font-mono ${liveDiff.rowsDelta > 0 ? 'text-[#42be65]' : 'text-[#ff8389]'}`}>{signedLive(liveDiff.rowsDelta)}</span>
                          </div>
                          <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] px-3 py-2">
                            <span className="block text-[10px] font-mono text-[var(--cds-text-03)]">{isAr ? 'أعمدة أُضيفت' : 'Columns added'}</span>
                            <span className="text-xs font-bold text-[var(--cds-text-01)]">{liveDiff.addedColumns.length}</span>
                          </div>
                          <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] px-3 py-2">
                            <span className="block text-[10px] font-mono text-[var(--cds-text-03)]">{isAr ? 'أعمدة حُذفت' : 'Columns removed'}</span>
                            <span className="text-xs font-bold text-[var(--cds-text-01)]">{liveDiff.removedColumns.length}</span>
                          </div>
                          <div className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] px-3 py-2">
                            <span className="block text-[10px] font-mono text-[var(--cds-text-03)]">{isAr ? 'مجاميع تغيّرت' : 'Totals changed'}</span>
                            <span className="text-xs font-bold text-[var(--cds-text-01)]">{liveDiff.metrics.filter(m => m.delta !== 0).length}</span>
                          </div>
                        </div>

                        {(liveDiff.addedColumns.length > 0 || liveDiff.removedColumns.length > 0) && (
                          <p className="text-[10px] font-mono text-[var(--cds-text-03)]">
                            {liveDiff.addedColumns.length > 0 && <span className="me-3 text-[#42be65]">+ {liveDiff.addedColumns.join(', ')}</span>}
                            {liveDiff.removedColumns.length > 0 && <span className="text-[#ff8389]">− {liveDiff.removedColumns.join(', ')}</span>}
                          </p>
                        )}

                        {liveDiff.metrics.some(metric => metric.delta !== 0) && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-[11px] font-mono">
                              <thead>
                                <tr className="text-[var(--cds-text-03)] border-b border-[var(--cds-border-subtle)]">
                                  <th className="text-start py-1 pe-3">{isAr ? 'المجموع' : 'Total'}</th>
                                  <th className="text-start py-1 pe-3">{isAr ? 'وقت التوليد' : 'At generation'}</th>
                                  <th className="text-start py-1 pe-3">{isAr ? 'الآن' : 'Now'}</th>
                                  <th className="text-start py-1 pe-3">{isAr ? 'الفرق' : 'Delta'}</th>
                                  <th className="text-start py-1">%</th>
                                </tr>
                              </thead>
                              <tbody>
                                {liveDiff.metrics.filter(metric => metric.delta !== 0).map(metric => (
                                  <tr key={metric.column} className="border-b border-[var(--cds-border-subtle)]/60 text-[var(--cds-text-01)]">
                                    <td className="py-1 pe-3">{metric.column}</td>
                                    <td className="py-1 pe-3">{fmtLive(metric.before)}</td>
                                    <td className="py-1 pe-3">{fmtLive(metric.after)}</td>
                                    <td dir="ltr" className={`py-1 pe-3 ${metric.delta > 0 ? 'text-[#42be65]' : 'text-[#ff8389]'}`}>{signedLive(metric.delta)}</td>
                                    <td dir="ltr" className={`py-1 ${metric.delta > 0 ? 'text-[#42be65]' : 'text-[#ff8389]'}`}>
                                      {metric.pct === null ? '—' : `${signedLive(Number(metric.pct.toFixed(1)))}%`}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {liveDiff.groups.length > 0 && (
                          <div className="space-y-1">
                            <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
                              {isAr ? 'تغيّر توزيع الفئات' : 'Category distribution changes'}
                            </span>
                            {liveDiff.groups.map(group => (
                              <div key={group.column} className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                <span className="text-[var(--cds-text-02)]">{group.column}:</span>
                                {group.changes.slice(0, 8).map(change => (
                                  <span
                                    key={change.key}
                                    className={`px-1.5 py-0.5 border ${change.delta > 0 ? 'border-[#42be65]/40 text-[#42be65]' : 'border-[#ff8389]/40 text-[#ff8389]'} border-[var(--cds-border-subtle)]`}
                                  >
                                    {change.key} {change.delta > 0 ? '+' : ''}{change.delta}
                                  </span>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}

                        <p className="text-[10px] leading-relaxed text-[var(--cds-text-03)]">
                          {isAr
                            ? 'التغيير في البيانات لا يُعاد كتابة نص التقرير تلقائيًا؛ راجع الفصل المتأثر أو أعد التوليد ليأخذ التقرير الأرقام الجديدة.'
                            : 'Data changes do not rewrite the narrative automatically; revisit the affected chapter or regenerate so the report adopts the new numbers.'}
                        </p>
                      </>
                    )
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] leading-relaxed text-[var(--cds-text-02)]">
                        {storyDatasetMismatch
                          ? (isAr
                              ? `هذا التقرير يخص مجموعة «${activeStory.datasetName || activeStory.datasetId}» وليس المجموعة النشطة — افتح مجموعته لمقارنة ما تغيّر.`
                              : `This report belongs to “${activeStory.datasetName || activeStory.datasetId}”, not the active dataset — open its dataset to compare changes.`)
                          : activeStory.dataBaseline
                            ? (isAr ? 'صفوف المجموعة غير محمّلة في هذه الصفحة، لذلك لا يمكن حساب الفروق الآن.' : 'Dataset rows are not loaded on this page, so the diff cannot be computed right now.')
                            : (isAr ? 'لم يُلتقط أساس لهذا التقرير (أُنشئ قبل إضافة التتبّع أو بواسطة المساعد). التقط أساسًا الآن لتبدأ مقارنة أي تحديث لاحق للمجموعة.' : 'This report has no baseline (created before tracking, or by the assistant). Capture one now to compare later dataset updates.')}
                      </p>
                      {!activeStory.dataBaseline && !storyDatasetMismatch && (
                        <button
                          onClick={captureLiveBaseline}
                          className="carbon-btn-secondary text-[11px] font-mono font-bold gap-1.5"
                          id="report-live-capture"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>{isAr ? 'التقاط أساس للمقارنة' : 'Capture baseline'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* التحقق الرقمي: لا يقول «التقرير صحيح»، بل يقول أي أرقام له أصل
                  محسوب في صفوف المجموعة وأيها يحتاج مراجعة قبل النشر. */}
              {grounding && (
                <div
                  id="report-grounding-panel"
                  className={`border p-4 space-y-2.5 ${
                    grounding.unsupported.length > 0
                      ? 'border-[#f1c21b]/60 bg-[#f1c21b]/5'
                      : 'border-[#24a148]/50 bg-[#24a148]/5'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className={`w-4 h-4 ${grounding.unsupported.length ? 'text-[#f1c21b]' : 'text-[#42be65]'}`} />
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--cds-text-01)]">
                        {isAr ? 'التحقق الرقمي للسرد' : 'Narrative Number Check'}
                      </h3>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 border border-[var(--cds-border-subtle)] text-[var(--cds-text-03)]">
                        {isAr ? 'فحص آلي' : 'AUTOMATED'}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-[var(--cds-text-02)]">
                      <strong className="text-[var(--cds-text-01)]">{grounding.supported}</strong>
                      {' / '}
                      {grounding.checked} {isAr ? 'مسندة' : 'supported'}
                    </span>
                  </div>

                  <div className="h-1 w-full bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)]">
                    <div
                      className={`h-full ${grounding.unsupported.length ? 'bg-[#f1c21b]' : 'bg-[#24a148]'}`}
                      style={{ width: `${grounding.checked ? Math.round((grounding.supported / grounding.checked) * 100) : 0}%` }}
                    />
                  </div>

                  <p className="text-[11px] leading-relaxed text-[var(--cds-text-02)]">
                    {isAr
                      ? `قُورنت الأرقام بحسابات المجموعة (عدد الصفوف: ${grounding.rowsUsed.toLocaleString()}) — جمع، متوسط، وسيط، أدنى/أقصى، أحجام مجموعات وحصصها. المطابقة تعني أن الرقم موجود في حساباتك، لا أن الجملة التي ورد فيها صحيحة.`
                      : `Numbers were compared against computations over ${grounding.rowsUsed.toLocaleString()} rows (sum, mean, median, min/max, group counts and shares). A match means the number exists in your data, not that the sentence using it is correct.`}
                  </p>

                  {grounding.unsupported.length > 0 ? (
                    <div className="space-y-1 max-h-44 overflow-y-auto pr-1">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[#f1c21b]">
                        {isAr ? 'أرقام بلا أصل في الحسابات — راجعها قبل النشر:' : 'Numbers with no computed origin — review before publishing:'}
                      </span>
                      {grounding.unsupported.map((flag, i) => (
                        <div
                          key={`${flag.chapterIndex}-${flag.raw}-${i}`}
                          className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] px-2 py-1.5"
                        >
                          <span className="text-[11px] font-mono font-bold text-[#f1c21b]">
                            {flag.raw}{flag.percent ? '%' : ''}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--cds-text-03)]">{flag.chapter}</span>
                          <span className="text-[10px] text-[var(--cds-text-03)] truncate max-w-full" title={flag.context}>
                            …{flag.context}…
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] font-mono text-[#42be65]">
                      {isAr ? 'كل رقم في السرد وُجد في حسابات المجموعة.' : 'Every number in the narrative was found in the dataset computations.'}
                    </p>
                  )}
                </div>
              )}

              {!grounding && activeStory && (
                <p className="text-[11px] font-mono text-[var(--cds-text-03)] border border-dashed border-[var(--cds-border-subtle)] px-3 py-2">
                  {storyDatasetMismatch
                    ? (isAr
                        ? 'لم يُجرَ التحقق الرقمي: التقرير يخص مجموعة أخرى غير النشطة.'
                        : 'Number check did not run: this report belongs to a different dataset.')
                    : (isAr
                        ? 'لم يُجرَ التحقق الرقمي: صفوف المجموعة غير محمّلة في هذه الصفحة.'
                        : 'Number check did not run: dataset rows are not loaded on this page.')}
                </p>
              )}

              {/* View Mode 1: Scrollytelling Mode */}
              {viewMode === 'scrolly' && (
                <div className="space-y-8">
                  {/* Executive Summary Callout */}
                  <div className="p-5 bg-[var(--cds-layer-01)] border-s-4 border-s-[var(--cds-interactive-01)] border border-[var(--cds-border-subtle)] space-y-2 shadow-inner">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[#33b1ff] flex items-center gap-1.5">
                        <Layers className="w-4 h-4" />
                        <span>{isAr ? 'الملخص التنفيذي والاستراتيجي' : 'Executive Analytical Summary'}</span>
                      </h3>
                    </div>
                    <p className="text-xs sm:text-sm text-[var(--cds-text-01)] leading-relaxed font-sans">
                      {isAr ? activeStory.executiveSummaryAr || activeStory.executiveSummary : activeStory.executiveSummary}
                    </p>
                  </div>

                  {/* Multi-Chapter Cards with Interactive Recharts */}
                  <div className="space-y-8">
                    {chapters.map((chapter, index) => (
                      <div
                        key={chapter.id || `chapter-${index}`}
                        className="p-5 sm:p-6 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] space-y-5 transition-all hover:border-[var(--cds-border-strong)]"
                      >
                        {/* Chapter Header with Number Badge */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--cds-border-subtle)] pb-3">
                          <div className="flex items-center gap-2.5">
                            <span className="w-6 h-6 bg-[var(--cds-interactive-01)] text-white font-mono text-xs font-bold flex items-center justify-center">
                              {chapter.chapterNumber || index + 1}
                            </span>
                            <h3 className="text-base sm:text-lg font-bold text-[var(--cds-text-01)]">
                              {isAr ? chapter.titleAr || chapter.title : chapter.title}
                            </h3>
                          </div>

                          {/* Key Metric Badge if present */}
                          {chapter.keyMetric && (
                            <div className="bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] px-3 py-1.5 flex items-center gap-2.5 self-start sm:self-auto">
                              <span className="text-[10px] font-mono text-[var(--cds-text-03)] uppercase">
                                {isAr ? chapter.keyMetric.labelAr || chapter.keyMetric.label : chapter.keyMetric.label}:
                              </span>
                              <span className="text-sm font-bold font-mono text-[var(--cds-text-01)]">
                                {chapter.keyMetric.value}
                              </span>
                              {chapter.keyMetric.trend && (
                                <span className={`flex items-center text-[10px] font-mono font-bold ${
                                  chapter.keyMetric.trend === 'up' ? 'text-[#42be65]' : chapter.keyMetric.trend === 'down' ? 'text-[#fa4d56]' : 'text-[#33b1ff]'
                                }`}>
                                  {chapter.keyMetric.trend === 'up' ? <TrendingUp className="w-3 h-3 inline me-0.5" /> : <TrendingDown className="w-3 h-3 inline me-0.5" />}
                                  {chapter.keyMetric.trendPercentage ? `${chapter.keyMetric.trendPercentage}%` : ''}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Narrative Story & Chart Grid */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                          {/* Left Column: Narrative Story and Key Takeaway */}
                          <div className="lg:col-span-6 space-y-4">
                            <div className="prose prose-invert max-w-none text-xs sm:text-sm text-[var(--cds-text-02)] leading-relaxed">
                              {isAr ? chapter.narrativeAr || chapter.narrative : chapter.narrative}
                            </div>

                            {/* Bullet Insights */}
                            {((isAr ? chapter.insightsAr : chapter.insights) || chapter.insights) && (
                              <div className="space-y-1.5 pt-2">
                                <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--cds-text-03)]">
                                  {isAr ? 'الرؤى التحليلية المرصودة:' : 'Observed Analytical Insights:'}
                                </span>
                                <div className="space-y-1">
                                  {((isAr ? chapter.insightsAr : chapter.insights) || chapter.insights || []).map((ins, i) => (
                                    <div key={i} className="flex items-start gap-2 text-xs text-[var(--cds-text-01)] bg-[var(--cds-layer-01)] p-2 border border-[var(--cds-border-subtle)]">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-[#42be65] shrink-0 mt-0.5" />
                                      <span>{ins}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Core Action Takeaway Box */}
                            {(chapter.takeaway || chapter.takeawayAr) && (
                              <div className="p-3 bg-[var(--cds-layer-01)] border-s-2 border-s-[#24a148] border border-[var(--cds-border-subtle)] flex items-start gap-2 text-xs">
                                <Zap className="w-4 h-4 text-[#42be65] shrink-0 mt-0.5" />
                                <div>
                                  <span className="font-mono font-bold text-[#42be65] uppercase text-[10px] block">
                                    {isAr ? 'الإجراء التنفيذي الموصى به للفصل' : 'Actionable Takeaway'}
                                  </span>
                                  <span className="text-[var(--cds-text-01)]">
                                    {isAr ? chapter.takeawayAr || chapter.takeaway : chapter.takeaway}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Right Column: Embedded Recharts Illustrative Visualization */}
                          <div className="lg:col-span-6">
                            <StoryChartRenderer
                              initialType={chapter.chartType || (index === 0 ? 'bar' : index === 1 ? 'line' : index === 2 ? 'pie' : 'area')}
                              data={chapter.chartData}
                              xAxis={chapter.xAxis}
                              yAxis={chapter.yAxis}
                              explanation={isAr ? chapter.chartExplanationAr || chapter.chartExplanation : chapter.chartExplanation}
                              language={language}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Strategic Recommendations Final Section */}
                  {((isAr ? activeStory.recommendationsAr : activeStory.recommendations) || activeStory.recommendations) && (
                    <div className="p-6 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] space-y-4">
                      <div className="flex items-center gap-2 border-b border-[var(--cds-border-subtle)] pb-3">
                        <TrendingUp className="w-5 h-5 text-[#42be65]" />
                        <div>
                          <h3 className="text-sm font-mono font-bold uppercase tracking-wider text-[#42be65]">
                            {isAr ? 'خارطة الطريق والتوصيات الاستراتيجية' : 'Strategic Recommendations & Executive Roadmap'}
                          </h3>
                          <p className="text-[11px] text-[var(--cds-text-03)] font-mono">
                            {isAr ? 'الإجراءات ذات الأولوية القصوى لتعظيم القيمة التشغيلية والمالية' : 'High-impact interventions to optimize operational and financial velocity'}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {((isAr ? activeStory.recommendationsAr : activeStory.recommendations) || activeStory.recommendations || []).map((rec, i) => (
                          <div key={i} className="p-3.5 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] flex items-start gap-3">
                            <span className="w-5 h-5 bg-[#24a148]/20 text-[#42be65] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 border border-[#24a148]/30">
                              {i + 1}
                            </span>
                            <span className="text-xs text-[var(--cds-text-01)] leading-relaxed">
                              {rec}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* View Mode 2: Presentation Slide Deck Mode */}
              {viewMode === 'slides' && (
                <div className="space-y-4">
                  {/* Slide Stepper Controls */}
                  <div className="flex items-center justify-between bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-3">
                    <button
                      onClick={() => setActiveSlideIndex(prev => Math.max(0, prev - 1))}
                      disabled={activeSlideIndex === 0}
                      className="carbon-btn-secondary text-xs font-mono font-bold gap-1 disabled:opacity-30"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>{isAr ? 'الشريحة السابقة' : 'Previous Slide'}</span>
                    </button>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-[#33b1ff] font-bold">
                        {isAr ? `شريحة ${activeSlideIndex + 1} من ${chapters.length + 1}` : `Slide ${activeSlideIndex + 1} of ${chapters.length + 1}`}
                      </span>
                    </div>

                    <button
                      onClick={() => setActiveSlideIndex(prev => Math.min(chapters.length, prev + 1))}
                      disabled={activeSlideIndex >= chapters.length}
                      className="carbon-btn-secondary text-xs font-mono font-bold gap-1 disabled:opacity-30"
                    >
                      <span>{isAr ? 'الشريحة التالية' : 'Next Slide'}</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Slide Content */}
                  {activeSlideIndex === 0 ? (
                    // Slide 0: Executive Overview
                    <div className="bg-[var(--cds-layer-01)] border border-[var(--cds-interactive-01)] p-8 sm:p-12 space-y-6 min-h-[420px] flex flex-col justify-center text-center">
                      <span className="text-xs font-mono uppercase tracking-widest text-[var(--cds-interactive-01)]">
                        EXECUTIVE DATA BRIEFING
                      </span>
                      <h2 className="text-2xl sm:text-4xl font-bold text-[var(--cds-text-01)]">
                        {isAr ? activeStory.titleAr || activeStory.title : activeStory.title}
                      </h2>
                      <p className="text-sm sm:text-lg text-[var(--cds-text-02)] max-w-3xl mx-auto leading-relaxed">
                        {isAr ? activeStory.executiveSummaryAr || activeStory.executiveSummary : activeStory.executiveSummary}
                      </p>
                      <div className="pt-4 flex items-center justify-center gap-4 text-xs font-mono text-[var(--cds-text-03)]">
                        <span>Dataset: {activeStory.datasetName || activeDataset.name}</span>
                        <span>•</span>
                        <span>Model: {activeStory.modelUsed || activeStory.author}</span>
                      </div>
                    </div>
                  ) : (
                    // Slide N: Chapter Detail
                    (() => {
                      const ch = chapters[activeSlideIndex - 1];
                      if (!ch) return null;
                      return (
                        <div className="bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-6 sm:p-8 space-y-6 min-h-[420px]">
                          <div className="flex items-center justify-between border-b border-[var(--cds-border-subtle)] pb-3">
                            <span className="text-xs font-mono uppercase text-[var(--cds-interactive-01)] font-bold">
                              {isAr ? `الفصل ${activeSlideIndex}` : `Chapter ${activeSlideIndex}`}
                            </span>
                            {ch.keyMetric && (
                              <span className="text-xs font-mono text-[#42be65] font-bold">
                                {ch.keyMetric.label}: {ch.keyMetric.value}
                              </span>
                            )}
                          </div>

                          <h3 className="text-xl sm:text-2xl font-bold text-[var(--cds-text-01)]">
                            {isAr ? ch.titleAr || ch.title : ch.title}
                          </h3>

                          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                            <div className="lg:col-span-6 space-y-4">
                              <p className="text-sm text-[var(--cds-text-02)] leading-relaxed">
                                {isAr ? ch.narrativeAr || ch.narrative : ch.narrative}
                              </p>
                              <div className="p-3 bg-[var(--cds-layer-01)] border-s-2 border-s-[var(--cds-interactive-01)] text-xs text-[var(--cds-text-01)]">
                                <strong>Takeaway:</strong> {isAr ? ch.takeawayAr || ch.takeaway : ch.takeaway}
                              </div>
                            </div>
                            <div className="lg:col-span-6">
                              <StoryChartRenderer
                                initialType={ch.chartType || 'bar'}
                                data={ch.chartData}
                                xAxis={ch.xAxis}
                                yAxis={ch.yAxis}
                                explanation={isAr ? ch.chartExplanationAr || ch.chartExplanation : ch.chartExplanation}
                                language={language}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  )}
                </div>
              )}

              {/* View Mode 3: Raw Markdown View */}
              {viewMode === 'markdown' && (
                <div className="bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono text-[var(--cds-text-03)]">
                    <span>Raw Markdown Code Representation</span>
                    <button
                      onClick={handleCopyMarkdown}
                      className="text-[var(--cds-interactive-01)] hover:underline flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedMarkdown ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <pre className="text-xs font-mono text-[var(--cds-text-02)] p-4 bg-[var(--cds-background)] overflow-x-auto whitespace-pre-wrap leading-relaxed border border-[var(--cds-border-subtle)]">
{`# ${isAr ? (activeStory.titleAr || activeStory.title) : activeStory.title}
*${isAr ? (activeStory.subtitleAr || activeStory.subtitle) : activeStory.subtitle}*

Dataset: ${activeStory.datasetName || activeDataset.name} | Model: ${activeStory.modelUsed || activeStory.author}

## Executive Summary
${isAr ? (activeStory.executiveSummaryAr || activeStory.executiveSummary) : activeStory.executiveSummary}

${chapters.map((ch, i) => `
### Chapter ${i + 1}: ${isAr ? (ch.titleAr || ch.title) : ch.title}
${isAr ? (ch.narrativeAr || ch.narrative) : ch.narrative}
- Metric: ${ch.keyMetric?.label} (${ch.keyMetric?.value})
- Takeaway: ${isAr ? (ch.takeawayAr || ch.takeaway) : ch.takeaway}
`).join('\n')}

## Strategic Recommendations
${(activeStory.recommendations || []).map((r, i) => `${i + 1}. ${r}`).join('\n')}
`}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div className="carbon-tile p-12 text-center text-[var(--cds-text-02)] space-y-4">
              <FileText className="w-12 h-12 text-[var(--cds-interactive-01)] mx-auto opacity-80" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-[var(--cds-text-01)]">
                  {isAr ? 'لم يتم توليد قصة بيانات بعد' : 'No Data Story Generated Yet'}
                </p>
                <p className="text-xs text-[var(--cds-text-03)] max-w-md mx-auto">
                  {isAr
                    ? 'اختر مزود الذكاء الاصطناعي والنموذج وزاوية التركيز أعلاه ثم انقر "توليد قصة بيانات" لبناء تقرير سردي ذكي مدعوم برسوم بيانية تفاعلية.'
                    : 'Select your preferred AI provider, model, and focus angle above, then click "Generate Story" to synthesize an automated executive analytics brief.'}
                </p>
              </div>
              <button
                onClick={handleGenerateStory}
                disabled={isGenerating}
                className="carbon-btn-primary text-xs font-mono font-bold uppercase tracking-wider gap-2 mx-auto"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isAr ? 'توليد أول قصة بيانات الآن' : 'Synthesize First Data Story'}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Saved Stories Library Tab */
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-mono font-bold uppercase text-[var(--cds-text-01)]">
              {isAr ? `قصص البيانات المحفوظة (${dataStories.length})` : `Saved Data Stories (${dataStories.length})`}
            </h3>
            <span className="text-xs font-mono text-[var(--cds-text-03)]">
              {isAr ? 'انقر على أي قصة لعرض تفاصيلها واستعراض الرسوم البيانية' : 'Click any story to open interactive scrollytelling'}
            </span>
          </div>

          {dataStories.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {dataStories.map(story => (
                <div
                  key={story.id}
                  onClick={() => {
                    setActiveStory(story);
                    setActiveTab('studio');
                  }}
                  className={`p-4 bg-[var(--cds-layer-02)] border cursor-pointer transition-all hover:border-[var(--cds-interactive-01)] space-y-3 ${
                    activeStory?.id === story.id ? 'border-[var(--cds-interactive-01)] ring-1 ring-[var(--cds-interactive-01)]' : 'border-[var(--cds-border-subtle)]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="carbon-tag-teal text-[10px] font-mono uppercase">
                      {story.modelUsed || story.author || 'AI Model'}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
                      {new Date(story.generatedAt).toLocaleDateString()}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-sm font-bold text-[var(--cds-text-01)] line-clamp-1">
                      {isAr ? story.titleAr || story.title : story.title}
                    </h4>
                    <p className="text-xs text-[var(--cds-text-02)] line-clamp-2 mt-1">
                      {isAr ? story.executiveSummaryAr || story.executiveSummary : story.executiveSummary}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[var(--cds-border-subtle)] text-xs font-mono text-[var(--cds-text-03)]">
                    <span>Dataset: {story.datasetName || 'Active'}</span>
                    <span className="text-[#33b1ff] flex items-center gap-1">
                      <span>{isAr ? 'فتح القصة' : 'Open'}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="carbon-tile p-8 text-center text-[var(--cds-text-02)]">
              <ListFilter className="w-8 h-8 text-[var(--cds-text-03)] mx-auto mb-2" />
              <p className="text-xs font-mono">{isAr ? 'لا توجد قصص محفوظة في هذه الجلسة' : 'No saved stories yet'}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

