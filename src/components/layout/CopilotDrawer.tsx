import React, { useState, useRef, useEffect } from 'react';
import { parseAssistantActions } from '../../utils/assistantActions';
import { buildDashboardFromAgent, buildStoryFromAgentReport, selectAgentActions } from '../../utils/assistantDashboard';
import { buildStoryBaseline, withStoryBaseline } from '../../utils/reportLiveDiff';
import { applyReportEdit } from '../../utils/assistantReportEdit';
import { useApp } from '../../context/AppContext';
import ActiveAiBadge from '../ai/ActiveAiBadge';
import { checkAiAccess, aiAccessBlockMessage, fetchServerAiProviders, aiAuthHeaders } from '../../utils/aiAccessGuard';
import { ChatMessage, DataStory } from '../../types';
import { Bot, User, X, Sparkles, Send, Terminal, ChevronRight, LayoutDashboard, BrainCircuit } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useVoiceInput, VoiceMicButton } from '../common/VoiceInput';

export const CopilotDrawer: React.FC = () => {
  const {
    isCopilotOpen,
    setIsCopilotOpen,
    activeChatSession,
    addChatMessage,
    createNewChatSession,
    activeDataset,
    datasets,
    aiSettings,
    language,
    t,
    activeTab,
    activeDashboard,
    saveDataStory,
    dataStories,
    saveDashboard,
    setActiveDashboardId,
    workspace,
    setActiveTab,
    toast,
  } = useApp();

  const [inputPrompt, setInputPrompt] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const isAr = language === 'ar';
  // نفس الإدخال الصوتي الموحّد: اسأل المساعد بصوتك بدل الكتابة
  const voice = useVoiceInput(inputPrompt, setInputPrompt);

  // أنشئ جلسة تلقائياً عند فتح الكوبايلوت إن لم توجد جلسات
  useEffect(() => {
    if (isCopilotOpen && !activeChatSession) createNewChatSession();
  }, [isCopilotOpen, activeChatSession, createNewChatSession]);
  const targetDataset = activeDataset || (datasets && datasets.length > 0 ? datasets[0] : null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isCopilotOpen) {
      scrollToBottom();
    }
  }, [activeChatSession?.messages, isThinking, isCopilotOpen]);

  const handleSendMessage = async (textToSend?: string) => {
    const text = textToSend || inputPrompt;
    if (!text.trim() || isThinking || !activeChatSession) return;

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

      const activeProviderConf = aiSettings.providers[aiSettings.activeProvider] || ({} as any);
      // نفس سياق التقرير الذي تُمرّره صفحة المساعد: بدونه لا يعرف الكوبايلوت
      // أي تقرير يعدّل، فيولّد تقريرًا جديدًا بدل تعديل القائم.
      const latestReport: DataStory | null = [...(dataStories || [])].sort(
        (a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime(),
      )[0] || null;
      const serverProviders = await fetchServerAiProviders();
      const access = checkAiAccess(aiSettings.activeProvider, activeProviderConf, serverProviders);
      if (!access.ok) {
        setIsThinking(false);
        const { title, description } = aiAccessBlockMessage(access.reason || 'no-key', language === 'ar', activeProviderConf?.nameAr || activeProviderConf?.name || 'المزود النشط');
        toast.warning(title, description);
        setActiveTab('models');
        setIsCopilotOpen(false);
        return;
      }

      const controller = new AbortController();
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
            id: targetDataset.id,
            name: targetDataset.name,
            rowCount: targetDataset.rowCount,
            columns: targetDataset.columns,
            sampleData: targetDataset.data?.slice(0, 5) || [],
          } : null,
          activeView: activeTab,
          activeDashboardContext: activeDashboard ? { name: activeDashboard.name, widgets: activeDashboard.widgets.map(w => w.title) } : null,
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

      window.clearTimeout(requestTimeout);
      const data = await res.json().catch(() => null) as any;

      if (!res.ok || !data) {
        const errMsg = data?.error?.message
          || (typeof data?.error === 'string' ? data.error : null)
          || (isAr ? `فشل الرد على استفسارك (HTTP ${res.status})` : `Assistant request failed (HTTP ${res.status})`);
        const assistantMsg: ChatMessage = {
          id: `msg-${Date.now() + 1}`,
          sender: 'assistant',
          content: errMsg,
          timestamp: new Date().toISOString(),
          // أدلة المحلل محسوبة على البيانات حتى لو فشل صياغة الرد — لا نُضيّعها
          analystEvidence: Array.isArray(data?.analyst?.evidence) ? data.analyst.evidence : undefined,
        };
        addChatMessage(activeChatSession.id, assistantMsg);
        return;
      }

      let replyContent = data.reply || (language === 'ar' ? 'تمت معالجة استفسارك التحليلي بنجاح.' : 'Analytical query analyzed.');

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
      };

      addChatMessage(activeChatSession.id, assistantMsg);

      if (agentActions.length > 0) {
        const selection = selectAgentActions(agentActions);
        const lang: 'ar' | 'en' = language === 'ar' ? 'ar' : 'en';

        if (selection.report && targetDataset) {
          const newStory: DataStory | null = buildStoryFromAgentReport(selection.report, targetDataset, lang);
          if (newStory) saveDataStory(newStory);
          else toast.warning(
            isAr ? 'تقرير غير مكتمل' : 'Incomplete Report',
            isAr ? 'ردّ النموذج لا يحوي فصولًا ذات سرد، فلم يُنشأ تقرير فارغ.' : 'The reply had no narrative sections, so no empty report was saved.',
          );
        }

        if (selection.edit) {
          const editResult = applyReportEdit(latestReport, selection.edit.edit ?? selection.edit, isAr);
          if (editResult.story) {
            saveDataStory(editResult.story);
            toast({
              title: isAr ? 'تم تحديث التقرير' : 'Report Updated',
              description: editResult.message,
              variant: 'success',
            });
          } else {
            toast.warning(isAr ? 'لم يُعدّل التقرير' : 'Report Not Updated', editResult.message);
          }
        }

        if (selection.dashboard && targetDataset) {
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
                isAr ? 'بعض العناصر لم تُنشأ' : 'Some widgets were skipped',
                dropped.map(d => `${d.title}: ${d.reason}`).join(' · '),
              );
            }
          } else {
            toast.warning(
              isAr ? 'لوحة تحكم غير صالحة' : 'Invalid Dashboard',
              isAr ? 'الرد لا يحوي عناصر قابلة للرسم على أعمدة المجموعة.' : 'The reply has no widget that maps to this dataset schema.',
            );
          }
        }

        if (selection.navigateTab) {
          setActiveTab(selection.navigateTab);
        }
      }

    } catch (err: any) {
      console.error('Error in chat assistant:', err);
      const aborted = err?.name === 'AbortError';
      const detail = typeof err?.message === 'string' && err.message !== 'Failed to fetch' ? err.message : null;
      // لا رد ملفّق: الفشل يُعلن صراحة بدل "تم فحص العلاقات الإحصائية".
      addChatMessage(activeChatSession.id, {
        id: `msg-${Date.now() + 1}`,
        sender: 'assistant',
        content: isAr
          ? (aborted
              ? 'استغرق الطلب وقتًا طويلًا فأُلغي. لم يُحلَّل أي شيء — أعد المحاولة أو اختر مزوّدًا آخر.'
              : `تعذّر إكمال الطلب${detail ? ` (${detail})` : ''}. لم يُنشأ تحليل. تحقق من الاتصال أو المزوّد ثم أعد المحاولة.`)
          : (aborted
              ? 'The request timed out and was cancelled. Nothing was analysed — retry or pick another provider.'
              : `The request could not be completed${detail ? ` (${detail})` : ''}. No analysis was produced. Check the connection or provider and retry.`),
        timestamp: new Date().toISOString(),
      });
    } finally {
      setIsThinking(false);
    }
  };

  return (
    <AnimatePresence>
      {isCopilotOpen && (
        <motion.div
          initial={{ x: '100%', opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: '100%', opacity: 0 }}
          transition={{ type: 'spring', damping: 25, stiffness: 200 }}
          className="fixed top-0 end-0 w-96 h-full bg-[var(--cds-layer-01)] border-s border-[var(--cds-border-subtle)] shadow-2xl z-50 flex flex-col font-sans"
        >
          {/* Header */}
          <div className="flex items-center justify-between p-4 border-b border-[var(--cds-border-subtle)] bg-[var(--cds-layer-02)]">
            <div className="flex items-center gap-2 text-[var(--cds-text-01)]">
              <BrainCircuit className="w-5 h-5 text-[var(--cds-interactive-01)]" />
              <div>
                <h2 className="text-sm font-bold tracking-tight">
                  {isAr ? 'الوكيل الذكي (إدراك السياق)' : 'AI Agent Copilot'}
                </h2>
                <div className="mt-1">
                  <ActiveAiBadge />
                </div>
              </div>
            </div>
            <button
              onClick={() => setIsCopilotOpen(false)}
              className="p-1 hover:bg-[var(--cds-layer-hover-01)] rounded text-[var(--cds-text-02)] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Context Banner */}
          <div className="px-4 py-2 bg-[var(--cds-interactive-01)]/10 border-b border-[var(--cds-interactive-01)]/20 flex items-center gap-2 text-[11px] font-mono text-[var(--cds-interactive-01)]">
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>
              {isAr ? `السياق النشط: ${activeTab}` : `Active Context: ${activeTab.toUpperCase()}`}
            </span>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {activeChatSession?.messages.length === 0 && (
              <div className="text-center text-[var(--cds-text-02)] text-xs mt-10 space-y-3">
                <BrainCircuit className="w-8 h-8 mx-auto opacity-50" />
                <p>
                  {isAr 
                    ? 'أنا مستعد لمساعدتك! أنا أرى ما تراه الآن على الشاشة ويمكنني تقديم اقتراحات.' 
                    : "I'm ready to help! I can see what you're looking at and provide contextual suggestions."}
                </p>
              </div>
            )}
            
            {activeChatSession?.messages.map(msg => {
              const isUser = msg.sender === 'user';
              return (
                <div key={msg.id} className={`flex gap-3 ${isUser ? 'ms-auto flex-row-reverse' : 'me-auto'}`}>
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${isUser ? 'bg-[var(--cds-interactive-01)] text-white' : 'bg-[var(--cds-layer-03)] text-[var(--cds-interactive-01)]'}`}>
                    {isUser ? <User className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
                  </div>
                  <div className={`p-3 rounded-xl text-xs leading-relaxed ${isUser ? 'bg-[var(--cds-interactive-01)]/10 text-[var(--cds-text-01)] rounded-tr-sm' : 'bg-[var(--cds-layer-02)] text-[var(--cds-text-02)] rounded-tl-sm'}`}>
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                    {msg.sqlSnippet && (
                      <div className="mt-2 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-2 rounded-md font-mono text-[10px]">
                        <div className="text-[var(--cds-interactive-01)] font-bold uppercase mb-1 flex items-center gap-1">
                          <Terminal className="w-3 h-3" /> SQL
                        </div>
                        {msg.sqlSnippet}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {isThinking && (
              <div className="flex gap-3 me-auto">
                <div className="w-6 h-6 rounded-full bg-[var(--cds-layer-03)] text-[var(--cds-interactive-01)] flex items-center justify-center shrink-0">
                  <Bot className="w-3 h-3" />
                </div>
                <div className="p-3 bg-[var(--cds-layer-02)] rounded-xl rounded-tl-sm flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--cds-interactive-01)] animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--cds-interactive-01)] animate-bounce delay-150" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--cds-interactive-01)] animate-bounce delay-300" />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input Area */}
          <div className="p-4 bg-[var(--cds-layer-02)] border-t border-[var(--cds-border-subtle)]">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={inputPrompt}
                onChange={e => setInputPrompt(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSendMessage()}
                placeholder={isAr ? 'اسأل الوكيل عن الشاشة الحالية...' : 'Ask agent about the current view...'}
                className="flex-1 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] rounded-lg px-3 py-2 text-xs text-[var(--cds-text-01)] focus:outline-none focus:border-[var(--cds-interactive-01)]"
                id="copilot-drawer-input"
              />
              <VoiceMicButton
                voice={voice}
                isAr={isAr}
                iconOnly
                size="sm"
                id="copilot-drawer-voice-btn"
                className="rounded-lg"
              />
              <button
                onClick={() => handleSendMessage()}
                disabled={!inputPrompt.trim() || isThinking}
                className="w-8 h-8 rounded-lg bg-[var(--cds-interactive-01)] hover:bg-[#0053e6] disabled:opacity-50 text-white flex items-center justify-center transition-colors shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
            
            {/* Context Actions */}
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              <button 
                onClick={() => handleSendMessage(isAr ? 'هل يمكنك اقتراح مخطط بياني بناءً على هذه الشاشة؟' : 'Can you suggest a chart based on this view?')}
                className="text-[10px] whitespace-nowrap px-2 py-1 bg-[var(--cds-layer-03)] hover:bg-[var(--cds-border-subtle)] text-[var(--cds-text-02)] rounded-full transition-colors"
              >
                {isAr ? 'اقتراح مخططات 📊' : 'Suggest charts 📊'}
              </button>
              <button 
                onClick={() => handleSendMessage(isAr ? 'ما هي الأنماط الغريبة في هذه البيانات؟' : 'What anomalies are in this data?')}
                className="text-[10px] whitespace-nowrap px-2 py-1 bg-[var(--cds-layer-03)] hover:bg-[var(--cds-border-subtle)] text-[var(--cds-text-02)] rounded-full transition-colors"
              >
                {isAr ? 'اكتشاف الأنماط 🔍' : 'Find patterns 🔍'}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
