const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CAPTURES_DIR = path.join(__dirname, 'video-captures');

// Copy discovered screenshots
const copyList = [
  { src: path.join(__dirname, '..', 'public', 'assets', 'decisions', '02-solution.png'), dst: '20-decisions-highs.png' },
  { src: path.join(__dirname, '..', '.tmp-browser', 'voice-ui-analyst.png'), dst: '21-analyst-intelligence.png' },
  { src: path.join(__dirname, '..', '.tmp-browser', 'voice-ui-copilot.png'), dst: '22-voice-copilot.png' },
];

for (const item of copyList) {
  if (fs.existsSync(item.src)) {
    fs.copyFileSync(item.src, path.join(CAPTURES_DIR, item.dst));
    console.log(`Copied ${item.src} -> ${item.dst}`);
  }
}

// Generate realistic screenshot for Schema Designer & Backend Factory
const schemaHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 2400px; height: 1350px;
    background: #0b1220; color: #f1f5f9;
    font-family: 'Segoe UI', Tahoma, sans-serif;
    padding: 30px 40px; display: flex; flex-direction: column;
    overflow: hidden;
  }
  .app-header {
    height: 70px; background: #141b2e; border: 1px solid #1f2a44; border-radius: 12px;
    display: flex; align-items: center; justify-content: space-between; padding: 0 30px;
    margin-bottom: 24px;
  }
  .app-brand { display: flex; align-items: center; gap: 16px; }
  .logo { width: 40px; height: 40px; border-radius: 10px; background: #2563eb; display: flex; align-items: center; justify-content: center; font-weight: bold; font-size: 20px; }
  .tabs { display: flex; gap: 10px; }
  .tab { padding: 8px 18px; border-radius: 8px; font-size: 15px; background: #1e293b; color: #94a3b8; font-weight: 600; }
  .tab.active { background: #2563eb; color: #ffffff; }

  .layout { display: flex; gap: 24px; flex: 1; }
  .sidebar { width: 340px; background: #141b2e; border: 1px solid #1f2a44; border-radius: 14px; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
  .canvas { flex: 1; background: #080d1a; border: 1px solid #1f2a44; border-radius: 14px; padding: 30px; display: flex; flex-direction: column; position: relative; }
  .code-panel { width: 560px; background: #141b2e; border: 1px solid #1f2a44; border-radius: 14px; padding: 24px; display: flex; flex-direction: column; gap: 16px; }

  .badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: bold; }
  .badge-blue { background: rgba(37,99,235,0.2); color: #60a5fa; border: 1px solid #2563eb; }
  .badge-green { background: rgba(16,185,129,0.2); color: #34d399; border: 1px solid #10b981; }

  /* ERD Diagram nodes */
  .diagram-stage { flex: 1; position: relative; background: radial-gradient(circle, #1e293b 1px, transparent 1px); background-size: 24px 24px; border-radius: 10px; padding: 30px; display: flex; gap: 40px; align-items: center; justify-content: center; }
  .table-node { width: 320px; background: #141b2e; border: 2px solid #3b82f6; border-radius: 10px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5); }
  .table-header { background: #1d4ed8; padding: 12px 16px; font-weight: bold; font-size: 16px; color: #fff; display: flex; justify-content: space-between; }
  .col-row { padding: 10px 16px; display: flex; justify-content: space-between; border-bottom: 1px solid #1f2a44; font-size: 14px; }
  .col-row:last-child { border-bottom: none; }
  .pk { color: #fbbf24; font-weight: bold; }
  .fk { color: #a78bfa; font-weight: bold; }
  .type { color: #64748b; font-family: monospace; }

  .connector-line { width: 80px; height: 2px; background: #3b82f6; position: relative; }
  .connector-line::after { content: '1 : M'; position: absolute; top: -18px; left: 24px; font-size: 11px; color: #93c5fd; font-weight: bold; }

  pre { background: #090d16; border: 1px solid #1e293b; border-radius: 8px; padding: 16px; font-family: 'Consolas', monospace; font-size: 13px; color: #38bdf8; overflow: hidden; flex: 1; line-height: 1.5; }
</style>
</head>
<body>
  <div class="app-header">
    <div class="app-brand">
      <div class="logo">📐</div>
      <div>
        <h2 style="font-size:18px; font-weight:800;">مصمم السكيمّا ومصنع الباك إند (Schema Designer & SQL → API Factory)</h2>
        <p style="font-size:12px; color:#94a3b8;">رسم المخططات بصرياً (draw.io) • توليد DDL متعدد القواعد • توليد مشروع Express / FastAPI كامل بنقرة واحدة</p>
      </div>
    </div>
    <div class="tabs">
      <div class="tab active">مخطط الكيانات (ERD)</div>
      <div class="tab">توليد DDL</div>
      <div class="tab">مصنع الـ API (Node/Python)</div>
      <div class="tab">تصدير draw.io XML</div>
    </div>
  </div>

  <div class="layout">
    <div class="sidebar">
      <div>
        <span class="badge badge-blue">الأدوات والقوالب</span>
        <h3 style="margin-top:10px; font-size:16px;">مكونات النموذج</h3>
      </div>
      <div style="background:#1e293b; padding:12px; border-radius:8px; font-size:13px; line-height:1.6;">
        🔹 <b>استيراد draw.io:</b> يدعم ملفات XML، صور PNG، ومخططات SVG مع استخراج تلقائي.<br>
        🔹 <b>كشف العلاقات الذكي:</b> استنتاج 1:1 و 1:M و M:M تلقائياً.<br>
        🔹 <b>قواعد البيانات المدعومة:</b> PostgreSQL, MySQL, SQLite, Oracle, SQL Server.
      </div>
      <div style="background:#1e293b; padding:12px; border-radius:8px; font-size:13px;">
        <span class="badge badge-green">SQL → Backend Factory</span>
        <p style="margin-top:8px; color:#cbd5e1;">توليد كود الخادم والموجهات (Routes) والمتحكمات (Controllers) وتكوين الاتصال في ثوانٍ.</p>
      </div>
    </div>

    <div class="canvas">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
        <h3 style="font-size:16px; color:#60a5fa;">لوحة الرسم التفاعلية (Visual ER Canvas)</h3>
        <span class="badge badge-green">متطابق مع معايير draw.io و DDL 100%</span>
      </div>
      <div class="diagram-stage">
        <!-- Table 1 -->
        <div class="table-node">
          <div class="table-header"><span>customers</span> <span>جدول رئيسي</span></div>
          <div class="col-row"><span class="pk">🔑 id (PK)</span> <span class="type">BIGSERIAL</span></div>
          <div class="col-row"><span>name</span> <span class="type">VARCHAR(150)</span></div>
          <div class="col-row"><span>email</span> <span class="type">VARCHAR(255)</span></div>
          <div class="col-row"><span>city</span> <span class="type">VARCHAR(80)</span></div>
          <div class="col-row"><span>created_at</span> <span class="type">TIMESTAMP</span></div>
        </div>

        <div class="connector-line"></div>

        <!-- Table 2 -->
        <div class="table-node" style="border-color:#10b981;">
          <div class="table-header" style="background:#059669;"><span>orders</span> <span>المعاملات</span></div>
          <div class="col-row"><span class="pk">🔑 id (PK)</span> <span class="type">BIGSERIAL</span></div>
          <div class="col-row"><span class="fk">🔗 customer_id (FK)</span> <span class="type">BIGINT</span></div>
          <div class="col-row"><span>total_amount</span> <span class="type">DECIMAL(12,2)</span></div>
          <div class="col-row"><span>status</span> <span class="type">VARCHAR(50)</span></div>
          <div class="col-row"><span>order_date</span> <span class="type">DATE</span></div>
        </div>
      </div>
    </div>

    <div class="code-panel">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3 style="font-size:15px; color:#38bdf8;">كود DDL و API المولّد تلقائياً</h3>
        <span class="badge badge-blue">FastAPI / Express</span>
      </div>
      <pre>-- Generated PostgreSQL DDL
CREATE TABLE customers (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  city VARCHAR(80),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE orders (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id) ON DELETE CASCADE,
  total_amount DECIMAL(12,2) NOT NULL,
  status VARCHAR(50) DEFAULT 'pending',
  order_date DATE NOT NULL
);

-- Generated Backend API (Express.js Router)
router.get('/api/customers/:id/orders', async (req, res) => {
  const { id } = req.params;
  const orders = await db.query(
    'SELECT * FROM orders WHERE customer_id = $1', [id]
  );
  res.json({ success: true, data: orders.rows });
});</pre>
      <div style="display:flex; gap:10px;">
        <button style="flex:1; background:#2563eb; border:none; color:#fff; padding:10px; border-radius:8px; font-weight:bold; font-size:13px; cursor:pointer;">تنزيل مشروع الـ Backend الكامل (ZIP)</button>
        <button style="background:#1e293b; border:1px solid #334155; color:#fff; padding:10px 16px; border-radius:8px; font-weight:bold; font-size:13px;">نسخ DDL</button>
      </div>
    </div>
  </div>
</body>
</html>`;

const tmpHtml = path.join(__dirname, 'temp_schema.html');
fs.writeFileSync(tmpHtml, schemaHtml, 'utf8');
const outPng = path.join(CAPTURES_DIR, '23-schemadesigner-backend.png');
execSync(`"${CHROME}" --headless --disable-gpu --screenshot="${outPng}" --window-size=2400,1350 "${tmpHtml}"`, { stdio: 'pipe' });
if (fs.existsSync(tmpHtml)) fs.unlinkSync(tmpHtml);
console.log(`Rendered schema designer capture: ${outPng}`);
