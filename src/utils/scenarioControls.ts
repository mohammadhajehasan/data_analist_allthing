/**
 * متحكمات سيناريو تُولَّد من نوع البيانات، لا من قائمة ثابتة.
 *
 * لماذا: محرّك التنبؤ كان يعرض دائمًا «إنفاق تسويقي / سعر / موسمية» — وهي
 * محرّكات بيانات المبيعات فقط. على بيانات لوجستية أو مخزون أو رواتب تصبح
 * الثلاثة بلا معنى، فيبدو المحرّك عاملًا وهو يقيس شيئًا آخر. هنا:
 *  1) نكشف نوع البيانات من أسماء الأعمدة (عربية/إنجليزية) ونعلن الإشارات.
 *  2) نولّد متحكمات ذلك النوع بنطاقات ووحدات مناسبة، وأساسها أرقام المجموعة.
 *  3) نُعلن وزن كل محرّك صراحةً: العامل الناتج فرضية معلنة لا معامل مُقدَّر.
 */

export type ScenarioDomain =
  | 'sales'
  | 'logistics'
  | 'inventory'
  | 'marketing'
  | 'finance'
  | 'hr'
  | 'support'
  // قطاع الطاقة: أنواع مختلفة في المحرّكات لا في الاسم فقط.
  | 'electricity'
  | 'water'
  | 'oil'
  | 'gas'
  | 'renewables'
  | 'energy'
  | 'generic';

export interface ScenarioColumn {
  name: string;
  type?: string;
}

export interface ScenarioDatasetLike {
  columns?: ScenarioColumn[];
  data?: Array<Record<string, unknown>>;
  rowCount?: number;
}

export interface ScenarioControl {
  key: string;
  labelAr: string;
  labelEn: string;
  /** percent = نسبة مئوية، multiplier = معامل ضرب، days = أيام. */
  scale: 'percent' | 'multiplier' | 'days';
  min: number;
  max: number;
  step: number;
  /** القيمة المحايدة (لا تغيير). */
  default: number;
  /** أثر نقطة مئوية واحدة على الأرقام المتوقعة (فرضية معلنة). */
  weight: number;
  icon: string;
  /** وصف ما يفعله المحرّك في هذا النوع. */
  hintAr: string;
  hintEn: string;
}

export interface ScenarioBaselineFact {
  labelAr: string;
  labelEn: string;
  value: number;
  unit?: string;
}

export interface ScenarioProfile {
  domain: ScenarioDomain;
  labelAr: string;
  labelEn: string;
  confidence: 'high' | 'medium' | 'low';
  /** الأعمدة التي رجّحت النوع — تُعرض للمستخدم بدل تصنيف صامت. */
  signals: string[];
  controls: ScenarioControl[];
  baseline: ScenarioBaselineFact[];
  warnings: string[];
  assumptions: string[];
}

const percent = (
  key: string,
  labelAr: string,
  labelEn: string,
  weight: number,
  icon: string,
  hintAr: string,
  hintEn: string,
  range: { min: number; max: number; step: number } = { min: -40, max: 60, step: 5 }
): ScenarioControl => ({
  key,
  labelAr,
  labelEn,
  scale: 'percent',
  min: range.min,
  max: range.max,
  step: range.step,
  default: 0,
  weight,
  icon,
  hintAr,
  hintEn,
});

const seasonal = (): ScenarioControl => ({
  key: 'seasonal',
  labelAr: 'العامل الموسمي',
  labelEn: 'Seasonal factor',
  scale: 'multiplier',
  min: 0.5,
  max: 2,
  step: 0.1,
  default: 1,
  weight: 1,
  icon: '❄️',
  hintAr: 'يضرب الأرقام المتوقعة مباشرة: 0.8 لموسم هادئ، 1.4 لموسم ذروة.',
  hintEn: 'Multiplies the projected values directly: 0.8 off-season, 1.4 peak.',
});

