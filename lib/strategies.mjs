export const entryStrategies = {
  pullback: 'پولبک در روند',
  breakout: 'شکست محدوده',
};

export const quarterStrategies = { combined: 'برآیند استراتژی‌ها', ...entryStrategies, nodeHunt: 'هانت گره (آزمایشی)' };

export const minuteStrategy = 'scalpM1';
export const strategies = { ...quarterStrategies, [minuteStrategy]: 'شکست کوتاه‌مدت (آزمایشی)' };
export const strategyTimeframe = id => id === minuteStrategy ? '1m' : '15m';
export const signalTimeframes = { '15m': '۱۵ دقیقه', '1m': '۱ دقیقه' };
