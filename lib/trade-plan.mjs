export const PLAN_LOTS = 0.01;

export function planTrade({ capital, goal, goalUnit, limit, limitUnit, entry, stop, target, cost, contract }) {
  if (!contract || contract.currency !== 'USD' || !Number.isFinite(contract.size) || contract.size <= 0 ||
      !Number.isFinite(contract.step) || contract.step <= 0 || !Number.isFinite(contract.min) ||
      !Number.isFinite(contract.max)) return { issue: 'contract' };
  const increments = (PLAN_LOTS - contract.min) / contract.step;
  if (PLAN_LOTS + 1e-8 < contract.min || PLAN_LOTS - 1e-8 > contract.max ||
      Math.abs(increments - Math.round(increments)) > 1e-7) return { issue: 'volume' };
  if (![capital, goal, limit, entry, stop, target].every(value => Number.isFinite(value) && value > 0) ||
      !Number.isFinite(cost) || cost < 0 || !['USD', 'percent'].includes(goalUnit) ||
      !['USD', 'percent'].includes(limitUnit)) return { issue: 'input' };
  const direction = Math.sign(target - entry);
  if (!direction || (entry - stop) * direction <= 0) return { issue: 'levels' };
  const ounces = contract.size * PLAN_LOTS;
  const win = (Math.abs(target - entry) - cost) * ounces;
  const loss = (Math.abs(stop - entry) + cost) * ounces;
  const dailyGoal = goalUnit === 'percent' ? capital * goal / 100 : goal;
  const dailyLimit = limitUnit === 'percent' ? capital * limit / 100 : limit;
  if (dailyLimit > capital) return { issue: 'capital' };
  const maxLosses = Math.floor(dailyLimit / loss + 1e-9);
  const requiredWins = win > 0 ? Math.ceil(dailyGoal / win - 1e-9) : null;
  return { direction, ounces, win, loss, dailyGoal, dailyLimit, maxLosses, requiredWins };
}