const DOMAIN_META: Record<ScenarioDomain, { labelAr: string; labelEn: string; pattern: RegExp }> = {
  sales: {
    labelAr: 'مبيعات',
    labelEn: 'Sales',
    pattern: /(sale|order|revenue|price|quantit|qty|customer|invoice|مبيع|طلب|إيراد|ايراد|سعر|كمية|عميل|فاتورة)/i,
  },
  logistics: {
    labelAr: 'لوجستيات وشحن',
    labelEn: 'Logistics',
    pattern: /(ship|freight|delivery|carrier|route|warehouse|logistic|transport|شحن|توصيل|ناقل|مسار|مستودع|لوجست|أسطول|اسطول)/i,
  },
  inventory: {
    labelAr: 'مخزون',
    labelEn: 'Inventory',
    pattern: /(stock|inventory|sku|reorder|supply|مخزون|صنف|أصناف|اصناف|توريد|إعادة طلب)/i,
  },
  marketing: {
    labelAr: 'تسويق',
    labelEn: 'Marketing',
    pattern: /(campaign|click|impression|ctr|cpc|channel|marketing|حملة|نقرة|ظهور|قناة|تسويق|إعلان|اعلان)/i,
  },
  finance: {
    labelAr: 'مالية',
    labelEn: 'Finance',
    pattern: /(cost|expense|profit|margin|budget|ledger|account|تكلفة|مصروف|ربح|هامش|ميزانية|حساب)/i,
  },
  hr: {
    labelAr: 'موارد بشرية',
    labelEn: 'HR',
    pattern: /(employee|staff|salary|attrition|headcount|hire|موظف|راتب|رواتب|استقالة|توظيف|دوام)/i,
  },
  support: {
    labelAr: 'دعم وخدمة عملاء',
    labelEn: 'Support',
    pattern: /(ticket|complaint|sla|resolution|agent|تذكرة|شكوى|استجابة|معالجة|وكيل)/i,
  },
  electricity: {
    labelAr: 'كهرباء',
    labelEn: 'Electricity',
    pattern: /(electric|kwh|mwh|kilowatt|megawatt|kw\b|power|voltage|grid|meter|tariff|load|peak|outage|كهرب|كيلوواط|ميجاواط|جهد|شبكة|عداد|تعرفة|حمل|ذروة|انقطاع)/i,
  },
  water: {
    labelAr: 'مياه',
    labelEn: 'Water',
    pattern: /(water|m3|cubic|litre|liter|reservoir|pump|desalination|leak|wastewater|مياه|ماء|متر مكعب|خزان|مضخ|تحلية|تسرب|صرف|هدر المياه)/i,
  },
  oil: {
    labelAr: 'نفط',
    labelEn: 'Oil',
    pattern: /(crude|barrel|bbl|oil|petroleum|refiner|well|drill|upstream|نفط|نفظ|برميل|خام|مصفاة|بئر|تنقيب|حفر)/i,
  },
  gas: {
    labelAr: 'غاز',
    labelEn: 'Gas',
    pattern: /(gas|lng|mmbtu|pipeline|pressure|compressor|غاز|أنبوب|انبوب|ضغط|ضاغط|مسال)/i,
  },
  renewables: {
    labelAr: 'طاقة متجدّدة',
    labelEn: 'Renewables',
    pattern: /(solar|wind|renewable|photovoltaic|pv\b|turbine|irradiance|capacity.?factor|شمس|رياح|متجددة|توربين|خلايا شمسية|إشعاع)/i,
  },
  energy: {
    labelAr: 'استهلاك الطاقة',
    labelEn: 'Energy consumption',
    pattern: /(consumption|consumed|energy|efficiency|emission|carbon|co2|استهلاك|طاقة|كفاءة|انبعاث|انبعاثات|كربون)/i,
  },
  generic: { labelAr: 'عام', labelEn: 'Generic', pattern: /$^/ },
};

/** ترتيب الحسم عند التعادل: الأنواع المتخصّصة أولًا (طاقة، لوجستيات…) ثم العامة. */
const DOMAIN_ORDER: ScenarioDomain[] = [
  'electricity',
  'water',
  'oil',
  'gas',
  'renewables',
  'energy',
  'logistics',
  'inventory',
  'marketing',
  'sales',
  'finance',
  'support',
  'hr',
];

const ENERGY_DOMAINS: ScenarioDomain[] = ['electricity', 'water', 'oil', 'gas', 'renewables', 'energy'];
const isEnergyDomain = (domain: ScenarioDomain): boolean => ENERGY_DOMAINS.includes(domain);

const NUMERIC_TYPES = /(integer|float|double|number|decimal|numeric)/i;

export function isNumericColumn(column: ScenarioColumn, rows: Array<Record<string, unknown>>): boolean {
  if (column.type && NUMERIC_TYPES.test(column.type)) return true;
  const values = rows
    .slice(0, 50)
    .map((r) => r[column.name])
    .filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (!values.length) return false;
  return values.filter((v) => Number.isFinite(Number(v))).length / values.length >= 0.7;
}

/** أعلى نوع مطابق لأسماء الأعمدة؛ عند التعادل يفوز ترتيب DOMAIN_ORDER. */
export function detectScenarioDomain(columns: ScenarioColumn[] = []): {
  domain: ScenarioDomain;
  confidence: 'high' | 'medium' | 'low';
  /** الأعمدة التي رجّحت النوع — تُعرض للمستخدم بدل تصنيف صامت. */
  signals: string[];
} {
  const signals: Partial<Record<ScenarioDomain, string[]>> = {};
  // كل عمود يُسجَّل لكل نوع يطابقه، لا لأول نوع فقط: «crude_price» إشارة نفط
  // وليست مبيعات، و«freight_cost» لوجستيات وتكلفة معًا. الحسم بعدد الإشارات.
  for (const column of columns) {
    for (const domain of DOMAIN_ORDER) {
      if (!DOMAIN_META[domain].pattern.test(column.name)) continue;
      const list = (signals[domain] ||= []);
      if (!list.includes(column.name)) list.push(column.name);
    }
  }
  let best: ScenarioDomain = 'generic';
  for (const domain of DOMAIN_ORDER) {
    if ((signals[domain]?.length || 0) > (signals[best]?.length || 0)) best = domain;
  }
  const bestScore = signals[best]?.length || 0;
  if (!bestScore) return { domain: 'generic', confidence: 'low', signals: [] };
  return {
    domain: best,
    confidence: bestScore >= 3 ? 'high' : bestScore >= 2 ? 'medium' : 'low',
    signals: signals[best]!.slice(0, 6),
  };
}

