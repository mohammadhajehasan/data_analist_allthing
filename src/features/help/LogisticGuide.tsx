/**
 * دليل استخدام نموذج التصنيف اللوجستي داخل «استوديو النمذجة الإحصائية».
 *
 * لماذا هنا لا في كتالوج الصفحات: الكتالوج يصف صفحة ببطاقة واحدة، وهذا النموذج
 * يمرّ بخطوات (رفع → اختيار هدف ثنائي → ميزات → ضبط تلقائي → قراءة النتائج)،
 * والأرقام أدناه من تشغيل حقيقي على مجموعة مياه شرب (320 صفًا، 8 أعمدة، هدف ثنائي).
 */
import React, { useState } from 'react';
import { ChevronDown, Droplets } from 'lucide-react';

interface Step {
  id: string;
  title: string;
  question: string;
  fields: Array<[string, string]>;
  steps: string[];
  read: string[];
  pitfall: string;
}

const STEPS: Step[] = [
  {
    id: 'data',
    title: '1. حمّل بياناتك',
    question: 'كيف تصل بيانات المياه إلى الاستوديو؟',
    fields: [
      ['رفع ملف', 'CSV أو Excel مباشرة من جهازك؛ أول صف يجب أن يحمل أسماء الأعمدة.'],
      ['عينات سريعة', 'نماذج جاهزة (عقار متعدد، متعدد حدود، خطي) للتجربة قبل بياناتك.'],
      ['عدد العينات الصالحة', 'يظهر أسفل اختيار الهدف: للتصنيف اللوجستي يلزم 30 صفًا صالحًا على الأقل وفئتان.'],
    ],
    steps: [
      'افتح «نمذجة البيانات» ← تبويب «النمذجة الإحصائية والانحدار».',
      'ارفع ملف المياه (CSV/Excel) من بطاقة «مصدر البيانات».',
      'تأكد أن أسماء أعمدة القياسات رقمية (الأس الهيدروجيني، العكارة، المواد الصلبة…) وأن عمود الحكم يحمل قيمتين فقط.',
    ],
    read: [
      '«0 عينة صالحة» تعني أن المتغيرات المختارة نصّية أو أن عمود الهدف غير رقمي — هذا خاص بالانحدار الخطي، أما اللوجستي فيقرأ الهدف الفئوي بعد اختياره.',
    ],
    pitfall:
      'عمود هدف فيه ثلاث قيم (مثل: ممتاز/جيد/سيئ) لا يقبله النموذج؛ اجمع القيم إلى فئتين (صالح/غير صالح) قبل الرفع.',
  },
  {
    id: 'target',
    title: '2. اختر الهدف الثنائي',
    question: 'أي عمود يُتوقَّع، وأين تُقرأ الفئة الموجبة؟',
    fields: [
      ['المتغير التابع (Target Y)', 'العمود الذي تريد التنبؤ به. في مثال المياه: نسبة_الصالحية بقيم «صالح» و«غير صالح».'],
      ['الفئة الموجبة', 'تُعرض أعلى لوحة النتائج. تُختار تلقائيًا: نختار لافتة النفي (غير/لا/not/false…) سالبة، فتبقى الحالة المرغوبة هي الموجبة.'],
      ['القيم الفارغة', 'الصفوف التي بلا قيمة هدف تُستبعد تلقائيًا ويُعلَن عددها.'],
    ],
    steps: [
      'اختر عمود الهدف من قائمة «المتغير التابع».',
      'اقرأ الفئة الموجبة بعد التدريب للتأكد من اتجاه التفسير (صالح وليس غير صالح).',
      'إن كان الهدف 0/1 فالفئة الموجبة هي 1 دائمًا.',
    ],
    read: [
      'كل مقاييس الدقة والاستدعاء والقيمة التنبؤية تُحسب للفئة الموجبة؛ قراءتها على الفئة المعاكسة يقلب التفسير.',
    ],
    pitfall: 'قراءة Recall على «غير صالح» بدل «صالح» يجعلك تظن النموذج يخطئ أكثر مما يخطئ.',
  },
  {
    id: 'features',
    title: '3. اختر الميزات',
    question: 'ما الذي يدخل النموذج كمتنبئات؟',
    fields: [
      ['المتغيرات المستقلة (X)', 'أعمدة القياس. في مثال المياه استخدمنا الثمانية الرقمية: الأس الهيدروجيني، الصلابة، المواد الصلبة، الكلورامينات، الكبريتات، الموصلية، الكربون العضوي، العكارة.'],
      ['ترميز تلقائي', 'الأعمدة النصية تُرمَّز One-Hot مع استبعاد المستوى الأكثر شيوعًا، والأرقام تُطبَّع z-score، والناقص يُعوَّض بالوسيط.'],
      ['ترك الهدف خارجًا', 'يُستبعد عمود الهدف من الميزات تلقائيًا ولو حددته بالخطأ.'],
    ],
    steps: [
      'حدد أعمدة القياس (Ctrl/Shift للتحديد المتعدد).',
      'أبقِ عمود الحكم (الهدف) خارج الميزات.',
      'تجنّب الأعمدة التي ليست متاحة لحظة التنبؤ (مثل أي عمود يُكتب بعد صدور النتيجة) حتى لا يصبح النموذج متسرّبًا.',
    ],
    read: [
      'عدد الميزات بعد الترميز يظهر في النتائج (8 ميزات = 8 أعمدة رقمية في مثال المياه).',
    ],
    pitfall: 'إدخال عمود مُشتق من الهدف (تشخيص، تصنيف، ملاحظة) يعطي دقة 100% على الورق وصفر قيمة عند التنبؤ.',
  },
  {
    id: 'config',
    title: '4. الضبط التلقائي والتقسيم',
    question: 'ما الذي يضبطه النظام بدلًا منك؟',
    fields: [
      ['اختيار λ والموازنة تلقائيًا', 'بحث شبكي على تنظيم L2 (من 0.0001 إلى 10) مع/بدون موازنة فئات عبر تحقق تبادلي طبقي (5 طيّات)؛ معيار الاختيار أقل Log-Loss.'],
      ['التنظيم λ يدويًا', 'يُفعّل عند إلغاء التلقائي، ويُستخدم إن فشل التحقق التبادلي (آنذاك يكمل التدريب ويشرح التحذير السبب).'],
      ['عتبة تلقائية (أفضل F1)', 'تُختار من 99 عتبة 0.01–0.99؛ ألغِها لتحديد عتبة ثابتة تناسب تكلفة الخطأ عندك.'],
      ['تقسيم طبقي للتدريب/الاختبار', 'يقسم الصفوف مع الحفاظ على نسبة الفئات، افتراضيًا 70/30 وقابل للتغيير 50–90.'],
    ],
    steps: [
      'اترك «اختيار λ والموازنة تلقائيًا» مفعّلًا في أول تشغيل.',
      'شغّل «تقسيم طبقي» إن كانت لديك صفوف كافية لقياس أداء غير متحيّز.',
      'إن كان الخطأ الثاني (تأكيد حالة سيئة) أغلى من الأول، ألغِ العتبة التلقائية وارفعها.',
    ],
    read: [
      'في مثال المياه اختار البحث λ=0.1 دون موازنة، والعتبة 0.49 على 5 طيّات (Log-Loss تحققي 0.2818 وAUC 0.960).',
    ],
    pitfall: 'قياس الدقة على نفس صفوف التدريب فقط يعطي صورة متفائلة؛ استخدم التقسيم وشاهد عمود «الاختبار».',
  },
  {
    id: 'results',
    title: '5. اقرأ النتائج',
    question: 'كيف أعرف أن النموذج جيد، وأي متغير يؤثر؟',
    fields: [
      ['مصفوفة الالتباس', 'TP/FP/TN/FN على العتبة المختارة؛ في مثالنا على الاختبار: 30 صحيح، 1 إنذار خاطئ، 32 سالب صحيح، 1 فائت.'],
      ['الدقة والاستدعاء وF1', 'الدقة على الاختبار 96.9%، الاستدعاء 96.8%، F1 0.968، وAUC 0.997.'],
      ['نسب الأرجحية', 'e^المعامل: كم تتغيّر أرجحية «صالح» لكل انحراف معياري في المتغير. في المياه: الأس الهيدروجيني 21.3، الكلورامينات 4.4، الكربون العضوي 0.13، العكارة 0.17.'],
      ['منحنى ROC والتحذيرات', 'منحنى ROC بجانب AUC، وتحذيرات تلقائية (فئة نادرة، فصل تام، عدم تقارب، قيم معوَّضة).'],
      ['التوقع المستقبلي', 'تجميع الصفوف في فترات (بعمود وقت إن وُجد) لمتوسط الاحتمال مقابل المعدل المرصود.'],
    ],
    steps: [
      'ابدأ من AUC وLog-Loss للحكم على جودة الترتيب، ثم من الاستدعاء للفئة الموجبة.',
      'افتح «نسب الأرجحية» لمعرفة المتغيرات التي تحرّك النتيجة فعليًا.',
      'اقرأ التحذيرات؛ وجود تحذير لا يعني فشلًا بل قيدًا على التفسير.',
      'غيّر العتبة وراقب أثرها على مصفوفة الالتباس قبل الاعتماد.',
    ],
    read: [
      'AUC قريب من 0.5 = النموذج لا يفرّق؛ AUC ≥ 0.9 مع استدعاء مرتفع = تصنيف عملي.',
      'نسبة أرجحية أكبر من 1 ترفع أرجحية «صالح»، وأقل من 1 تخفضها، و1 تعني لا أثر.',
    ],
    pitfall: 'الحكم بالدقة وحدها مع فئة نادرة: نموذج يقول «الكل غير صالح» يبدو دقيقًا 95% بلا فائدة.',
  },
];

