/**
 * اختبارات متحكمات السيناريو المولّدة من نوع البيانات: الكشف، توليد المتحكمات،
 * الأساس من الأرقام، وعامل التنبؤ المركّب.
 */
import { describe, expect, it } from 'vitest';
import {
  applyScenarioControls,
  buildScenarioProfile,
  detectScenarioDomain,
  formatControlValue,
  scenarioDefaults,
} from '../utils/scenarioControls';

const salesColumns = [
  { name: 'order_id', type: 'integer' },
  { name: 'city', type: 'string' },
  { name: 'quantity', type: 'integer' },
  { name: 'unit_price', type: 'float' },
  { name: 'total_amount', type: 'float' },
  { name: 'status', type: 'string' },
];

const salesRows = [
  { order_id: 1, city: 'دمشق', quantity: 4, unit_price: 100, total_amount: 400, status: 'مكتمل' },
  { order_id: 2, city: 'حلب', quantity: 2, unit_price: 100, total_amount: 200, status: 'ملغي' },
  { order_id: 3, city: 'حمص', quantity: 6, unit_price: 100, total_amount: 600, status: 'مكتمل' },
  { order_id: 4, city: 'دمشق', quantity: 1, unit_price: 100, total_amount: 100, status: 'مكتمل' },
  { order_id: 5, city: 'حلب', quantity: 3, unit_price: 100, total_amount: 300, status: 'مكتمل' },
  { order_id: 6, city: 'حماة', quantity: 5, unit_price: 100, total_amount: 500, status: 'مكتمل' },
];

const logisticsColumns = [
  { name: 'shipment_id', type: 'integer' },
  { name: 'carrier', type: 'string' },
  { name: 'route', type: 'string' },
  { name: 'freight_cost', type: 'float' },
  { name: 'delay_days', type: 'float' },
  { name: 'warehouse', type: 'string' },
];

const logisticsRows = [
  { shipment_id: 1, carrier: 'A', route: 'دمشق-حلب', freight_cost: 120, delay_days: 0, warehouse: 'W1' },
  { shipment_id: 2, carrier: 'B', route: 'حمص-دمشق', freight_cost: 180, delay_days: 2, warehouse: 'W2' },
  { shipment_id: 3, carrier: 'A', route: 'حلب-دمشق', freight_cost: 150, delay_days: 1, warehouse: 'W1' },
];

describe('scenarioControls — كشف نوع البيانات', () => {
  it('يميّز بيانات المبيعات عن اللوجستيات', () => {
    expect(detectScenarioDomain(salesColumns).domain).toBe('sales');
    expect(detectScenarioDomain(logisticsColumns).domain).toBe('logistics');
  });

  it('يعيد عامًّا حين لا تُطابق الأعمدة نوعًا معروفًا', () => {
    const detection = detectScenarioDomain([{ name: 'x1', type: 'float' }, { name: 'x2', type: 'string' }]);
    expect(detection.domain).toBe('generic');
    expect(detection.confidence).toBe('low');
  });

  it('يسمّي الأعمدة التي رجّحت النوع', () => {
    expect(detectScenarioDomain(salesColumns).signals).toContain('quantity');
    expect(detectScenarioDomain(logisticsColumns).signals).toContain('freight_cost');
  });
});

describe('scenarioControls — توليد المتحكمات', () => {
  const sales = buildScenarioProfile({ columns: salesColumns, data: salesRows })!;
  const logistics = buildScenarioProfile({ columns: logisticsColumns, data: logisticsRows })!;

  it('يولّد متحكمات المبيعات لا متحكمات الشحن', () => {
    const keys = sales.controls.map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(['demand', 'marketing', 'price', 'returns', 'seasonal']));
    expect(sales.labelAr).toBe('مبيعات');
    expect(sales.controls.find((c) => c.key === 'price')?.weight).toBe(0.15);
  });

  it('يولّد متحكمات لوجستية مختلفة تمامًا', () => {
    const keys = logistics.controls.map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(['volume', 'freight', 'fuel', 'onTime', 'capacity']));
    expect(keys).not.toContain('price');
    expect(logistics.labelAr).toBe('لوجستيات وشحن');
  });

  it('يستخرج الأساس من أرقام المجموعة لا من قيم مثبّتة', () => {
    const total = sales.baseline.find((f) => f.labelEn === 'Total amount');
    expect(total?.value).toBe(2100);
    const cancelled = sales.baseline.find((f) => f.labelEn === 'Cancelled/returned share');
    expect(cancelled?.value).toBeCloseTo(16.7, 1);
    const freight = logistics.baseline.find((f) => f.labelEn === 'Avg cost per shipment');
    expect(freight?.value).toBe(150);
  });

  it('ينبّه حين يُستخدم السيناريو العام أو حين تقلّ الصفوف', () => {
    const generic = buildScenarioProfile({ columns: [{ name: 'x1', type: 'float' }], data: [] })!;
    expect(generic.warnings.join(' ')).toMatch(/السيناريو العام/);
    expect(generic.warnings.join(' ')).toMatch(/الصفوف قليلة/);
  });
});

