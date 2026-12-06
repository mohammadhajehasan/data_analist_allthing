const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CAPTURES_DIR = path.join(__dirname, 'video-captures');
const FRAMES_DIR = path.join(__dirname, 'video-frames');
const OUTPUT_VIDEO = path.join(__dirname, 'platform_walkthrough.mp4');

if (!fs.existsSync(FRAMES_DIR)) {
  fs.mkdirSync(FRAMES_DIR, { recursive: true });
}

// 19 steps definition
const steps = [
  {
    file: '01-landing-login.png',
    step: '01 / 23',
    titleAr: 'تسجيل الدخول والأمان',
    titleEn: 'Authentication & Access Control',
    descAr: 'بوابة تسجيل دخول آمنة مع دعم المصادقة المؤسسية وإدارة الجلسات وصلاحيات الوصول متعددة المستويات.',
    descEn: 'Secure enterprise authentication with multi-level role-based access control and session encryption.'
  },
  {
    file: '02-register-form.png',
    step: '02 / 23',
    titleAr: 'إنشاء حساب جديد والتهيئة',
    titleEn: 'User Registration & Onboarding',
    descAr: 'إعداد حساب جديد في ثوانٍ مع اختيار الصلاحيات وتخصيص مساحة العمل التحليلية.',
    descEn: 'Fast self-service onboarding with role allocation and custom workspace initialization.'
  },
  {
    file: '03-dashboard-home.png',
    step: '03 / 23',
    titleAr: 'لوحة التحكم الرئيسية ومساحة العمل',
    titleEn: 'Workspace Overview & Hub',
    descAr: 'واجهة مركزية موحدة تعرض المخططات، المهام، المستودعات، وتنبيهات النظام في شاشة تفاعلية واحدة.',
    descEn: 'Unified analytics command center showing key metrics, active repositories, and real-time alerts.'
  },
  {
    file: '04-datasets-empty.png',
    step: '04 / 23',
    titleAr: 'مستودع مجموعات البيانات',
    titleEn: 'Dataset Repository & Management',
    descAr: 'إدارة مركزية للملفات ومصادر البيانات مع دعم الاستيراد بصيغ متعددة وتتبع الإصدارات.',
    descEn: 'Central repository for structured files and data sources supporting multi-format ingestion.'
  },
  {
    file: '05-upload-in-progress.png',
    step: '05 / 23',
    titleAr: 'رفع ومعالجة 60,000 سطر بيانات',
    titleEn: 'Data Ingestion — 60,000 Rows CSV',
    descAr: 'استيعاب فوري لملف تجريبي ضخم (60 ألف سجل)، مع استنتاج تلقائي للمخطط والأنماط في ثوانٍ.',
    descEn: 'Instant ingestion of 60,000 records with automatic schema inference and type detection.'
  },
  {
    file: '06-upload-complete.png',
    step: '06 / 23',
    titleAr: 'اكتمال الاستيراد ومؤشر الجودة',
    titleEn: 'Ingestion Verified — 96.7% Health',
    descAr: 'فحص فوري لجودة البيانات مع كشف التناسق، القيم المفقودة، وسجل تدقيق الجودة بنسبة 96.7%.',
    descEn: 'Automated data health audit scoring 96.7% with comprehensive missing value and integrity checks.'
  },
  {
    file: '07-explorer-filter.png',
    step: '07 / 23',
    titleAr: 'مستكشف OLAP السريع في الذاكرة',
    titleEn: 'In-Memory OLAP Data Explorer',
    descAr: 'تصفية وفرز 60,000 سجل بلحظات (<10ms) دون إجهاد قواعد البيانات التقليدية.',
    descEn: 'Sub-10ms in-memory query execution across 60k rows with dynamic multi-column filtering.'
  },
  {
    file: '08-nl2sql-question.png',
    step: '08 / 23',
    titleAr: 'الاستعلام باللغة الطبيعية (NL2SQL)',
    titleEn: 'Natural Language to SQL Query Lab',
    descAr: 'اكتب سؤالك بالعربية أو الإنجليزية، والذكاء الاصطناعي يحوله فوراً إلى استعلام SQL احترافي.',
    descEn: 'Ask questions in plain Arabic or English; AI automatically generates precise analytical SQL queries.'
  },
  {
    file: '09-nl2sql-ai-model-config.png',
    step: '09 / 23',
    titleAr: 'تكوين مزودات الذكاء الاصطناعي',
    titleEn: 'AI Provider & Engine Configuration',
    descAr: 'إمكانية ربط أي مزود ذكاء اصطناعي (OpenAI, Anthropic, DeepSeek, Local LLM) بمرونة وأمان كامل.',
    descEn: 'Flexible connectivity to leading AI providers (OpenAI, Anthropic, DeepSeek, Local LLMs) with full privacy.'
  },
  {
    file: '10-nl2sql-sandbox-result.png',
    step: '10 / 23',
    titleAr: 'صندوق أمان الاستعلام (9-Layer Sandbox)',
    titleEn: '9-Layer Sandbox Execution & Results',
    descAr: 'تنفيذ الاستعلامات في بيئة معزولة تمنع أوامر التعديل والحقن وتحسب وقت الاستجابة بدقة (26.6ms).',
    descEn: 'Multi-layer query validation preventing injections, enforcing read-only limits, executed in 26.6ms.'
  },
  {
    file: '11-erd-modeling.png',
    step: '11 / 23',
    titleAr: 'استوديو نمذجة الكيانات والعلاقات (ERD)',
    titleEn: 'Visual ERD Data Modeling Studio',
    descAr: 'مخطط بصري للمفاتيح الأساسية والعلاقات بين الجداول دون الحاجة لأدوات خارجية منفصلة.',
    descEn: 'Interactive visual entity-relationship modeling for table structures, primary keys, and relationships.'
  },
  {
    file: '12-profiling.png',
    step: '12 / 23',
    titleAr: 'التوصيف الإحصائي وكشف الشذوذ',
    titleEn: 'Statistical Profiling & Anomaly Detection',
    descAr: 'تحليل توزيع الأعمدة، الانحرافات المعيارية، كشف 15 قيمة شاذة، ورسم بياني للتكرارات.',
    descEn: 'Deep data health analysis detecting distribution skew, missing fields, and 15 statistical outliers.'
  },
  {
    file: '13-dashboards.png',
    step: '13 / 23',
    titleAr: 'بناء لوحات المؤشرات التفاعلية',
    titleEn: 'Interactive Dashboard Builder',
    descAr: 'مساحة مرنة لتجميع المخططات البيانية وبناء شاشات قيادة تنفيذية تناسب صناع القرار.',
    descEn: 'Customizable layout grid for composing KPI cards, time-series charts, and executive dashboards.'
  },
  {
    file: '16-dashboard-chart.png',
    step: '14 / 23',
    titleAr: 'المخططات البيانية الحية والمتزامنة',
    titleEn: 'Real-Time Dynamic Visualizations',
    descAr: 'إنشاء مخطط مبيعات فوري حسب المدن مع حفظ تلقائي وإمكانية الفلترة الحية بنقرة واحدة.',
    descEn: 'Instant bar chart generation showing sales by city with real-time sync and auto-save.'
  },
  {
    file: '14-reports.png',
    step: '15 / 23',
    titleAr: 'تأليف التقارير التنفيذية والسردية',
    titleEn: 'Executive Story Reports Builder',
    descAr: 'تحويل الأرقام الجافة إلى تقرير سردي مدعوم بالبيانات، جاهز للطباعة والمشاركة مع الإدارة.',
    descEn: 'Transform raw metrics into data-backed executive stories ready for PDF export and C-level sharing.'
  },
  {
    file: '15-model-arena.png',
    step: '16 / 23',
    titleAr: 'حلبة مقارنة نماذج الذكاء الاصطناعي',
    titleEn: 'Model Arena — LLM Benchmark Lab',
    descAr: 'مقارنة دقة الاستعلامات وجودتها عبر 4 نماذج ذكاء اصطناعي بنقاط تقييم موضوعية (97/95/93/92).',
    descEn: 'Side-by-side LLM benchmark testing query accuracy, performance, and SQL syntax across 4 models.'
  },
  {
    file: '17-assistant.png',
    step: '17 / 23',
    titleAr: 'المساعد الذكي للتحليل الفوري',
    titleEn: 'AI Copilot — Conversational Analytics',
    descAr: 'محادثة تفاعلية مستمرة لاستكشاف البيانات وتوليد التوصيات الاستراتيجية وحل معضلات العمل.',
    descEn: 'Conversational assistant answering complex domain questions and suggesting strategic business actions.'
  },
  {
    file: '18-workflow.png',
    step: '18 / 23',
    titleAr: 'أتمتة سير العمل التحليلي (Workflows)',
    titleEn: 'Automated Analytical Workflows',
    descAr: 'ربط خطوات سحب البيانات، التنظيف، والتحليل في خط أنابيب بصري يعمل آلياً دون تكرار يدوي.',
    descEn: 'Visual node-based pipelines automating ETL, data validation, and recurrent reporting schedules.'
  },
  {
    file: '19-discussions.png',
    step: '19 / 23',
    titleAr: 'غرف المناقشات وتعاون الفريق',
    titleEn: 'Team Discussions & Decision Records',
    descAr: 'نقاشات مرتبطة بسياق البيانات المباشر لتوثيق القرارات وتسهيل التعاون بين المحللين والإدارة.',
    descEn: 'Context-linked discussion threads allowing teams to collaborate directly on datasets and dashboards.'
  },
  {
    file: '20-decisions-highs.png',
    step: '20 / 23',
    titleAr: 'القرارات الذكية وبحوث العمليات (HiGHS Solver)',
    titleEn: 'Decisions Lab & Operations Research',
    descAr: 'تحويل أهداف العمل وقيوده إلى قرار رياضي أمثل مثبت بالأرقام مع تحليل الحساسية وأسعار الظل.',
    descEn: 'Mathematical optimization turning business constraints into optimal decisions using industrial HiGHS solver.'
  },
  {
    file: '21-analyst-intelligence.png',
    step: '21 / 23',
    titleAr: 'مختبر الذكاء التحليلي (20 محرّكاً متخصصاً)',
    titleEn: 'Analyst Intelligence Lab (20 Engines)',
    descAr: 'طبقة دلالية موحدة للمقاييس، حسم الغموض، كشف الشذوذ، الصرامة الإحصائية، وبطاقات إثبات رقمية موثقة.',
    descEn: 'Unified semantic metrics layer, anomaly monitors, statistical rigor, and tamper-proof evidence cards.'
  },
  {
    file: '22-voice-copilot.png',
    step: '22 / 23',
    titleAr: 'الإدخال الصوتي التفاعلي الشامل (Voice AI)',
    titleEn: 'Unified Speech-to-Text Input',
    descAr: 'تفاعل صوتي فوري في كل حقول الاستعلام والتحليل، مع مساعد ذكي يستدعي أدوات التحليل على جولتين.',
    descEn: 'Instant voice dictation across all analytical query inputs, paired with multi-round tool-augmented AI Copilot.'
  },
  {
    file: '23-schemadesigner-backend.png',
    step: '23 / 23',
    titleAr: 'مصمم السكيمّا ومصنع الباك إند (SQL → API)',
    titleEn: 'Schema Designer & SQL-to-Backend Factory',
    descAr: 'رسم ERD بصرياً بنمط draw.io، وتوليد DDL متعدد القواعد، وتوليد مشروع API متكامل (FastAPI/Express).',
    descEn: 'Visual draw.io ERD modeling, multi-dialect DDL, and instant full-stack backend project generation.'
  }
];

