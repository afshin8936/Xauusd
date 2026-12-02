import test from 'node:test';
import assert from 'node:assert/strict';
import { planTrade } from './trade-plan.mjs';

const input = {
  capital: 100, goal: 30, goalUnit: 'percent', limit: 9, limitUnit: 'USD',
  entry: 2200, stop: 2197.6, target: 2205.6, cost: .6,
  contract: { size: 100, currency: 'USD', min: .01, max: 100, step: .01 },
};

test('converts contract size and computes conditional counts from both units', () => {
  const long = planTrade(input);
  assert.equal(long.ounces, 1);
  assert.equal(long.dailyGoal, 30);
  assert.equal(long.dailyLimit, 9);
  assert.equal(long.requiredWins, 6);
  assert.equal(long.maxLosses, 3);
  assert.equal(planTrade({ ...input, target: 2194.4, stop: 2202.4 }).requiredWins, 6);
  assert.equal(planTrade({ ...input, limit: 2 }).maxLosses, 0);
});

test('handles unsupported lots, invalid stops and trades with no net profit', () => {
  assert.equal(planTrade({ ...input, contract: { ...input.contract, min: .1 } }).issue, 'volume');
  assert.equal(planTrade({ ...input, stop: 2205 }).issue, 'levels');
  assert.equal(planTrade({ ...input, target: 2200.2 }).requiredWins, null);
  assert.equal(planTrade({ ...input, limit: 150 }).issue, 'capital');
});