describe('scenarioControls — عامل التنبؤ', () => {
  const sales = buildScenarioProfile({ columns: salesColumns, data: salesRows })!;

  it('القيم المحايدة تعطي عاملًا 1 — لا أثر مخترع', () => {
    const defaults = scenarioDefaults(sales);
    expect(Object.values(defaults).every((v) => v === 0 || v === 1)).toBe(true);
    const applied = applyScenarioControls(sales, defaults);
    expect(applied.factor).toBe(1);
  });

  it('يطبّق وزن كل محرّك ويشرح مساهمته', () => {
    const applied = applyScenarioControls(sales, { price: 10, demand: 20, marketing: 0, returns: 0, seasonal: 1 });
    // الأثر مركّب ضربيًّا: (1 + 0.10×0.15) × (1 + 0.20×0.55) = 1.015 × 1.11
    expect(applied.factor).toBeCloseTo(1.12665, 4);
    expect(applied.lines.join(' ')).toContain('السعر');
    expect(applied.lines.join(' ')).toContain('+1.5%');
  });

  it('الموسمية تضرب العامل ولا تُجمع', () => {
    const applied = applyScenarioControls(sales, { price: 0, demand: 0, marketing: 0, returns: 0, seasonal: 1.4 });
    expect(applied.factor).toBe(1.4);
  });

  it('ينسّق القيم حسب نوع المتحكم', () => {
    const control = sales.controls.find((c) => c.key === 'price')!;
    expect(formatControlValue(control, 5)).toBe('+5%');
    expect(formatControlValue(control, -5)).toBe('-5%');
    expect(formatControlValue(sales.controls.find((c) => c.key === 'seasonal')!, 1.2)).toBe('1.2x');
  });
});

// ---------------------------------------------------------------------------
// أنواع الطاقة: كهرباء، مياه، نفط، غاز، متجدّدة، استهلاك
// ---------------------------------------------------------------------------

const electricityColumns = [
  { name: 'meter_id', type: 'string' },
  { name: 'kwh_consumed', type: 'float' },
  { name: 'peak_load_mw', type: 'float' },
  { name: 'tariff', type: 'float' },
  { name: 'region', type: 'string' },
];
const electricityRows = [
  { meter_id: 'M1', kwh_consumed: 100, peak_load_mw: 40, tariff: 0.2, region: 'دمشق' },
  { meter_id: 'M2', kwh_consumed: 200, peak_load_mw: 60, tariff: 0.25, region: 'حلب' },
  { meter_id: 'M3', kwh_consumed: 300, peak_load_mw: 80, tariff: 0.3, region: 'حمص' },
];

const waterColumns = [
  { name: 'reservoir_level', type: 'float' },
  { name: 'm3_produced', type: 'float' },
  { name: 'leak_rate', type: 'float' },
  { name: 'region', type: 'string' },
];
const waterRows = [
  { reservoir_level: 80, m3_produced: 10, leak_rate: 5, region: 'شمال' },
  { reservoir_level: 70, m3_produced: 20, leak_rate: 10, region: 'جنوب' },
  { reservoir_level: 60, m3_produced: 30, leak_rate: 15, region: 'شرق' },
];

const oilColumns = [
  { name: 'well_id', type: 'string' },
  { name: 'barrel_production', type: 'float' },
  { name: 'crude_price', type: 'float' },
  { name: 'refinery', type: 'string' },
];
const oilRows = [
  { well_id: 'W1', barrel_production: 1000, crude_price: 70, refinery: 'حمص' },
  { well_id: 'W2', barrel_production: 2000, crude_price: 75, refinery: 'بانياس' },
  { well_id: 'W3', barrel_production: 3000, crude_price: 80, refinery: 'حمص' },
];