function generateHtmlFrame(stepData, imgBase64) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1920px;
    height: 1080px;
    background: #0b1220;
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    color: #ffffff;
    overflow: hidden;
    position: relative;
    display: flex;
    flex-direction: column;
  }

  /* TOP HEADER */
  .header {
    height: 80px;
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.98) 0%, rgba(15, 23, 42, 0.88) 100%);
    border-bottom: 2px solid #1e293b;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 40px;
    z-index: 10;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .brand-logo {
    width: 44px;
    height: 44px;
    background: linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%);
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
    font-weight: 900;
    box-shadow: 0 4px 15px rgba(59, 130, 246, 0.4);
  }
  .brand-text h1 {
    font-size: 20px;
    font-weight: 700;
    color: #f8fafc;
    letter-spacing: 0.5px;
  }
  .brand-text p {
    font-size: 12px;
    color: #94a3b8;
  }
  .step-badge {
    background: rgba(59, 130, 246, 0.15);
    border: 1px solid rgba(59, 130, 246, 0.4);
    padding: 8px 22px;
    border-radius: 30px;
    font-size: 16px;
    font-weight: 700;
    color: #60a5fa;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .developer-badge {
    font-size: 14px;
    color: #cbd5e1;
    background: rgba(30, 41, 59, 0.7);
    padding: 6px 16px;
    border-radius: 20px;
    border: 1px solid #334155;
  }

  /* MAIN CONTENT SCREENSHOT */
  .main-stage {
    flex: 1;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #030712;
    padding: 16px 40px;
    overflow: hidden;
  }
  .screen-card {
    width: 100%;
    height: 100%;
    border-radius: 14px;
    border: 1px solid #1e293b;
    box-shadow: 0 15px 35px rgba(0, 0, 0, 0.7);
    overflow: hidden;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #090d16;
  }
  .screen-card img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #090d16;
  }

  /* LOWER THIRD INFO OVERLAY */
  .lower-third {
    height: 120px;
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.92) 0%, rgba(10, 15, 30, 0.98) 100%);
    border-top: 2px solid #1e293b;
    padding: 14px 40px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    z-index: 10;
  }
  .info-left {
    max-width: 1300px;
  }
  .titles {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 6px;
  }
  .title-ar {
    font-size: 22px;
    font-weight: 800;
    color: #ffffff;
  }
  .title-divider {
    color: #475569;
    font-size: 18px;
  }
  .title-en {
    font-size: 18px;
    font-weight: 600;
    color: #38bdf8;
    direction: ltr;
    display: inline-block;
  }
  .descriptions {
    font-size: 14px;
    line-height: 1.5;
    color: #cbd5e1;
  }
  .desc-en {
    color: #94a3b8;
    direction: ltr;
    display: block;
    font-size: 13px;
    margin-top: 2px;
  }
  .cta-badge {
    text-align: left;
    direction: ltr;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
  }
  .live-url {
    background: #2563eb;
    color: #ffffff;
    font-size: 13px;
    font-weight: 700;
    padding: 6px 14px;
    border-radius: 8px;
    text-decoration: none;
    box-shadow: 0 4px 12px rgba(37, 99, 235, 0.4);
  }
  .author-tag {
    font-size: 12px;
    color: #94a3b8;
  }
