// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useSpeechToText, UseSpeechToTextResult, SpeechErrorCode } from '../useSpeechToText';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * اختبارات سلوك الإدخال الصوتي حول الإذن:
 * الهدف الأهم — حالة "prompt" يجب أن تُشغّل التعرّف *متزامناً* داخل النقر،
 * لأن انتظار فحص الإذن يُنهي تفعيل المستخدم فلا تظهر نافذة الإذن إطلاقاً.
 */

class FakeRecognition {
  static instances: FakeRecognition[] = [];

  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;

  onstart: (() => void) | null = null;
  onresult: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onend: (() => void) | null = null;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start() {
    this.startCalls += 1;
    this.onstart?.();
  }

  stop() {
    this.stopCalls += 1;
    this.onend?.();
  }

  abort() {
    this.abortCalls += 1;
  }

  /** نتيجة نهائية كما يرسلها المتصفح. */
  emitFinal(text: string) {
    this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: text, confidence: 0.9 }, isFinal: true, length: 1 }] });
  }

  /** نتيجة مؤقتة أثناء التحدث. */
  emitInterim(text: string) {
    this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: text, confidence: 0.5 }, isFinal: false, length: 1 }] });
  }

  fail(error: string) {
    this.onerror?.({ error });
  }

  finish() {
    this.onend?.();
  }
}

type HarnessProps = {
  onChange: (text: string) => void;
  onError?: (code: SpeechErrorCode) => void;
  api: { current: UseSpeechToTextResult | null };
};

const Harness: React.FC<HarnessProps> = ({ onChange, onError, api }) => {
  api.current = useSpeechToText({ lang: 'ar-SA', onChange, onError });
  return null;
};

describe('useSpeechToText — إذن الميكروفون وسلوك التعرّف', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let api: { current: UseSpeechToTextResult | null };
  let permissionState: PermissionState | 'reject';
  let onChange: ReturnType<typeof vi.fn>;
  let onError: ReturnType<typeof vi.fn>;

  const mountAndFlush = async () => {
    // ترك وعد فحص الإذن يُحل قبل التفاعل
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          onChange: onChange as unknown as (text: string) => void,
          onError: onError as unknown as (code: SpeechErrorCode) => void,
          api,
        })
      );
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  };

  beforeEach(() => {
    FakeRecognition.instances = [];
    permissionState = 'prompt';
    onChange = vi.fn();
    onError = vi.fn();
    api = { current: null };

    (window as any).SpeechRecognition = FakeRecognition;
    (window as any).webkitSpeechRecognition = FakeRecognition;

    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: vi.fn(() =>
          permissionState === 'reject'
            ? Promise.reject(new TypeError('microphone not supported'))
            : Promise.resolve({ state: permissionState, onchange: null })
        ),
      },
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete (window as any).SpeechRecognition;
    delete (window as any).webkitSpeechRecognition;
  });

  it('يبدأ التعرّف فوراً (متزامناً) عندما تكون حالة الإذن prompt', async () => {
    await mountAndFlush();

    // لا انتظار داخل النقر: التشغيل يحدث في نفس التزامن
    act(() => {
      api.current!.toggle('اكتب لي');
    });

    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.instances[0].startCalls).toBe(1);
    expect(onError).not.toHaveBeenCalled();
    expect(api.current!.listening).toBe(true);
  });

  it('لا يُشغّل التعرّف عند رفض الإذن مسبقاً ويُبلّغ بالسبب', async () => {
    permissionState = 'denied';
    await mountAndFlush();

    act(() => {
      api.current!.toggle('سؤال');
    });

    expect(FakeRecognition.instances).toHaveLength(0);
    expect(onError).toHaveBeenCalledWith('denied');
  });

  it('يسمح بالمحاولة مجدداً بعد أن يغيّر المستخدم الإذن من إعدادات المتصفح', async () => {
    permissionState = 'denied';
    await mountAndFlush();

    act(() => {
      api.current!.toggle('سؤال');
    });
    expect(onError).toHaveBeenCalledWith('denied');
    expect(FakeRecognition.instances).toHaveLength(0);

    // المستخدم سمح بالإذن من إعدادات المتصفح: المحاولة التالية تحدّث الحالة المخزّنة
    permissionState = 'granted';
    act(() => {
      api.current!.toggle('سؤال');
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    // والمحاولة التي تليها تبدأ التعرّف فعلاً بدل الحجب
    act(() => {
      api.current!.toggle('سؤال');
    });
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.instances[0].startCalls).toBe(1);
  });

  it('يبدأ التعرّف عندما يفشل فحص الإذن (متصفح لا يدعم الاستعلام)', async () => {
    permissionState = 'reject';
    await mountAndFlush();

    act(() => {
      api.current!.toggle('سؤال');
    });

    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.instances[0].startCalls).toBe(1);
  });

  it('يبني النص فوق المكتوب ويعرض المؤقت ثم يُسقطه عند الإيقاف', async () => {
    await mountAndFlush();
    act(() => {
      api.current!.toggle('احسب الإيرادات');
    });
    const recognition = FakeRecognition.instances[0];

    act(() => recognition.emitFinal('لكل تصنيف'));
    expect(onChange).toHaveBeenLastCalledWith('احسب الإيرادات لكل تصنيف');

    act(() => recognition.emitInterim('مرتبة'));
    expect(onChange).toHaveBeenLastCalledWith('احسب الإيرادات لكل تصنيف مرتبة');
    expect(api.current!.interim).toBe('مرتبة');

    act(() => api.current!.toggle());
    expect(recognition.stopCalls).toBe(1);
    expect(api.current!.listening).toBe(false);
    // المؤقت غير المثبّت يُسقط، والمثبّت يبقى في الحقل
    expect(onChange).toHaveBeenLastCalledWith('احسب الإيرادات لكل تصنيف');
  });

  it('يحوّل خطأ المتصفح not-allowed إلى رفض إذن مفهوم', async () => {
    await mountAndFlush();
    act(() => {
      api.current!.toggle('سؤال');
    });
    const recognition = FakeRecognition.instances[0];

    act(() => recognition.fail('not-allowed'));

    expect(onError).toHaveBeenCalledWith('denied');
    expect(api.current!.listening).toBe(false);
  });

  it('يحوّل استثناء NotAllowedError عند التشغيل إلى رفض إذن', async () => {
    FakeRecognition.prototype.start = function start() {
      throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    };
    await mountAndFlush();

    act(() => {
      api.current!.toggle('سؤال');
    });

    expect(onError).toHaveBeenCalledWith('denied');
    expect(api.current!.listening).toBe(false);
  });
});