const sum = (rows: Array<Record<string, unknown>>, column?: string): number => {
  if (!column) return 0;
  return rows.reduce((total, row) => {
    const value = Number(row[column]);
    return total + (Number.isFinite(value) ? value : 0);
  }, 0);
};

const average = (rows: Array<Record<string, unknown>>, column?: string): number => {
  if (!column) return 0;
  const values = rows.map((row) => Number(row[column])).filter((v) => Number.isFinite(v));
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
};

const distinct = (rows: Array<Record<string, unknown>>, column?: string): number => {
  if (!column) return 0;
  return new Set(rows.map((row) => String(row[column] ?? '')).filter(Boolean)).size;
};

/** أعلى قيمة مسجّلة — الذروة تُقاس بأقصى قيمة لا بمتوسط يخفيها. */
const max = (rows: Array<Record<string, unknown>>, column?: string): number => {
  if (!column) return 0;
  return rows.reduce((peak, row) => {
    const value = Number(row[column]);
    return Number.isFinite(value) ? Math.max(peak, value) : peak;
  }, 0);
};

/** وحدة العرض من اسم العمود — تُعلَن في الأساس بدل رقم بلا وحدة. */
function unitFor(column: string): string | undefined {
  if (/kwh/i.test(column)) return ' kWh';
  if (/mwh/i.test(column)) return ' MWh';
  if (/(m3|cubic)/i.test(column)) return ' m³';
  if (/(barrel|bbl)/i.test(column)) return ' brl';
  if (/mmbtu/i.test(column)) return ' MMBtu';
  if (/(co2|emission|carbon|كربون|انبعاث)/i.test(column)) return ' tCO₂';
  return undefined;
}

const pick = (columns: ScenarioColumn[], pattern: RegExp): string | undefined =>
  columns.find((column) => pattern.test(column.name))?.name;