</style>
</head>
<body>
  <div class="header">
    <div class="brand">
      <div class="brand-logo">AI</div>
      <div class="brand-text">
        <h1>منصة التحليلات الذكية للبيانات</h1>
        <p>AI Data Analytics & Decision Intelligence Platform</p>
      </div>
    </div>
    <div class="step-badge">الخطوة ${stepData.step}</div>
    <div class="developer-badge">تطوير: م. أحمد الفرحات | Eng. Ahmad Al Farahat</div>
  </div>

  <div class="main-stage">
    <div class="screen-card">
      <img src="data:image/png;base64,${imgBase64}" alt="${stepData.titleEn}" />
    </div>
  </div>

  <div class="lower-third">
    <div class="info-left">
      <div class="titles">
        <span class="title-ar">${stepData.titleAr}</span>
        <span class="title-divider">•</span>
        <span class="title-en">${stepData.titleEn}</span>
      </div>
      <div class="descriptions">
        <span>${stepData.descAr}</span>
        <span class="desc-en">${stepData.descEn}</span>
      </div>
    </div>
    <div class="cta-badge">
      <div class="live-url">Live Demo Available</div>
      <div class="author-tag">data-analist-allthing-z736.onrender.com</div>
    </div>
  </div>
</body>
</html>`;
}

// Generate Title Intro Card HTML
function generateIntroHtml() {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1920px;
    height: 1080px;
    background: radial-gradient(circle at 50% 30%, #1e1b4b 0%, #0f172a 60%, #020617 100%);
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    color: #ffffff;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    position: relative;
    overflow: hidden;
  }
  .glow {
    position: absolute;
    width: 800px;
    height: 800px;
    background: radial-gradient(circle, rgba(99, 102, 241, 0.25) 0%, rgba(0,0,0,0) 70%);
    border-radius: 50%;
    z-index: 1;
  }
  .content {
    position: relative;
    z-index: 2;
    max-width: 1400px;
    padding: 60px;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    background: rgba(99, 102, 241, 0.15);
    border: 1px solid rgba(129, 140, 248, 0.4);
    padding: 10px 28px;
    border-radius: 30px;
    color: #a5b4fc;
    font-size: 18px;
    font-weight: 700;
    margin-bottom: 30px;
    box-shadow: 0 4px 20px rgba(99, 102, 241, 0.2);
  }
  h1 {
    font-size: 58px;
    font-weight: 900;
    line-height: 1.25;
    margin-bottom: 20px;
    background: linear-gradient(135deg, #ffffff 0%, #cbd5e1 50%, #93c5fd 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }
  h2 {
    font-size: 32px;
    font-weight: 500;
    color: #38bdf8;
    direction: ltr;
    margin-bottom: 30px;
    letter-spacing: 0.5px;
  }
  p.lead {
    font-size: 22px;
    color: #cbd5e1;
    max-width: 1100px;
    margin: 0 auto 50px auto;
    line-height: 1.6;
  }
  .meta-grid {
    display: flex;
    justify-content: center;
    gap: 30px;
    margin-bottom: 40px;
  }
  .meta-card {
    background: rgba(30, 41, 59, 0.7);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 16px;
    padding: 18px 30px;
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 220px;
    box-shadow: 0 10px 25px rgba(0,0,0,0.4);
  }
  .meta-card .num {
    font-size: 30px;
    font-weight: 800;
    color: #38bdf8;
    margin-bottom: 4px;
  }
  .meta-card .label {
    font-size: 14px;
    color: #94a3b8;
  }
  .author-box {
    background: rgba(15, 23, 42, 0.9);
    border: 1px solid #3b82f6;
    border-radius: 40px;
    padding: 12px 36px;
    display: inline-flex;
    align-items: center;
    gap: 16px;
    font-size: 18px;
    color: #f8fafc;
  }
  .author-box b {
    color: #60a5fa;
  }
</style>
</head>
<body>
  <div class="glow"></div>
  <div class="content">
    <div class="badge">🚀 جولة عملية شاملة على المنصة الحية | Full Platform Walkthrough</div>
    <h1>منصة التحليلات الذكية الشاملة للبيانات</h1>
    <h2>AI Data Analytics & Decision Intelligence Platform</h2>
    <p class="lead">
      شرح تطبيقي عملي لجميع قدرات المنصة: من استيعاب 60,000 سطر بيانات وتوصيفها، واستكشاف OLAP الفوري، وتوليد NL2SQL في صندوق حماية 9 طبقات، وبناء المخططات ولوحات التحكم، وحتى حلبة مقارنة النماذج وأتمتة العمل والمناقشات الجماعية.
    </p>
    <div class="meta-grid">
      <div class="meta-card">
        <span class="num">60,000</span>
        <span class="label">سجل بيانات حقيقي (CSV)</span>
      </div>
      <div class="meta-card">
        <span class="num">&lt; 10ms</span>
        <span class="label">سرعة استكشاف OLAP</span>
      </div>
      <div class="meta-card">
        <span class="num">9 Layers</span>
        <span class="label">صندوق حماية الاستعلامات</span>
      </div>
      <div class="meta-card">
        <span class="num">4 Models</span>
        <span class="label">مقارنة النماذج (Model Arena)</span>
      </div>
    </div>
    <div class="author-box">
      <span>تطوير وإشراف: <b>م. أحمد الفرحات</b> (Eng. Ahmad Al Farahat) — مهندس علوم حاسب ونظم ذكاء اصطناعي</span>
    </div>
  </div>
</body>
</html>`;
}

