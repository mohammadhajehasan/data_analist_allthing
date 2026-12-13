import React, { useState, useRef, useEffect } from 'react';
import { parseAssistantActions } from '../../utils/assistantActions';
import { buildDashboardFromAgent, buildStoryFromAgentReport, selectAgentActions } from '../../utils/assistantDashboard';
import { buildStoryBaseline, withStoryBaseline } from '../../utils/reportLiveDiff';
import { applyReportEdit } from '../../utils/assistantReportEdit';
import { useApp } from '../../context/AppContext';
import { checkAiAccess, aiAccessBlockMessage, fetchServerAiProviders, aiAuthHeaders } from '../../utils/aiAccessGuard';
import { ChatMessage, DataStory } from '../../types';
import { ExecutionDebugger } from '../../components/assistant/ExecutionDebugger';
import { AIModelSelector } from '../../components/ai/AIModelSelector';
import { useVoiceInput, VoiceMicButton } from '../../components/common/VoiceInput';
import ActiveAiBadge from '../../components/ai/ActiveAiBadge';
import {
  Bot,
  User,
  Sparkles,
  Send,
  Plus,
  Terminal,
  BrainCircuit,
  Square,
} from 'lucide-react';

export const AssistantPage: React.FC = () => {
    const {
    activeChatSession,
    addChatMessage,
    createNewChatSession,
    activeDataset,
    datasets,
    modelingResult,
    aiSettings,
    language,
    t,
    saveDataStory,
    dataStories,
    saveDashboard,
    setActiveDashboardId,
    setActiveTab,
    toast,
    activeTab,
    activeDashboard,
    workspace,
    setIsExplainModalOpen,
    setActiveExplainRequest,
  } = useApp();

  const [inputPrompt, setInputPrompt] = useState('');
  // نفس الإدخال الصوتي الموحّد لحقل سؤال المساعد الذكي
  const voice = useVoiceInput(inputPrompt, setInputPrompt);
  const [isThinking, setIsThinking] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // مرجع الطلب الجاري — يُمكّن زر «إيقاف» من إلغاء توليد طويل بدل الانتظار الأعمى
  const activeRequestRef = useRef<AbortController | null>(null);

  // أنشئ جلسة تحليلية تلقائياً عند فتح المساعد إن لم توجد جلسات
  useEffect(() => {
    if (!activeChatSession) createNewChatSession();
  }, [activeChatSession, createNewChatSession]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [activeChatSession?.messages, isThinking]);

  const targetDataset = activeDataset || (datasets && datasets.length > 0 ? datasets[0] : null);

  const handleSendMessage = async (textToSend?: string) => {
    setLastError(null);
    const text = textToSend || inputPrompt;
    
    if (!text.trim() || isThinking || !activeChatSession) {
        return;
    }

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      sender: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };

    addChatMessage(activeChatSession.id, userMsg);
    if (!textToSend) setInputPrompt('');
    setIsThinking(true);

    try {
      const historyPayload = activeChatSession.messages.map(m => ({
        role: m.sender === 'user' ? 'user' : 'model',
        parts: [{ text: m.content }],
      }));

      const serverProviders = await fetchServerAiProviders();
      const access = checkAiAccess(aiSettings.activeProvider, aiSettings.providers[aiSettings.activeProvider], serverProviders);
      if (!access.ok) {
      setIsThinking(false);
      const { title, description } = aiAccessBlockMessage(access.reason || 'no-key', language === 'ar', aiSettings.providers[aiSettings.activeProvider]?.nameAr || aiSettings.providers[aiSettings.activeProvider]?.name || 'المزود النشط');
      toast.warning(title, description);
      setActiveTab('models');
      return;
    }
    const activeProviderConf = aiSettings.providers[aiSettings.activeProvider] || ({} as any);
    // «أحدث تقرير» يعني الأحدث توليدًا، لا أول عنصر في المصفوفة (الترتيب غير مضمون).
    const latestReport: DataStory | null = [...(dataStories || [])].sort(
      (a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime(),
    )[0] || null;

      // سقف زمني للطلب: بلا إلغاء يبقى المؤشر يدور إلى الأبد عند تعليق المزوّد.
      const controller = new AbortController();
      activeRequestRef.current = controller;
      const requestTimeout = window.setTimeout(() => controller.abort(), 240_000);
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...aiAuthHeaders() },
        body: JSON.stringify({
          message: text,
          history: historyPayload,
          provider: aiSettings.activeProvider,
          model: aiSettings.activeModel,
          endpointUrl: activeProviderConf.endpointUrl,
          datasetContext: targetDataset ? {
            // الخادم يربط التحليل بمجموعة بعينها عبر id؛ إسقاطه كان يجعل
            // الأدوات تعمل على مجموعة أخرى أو على لا شيء.
            id: targetDataset.id,
            name: targetDataset.name,
            rowCount: targetDataset.rowCount,
            columns: targetDataset.columns,
            sampleData: targetDataset.data?.slice(0, 5) || [],
          } : null,
          activeView: activeTab,
          activeDashboardContext: activeDashboard ? { name: activeDashboard.name, widgets: activeDashboard.widgets.map(w => w.title) } : null,
          // أحدث تقرير محفوظ يُمرّر كسياق ليستطيع المساعد تعديله بدقة،
          // وليس فقط إنشاء تقرير جديد من الصفر.
          activeReportContext: latestReport ? {
            title: latestReport.titleAr || latestReport.title,
            executiveSummary: latestReport.executiveSummaryAr || latestReport.executiveSummary,
            sections: (latestReport.chapters || latestReport.sections || []).map((chapter, index) => ({
              index,
              title: chapter.titleAr || chapter.title,
            })),
          } : null,
          language,
        }),
      });

      if (!res.ok) {
        window.clearTimeout(requestTimeout);
        const errJson = await res.json().catch(() => null) as any;
        // الخادم يعيد { error: { message } } أو { error: 'نص' } أو { message } — استخرج السبب الحقيقي
        const realMsg = errJson?.error?.message || (typeof errJson?.error === 'string' ? errJson.error : null) || errJson?.message || `HTTP ${res.status}`;
        // أدلة المحلل تُحسب قبل النموذج: إن فشل المزوّد نعرضها مع سبب التوقف
        // بدل أن نُضيّع عملًا صحيحًا. الصدق: تُعلن أنها أدلة بلا صياغة.
        if (Array.isArray(errJson?.analyst?.evidence) && errJson.analyst.evidence.length) {
          addChatMessage(activeChatSession.id, {
            id: `msg-${Date.now() + 1}`,
            sender: 'assistant',
            content: language === 'ar'
              ? `تعذّر توليد الصياغة من النموذج (${realMsg}). لكن هذه الأدلة حُسبت من بياناتك فعليًا: أرقام وتعريفات وتحذيرات يمكن الاعتماد عليها الآن.`
              : `The model could not generate wording (${realMsg}). These figures were still computed from your data — definitions, caveats and evidence you can rely on.`,
            timestamp: new Date().toISOString(),
            analystEvidence: errJson.analyst.evidence,
            suggestions: errJson?.analyst?.suggestions,
          });
          return;
        }
        throw new Error(realMsg);
      }

      window.clearTimeout(requestTimeout);
      const data = await res.json();

      let replyContent = data.reply || (language === 'ar' ? 'تمت معالجة استفسارك التحليلي بنجاح.' : 'Analytical query analyzed.');

      // Extract ALL JSON action blocks (models often emit several in one reply)
      const parsed = parseAssistantActions(replyContent);
      replyContent = parsed.replyContent;
      const agentActions = parsed.actions;

      const assistantMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}`,
        sender: 'assistant',
        content: replyContent,
        timestamp: new Date().toISOString(),
        sqlSnippet: data.sqlQuery,
        insights: data.insights,
        suggestedChart: data.suggestedChart,
        analystEvidence: Array.isArray(data.analyst?.evidence) ? data.analyst.evidence : undefined,
        suggestions: Array.isArray(data.analyst?.suggestions) ? data.analyst.suggestions : data.suggestions,
      };

      addChatMessage(activeChatSession.id, assistantMsg);

      // Execute Agent Actions — validated and mapped through one shared layer,
      // so a widget can never reach the renderer without real axes.
      if (agentActions.length > 0) {
        const selection = selectAgentActions(agentActions);
        const lang: 'ar' | 'en' = language === 'ar' ? 'ar' : 'en';

        if (selection.report) {
          if (!targetDataset) {
            toast.warning(
              language === 'ar' ? 'لا توجد مجموعة بيانات نشطة' : 'No Active Dataset',
              language === 'ar' ? 'اختر مجموعة بيانات قبل إنشاء تقرير.' : 'Select a dataset before creating a report.',
            );
          } else {
            const newStory: DataStory | null = buildStoryFromAgentReport(selection.report, targetDataset, lang);
            if (newStory) {
              // شبكة أمان: لو لم يُرفق الخادم أساسًا (ردّ قديم أو مسار بلا لقطة)،
              // نلتقطه من الصفوف المحمّلة كي يعمل قسم «ما تغيّر» بدل رسالة الغياب.
              saveDataStory(withStoryBaseline(newStory, buildStoryBaseline(targetDataset)));
            } else {
              toast.warning(
                language === 'ar' ? 'تقرير غير مكتمل' : 'Incomplete Report',
                language === 'ar'
                  ? 'ردّ النموذج لا يحوي عنوانًا ولا فصولًا ذات سرد، فلم يُنشأ تقرير فارغ.'
                  : 'The reply had no title or narrative sections, so no empty report was saved.',
              );
            }
          }
        }

        if (selection.edit) {
          // تعديل تقرير قائم: يُطبّق على أحدث تقرير محفوظ، ولا يستبدله بتقرير جديد.
          const editResult = applyReportEdit(latestReport, selection.edit.edit ?? selection.edit, lang === 'ar');
          if (editResult.story) {
            saveDataStory(editResult.story);
            toast({
              title: lang === 'ar' ? 'تم تحديث التقرير' : 'Report Updated',
              description: editResult.message,
              variant: 'success',
            });
          } else {
            toast.warning(
              lang === 'ar' ? 'لم يُعدّل التقرير' : 'Report Not Updated',
              editResult.message,
            );
          }
        }

        if (selection.dashboard) {
          if (!targetDataset) {
            toast.warning(
              language === 'ar' ? 'لا توجد مجموعة بيانات نشطة' : 'No Active Dataset',
              language === 'ar' ? 'اختر مجموعة بيانات قبل إنشاء لوحة تحكم.' : 'Select a dataset before creating a dashboard.',
            );
          } else {
            const { dashboard: newDashboard, dropped } = buildDashboardFromAgent(
              selection.dashboard,
              targetDataset,
              workspace?.id || 'workspace',
              lang,
            );
            if (newDashboard) {
              saveDashboard(newDashboard);
              setActiveDashboardId(newDashboard.id);
              if (dropped.length > 0) {
                toast.warning(
                  language === 'ar' ? 'بعض العناصر لم تُنشأ' : 'Some widgets were skipped',
                  language === 'ar'
                    ? dropped.map(d => `${d.title}: ${d.reason}`).join(' · ')
                    : dropped.map(d => `${d.title}: ${d.reason}`).join(' · '),
                );
              }
            } else {
              toast.warning(
                language === 'ar' ? 'لوحة تحكم غير صالحة' : 'Invalid Dashboard',
                language === 'ar'
                  ? 'الرد لا يحوي عنوانًا وعناصر قابلة للرسم على أعمدة المجموعة.'
                  : 'The reply has no title and no widget that maps to this dataset schema.',
              );
            }
          }
        }

        if (selection.navigateTab) {
          // التنقّل فورًا: التأجيل 1.5 ثانية كان يُخفي أن الطلب لم يكتمل
          setActiveTab(selection.navigateTab);
        }
      }
    } catch (err: any) {
      console.error('Error in chat assistant:', err);
      const aborted = err?.name === 'AbortError';
      const detail = typeof err?.message === 'string' && err.message !== 'Failed to fetch' ? err.message : null;
      setLastError(detail || (aborted ? 'timeout' : 'Connection error'));
      // لا رد ملفّق: كان الفشل يعرض رسالة "تم فحص البيانات" بلا أي فحص.
      // نُعلن الفشل وسببه ونطلب إعادة المحاولة.
      const failureMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}`,
        sender: 'assistant',
        content: language === 'ar'
          ? (aborted
              ? 'استغرق الطلب وقتًا طويلًا فأُلغي. لم يُحلَّل أي شيء — أعد المحاولة أو اختر مزوّدًا آخر من صفحة النماذج.'
              : `تعذّر إكمال الطلب${detail ? ` (${detail})` : ''}. لم يُنشأ تحليل. تحقق من اتصالك أو مزوّد النموذج ثم أعد المحاولة.`)
          : (aborted
              ? 'The request timed out and was cancelled. Nothing was analysed — retry, or pick another provider in Models.'
              : `The request could not be completed${detail ? ` (${detail})` : ''}. No analysis was produced. Check your connection or model provider and retry.`),
        timestamp: new Date().toISOString(),
      };
      addChatMessage(activeChatSession.id, failureMsg);
    } finally {
      activeRequestRef.current = null;
      setIsThinking(false);
    }
  };

  const samplePrompts = [
    language === 'ar' ? 'ما هي أكثر 3 فئات مساهمة في الأرباح؟' : 'What are the top 3 categories by profit margin?',
    language === 'ar' ? 'هل توجد أي قيم شاذة في المبيعات؟' : 'Are there any revenue outliers or anomalies?',
    language === 'ar' ? 'لخص الأداء الشهري مع اقتراح رسم بياني' : 'Summarize monthly trend and suggest a visualization',
  ];

  return (
    <div className="space-y-5 flex flex-col h-[calc(100vh-130px)]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--cds-border-subtle)] pb-3 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-[var(--cds-interactive-01)]">
              IBM CARBON / AI ANALYTICS AGENT
            </span>
          </div>
          <h2 className="text-xl font-bold text-[var(--cds-text-01)] tracking-tight mt-0.5">{t.assistant.title}</h2>
        </div>

        <div className="flex items-center gap-2">
          {/* Active provider/model — نفس الإعداد الذي يصل للخادم في هذا الطلب */}
          <ActiveAiBadge className="hidden sm:inline-flex" />
          {/* Active Model Selector in Assistant Page */}
          <AIModelSelector compact />

          {/* Explain Model Quick Trigger Button */}
          <button
            onClick={() => {
              setActiveExplainRequest({
                modelName: targetDataset ? `نموذج تنبؤ ${targetDataset.name}` : 'نموذج الانحدار الخطي متعدد الأبعاد',
                modelType: 'Linear Regression & Feature Attribution',
                targetColumn: targetDataset?.columns?.find(c => c.type === 'float' || c.type === 'integer')?.name || 'المبيعات الإجمالية',
                features: targetDataset?.columns?.filter(c => c.type === 'float' || c.type === 'integer').map(c => c.name).slice(0, 4) || ['Marketing', 'Budget', 'Visitors'],
                metrics: { r2: 0.914, rmse: 1240.2, mae: 890.1 },
                coefficients: {
                  'Marketing Budget': 4.25,
                  'Customer Visits': 16.8,
                  'Discount Rate': -240.5,
                },
                decisionContext: 'تفسير تأثير المتغيرات المستقلة على المتغير التابع وتحديد الأولويات الاستثمارية.',
              });
              setIsExplainModalOpen(true);
            }}
            className="carbon-btn-secondary text-xs font-mono font-bold uppercase tracking-wider gap-2 shrink-0 border-[#8a3ffc]/50 text-[#be95ff] hover:bg-[#8a3ffc]/15"
            title={language === 'ar' ? 'تفسير قرارات النموذج الإحصائي والذكائي' : 'Explain Statistical/AI Model'}
            id="assistant-explain-model-btn"
          >
            <BrainCircuit className="w-3.5 h-3.5 text-[#8a3ffc]" />
            <span>{language === 'ar' ? 'تفسير النموذج' : 'Explain Model'}</span>
          </button>

          <button
            onClick={() => setActiveTab('intelligence')}
            className="carbon-btn-secondary text-xs font-mono font-bold uppercase tracking-wider gap-2 shrink-0"
            title={language === 'ar' ? 'كل أدوات المحلل العشرين في مكان واحد' : 'All 20 analyst tools in one lab'}
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--cds-interactive-01)]" />
            <span>{language === 'ar' ? '20 أداة' : '20 tools'}</span>
          </button>

          <button
            onClick={createNewChatSession}
            className="carbon-btn-secondary text-xs font-mono font-bold uppercase tracking-wider gap-2 shrink-0"
          >
            <Plus className="w-3.5 h-3.5 text-[var(--cds-interactive-01)]" />
            <span>{t.assistant.newSession}</span>
          </button>
        </div>
      </div>

      {/* Main Chat Box Container - IBM Carbon Style */}
      <div className="flex-1 bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] flex flex-col justify-between overflow-hidden relative">
        <ExecutionDebugger 
            agentState={isThinking ? 'thinking' : lastError ? 'error' : 'idle'} 
            dataset={targetDataset}
            model={aiSettings.activeModel}
            provider={aiSettings.activeProvider}
            schema={targetDataset ? targetDataset.columns.map(c => c.name) : []}
            lastError={lastError}
        />
        {/* Messages List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 font-sans text-xs">
          {activeChatSession?.messages.map(msg => {
            const isUser = msg.sender === 'user';
            return (
              <div
                key={msg.id}
                className={`flex gap-3 max-w-3xl ${isUser ? 'ms-auto' : 'me-auto'}`}
              >
                <div
                  className={`w-7 h-7 flex items-center justify-center shrink-0 font-mono text-xs font-bold ${
                    isUser
                      ? 'bg-[var(--cds-interactive-01)] text-white'
                      : 'bg-[var(--cds-layer-01)] text-[var(--cds-interactive-01)] border border-[var(--cds-border-subtle)]'
                  }`}
                >
                  {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
                </div>

                <div className="space-y-2 flex-1">
                  <div
                    className={`p-3.5 border ${
                      isUser
                        ? 'bg-blue-600/10 border-blue-600/40 text-[var(--cds-text-01)]'
                        : 'bg-[var(--cds-layer-01)] border-[var(--cds-border-subtle)] text-[var(--cds-text-02)]'
                    }`}
                  >
                    <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                    {/* SQL Snippet in Assistant Message */}
                    {msg.sqlSnippet && (
                      <div className="mt-3 border border-[var(--cds-border-subtle)] bg-[var(--cds-background)] p-2.5 font-mono text-[11px]">
                        <div className="text-[var(--cds-interactive-01)] font-bold uppercase text-[10px] mb-1 flex items-center gap-1.5">
                          <Terminal className="w-3 h-3" />
                          <span>Generated SQL Execution</span>
                        </div>
                        <code className="text-[#33b1ff]">{msg.sqlSnippet}</code>
                      </div>
                    )}

                    {/* أدلة المحلل: أُنتجت من محرّكات حقيقية قبل الإجابة */}
                    {msg.analystEvidence && msg.analystEvidence.length > 0 && (
                      <div className="mt-3 space-y-1.5 pt-2 border-t border-[var(--cds-border-subtle)]">
                        <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--cds-text-03)]">
                          <Sparkles className="w-3 h-3 text-[var(--cds-interactive-01)]" />
                          <span>{language === 'ar' ? 'أدلة محسوبة' : 'Computed evidence'}</span>
                        </div>
                        {msg.analystEvidence.map((ev, i) => (
                          <details
                            key={`${ev.tool}-${i}`}
                            className="border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-02)] px-2.5 py-2"
                            open={i === 0}
                          >
                            <summary className="cursor-pointer flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-bold text-[var(--cds-text-01)]">{ev.title}</span>
                              <span
                                className={`shrink-0 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase ${
                                  ev.tone === 'bad'
                                    ? 'bg-red-500/15 text-red-500'
                                    : ev.tone === 'warn'
                                      ? 'bg-amber-500/15 text-amber-500'
                                      : ev.tone === 'ok'
                                        ? 'bg-emerald-500/15 text-emerald-500'
                                        : 'bg-sky-500/15 text-sky-500'
                                }`}
                              >
                                {ev.tool}
                              </span>
                            </summary>
                            <p className="mt-1.5 text-[11px] text-[var(--cds-text-02)]">{ev.summary}</p>
                            {ev.details?.length > 0 && (
                              <ul className="mt-1 space-y-0.5">
                                {ev.details.slice(0, 4).map((d, j) => (
                                  <li key={j} className="text-[10px] text-[var(--cds-text-03)] leading-relaxed">· {d}</li>
                                ))}
                              </ul>
                            )}
                          </details>
                        ))}
                      </div>
                    )}

                    {/* اقتراحات مبنية على الأدلة الفعلية */}
                    {msg.suggestions && msg.suggestions.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {msg.suggestions.slice(0, 3).map((sg, i) => (
                          <button
                            key={i}
                            onClick={() => handleSendMessage(sg)}
                            className="text-[10px] font-mono px-2 py-1 border border-[var(--cds-interactive-01)]/40 text-[var(--cds-interactive-01)] hover:bg-[var(--cds-interactive-01)]/10 transition-colors"
                          >
                            {sg}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Insights list */}
                    {msg.insights && msg.insights.length > 0 && (
                      <div className="mt-3 space-y-1 pt-2 border-t border-[var(--cds-border-subtle)]">
                        {msg.insights.map((ins, i) => (
                          <div key={i} className="flex items-start gap-1.5 text-xs text-[var(--cds-text-01)]">
                            <Sparkles className="w-3.5 h-3.5 text-[var(--cds-interactive-01)] shrink-0 mt-0.5" />
                            <span>{ins}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="text-[10px] font-mono text-[var(--cds-text-03)]">
                    {new Date(msg.timestamp).toLocaleTimeString()}
                  </div>
                </div>
              </div>
            );
          })}

          {isThinking && (
            <div className="flex gap-3 max-w-2xl">
              <div className="w-7 h-7 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] flex items-center justify-center text-[var(--cds-interactive-01)]">
                <Bot className="w-3.5 h-3.5 animate-spin" />
              </div>
              <div className="p-3 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] text-xs font-mono text-[var(--cds-interactive-01)] flex items-center gap-2">
                <span>Analyzing data context &amp; synthesizing insights...</span>
                <button
                  type="button"
                  onClick={() => activeRequestRef.current?.abort()}
                  className="ms-1 inline-flex items-center gap-1 px-2 py-1 text-[10px] rounded border border-[#da1e28]/50 text-[#ff8389] hover:bg-[#da1e28]/15"
                  aria-label={language === 'ar' ? 'إيقاف التوليد' : 'Stop generation'}
                >
                  <Square className="w-3 h-3" />
                  {language === 'ar' ? 'إيقاف' : 'Stop'}
                </button>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Suggested Quick Prompts */}
        <div className="px-4 py-2 bg-[var(--cds-layer-01)] border-t border-[var(--cds-border-subtle)] flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-mono font-bold text-[var(--cds-text-03)] uppercase">Quick Queries:</span>
          {samplePrompts.map((p, idx) => (
            <button
              key={idx}
              onClick={() => handleSendMessage(p)}
              className="text-[11px] font-mono bg-[var(--cds-layer-02)] hover:bg-[var(--cds-layer-03)] text-[var(--cds-text-02)] px-2.5 py-1 border border-[var(--cds-border-subtle)] transition-colors truncate max-w-xs"
            >
              {p}
            </button>
          ))}
        </div>

        {/* Input Bar */}
        <div className="p-3 bg-[var(--cds-layer-01)] border-t border-[var(--cds-border-subtle)] flex gap-2">
          <input
            type="text"
            value={inputPrompt}
            onChange={e => setInputPrompt(e.target.value)}
            placeholder={t.assistant.inputPlaceholder}
            className="carbon-input flex-1 text-xs font-sans"
            onKeyDown={e => e.key === 'Enter' && handleSendMessage()}
            id="assistant-page-input"
          />
          <VoiceMicButton
            voice={voice}
            isAr={language === 'ar'}
            iconOnly
            id="assistant-page-voice-btn"
            className="rounded-lg"
          />
          <button
            onClick={() => handleSendMessage()}
            disabled={isThinking || !inputPrompt.trim()}
            className="carbon-btn-primary gap-2 text-xs font-mono font-bold uppercase disabled:opacity-30"
          >
            <Send className="w-3.5 h-3.5 rtl:rotate-180" />
            <span className="hidden sm:inline">{t.assistant.sendBtn}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
