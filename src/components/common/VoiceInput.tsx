import React from 'react';
import { Mic, Square } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useSpeechToText, SpeechErrorCode } from '../../hooks/useSpeechToText';

/**
 * الإدخال الصوتي الموحّد
 * ======================
 * مصدر واحد لسلوك الميكروفون ورسائله في كل حقول الأسئلة التحليلية:
 * مختبر NL2SQL، حلبة مقارنة النماذج، المساعد الذكي (الصفحة والدرج)،
 * استوديو التوليد الذكي، ومختبر الذكاء التحليلي.
 *
 * الصوت يُحوَّل إلى نص بواسطة المتصفح نفسه (Web Speech API) دون خدمة خارجية،
 * ويُضاف النص فوق ما كتبه المستخدم كما هو الحال في المختبر.
 */

/** رسائل الأخطاء العربية/الإنجليزية المشتركة لكل الحقول. */
export function voiceErrorMessages(code: SpeechErrorCode, isAr: boolean): { title: string; description: string } {
  switch (code) {
    case 'unsupported':
      return {
        title: isAr ? 'الإدخال الصوتي غير مدعوم' : 'Voice input unsupported',
        description: isAr
          ? 'متصفحك لا يوفر التعرّف على الكلام. استخدم Chrome أو Edge أو Safari، أو اكتب سؤالك يدوياً.'
          : 'This browser has no speech recognition. Use Chrome, Edge or Safari, or type your question.',
      };
    case 'denied':
      return {
        title: isAr ? 'تم رفض إذن الميكروفون' : 'Microphone permission denied',
        description: isAr
          ? 'اسمح باستخدام الميكروفون من أيقونة القفل في شريط العنوان ثم أعد المحاولة.'
          : 'Allow microphone access from the address-bar lock icon, then try again.',
      };
    case 'no-mic':
      return {
        title: isAr ? 'لم يُعثر على ميكروفون' : 'No microphone found',
        description: isAr
          ? 'وصّل ميكروفوناً أو تحقق من إعداده في النظام ثم أعد المحاولة.'
          : 'Connect a microphone or check the system input device.',
      };
    case 'no-speech':
      return {
        title: isAr ? 'لم يُسمع أي كلام' : 'No speech detected',
        description: isAr
          ? 'اضغط الميكروفون مرة أخرى واقترب من الجهاز وتحدّث بوضوح.'
          : 'Press the microphone again and speak clearly near the device.',
      };
    case 'network':
      return {
        title: isAr ? 'انقطع اتصال التعرّف على الكلام' : 'Speech recognition connection lost',
        description: isAr
          ? 'خدمة التعرّف على الكلام تحتاج اتصالاً بالإنترنت. تحقق من الشبكة وأعد المحاولة.'
          : 'Speech recognition needs an internet connection. Check the network and retry.',
      };
    default:
      return {
        title: isAr ? 'تعذر الإدخال الصوتي' : 'Voice input failed',
        description: isAr
          ? 'حدث خطأ غير متوقع أثناء الاستماع. أعد المحاولة أو اكتب السؤال يدوياً.'
          : 'Unexpected error while listening. Retry or type the question.',
      };
  }
}

export interface VoiceInputState {
  supported: boolean;
  listening: boolean;
  interim: string;
  /** يبدأ الاستماع فوق النص الحالي أو يوقفه. */
  toggle: (baseText?: string) => void;
}

/**
 * خطّاف موحّد: يربط حقل السؤال بمحرّك التعرّف ويُظهر رسائل الأخطاء بالعربية.
 * onChange يستقبل النص الكامل (المكتوب + المنطوق).
 */
export function useVoiceInput(value: string, onChange: (text: string) => void): VoiceInputState {
  const { language, toast } = useApp();
  const isAr = language === 'ar';

  const voice = useSpeechToText({
    lang: isAr ? 'ar-SA' : 'en-US',
    onChange,
    onError: code => {
      const { title, description } = voiceErrorMessages(code, isAr);
      if (code === 'unsupported' || code === 'no-speech') toast.warning(title, description);
      else toast.error(title, description);
    },
  });

  return {
    supported: voice.supported,
    listening: voice.listening,
    interim: voice.interim,
    toggle: () => voice.toggle(value),
  };
}

