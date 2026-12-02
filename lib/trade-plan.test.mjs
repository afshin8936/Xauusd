import test from 'node:test';
import assert from 'node:assert/strict';
import { planTrade } from './trade-plan.mjs';

const input = {
  capital: 1200, goal: 30, goalUnit: 'percent', limit: 30, limitUnit: 'percent',
  stopDistance: 4.4, targetDistance: 5.6, cost: .6,
  contract: { size: 100, currency: 'USD', min: .01, max: 100, step: .01 },
};

test('splits the daily budget without needing a broker or price inputs', () => {
  const plan = planTrade({ ...input, stopDistance: null, targetDistance: null, contract: null });
  assert.equal(plan.dailyGoal, 360);
  assert.equal(plan.dailyLimit, 360);
  assert.deepEqual(plan.rows.map(row => [row.count, row.budget, row.goalPerTrade, row.maxLots]), [
    [3, 120, 120, null], [4, 90, 90, null],
  ]);
});

test('rounds risk down and goal up and checks whether the daily target fits', () => {
  const plan = planTrade(input);
  assert.deepEqual(plan.rows.map(row => [row.maxLots, row.goalLots, row.winsAtMax]), [
    [.24, .24, 3], [.18, .18, 4],
  ]);
  const mismatch = planTrade({ ...input, stopDistance: 5, targetDistance: 5 });
  assert.deepEqual(mismatch.rows.map(row => [row.maxLots, row.goalLots]), [[.21, .28], [.16, .21]]);
  assert.ok(mismatch.rows.every(row => row.winsAtMax > row.count));
});

test('respects contract limits and independently handles missing distances and costs', () => {
  const minimum = planTrade({ ...input, contract: { ...input.contract, min: 1 } });
  assert.ok(minimum.rows.every(row => row.maxLots === 0));
  const maximum = planTrade({ ...input, contract: { ...input.contract, max: .15 } });
  assert.ok(maximum.rows.every(row => row.maxLots === .15 && row.goalLots == null));
  const offStep = planTrade({ ...input, contract: { ...input.contract, max: .155 } });
  assert.ok(offStep.rows.every(row => row.maxLots === .15 && row.goalLots == null));
  const stopOnly = planTrade({ ...input, targetDistance: null, limit: 90, limitUnit: 'USD' });
  assert.equal(stopOnly.rows[0].maxLots, .06);
  assert.equal(stopOnly.rows[0].goalLots, null);
  const unprofitable = planTrade({ ...input, targetDistance: .5 });
  assert.equal(unprofitable.targetCoversCost, false);
  assert.ok(unprofitable.rows.every(row => row.goalLots == null && row.winsAtMax == null));
  assert.equal(planTrade({ ...input, limit: 150 }).issue, 'capital');
});
