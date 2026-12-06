import { describe, expect, it } from 'vitest';
import { bindingChanges, buildScenarioModel, type ScenarioModel } from '../scenarios';

const model: ScenarioModel = {
  direction: 'max',
  objectiveTerms: [
    { variable: 'laptop', coefficient: 100 },
    { variable: 'phone', coefficient: 60 },
  ],
  variables: [{ key: 'laptop' }, { key: 'phone' }],
  requirements: [
    { id: 'r1', label: 'ساعات التجميع', op: '<=', rhs: 1200, terms: [{ variable: 'laptop', coefficient: 3 }] },
    { id: 'r2', label: 'أدنى هواتف', op: '>=', rhs: 150, terms: [{ variable: 'phone', coefficient: 1 }] },
    { id: 'r3', label: 'مطابقة', op: '=', rhs: 10, terms: [{ variable: 'phone', coefficient: 1 }] },
  ],
};

describe('buildScenarioModel', () => {
  it('reduces only the available (<=) requests for less capacity', () => {
    const scenario = buildScenarioModel(model, 'capacity_down', 10);
    expect(scenario.requirements.map(r => r.rhs)).toEqual([1080, 150, 10]);
    expect(scenario.objectiveTerms).toEqual(model.objectiveTerms);
  });

  it('raises only the required (>=) requests for higher demand', () => {
    const scenario = buildScenarioModel(model, 'demand_up', 10);
    expect(scenario.requirements.map(r => r.rhs)).toEqual([1200, 165, 10]);
  });

  it('scales objective coefficients only for a thinner margin', () => {
    const scenario = buildScenarioModel(model, 'margin_down', 5);
    expect(scenario.objectiveTerms.map(t => t.coefficient)).toEqual([95, 57]);
    expect(scenario.requirements).toEqual(model.requirements);
  });

  it('does not mutate the original model', () => {
    buildScenarioModel(model, 'capacity_down', 25);
    expect(model.requirements[0].rhs).toBe(1200);
  });
});

describe('bindingChanges', () => {
  it('names requests that became binding or were released', () => {
    const changes = bindingChanges(
      [
        { id: 'r1', label: 'ساعات التجميع', binding: true },
        { id: 'r2', label: 'أدنى هواتف', binding: false },
      ],
      [
        { id: 'r1', label: 'ساعات التجميع', binding: false },
        { id: 'r2', label: 'أدنى هواتف', binding: true },
      ],
    );
    expect(changes).toEqual({ newlyBinding: ['أدنى هواتف'], released: ['ساعات التجميع'] });
  });

  it('reports nothing when binding status is unchanged', () => {
    expect(bindingChanges(
      [{ id: 'r1', label: 'a', binding: true }],
      [{ id: 'r1', label: 'a', binding: true }],
    )).toEqual({ newlyBinding: [], released: [] });
  });
});