const gasColumns = [
  { name: 'pipeline_id', type: 'string' },
  { name: 'lng_volume', type: 'float' },
  { name: 'mmbtu', type: 'float' },
  { name: 'pressure', type: 'float' },
];
const gasRows = [
  { pipeline_id: 'P1', lng_volume: 500, mmbtu: 25, pressure: 60 },
  { pipeline_id: 'P2', lng_volume: 700, mmbtu: 35, pressure: 55 },
];

const renewablesColumns = [
  { name: 'solar_irradiance', type: 'float' },
  { name: 'wind_speed', type: 'float' },
  { name: 'turbine_output', type: 'float' },
  { name: 'capacity_factor', type: 'float' },
];
const renewablesRows = [
  { solar_irradiance: 5.2, wind_speed: 7, turbine_output: 400, capacity_factor: 0.31 },
  { solar_irradiance: 6.1, wind_speed: 9, turbine_output: 520, capacity_factor: 0.38 },
];

const energyColumns = [
  { name: 'energy_consumption', type: 'float' },
  { name: 'co2_emissions', type: 'float' },
  { name: 'sector', type: 'string' },
  { name: 'month', type: 'date' },
];
const energyRows = [
  { energy_consumption: 100, co2_emissions: 40, sector: 'صناعة', month: '2024-01' },
  { energy_consumption: 200, co2_emissions: 70, sector: 'نقل', month: '2024-02' },
  { energy_consumption: 300, co2_emissions: 90, sector: 'مبانٍ', month: '2024-03' },
];

describe('scenarioControls — كشف أنواع الطاقة', () => {
  it('يميّز الكهرباء والمياه والنفط والغاز والمتجدّدة والاستهلاك', () => {
    expect(detectScenarioDomain(electricityColumns).domain).toBe('electricity');
    expect(detectScenarioDomain(waterColumns).domain).toBe('water');
    expect(detectScenarioDomain(oilColumns).domain).toBe('oil');
    expect(detectScenarioDomain(gasColumns).domain).toBe('gas');
    expect(detectScenarioDomain(renewablesColumns).domain).toBe('renewables');
    expect(detectScenarioDomain(energyColumns).domain).toBe('energy');
  });

  it('لا يخطف «السعر» بيانات النفط إلى المبيعات ولا «kWh» إلى الطاقة العامة', () => {
    expect(detectScenarioDomain([{ name: 'crude_price' }]).domain).toBe('oil');
    expect(detectScenarioDomain([{ name: 'kwh_consumed' }]).domain).toBe('electricity');
    expect(detectScenarioDomain([{ name: 'm3_produced' }]).domain).toBe('water');
    // عمود نفط واحد + عمود سعر: النفط يفوز لأن إشارته المتخصّصة أسبق.
    const mixed = detectScenarioDomain([
      { name: 'barrel_production' },
      { name: 'crude_price' },
      { name: 'order_id' },
    ]);
    expect(mixed.domain).toBe('oil');
  });
});