function controlsFor(domain: ScenarioDomain): ScenarioControl[] {
  switch (domain) {
    case 'logistics':
      return [
        percent('volume', 'حجم الشحنات', 'Shipment volume', 0.6, '📦', 'يزيد أو يقلّل عدد الشحنات المتوقعة.', 'Raises or lowers projected shipment volume.', { min: -40, max: 80, step: 5 }),
        percent('freight', 'كلفة الشحن للوحدة', 'Freight cost per shipment', 0.35, '🚚', 'أثر مباشر على كلفة الشحن المتوقعة.', 'Direct effect on projected freight spend.', { min: -25, max: 60, step: 5 }),
        percent('fuel', 'كلفة الوقود', 'Fuel index', 0.2, '⛽', 'ينتقل إلى الكلفة بوزن جزئي (ليست كل الكلفة وقودًا).', 'Passes through partially to freight cost.', { min: -20, max: 60, step: 5 }),
        percent('onTime', 'الالتزام بمواعيد التسليم (نقاط)', 'On-time performance (pts)', 0.15, '⏱️', 'التحسّن يقلّل إعادة الشحن والتعويضات.', 'Better on-time lowers re-shipments and penalties.', { min: -20, max: 20, step: 2 }),
        percent('capacity', 'استغلال السعة', 'Capacity utilisation', 0.1, '🏭', 'فوق 100% تظهر طوابير وتكلفة إضافية.', 'Above 100% creates queues and extra cost.', { min: -20, max: 40, step: 5 }),
        seasonal(),
      ];
    case 'inventory':
      return [
        percent('demand', 'الطلب المتوقع', 'Expected demand', 0.55, '📈', 'يحرّك الوحدات المطلوبة والكلفة معًا.', 'Moves required units and cost together.', { min: -40, max: 80, step: 5 }),
        percent('holding', 'كلفة التخزين', 'Holding cost', 0.25, '🏬', 'كلفة الاحتفاظ بوحدة إضافية في المخزون.', 'Cost of holding one extra unit.', { min: -30, max: 50, step: 5 }),
        percent('stockout', 'نسبة النفاد', 'Stockout rate', 0.3, '🚫', 'النفاد يخفض المبيعات ويولّد طلبات عاجلة.', 'Stockouts lose sales and add expediting cost.', { min: 0, max: 25, step: 1 }),
        percent('leadTime', 'زمن التوريد', 'Lead time', 0.2, '🕒', 'التأخير يرفع مخزون الأمان والكلفة.', 'Longer lead time raises safety stock.', { min: -30, max: 60, step: 5 }),
        seasonal(),
      ];
    case 'marketing':
      return [
        percent('spend', 'الإنفاق الإعلاني', 'Ad spend', 0.45, '💸', 'يرفع الظهور والتحويلات، وبعائد متناقص.', 'Raises reach and conversions with diminishing return.', { min: -50, max: 100, step: 5 }),
        percent('cpc', 'كلفة النقرة', 'Cost per click', -0.3, '🖱️', 'ارتفاعها يقلّل النقرات لنفس الميزانية (أثر سالب).', 'Higher CPC buys fewer clicks for the same budget.', { min: -30, max: 60, step: 5 }),
        percent('cvr', 'معدّل التحويل', 'Conversion rate', 0.35, '🎯', 'يحوّل النقرات إلى عملاء فعليين.', 'Turns clicks into customers.', { min: -30, max: 50, step: 5 }),
        percent('audience', 'حجم الجمهور المستهدف', 'Audience size', 0.2, '👥', 'سقف الطلب المتاح للحملة.', 'Ceiling of demand available to the campaign.', { min: -30, max: 50, step: 5 }),
        seasonal(),
      ];
    case 'finance':
      return [
        percent('revenue', 'الإيراد', 'Revenue', 0.7, '💰', 'يحرّك صافي الربح المتوقع.', 'Drives projected net profit.', { min: -40, max: 60, step: 5 }),
        percent('cost', 'التكلفة', 'Cost', -0.5, '🧾', 'ارتفاعها يقلّل الربح (أثر سالب).', 'Higher cost lowers profit.', { min: -30, max: 60, step: 5 }),
        percent('margin', 'هامش المساهمة (نقاط)', 'Contribution margin (pts)', 0.4, '📊', 'نقاط هامش تُضاف إلى الربحية.', 'Margin points added to profitability.', { min: -20, max: 20, step: 2 }),
        percent('receivables', 'دورة التحصيل', 'Collection cycle', -0.15, '🗓️', 'تحصيل أبطأ يجمّد نقدًا ويستهلك تمويلًا.', 'Slower collection ties up cash.', { min: -30, max: 60, step: 5 }),
        seasonal(),
      ];
    case 'hr':
      return [
        percent('headcount', 'عدد الموظفين', 'Headcount', 0.6, '👤', 'يزيد كتلة الرواتب المتوقعة.', 'Raises projected payroll.', { min: -30, max: 50, step: 5 }),
        percent('salary', 'متوسط الراتب', 'Average salary', 0.5, '💵', 'أثر مباشر على كلفة الرواتب.', 'Direct effect on payroll cost.', { min: -20, max: 40, step: 5 }),
        percent('attrition', 'معدّل الاستقالة', 'Attrition', 0.2, '🚪', 'الاستقالة ترفع كلفة التوظيف والتدريب.', 'Attrition raises hiring and training cost.', { min: -20, max: 30, step: 2 }),
        percent('overtime', 'ساعات إضافية', 'Overtime', 0.15, '⏰', 'أرخص من التوظيف لكنها تُستهلك بسرعة.', 'Cheaper than hiring but costly at scale.', { min: -30, max: 60, step: 5 }),
        seasonal(),
      ];
    case 'support':
      return [
        percent('tickets', 'حجم التذاكر', 'Ticket volume', 0.6, '🎫', 'يزيد الضغط على الفريق ووقت الاستجابة.', 'Increases load and response time.', { min: -40, max: 80, step: 5 }),
        percent('agents', 'عدد الوكلاء', 'Agent count', -0.4, '🧑‍💻', 'يزيد الطاقة ويقلّل وقت الاستجابة (أثر عكسي).', 'More capacity, shorter response time.', { min: -30, max: 50, step: 5 }),
        percent('resolution', 'زمن المعالجة', 'Resolution time', 0.25, '⏳', 'أطول = تكلفة ورضا أقل.', 'Longer means more cost and less satisfaction.', { min: -30, max: 60, step: 5 }),
        percent('sla', 'الالتزام بـSLA (نقاط)', 'SLA compliance (pts)', -0.2, '✅', 'الانخفاض يرفع الغرامات والشكاوى.', 'Misses add penalties and complaints.', { min: -20, max: 20, step: 2 }),
        seasonal(),
      ];
    case 'electricity':
      return [
        percent('demand', 'نمو الطلب على الكهرباء', 'Electricity demand', 0.55, '⚡', 'يرفع الأحمال والطاقة المطلوبة في كل الساعات.', 'Raises loads and required energy across hours.', { min: -40, max: 80, step: 5 }),
        percent('cooling', 'الحرارة / التبريد', 'Cooling demand', 0.3, '🌡️', 'صيف أحر = تكييف أكثر وذروة أعلى.', 'Hotter weather means more cooling and a higher peak.', { min: -30, max: 50, step: 5 }),
        percent('efficiency', 'كفاءة الاستخدام', 'Efficiency', -0.25, '🔌', 'التحسّن يقلّل الاستهلاك لنفس الخدمة (أثر عكسي).', 'Efficiency lowers consumption for the same service.', { min: -30, max: 30, step: 5 }),
        percent('losses', 'الفاقد الفني والشبكة', 'Technical & grid losses', -0.2, '🧯', 'الفاقد يقلّل الطاقة الموصولة لا المطلوبة.', 'Losses reduce delivered energy, not demand.', { min: 0, max: 25, step: 1 }),
        percent('tariff', 'التعرفة', 'Tariff', -0.15, '🧾', 'رفع التعرفة يخفض الاستهلاك بمرونة سعرية جزئية.', 'A higher tariff reduces consumption with partial price elasticity.', { min: -30, max: 60, step: 5 }),
        seasonal(),
      ];
    case 'water':
      return [
        percent('demand', 'الطلب على المياه', 'Water demand', 0.5, '💧', 'يحرّك الحجم المطلوب والمنتج معًا.', 'Moves required and produced volume together.', { min: -40, max: 80, step: 5 }),
        percent('evaporation', 'الحرارة / التبخر', 'Heat / evaporation', 0.25, '🌡️', 'الحرّ يرفع الاستهلاك والتبخر في الشبكة.', 'Heat raises consumption and network evaporation.', { min: -30, max: 50, step: 5 }),
        percent('conservation', 'كفاءة الاستخدام', 'Use efficiency', -0.2, '🚰', 'ترشيد الاستهلاك يخفض الحجم المطلوب.', 'Conservation lowers required volume.', { min: -30, max: 30, step: 5 }),
        percent('leakage', 'التسرب / المياه غير المحتسبة', 'Leakage / non-revenue water', -0.2, '🕳️', 'التسرب يقلّل المياه الموصولة للعميل.', 'Leakage reduces water delivered to customers.', { min: 0, max: 30, step: 1 }),
        percent('tariff', 'التعرفة', 'Tariff', -0.1, '🧾', 'أثر سعري جزئي على الاستهلاك المنزلي.', 'Partial price effect on household demand.', { min: -30, max: 60, step: 5 }),
        seasonal(),
      ];
    case 'oil':
      return [
        percent('production', 'حجم الإنتاج', 'Production volume', 0.6, '🛢️', 'يحرّك البراميل والإيراد المتوقع.', 'Drives barrels and projected revenue.', { min: -40, max: 60, step: 5 }),
        percent('price', 'سعر البرميل', 'Crude price', 0.4, '📈', 'أثره على الإيراد موجب، وعلى الطلب العالمي سالب.', 'Positive on revenue, negative on global demand.', { min: -40, max: 60, step: 5 }),
        percent('exports', 'نسبة التصدير', 'Export share', 0.25, '🚢', 'الكمية المصدّرة من الإنتاج الكلي.', 'Share of output that is exported.', { min: -30, max: 40, step: 5 }),
        percent('downtime', 'التوقّف / الصيانة', 'Downtime / maintenance', -0.3, '🛠️', 'أيام التوقّف تُخصم من البراميل المتاحة.', 'Downtime days subtract from available barrels.', { min: 0, max: 30, step: 1 }),
        seasonal(),
      ];
    case 'gas':
      return [
        percent('volume', 'حجم الغاز', 'Gas volume', 0.55, '🔥', 'يحرّك الحجم المسلَّم والإيراد.', 'Drives delivered volume and revenue.', { min: -40, max: 70, step: 5 }),
        percent('price', 'سعر الغاز', 'Gas price', 0.35, '📈', 'أثر مباشر على قيمة الحجم نفسه.', 'Direct effect on the value of the same volume.', { min: -35, max: 60, step: 5 }),
        percent('capacity', 'سعة الأنبوب', 'Pipeline capacity', 0.2, '🧱', 'السقف الفيزيائي للتسليم في الفترة.', 'Physical delivery ceiling in the period.', { min: -20, max: 40, step: 5 }),
        percent('powerDemand', 'طلب قطاع الكهرباء', 'Power-sector demand', 0.2, '⚡', 'الغاز يحرّك توليد الكهرباء؛ طلبها ينتقل إليه.', 'Power generation demand passes through to gas.', { min: -30, max: 50, step: 5 }),
        percent('losses', 'الفاقد / الحرق', 'Losses / flaring', -0.15, '🧯', 'الفاقد يقلّل الحجم القابل للتسليم.', 'Losses reduce deliverable volume.', { min: 0, max: 20, step: 1 }),
        seasonal(),
      ];
    case 'renewables':
      return [
        percent('capacity', 'القدرة المركّبة', 'Installed capacity', 0.5, '🏗️', 'المشاريع الجديدة ترفع التوليد المتوقع.', 'New projects raise projected generation.', { min: -20, max: 80, step: 5 }),
        percent('resource', 'شمس / رياح (المورد)', 'Solar / wind resource', 0.35, '☀️', 'إشعاع أعلى أو رياح أقوى = توليد أكثر.', 'More irradiance or wind means more generation.', { min: -40, max: 40, step: 5 }),
        percent('capacityFactor', 'معامل القدرة', 'Capacity factor', 0.3, '📊', 'نسبة الساعات الفعلية إلى الساعات الممكنة.', 'Actual versus possible operating hours.', { min: -20, max: 30, step: 5 }),
        percent('curtailment', 'خفض التوليد القسري', 'Curtailment', -0.25, '✂️', 'قيود الشبكة تُهدر توليدًا كان ممكنًا.', 'Grid constraints waste otherwise possible generation.', { min: 0, max: 30, step: 1 }),
        percent('degradation', 'تدهور الألواح/التوربينات', 'Degradation', -0.1, '🪫', 'فقدان قدرة سنوي بسيط يتراكم.', 'Small annual capacity loss that compounds.', { min: 0, max: 15, step: 1 }),
        seasonal(),
      ];
    case 'energy':
      return [
        percent('activity', 'مستوى النشاط / الإنتاج', 'Activity / output', 0.5, '🏭', 'المصانع والأبنية تستهلك أكثر حين ينشط النشاط.', 'Factories and buildings consume more when activity rises.', { min: -40, max: 70, step: 5 }),
        percent('efficiency', 'كفاءة الطاقة', 'Energy efficiency', -0.35, '🔋', 'التحسّن يخفض الاستهلاك لنفس الناتج.', 'Efficiency lowers consumption for the same output.', { min: -40, max: 30, step: 5 }),
        percent('weather', 'الطقس / التبريد', 'Weather / cooling', 0.25, '🌡️', 'الحرّ يرفع استهلاك التكييف.', 'Heat raises cooling consumption.', { min: -30, max: 50, step: 5 }),
        percent('tariff', 'السعر / التعرفة', 'Price / tariff', -0.2, '🧾', 'أثر سعري عكسي على الكمية المستهلكة.', 'Inverse price effect on consumed quantity.', { min: -30, max: 60, step: 5 }),
        percent('losses', 'الفاقد', 'Losses', -0.15, '🧯', 'الفاقد يقلّل الطاقة المستفاد منها.', 'Losses reduce useful energy.', { min: 0, max: 25, step: 1 }),
        seasonal(),
      ];
    case 'sales':
      return [
        percent('demand', 'الطلب / الوحدات', 'Demand / units', 0.55, '📈', 'يحرّك الوحدات المتوقعة والإيراد.', 'Drives projected units and revenue.', { min: -50, max: 100, step: 5 }),
        percent('marketing', 'الإنفاق التسويقي', 'Marketing spend', 0.3, '📣', 'زيادة الإنفاق ترفع الطلب بعائد متناقص.', 'More spend lifts demand with diminishing return.', { min: -50, max: 100, step: 5 }),
        percent('price', 'السعر', 'Price', 0.15, '🏷️', 'أثره على الإيراد موجب، وعلى الوحدات سالب.', 'Positive on revenue, negative on units.', { min: -30, max: 30, step: 2 }),
        percent('returns', 'نسبة المرتجعات', 'Returns rate', -0.2, '↩️', 'المرتجع يخصم من الإيراد الصافي.', 'Returns subtract from net revenue.', { min: 0, max: 30, step: 1 }),
        seasonal(),
      ];
    default:
      return [
        percent('volume', 'حجم النشاط', 'Activity volume', 0.5, '📦', 'محرّك عام لحجم الأرقام المتوقعة.', 'Generic driver of projected volume.', { min: -50, max: 100, step: 5 }),
        percent('unitCost', 'الكلفة للوحدة', 'Unit cost', 0.25, '🧾', 'أثر على الكلفة المتوقعة.', 'Effect on projected cost.', { min: -30, max: 50, step: 5 }),
        percent('efficiency', 'الكفاءة التشغيلية (نقاط)', 'Operational efficiency (pts)', -0.2, '⚙️', 'التحسّن يخفض الكلفة أو يرفع المخرجات.', 'Improvement lowers cost or raises output.', { min: -20, max: 20, step: 2 }),
        seasonal(),
      ];
  }
}

