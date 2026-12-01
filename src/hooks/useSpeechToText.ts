import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * الإدخال الصوتي (Speech-to-Text)
 * ================================
 * خطّاف يعتمد على Web Speech API المدمجة في المتصفح (Chrome / Edge / Safari)
 * لتحويل الكلام إلى نص في حقول الأسئلة التحليلية، دون أي خدمة خارجية أو مفتاح API:
 * الصوت يُعالج بواسطة المتصفح نفسه.
 *
 * - يبني النص تراكمياً فوق ما كتبه المستخدم قبل بدء الاستماع (لا يمسحه).
 * - يعرض النص المؤقت (interim) أثناء التحدث ثم يثبّته عند اكتمال الجملة.
 * - يعيد رموز أخطاء مفهومة (الإذن، عدم وجود ميكروفون، انقطاع الشبكة) للواجهة.
 */

interface SpeechAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechAlternativeLike;
}

interface SpeechResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechResultLike;
}

interface SpeechResultEventLike {
  readonly resultIndex: number;
  readonly results: SpeechResultListLike;
}

interface SpeechErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export type SpeechErrorCode =
  | 'unsupported'
  | 'denied'
  | 'no-mic'
  | 'no-speech'
  | 'network'
  | 'unknown';

/** مُنشئ SpeechRecognition إن كان المتصفح يدعمه (بما فيه البادئة webkit). */
export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition || scope.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

/** دمج الأجزاء مع تنظيف المسافات الزائدة والحفاظ على ترتيب الجملة. */
export function composeSpeechText(base: string, finalText: string, interimText: string): string {
  return [base, finalText, interimText]
    .map(part => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ');
}

function mapSpeechError(code: string): SpeechErrorCode {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'denied';
    case 'audio-capture':
      return 'no-mic';
    case 'no-speech':
      return 'no-speech';
    case 'network':
      return 'network';
    default:
      return 'unknown';
  }
}

export interface UseSpeechToTextOptions {
  /** لغة التعرّف على الكلام، مثل ar-SA أو en-US. */
  lang: string;
  /** يُستدعى بالنص الكامل (المكتوب + المنطوق) عند كل تحديث. */
  onChange: (fullText: string) => void;
  /** يُستدعى عند فشل التعرّف مع رمز خطأ قابل للعرض. */
  onError?: (code: SpeechErrorCode) => void;
}

export interface UseSpeechToTextResult {
  supported: boolean;
  listening: boolean;
  interim: string;
  start: (baseText?: string) => void;
  stop: () => void;
  toggle: (baseText?: string) => void;
}

