import { MINUTE, QUARTER, marketData } from './data.mjs';
import { analyze } from './engine.mjs';
import { marketCalendar, NEWS_WINDOW } from './market-calendar.mjs';
import { assertMT5Clock, closedMT5Bars, readMT5, usesMT5 } from './mt5-bridge.mjs';
import { recordSignals, settleTrades } from './paper-ledger.mjs';
import { configuredPaperCost } from './paper-config.mjs';
import { scalpSignals } from './scalp.mjs';
import { minuteStrategy } from './strategies.mjs';
import { readPaper, updatePaper } from './paper-store.mjs';

const workerKey = Symbol.for('xau-gold-desk.paper-worker');

export function paperStatus() {
  return globalThis[workerKey]?.status ?? { state: 'starting', checkedAt: null };
}

export function startPaperWorker() {
  if (!usesMT5() || globalThis[workerKey]) return;
  const worker = { status: { state: 'starting', checkedAt: null }, evaluated: 0 };
  globalThis[workerKey] = worker;
  const cost = configuredPaperCost();

  async function cycle() {
    try {
      const now = Date.now();
      const minute = await readMT5('minute');
      if (typeof minute.symbol !== 'string' || !minute.symbol) {
        worker.status = { state: 'bridge-version', checkedAt: now };
        return;
      }
      assertMT5Clock(minute.tickTime, now);
      const bars = closedMT5Bars(minute.gold, MINUTE, now);
      // Resolve existing positions even when new entries are paused.
      if (!(await updatePaper(state => settleTrades(state.trades, bars, now, minute.symbol)))) return;

      if (now - minute.tickTime >= 2 * MINUTE) {
        worker.status = { state: 'waiting-market', checkedAt: now };
        return;
      }
      const { calendar } = await readPaper();
      const { events, covered } = marketCalendar(calendar?.events, calendar?.coverage);
      if (!covered(now - NEWS_WINDOW, now + NEWS_WINDOW + MINUTE)) {
        worker.status = { state: 'waiting-news', checkedAt: now };
        return;
      }
      const slot = Math.floor(now / QUARTER) * QUARTER;
      let quarter = null, marketError = null;
      if (slot > worker.evaluated) {
        try {
          const market = await marketData(now);
          if (market.gold.length >= 420 && market.goldSymbol === minute.symbol) {
            quarter = analyze({
              ...market, mode: 'online', now, cost, events, upcoming: [],
              newsCovered: true, includeBacktests: false,
            });
            if (quarter.time >= slot) worker.oil = { slot, symbol: minute.symbol, value: quarter.oil };
          }
        } catch (error) {
          marketError = error;
        }
      }

      const oil = worker.oil?.slot === slot && worker.oil.symbol === minute.symbol ? worker.oil.value : null;
      const detectedAt = Date.now();
      const options = scalpSignals({
        bars, point: minute.point, now: detectedAt, events, covered, oil, cost,
        pipOverride: process.env.MT5_GOLD_PIP_SIZE,
      });
      const { signalAt, expiresAt } = options[0];
      const minuteAnalysis = options[0].direction || options[1].direction ? {
        goldSymbol: minute.symbol, time: signalAt, signalExpiresAt: expiresAt, signals: { [minuteStrategy]: options },
      } : null;
      if (quarter?.time >= slot || minuteAnalysis) {
        const calendarSnapshot = JSON.stringify(calendar);
        let currentCalendar = false;
        const saved = await updatePaper(state => {
          currentCalendar = JSON.stringify(state.calendar) === calendarSnapshot;
          if (!currentCalendar) return false;
          const time = Date.now();
          const quarterChanged = quarter?.time >= slot && recordSignals(state.trades, quarter, time, cost, events);
          const minuteChanged = minuteAnalysis && time < signalAt + MINUTE &&
            recordSignals(state.trades, minuteAnalysis, time, cost, events);
          return Boolean(quarterChanged || minuteChanged);
        });
        if (saved && currentCalendar && quarter?.time >= slot) worker.evaluated = slot;
      }
      if (marketError) throw marketError;
      worker.status = { state: worker.evaluated < slot ? 'waiting-history' : 'running', checkedAt: now };
    } catch (error) {
      // The next cycle retries without discarding the journal.
      worker.status = { state: 'error', checkedAt: Date.now(), message: error.message };
    } finally {
      setTimeout(cycle, 30_000).unref();
    }
  }

  void cycle();
}