function baselineFor(
  domain: ScenarioDomain,
  columns: ScenarioColumn[],
  numericColumns: ScenarioColumn[],
  rows: Array<Record<string, unknown>>
): ScenarioBaselineFact[] {
  const facts: ScenarioBaselineFact[] = [];
  // الأرقام من الأعمدة الرقمية فقط: عمود نصّي يُجمع يعطي صفرًا مضلّلًا.
  const numeric = (pattern: RegExp) => pick(numericColumns, pattern);
  const amountCol = numeric(/(amount|total|revenue|sales|إيراد|ايراد|مبلغ|قيمة|إجمالي|اجمالي|مبيع)/i);
  const priceCol = numeric(/(price|سعر)/i);
  const qtyCol = numeric(/(quantit|qty|units|كمية|وحدات)/i);
  const costCol = numeric(/(cost|freight|fee|تكلفة|شحن|أجرة|اجرة)/i);
  const delayCol = numeric(/(delay|late|تأخير|تأخر)/i);
  const stockCol = numeric(/(stock|inventory|مخزون)/i);
  const salaryCol = numeric(/(salary|راتب)/i);
  const statusCol = pick(columns, /(status|حالة|الحالة)/i);

  // قطاع الطاقة له أساس مختلف: الحجم بوحدته، الذروة بأقصى قيمة، الفاقد نسبةً،
  // والانبعاثات إجمالًا. الأرقام هنا مجموع/أقصى أعمدة المستخدم لا قيم مثبّتة.
  if (isEnergyDomain(domain)) {
    const volumeCol = numeric(
      /(consumption|consumed|usage|volume|production|output|kwh|mwh|m3|barrel|bbl|mmbtu|quantity|استهلاك|كمية|إنتاج|انتاج|حجم|برميل)/i
    );
    const loadCol = numeric(/(peak|load|demand|ذروة|حمل|طلب)/i);
    const lossCol = numeric(/(loss|leak|فاقد|تسرب|هدر)/i);
    const emissionCol = numeric(/(co2|emission|carbon|كربون|انبعاث)/i);
    const assetCol = pick(columns, /(meter|well|site|plant|facility|asset|عداد|بئر|محطة|موقع|منشأة)/i);
    // التعرفة لا تُسمّى «سعرًا» دائمًا، و«rate» تُلتقط من leak_rate/attrition_rate
    // فتُعرض نسبة تسرّب كأنها تعرفة — لذلك التعرفة تُطابق بالاسم الصريح فقط.
    const energyPriceCol = numeric(/(price|tariff|سعر|تعرفة)/i);

    if (volumeCol) {
      facts.push({
        labelAr: `إجمالي ${volumeCol}`,
        labelEn: `Total ${volumeCol}`,
        value: Math.round(sum(rows, volumeCol)),
        unit: unitFor(volumeCol),
      });
    }
    if (energyPriceCol) {
      facts.push({
        labelAr: `متوسط السعر/التعرفة (${energyPriceCol})`,
        labelEn: 'Average price/tariff',
        value: Number(average(rows, energyPriceCol).toFixed(2)),
      });
    }
    if (loadCol) {
      facts.push({
        labelAr: 'أعلى حمل/طلب مسجّل',
        labelEn: 'Peak load/demand',
        value: Math.round(max(rows, loadCol)),
        unit: unitFor(loadCol),
      });
    }
    if (lossCol) {
      facts.push({ labelAr: 'متوسط الفاقد/التسرب', labelEn: 'Average loss/leakage', value: Number(average(rows, lossCol).toFixed(2)) });
    }
    if (emissionCol) {
      facts.push({
        labelAr: 'إجمالي الانبعاثات',
        labelEn: 'Total emissions',
        value: Math.round(sum(rows, emissionCol)),
        unit: unitFor(emissionCol),
      });
    }
    if (assetCol) {
      facts.push({ labelAr: 'عدد المواقع/العدادات', labelEn: 'Assets/sites', value: distinct(rows, assetCol) });
    }
  } else {
    if (amountCol) facts.push({ labelAr: 'إجمالي المبلغ في بياناتك', labelEn: 'Total amount', value: Math.round(sum(rows, amountCol)) });
    if (priceCol) facts.push({ labelAr: 'متوسط السعر', labelEn: 'Average price', value: Number(average(rows, priceCol).toFixed(2)) });
    if (qtyCol) facts.push({ labelAr: 'إجمالي الوحدات', labelEn: 'Total units', value: Math.round(sum(rows, qtyCol)) });
    if (domain === 'logistics' && costCol) {
      facts.push({ labelAr: 'متوسط كلفة الشحنة', labelEn: 'Avg cost per shipment', value: Number(average(rows, costCol).toFixed(2)) });
      if (delayCol) facts.push({ labelAr: 'متوسط التأخير (أيام)', labelEn: 'Avg delay (days)', value: Number(average(rows, delayCol).toFixed(2)) });
    }
    if (domain === 'inventory' && stockCol) {
      facts.push({ labelAr: 'متوسط المخزون', labelEn: 'Average stock', value: Number(average(rows, stockCol).toFixed(2)) });
    }
    if (domain === 'hr' && salaryCol) {
      facts.push({ labelAr: 'متوسط الراتب', labelEn: 'Average salary', value: Number(average(rows, salaryCol).toFixed(2)) });
    }
    if (domain === 'support') {
      const idCol = pick(columns, /(ticket|id|تذكرة|رقم)/i);
      const tickets = idCol ? distinct(rows, idCol) : rows.length;
      if (tickets) facts.push({ labelAr: 'عدد التذاكر', labelEn: 'Tickets', value: tickets });
    }
    if (domain === 'marketing') {
      const clickCol = numeric(/(click|نقرة)/i);
      if (clickCol) facts.push({ labelAr: 'إجمالي النقرات', labelEn: 'Total clicks', value: Math.round(sum(rows, clickCol)) });
      if (costCol) facts.push({ labelAr: 'إجمالي الإنفاق', labelEn: 'Total spend', value: Math.round(sum(rows, costCol)) });
    }
    if (domain === 'sales' && statusCol) {
      const cancelled = rows.filter((row) => /(ملغ|مرتجع|cancel|return)/i.test(String(row[statusCol] ?? ''))).length;
      if (cancelled) {
        facts.push({
          labelAr: 'نسبة الطلبات الملغاة/المرتجعة',
          labelEn: 'Cancelled/returned share',
          value: Number(((cancelled / Math.max(1, rows.length)) * 100).toFixed(1)),
          unit: '%',
        });
      }
    }
  }
  facts.push({ labelAr: 'عدد الصفوف المحلَّلة', labelEn: 'Rows analysed', value: rows.length });
  return facts.slice(0, 6);
}