interface VoiceMicButtonProps {
  voice: VoiceInputState;
  isAr: boolean;
  /** نص بديل عند تعذّر الدعم. */
  unsupportedHint?: string;
  /** إظهار كلمة «صوت/إيقاف» بجانب الأيقونة على الشاشات المتوسطة. */
  showLabel?: boolean;
  /** زر أيقونة فقط (داخل حقول المحادثة). */
  iconOnly?: boolean;
  /** حجم زر الأيقونة: sm = 32px لمطابقة أزرار الحقول المدمجة، md = 36px. */
  size?: 'sm' | 'md';
  /** مظهر الزر: قوالب Carbon الفاتحة أو مساحة داكنة مثل نمط الزن. */
  theme?: 'carbon' | 'dark';
  className?: string;
  id?: string;
}

export const VoiceMicButton: React.FC<VoiceMicButtonProps> = ({
  voice,
  isAr,
  unsupportedHint,
  showLabel = true,
  iconOnly = false,
  size = 'md',
  theme = 'carbon',
  className = '',
  id,
}) => {
  const title = !voice.supported
    ? unsupportedHint || (isAr
        ? 'متصفحك لا يدعم الإدخال الصوتي — استخدم Chrome أو Edge أو Safari'
        : 'This browser does not support voice input — use Chrome, Edge or Safari')
    : voice.listening
      ? isAr ? 'إيقاف الاستماع' : 'Stop listening'
      : isAr ? 'تحدّث بسؤالك التحليلي بدل كتابته' : 'Speak your analytical question instead of typing';

  const iconSizeClass = iconOnly && size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5';

  return (
    <button
      type="button"
      onClick={() => voice.toggle()}
      disabled={!voice.supported}
      aria-pressed={voice.listening}
      aria-label={
        voice.listening
          ? isAr ? 'إيقاف الإدخال الصوتي' : 'Stop voice input'
          : isAr ? 'إدخال صوتي للسؤال التحليلي' : 'Voice input for the analytical question'
      }
      title={title}
      id={id}
      className={
        (iconOnly
          ? `shrink-0 flex items-center justify-center ${size === 'sm' ? 'w-8 h-8' : 'w-9 h-9'} border transition-colors disabled:opacity-40 disabled:cursor-not-allowed `
          : 'shrink-0 flex items-center justify-center gap-2 px-3 py-2 text-xs font-mono font-bold uppercase border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ') +
        (voice.listening
          ? 'bg-[#da1e28]/15 border-[#da1e28] text-[#ff8389] animate-pulse '
          : theme === 'dark'
            ? 'bg-white/10 border-white/35 text-white/70 hover:text-white hover:border-white/70 hover:bg-white/15 '
            : 'bg-[var(--cds-layer-01)] border-[var(--cds-border-subtle)] text-[var(--cds-text-02)] hover:text-[var(--cds-text-01)] hover:border-[var(--cds-interactive-01)] ') +
        className
      }
    >
      {voice.listening ? (
        <Square className={iconSizeClass} fill="currentColor" />
      ) : (
        <Mic className={iconSizeClass} />
      )}
      {!iconOnly && showLabel && (
        <span className="hidden md:inline">
          {voice.listening ? (isAr ? 'إيقاف' : 'Stop') : (isAr ? 'صوت' : 'Voice')}
        </span>
      )}
    </button>
  );
};

/** سطر حالة الاستماع الموحّد (يظهر فقط أثناء الاستماع). */
export const VoiceListeningHint: React.FC<{ voice: VoiceInputState; isAr: boolean; className?: string }> = ({
  voice,
  isAr,
  className = '',
}) => {
  if (!voice.listening) return null;
  return (
    <div className={`flex items-center gap-2 text-[11px] font-mono text-[#ff8389] animate-fade-in ${className}`}>
      <span className="w-1.5 h-1.5 rounded-full bg-[#da1e28] animate-ping shrink-0" />
      <span className="shrink-0">
        {isAr ? 'جاري الاستماع… تحدّث بسؤالك التحليلي' : 'Listening… speak your analytical question'}
      </span>
      {voice.interim && (
        <span className="text-[var(--cds-text-02)] truncate" dir="auto">
          «{voice.interim}»
        </span>
      )}
    </div>
  );
};
