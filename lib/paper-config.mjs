export function configuredPaperCost() {
  const cost = Number(process.env.PAPER_COST_PER_OUNCE ?? '0.6');
  return Number.isFinite(cost) && cost >= 0 && cost <= 100 ? cost : 0.6;
}