/** يبني الملف الكامل للمتحكمات من مجموعة البيانات النشطة. */
export function buildScenarioProfile(dataset: ScenarioDatasetLike | null | undefined): ScenarioProfile | null {
  const columns = dataset?.columns || [];
  if (!columns.length) return null;
  const rows = dataset?.data || [];
  const detection = detectScenarioDomain(columns);
  const domain = detection.domain;
  const meta = DOMAIN_META[domain];
  const numeric = columns.filter((column) => isNumericColumn(column, rows));
  const controls = controlsFor(domain);
  const warnings: string[] = [];

  if (domain === 'generic') {
    warnings.push('لم تُطابق أسماء الأعمدة نوعًا معروفًا (مبيعات/لوجستيات/مخزون/…). استُخدم السيناريو العام — يمكنك تسمية الأعمدة بدلالة نشاطك لتُولَّد متحكمات أدق.');
  }
  if (!numeric.length) {
    warnings.push('لا يوجد عمود رقمي واضح: التنبؤ قد لا يُنتج قيمة قابلة للتفسير.');
  }
  if (rows.length < 6) {
    warnings.push('الصفوف قليلة (أقل من 6): خط الاتجاه سيكون حساسًا جدًّا، وقرّاء الأرقام المتوقعة يجب أن يعرفوا ذلك.');
  }

  return {
    domain,
    labelAr: meta.labelAr,
    labelEn: meta.labelEn,
    confidence: detection.confidence,
    signals: detection.signals,
    controls,
    baseline: baselineFor(domain, columns, numeric, rows),
    warnings,
    assumptions: [
      `المتحكمات وُلّدت من نوع البيانات «${meta.labelAr}» (ثقة ${detection.confidence === 'high' ? 'عالية' : detection.confidence === 'medium' ? 'متوسطة' : 'منخفضة'}).`,
      'أوزان المحرّكات افتراضات معلنة لا معاملات مقدّرة من بياناتك: تُستخدم للمقارنة الاتجاهية وبحث الحساسية، لا كتنبؤ مُثبت.',
      'الأثر مركّب ضربيًّا (كل محرّك يضرب العامل النهائي)، فالتفاعلات المفرطة تُبالغ في الأثر عند تحريك كل المحرّكات معًا.',
      ...(isEnergyDomain(domain)
        ? [
            'محرّكات الطاقة (الطلب، الطقس، الفاقد، التعرفة، القدرة) افتراضات قطاعية معلنة؛ اربط عمود طقس أو تعرفة حقيقيًا لاحقًا لمعايرتها من بياناتك.',
          ]
        : []),
    ],
  };
}