describe('scenarioControls — متحكمات الطاقة المولّدة', () => {
  const electricity = buildScenarioProfile({ columns: electricityColumns, data: electricityRows })!;
  const water = buildScenarioProfile({ columns: waterColumns, data: waterRows })!;
  const oil = buildScenarioProfile({ columns: oilColumns, data: oilRows })!;
  const gas = buildScenarioProfile({ columns: gasColumns, data: gasRows })!;
  const renewables = buildScenarioProfile({ columns: renewablesColumns, data: renewablesRows })!;
  const energy = buildScenarioProfile({ columns: energyColumns, data: energyRows })!;

  it('لكل نوع متحكماته الخاصة لا متحكمات المبيعات', () => {
    expect(electricity.controls.map((c) => c.key)).toEqual(
      expect.arrayContaining(['demand', 'cooling', 'efficiency', 'losses', 'tariff', 'seasonal'])
    );
    expect(water.controls.map((c) => c.key)).toEqual(
      expect.arrayContaining(['demand', 'evaporation', 'conservation', 'leakage', 'tariff', 'seasonal'])
    );
    expect(oil.controls.map((c) => c.key)).toEqual(expect.arrayContaining(['production', 'price', 'exports', 'downtime']));
    expect(gas.controls.map((c) => c.key)).toEqual(expect.arrayContaining(['volume', 'price', 'capacity', 'powerDemand']));
    expect(renewables.controls.map((c) => c.key)).toEqual(
      expect.arrayContaining(['capacity', 'resource', 'capacityFactor', 'curtailment'])
    );
    expect(energy.controls.map((c) => c.key)).toEqual(expect.arrayContaining(['activity', 'efficiency', 'weather', 'tariff']));
    for (const profile of [electricity, water, oil, gas, renewables, energy]) {
      expect(profile.controls.map((c) => c.key)).not.toContain('marketing');
      expect(profile.controls.map((c) => c.key)).not.toContain('returns');
      expect(profile.controls.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('يستخرج أساس الطاقة بوحدته: kWh/الذروة/الفاقد/الانبعاثات', () => {
    const total = electricity.baseline.find((f) => f.labelEn.startsWith('Total kwh'));
    expect(total?.value).toBe(600);
    expect(total?.unit).toBe(' kWh');
    const peak = electricity.baseline.find((f) => f.labelEn === 'Peak load/demand');
    expect(peak?.value).toBe(80);
    const assets = electricity.baseline.find((f) => f.labelEn === 'Assets/sites');
    expect(assets?.value).toBe(3);
    const tariff = electricity.baseline.find((f) => f.labelEn === 'Average price/tariff');
    expect(tariff?.value).toBeCloseTo(0.25, 4);

    const waterVolume = water.baseline.find((f) => f.labelEn.startsWith('Total m3'))!;
    expect(waterVolume.value).toBe(60);
    expect(waterVolume.unit).toBe(' m³');
    expect(water.baseline.find((f) => f.labelEn === 'Average loss/leakage')?.value).toBe(10);

    expect(oil.baseline.find((f) => f.labelEn.startsWith('Total barrel'))?.value).toBe(6000);
    expect(oil.baseline.find((f) => f.labelEn === 'Average price/tariff')?.value).toBe(75);

    expect(gas.baseline.find((f) => f.labelEn.startsWith('Total lng'))?.value).toBe(1200);
    expect(renewables.baseline.find((f) => f.labelEn.startsWith('Total turbine'))?.value).toBe(920);

    const emissions = energy.baseline.find((f) => f.labelEn === 'Total emissions')!;
    expect(emissions.value).toBe(200);
    expect(emissions.unit).toBe(' tCO₂');
  });

  it('القيم المحايدة تعطي عاملًا 1 لكل نوع وكل الأوزان معلنة', () => {
    for (const profile of [electricity, water, oil, gas, renewables, energy]) {
      const applied = applyScenarioControls(profile, scenarioDefaults(profile));
      expect(applied.factor).toBe(1);
      expect(profile.controls.every((control) => Number.isFinite(control.weight))).toBe(true);
    }
  });

  it('لا يقرأ «rate» في عمود التسرّب كتعرفة، ولا يجمع عمودًا نصيًا', () => {
    // leak_rate كان يُطابق نمط السعر فيُعرض متوسط تسرّب باسم «متوسط السعر/التعرفة».
    expect(water.baseline.some((fact) => fact.labelEn === 'Average price/tariff')).toBe(false);

    const mixed = buildScenarioProfile({
      columns: [
        { name: 'price_band', type: 'string' },
        { name: 'total_amount', type: 'float' },
      ],
      data: [
        { price_band: 'مرتفع', total_amount: 100 },
        { price_band: 'منخفض', total_amount: 200 },
      ],
    })!;
    expect(mixed.baseline.some((fact) => fact.labelEn === 'Average price')).toBe(false);
    expect(mixed.baseline.find((fact) => fact.labelEn === 'Total amount')?.value).toBe(300);
    expect(mixed.baseline.filter((fact) => fact.labelEn === 'Rows analysed')).toHaveLength(1);
  });

  it('يعلن أن محرّكات الطاقة افتراضات قطاعية لا معاملات مقدّرة', () => {
    const sales = buildScenarioProfile({ columns: salesColumns, data: salesRows })!;
    expect(electricity.assumptions.join(' ')).toMatch(/محرّكات الطاقة/);
    expect(electricity.assumptions.join(' ')).toMatch(/افتراضات قطاعية/);
    expect(sales.assumptions.join(' ')).not.toMatch(/محرّكات الطاقة/);
  });
});