// Generate Outro / CTA Card HTML
function generateOutroHtml() {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1920px;
    height: 1080px;
    background: radial-gradient(circle at 50% 30%, #064e3b 0%, #0f172a 60%, #020617 100%);
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    color: #ffffff;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    position: relative;
    overflow: hidden;
  }
  .glow {
    position: absolute;
    width: 800px;
    height: 800px;
    background: radial-gradient(circle, rgba(16, 185, 129, 0.25) 0%, rgba(0,0,0,0) 70%);
    border-radius: 50%;
    z-index: 1;
  }
  .content {
    position: relative;
    z-index: 2;
    max-width: 1400px;
    padding: 60px;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    background: rgba(16, 185, 129, 0.15);
    border: 1px solid rgba(52, 211, 153, 0.4);
    padding: 10px 28px;
    border-radius: 30px;
    color: #6ee7b7;
    font-size: 18px;
    font-weight: 700;
    margin-bottom: 24px;
  }
  h1 {
    font-size: 54px;
    font-weight: 900;
    line-height: 1.25;
    margin-bottom: 16px;
    color: #ffffff;
  }
  h2 {
    font-size: 26px;
    font-weight: 500;
    color: #34d399;
    direction: ltr;
    margin-bottom: 30px;
  }
  p.lead {
    font-size: 22px;
    color: #cbd5e1;
    max-width: 1000px;
    margin: 0 auto 40px auto;
    line-height: 1.6;
  }
  .contact-cards {
    display: flex;
    justify-content: center;
    gap: 24px;
    margin-bottom: 40px;
  }
  .card {
    background: rgba(15, 23, 42, 0.85);
    border: 1px solid #1e293b;
    border-radius: 16px;
    padding: 20px 28px;
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 260px;
    box-shadow: 0 10px 25px rgba(0,0,0,0.5);
  }
  .card-title {
    font-size: 14px;
    color: #94a3b8;
    margin-bottom: 6px;
  }
  .card-value {
    font-size: 16px;
    font-weight: 700;
    color: #38bdf8;
    direction: ltr;
  }
  .links-box {
    display: flex;
    gap: 20px;
    justify-content: center;
  }
  .btn-primary {
    background: #2563eb;
    color: #ffffff;
    font-size: 18px;
    font-weight: 700;
    padding: 14px 34px;
    border-radius: 12px;
    box-shadow: 0 6px 20px rgba(37, 99, 235, 0.4);
    text-decoration: none;
    direction: ltr;
  }
  .btn-secondary {
    background: rgba(30, 41, 59, 0.8);
    border: 1px solid #475569;
    color: #f1f5f9;
    font-size: 18px;
    font-weight: 600;
    padding: 14px 34px;
    border-radius: 12px;
    text-decoration: none;
    direction: ltr;
  }
</style>
</head>
<body>
  <div class="glow"></div>
  <div class="content">
    <div class="badge">✨ جاهز لتحويل بياناتك إلى أصل استراتيجي ذكي؟</div>
    <h1>ابدأ تجربتك المجانية أو احجز عرضاً تجريبياً مخصصاً</h1>
    <h2>Transform Your Enterprise Data Into Decisions Today</h2>
    <p class="lead">
      منظومة متكاملة طُورت لتمكين الفرق والشركات من استكشاف بياناتها، اتخاذ قرارات دقيقة، وأتمتة مسارات التحليل بأعلى معايير الأمان والخصوصية.
    </p>

    <div class="contact-cards">
      <div class="card">
        <span class="card-title">المطور والمهندس المسؤول</span>
        <span class="card-value">م. أحمد الفرحات | Eng. Ahmad Al Farahat</span>
      </div>
      <div class="card">
        <span class="card-title">واتساب / WhatsApp</span>
        <span class="card-value">+963 991 758 886</span>
      </div>
      <div class="card">
        <span class="card-title">البريد الإلكتروني / Email</span>
        <span class="card-value">ahmadalfarahat099175@gmail.com</span>
      </div>
      <div class="card">
        <span class="card-title">LinkedIn</span>
        <span class="card-value">in/ahmad-al-farahat-3b6a4226a</span>
      </div>
    </div>

    <div class="links-box">
      <span class="btn-primary">🌐 data-analist-allthing-z736.onrender.com</span>
      <span class="btn-secondary">💼 Ready for Deployment & Enterprise Integration</span>
    </div>
  </div>
</body>
</html>`;
}

async function renderHtmlToImage(htmlContent, outPngPath) {
  const tmpHtml = path.join(FRAMES_DIR, 'temp.html');
  fs.writeFileSync(tmpHtml, htmlContent, 'utf8');

  const cmd = `"${CHROME}" --headless --disable-gpu --screenshot="${outPngPath}" --window-size=1920,1080 "${tmpHtml}"`;
  execSync(cmd, { stdio: 'pipe' });

  if (fs.existsSync(tmpHtml)) {
    fs.unlinkSync(tmpHtml);
  }
}

async function main() {
  console.log('--- Step 1: Rendering Intro Slide ---');
  const introPng = path.join(FRAMES_DIR, 'frame_00_intro.png');
  await renderHtmlToImage(generateIntroHtml(), introPng);
  console.log('Intro rendered successfully.');

  console.log('--- Step 2: Rendering 19 Step Frames ---');
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const rawImgPath = path.join(CAPTURES_DIR, s.file);
    if (!fs.existsSync(rawImgPath)) {
      console.warn(`File not found: ${rawImgPath}`);
      continue;
    }
    const b64 = fs.readFileSync(rawImgPath).toString('base64');
    const html = generateHtmlFrame(s, b64);
    const framePng = path.join(FRAMES_DIR, `frame_${String(i + 1).padStart(2, '0')}.png`);
    await renderHtmlToImage(html, framePng);
    console.log(`Rendered frame ${i + 1} / ${steps.length}: ${s.titleEn}`);
  }

  console.log('--- Step 3: Rendering Outro Slide ---');
  const outroPng = path.join(FRAMES_DIR, 'frame_20_outro.png');
  await renderHtmlToImage(generateOutroHtml(), outroPng);
  console.log('Outro rendered successfully.');

  console.log('--- Step 4: Compiling Frames with FFmpeg ---');
  // Create concat file: Intro 5s, each step 4.5s, Outro 6s
  const concatList = path.join(FRAMES_DIR, 'concat.txt');
  let concatContent = '';

  concatContent += `file '${introPng.replace(/\\/g, '/')}'\nduration 5.0\n`;

  for (let i = 0; i < steps.length; i++) {
    const framePng = path.join(FRAMES_DIR, `frame_${String(i + 1).padStart(2, '0')}.png`);
    concatContent += `file '${framePng.replace(/\\/g, '/')}'\nduration 4.5\n`;
  }

  concatContent += `file '${outroPng.replace(/\\/g, '/')}'\nduration 6.0\n`;
  // Concat demuxer needs one extra file line at the end
  concatContent += `file '${outroPng.replace(/\\/g, '/')}'\n`;

  fs.writeFileSync(concatList, concatContent, 'utf8');

  // Run ffmpeg
  const ffmpegCmd = `ffmpeg -y -f concat -safe 0 -i "${concatList}" -vf "fps=30,format=yuv420p" -c:v libx264 -preset medium -crf 20 -movflags +faststart "${OUTPUT_VIDEO}"`;
  console.log('Executing FFmpeg compilation...');
  execSync(ffmpegCmd, { stdio: 'inherit' });

  console.log(`\n🎉 Walkthrough Video built successfully: ${OUTPUT_VIDEO}`);
}

main().catch(err => {
  console.error('Build error:', err);
  process.exit(1);
});
