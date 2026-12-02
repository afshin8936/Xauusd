export const entryStrategies = {
  pullback: 'پولبک در روند',
  breakout: 'شکست محدوده',
};

export const quarterStrategies = { combined: 'برآیند استراتژی‌ها', ...entryStrategies, nodeHunt: 'هانت گره (آزمایشی)' };

export const signalTimeframes = { '5m': '۵ دقیقه', '10m': '۱۰ دقیقه', '15m': '۱۵ دقیقه' };
export const strategyByFrame = { '5m': 'breakoutM5', '10m': 'breakoutM10', '15m': 'combined' };
export const strategies = { breakoutM5: 'شکست محدودهٔ ۵ دقیقه', breakoutM10: 'شکست محدودهٔ ۱۰ دقیقه', combined: 'ستاپ روند ۱۵ دقیقه' };
export const strategyTimeframe = id => Object.keys(strategyByFrame).find(frame => strategyByFrame[frame] === id) ?? '15m';
