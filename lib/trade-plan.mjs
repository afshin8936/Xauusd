const tradeCounts = [3, 4];
const units = ['USD', 'percent'];
const positive = value => Number.isFinite(value) && value > 0;
const inDollars = (value, unit, capital) => unit === 'percent' ? (value / 100) * capital : value;

function validContract(contract) {
  return contract?.currency === 'USD' &&
    [contract.size, contract.min, contract.max, contract.step].every(positive) &&
    contract.max >= contract.min && Number.isSafeInteger(Math.floor((contract.max - contract.min) / contract.step));
}

function lotAtBoundary(volume, contract, round) {
  const { min, max, step } = contract;
  const increments = (volume - min) / step;
  // Tolerate floating-point noise at exact volume steps.
  const steps = round === 'up' ? Math.ceil(increments - 1e-9) : Math.floor(increments + 1e-9);
  const maxSteps = Math.floor((max - min) / step + 1e-9);
  const allowedSteps = Math.max(0, Math.min(steps, maxSteps));
  return Number((min + allowedSteps * step).toPrecision(14));
}

export function planTrade({ capital, goal, goalUnit, limit, limitUnit, stopDistance, targetDistance, cost, contract }) {
  if (![capital, goal, limit].every(positive) || !units.includes(goalUnit) || !units.includes(limitUnit) ||
      !Number.isFinite(cost) || cost < 0 ||
      ![stopDistance, targetDistance].every(value => value == null || positive(value))) return { issue: 'input' };

  const dailyGoal = inDollars(goal, goalUnit, capital);
  const dailyLimit = inDollars(limit, limitUnit, capital);
  if (!positive(dailyGoal) || !positive(dailyLimit)) return { issue: 'input' };
  if (dailyLimit > capital) return { issue: 'capital' };

  const hasContract = validContract(contract);
  const lossPerLot = hasContract && stopDistance != null ? (stopDistance + cost) * contract.size : null;
  const profitPerLot = hasContract && targetDistance != null ? (targetDistance - cost) * contract.size : null;
  const rows = tradeCounts.map(count => {
    const budget = dailyLimit / count;
    const goalPerTrade = dailyGoal / count;
    const riskVolume = lossPerLot == null ? null : budget / lossPerLot;
    const maxLots = riskVolume == null ? null : riskVolume < contract.min - contract.step * 1e-9 ?
      0 : lotAtBoundary(Math.min(contract.max, riskVolume), contract, 'down');
    let goalLots = null;
    if (profitPerLot > 0) {
      const raw = goalPerTrade / profitPerLot;
      const candidate = lotAtBoundary(Math.min(raw, contract.max), contract, 'up');
      if (candidate * profitPerLot >= goalPerTrade - 1e-9) goalLots = candidate;
    }

    const lossAtMax = maxLots > 0 ? maxLots * lossPerLot : null;
    const profitAtMax = maxLots > 0 && profitPerLot != null ? maxLots * profitPerLot : null;
    const winsAtMax = profitAtMax > 0 ?
      Math.max(1, Math.ceil((dailyGoal + count * lossAtMax) / (profitAtMax + lossAtMax) - 1e-9)) : null;
    return { count, budget, goalPerTrade, maxLots, goalLots, winsAtMax };
  });
  return { dailyGoal, dailyLimit, hasContract, targetCoversCost: targetDistance == null || targetDistance > cost, rows };
}