const FIXES: Array<[string, string]> = [
  ['فشل الضبط التلقائي', 'إذا تعذّر التحقق التبادلي (فئة نادرة جدًا أو طيّة بفئة واحدة) يكمل التدريب بالتنظيم اليدوي ويظهر سبب التعطيل كتحذير بدل أن يتوقف النموذج.'],
  ['اتجاه الفئة الموجبة', 'تُعامل لافتات النفي (غير/لا/not/false) كفئة سالبة، فيبقى «صالح» هو الموجب حتى لو سبق أبجديًا.'],
  ['أخطاء صامتة', 'أي استثناء أثناء التدريب يظهر كرسالة عربية واضحة في النتائج وسجل التشغيل بدل زر لا يستجيب.'],
  ['شريط «حساب النموذج النشط»', 'يعرض الآن أسماء الميزات الفعلية، ولا يعلن نجاحًا قبل ظهور النتيجة.'],
];

export const LogisticGuide: React.FC<{ ar: boolean }> = ({ ar }) => {
  const [openId, setOpenId] = useState<string | null>('data');

  return (
    <section className="rounded-xl border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-01)] p-5">
      <div className="flex items-start gap-3">
        <span className="rounded-lg bg-sky-500/10 p-2 text-sky-600">
          <Droplets size={18} />
        </span>
        <div>
          <h2 className="text-sm font-bold text-[var(--cds-text-01)]">
            {ar ? 'دليل نموذج التصنيف اللوجستي — خطوة بخطوة على بيانات المياه' : 'Logistic classification guide — step by step on water data'}
          </h2>
          <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-[var(--cds-text-02)]">
            {ar
              ? 'شرح كامل لنموذج «التصنيف اللوجستي (Logistic Regression)» داخل استوديو النمذجة الإحصائية: من رفع ملف المياه إلى قراءة نسب الأرجحية. الأرقام أدناه من تشغيل حقيقي على 320 صفًا (154 صالح / 166 غير صالح) بثمانية قياسات، بتقسيم 80/20 وضبط تلقائي.'
              : 'A complete walkthrough of Logistic Regression in the statistical modeling studio: from uploading the water file to reading odds ratios. The numbers come from a real run on 320 rows (154 potable / 166 not) with eight measurements, an 80/20 split and automatic tuning.'}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-mono">
            {[
              { ar: '320 صفًا', en: '320 rows' },
              { ar: '8 ميزات', en: '8 features' },
              { ar: 'AUC 0.997 (اختبار)', en: 'AUC 0.997 (test)' },
              { ar: 'دقة 96.9%', en: '96.9% accuracy' },
              { ar: 'λ=0.1 · عتبة 0.49', en: 'λ=0.1 · threshold 0.49' },
            ].map((chip) => (
              <span key={chip.en} className="rounded-md border border-[var(--cds-border-subtle)] bg-[var(--cds-layer-02)] px-2 py-0.5 text-[var(--cds-text-02)]">
                {ar ? chip.ar : chip.en}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        {STEPS.map((step) => {
          const open = openId === step.id;
          return (
            <article key={step.id} className="rounded-lg border border-[var(--cds-border-subtle)]">
              <button
                type="button"
                onClick={() => setOpenId(open ? null : step.id)}
                aria-expanded={open}
                className="flex w-full items-center justify-between gap-3 p-3 text-start"
              >
                <span className="text-xs font-bold text-[var(--cds-text-01)]">{step.title}</span>
                <ChevronDown size={14} className={`text-[var(--cds-text-03)] transition ${open ? 'rotate-180' : ''}`} />
              </button>
              {open && (
                <div className="space-y-2.5 border-t border-[var(--cds-border-subtle)] p-3 text-[11px]">
                  <p className="font-bold text-[var(--cds-text-02)]">{step.question}</p>
                  <dl className="space-y-1.5">
                    {step.fields.map(([name, detail]) => (
                      <div key={name} className="rounded-md bg-[var(--cds-layer-02)] p-2">
                        <dt className="font-bold text-[var(--cds-text-01)]">{name}</dt>
                        <dd className="mt-0.5 leading-relaxed text-[var(--cds-text-02)]">{detail}</dd>
                      </div>
                    ))}
                  </dl>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--cds-text-03)]">{ar ? 'الخطوات' : 'Steps'}</p>
                    <ol className="mt-1 space-y-1 text-[var(--cds-text-02)]">
                      {step.steps.map((line, index) => (
                        <li key={line} className="flex gap-2">
                          <span className="font-mono text-[10px] text-[var(--cds-interactive-01)]">{index + 1}.</span>
                          <span className="leading-relaxed">{line}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--cds-text-03)]">{ar ? 'كيف تقرأها' : 'How to read it'}</p>
                    <ul className="mt-1 space-y-1 text-[var(--cds-text-02)]">
                      {step.read.map((line) => (
                        <li key={line} className="flex gap-2">
                          <span className="text-[var(--cds-interactive-01)]">•</span>
                          <span className="leading-relaxed">{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <p className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 leading-relaxed text-[var(--cds-text-02)]">
                    <b>{ar ? 'خطأ شائع: ' : 'Common pitfall: '}</b>
                    {step.pitfall}
                  </p>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <div className="mt-4 rounded-lg border border-[var(--cds-border-subtle)] p-3">
        <p className="text-xs font-bold text-[var(--cds-text-01)]">{ar ? 'ما أُصلح في هذا الإصدار' : 'Fixed in this release'}</p>
        <ul className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
          {FIXES.map(([title, detail]) => (
            <li key={title} className="rounded-md bg-[var(--cds-layer-02)] p-2">
              <p className="text-[11px] font-bold text-[var(--cds-text-01)]">{title}</p>
              <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--cds-text-02)]">{detail}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
};

export default LogisticGuide;