export function useSpeechToText({ lang, onChange, onError }: UseSpeechToTextOptions): UseSpeechToTextResult {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const supported = isSpeechRecognitionSupported();

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseRef = useRef('');
  const finalRef = useRef('');
  /**
   * حالة إذن الميكروفون مخزّنة مسبقاً (وتُحدَّث عبر onchange).
   * السبب: فحص الإذن لا يجوز أن يُنتظر داخل معالج النقر — انتظار الوعد يُنهي
   * "تفعيل المستخدم" (transient activation) الذي يطلبه Chrome لإظهار نافذة
   * إذن الميكروفون، فيفشل التشغيل على الحالة "prompt" دون ظهور أي نافذة.
   * لذا: نبدأ التعرّف متزامناً، ونستخدم الفحص المخزّن للرفض المؤكد فقط.
   */
  const permissionRef = useRef<PermissionState | null>(null);

  // تتبّع حالة إذن الميكروفون مرة واحدة (وتحديثها عند تغيّرها من إعدادات المتصفح)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let cancelled = false;
    let status: PermissionStatus | null = null;
    const sync = () => {
      if (!cancelled) permissionRef.current = status ? status.state : null;
    };
    try {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then(result => {
          if (cancelled) return;
          status = result;
          sync();
          status.onchange = sync;
        })
        .catch(() => {
          if (!cancelled) permissionRef.current = null;
        });
    } catch {
      permissionRef.current = null;
    }
    return () => {
      cancelled = true;
      if (status) status.onchange = null;
    };
  }, []);

  // مراجع ثابتة للدوال حتى لا يُعاد إنشاء التعرّف عند كل تصيير
  const onChangeRef = useRef(onChange);
  const onErrorRef = useRef(onError);
  const langRef = useRef(lang);
  useEffect(() => {
    onChangeRef.current = onChange;
    onErrorRef.current = onError;
    langRef.current = lang;
  }, [onChange, onError, lang]);

  const stop = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      setListening(false);
      return;
    }
    try {
      recognition.stop();
    } catch {
      /* متوقف بالفعل */
    }
  }, []);

  const start = useCallback((baseText = '') => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      onErrorRef.current?.('unsupported');
      return;
    }

    // رفض مؤكد مسبقاً: يعيد المتصفح في هذه الحالة خطأ "network" مضللاً،
    // فنُظهر رسالة الإذن الصحيحة. الحالات prompt/granted/غير المعروفة تبدأ مباشرة
    // حتى لا نُفقد تفعيل النقر وتظهر نافذة الإذن طبيعياً.
    if (permissionRef.current === 'denied') {
      onErrorRef.current?.('denied');
      // إعادة تحقّق في الخلفية: قد يغيّر المستخدم الإذن من إعدادات المتصفح
      // دون أن يصل حدث onchange (بعض المتصفحات لا تدعمه).
      const pending = navigator.permissions?.query?.({ name: 'microphone' as PermissionName });
      pending
        ?.then(status => { permissionRef.current = status.state; })
        .catch(() => { permissionRef.current = null; });
      return;
    }

    // لا نبدأ جلستين معاً: أوقف الجلسة الجارية وأفرغ مرجعها
    const previous = recognitionRef.current;
    if (previous) {
      try {
        previous.abort();
      } catch {
        /* تجاهل */
      }
      recognitionRef.current = null;
    }

    baseRef.current = baseText.replace(/\s+/g, ' ').trim();
    finalRef.current = '';
    setInterim('');

    const recognition = new Ctor();
    recognition.lang = langRef.current;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => setListening(true);

    recognition.onresult = event => {
      let interimChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? '';
        if (result.isFinal) {
          const clean = transcript.trim();
          if (clean) {
            finalRef.current = [finalRef.current, clean].filter(Boolean).join(' ');
          }
        } else {
          interimChunk += transcript;
        }
      }
      const cleanInterim = interimChunk.replace(/\s+/g, ' ').trim();
      setInterim(cleanInterim);
      onChangeRef.current(composeSpeechText(baseRef.current, finalRef.current, cleanInterim));
    };

    recognition.onerror = event => {
    // إيقاف المستخدم اليدوي ليس خطأً
    if (event.error === 'aborted') return;
    setListening(false);
    onErrorRef.current?.(mapSpeechError(event.error));
    };

    recognition.onend = () => {
    // النص المؤقت غير المثبّت يُسقط، والمثبّت يبقى في الحقل
    setListening(false);
    setInterim('');
    onChangeRef.current(composeSpeechText(baseRef.current, finalRef.current, ''));
    if (recognitionRef.current === recognition) {
      recognitionRef.current = null;
    }
    };

        recognitionRef.current = recognition;
    try {
      // متزامن داخل نقرة المستخدم — ضروري لإظهار نافذة إذن الميكروفون
      recognition.start();
    } catch (err: any) {
      recognitionRef.current = null;
      setListening(false);
      const name = String(err?.name || '');
      onErrorRef.current?.(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unknown');
    }
  }, []);

  const toggle = useCallback((baseText = '') => {
    if (recognitionRef.current || listening) {
      stop();
    } else {
      start(baseText);
    }
  }, [listening, start, stop]);

  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        try {
          recognition.abort();
        } catch {
          /* تجاهل */
        }
      }
    };
  }, []);

  return { supported, listening, interim, start, stop, toggle };
}