/** القيم المحايدة — تُستخدم في «إعادة تعيين» وعند تبديل المجموعة. */
export function scenarioDefaults(profile: ScenarioProfile | null): Record<string, number> {
  if (!profile) return {};
  return Object.fromEntries(profile.controls.map((control) => [control.key, control.default]));
}

export interface ScenarioApplication {
  /** العامل المضروب في القيم المتوقعة. */
  factor: number;
  /** سطر لكل محرّك: ماذا أدخلت وماذا فعل. */
  lines: string[];
}

/** يطبّق قيم المتحكمات على عامل التنبؤ، ويشرح كل مساهمة. */
export function applyScenarioControls(
  profile: ScenarioProfile | null,
  values: Record<string, number>
): ScenarioApplication {
  if (!profile) return { factor: 1, lines: [] };
  let factor = 1;
  const lines: string[] = [];
  for (const control of profile.controls) {
    const raw = values[control.key];
    const value = Number.isFinite(raw) ? raw : control.default;
    if (control.scale === 'multiplier') {
      factor *= value;
      lines.push(`${control.labelAr}: ×${value} → ×${value.toFixed(2)} على التوقعات`);
      continue;
    }
    const delta = (value / 100) * control.weight;
    factor *= 1 + delta;
    lines.push(
      `${control.labelAr} ${value > 0 ? '+' : ''}${value}% → ${delta >= 0 ? '+' : ''}${(delta * 100).toFixed(1)}% على التوقعات`
    );
  }
  if (!Number.isFinite(factor) || factor < 0) factor = 0;
  return { factor: Number(factor.toFixed(4)), lines };
}

/** تنسيق قيمة المتحكم للعرض. */
export function formatControlValue(control: ScenarioControl, value: number): string {
  if (control.scale === 'multiplier') return `${value.toFixed(1)}x`;
  if (control.scale === 'days') return `${value} يوم`;
  return `${value > 0 ? '+' : ''}${value}%`;
}
