import { MINUTE, QUARTER, marketData } from './data.mjs';
import { analyze } from './engine.mjs';
import { intradaySignals, readIntraday } from './intraday.mjs';
import { marketCalendar, NEWS_WINDOW } from './market-calendar.mjs';
import { readMT5, usesMT5 } from './mt5-bridge.mjs';
import { configuredPaperCost } from './paper-config.mjs';
import { recordSignals, settleTrades } from './paper-ledger.mjs';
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
      if (!worker.ready) {
        worker.ready = await updatePaper(() => false);
        if (!worker.ready) return;
      }
      const minute = await readMT5('minute');
      const now = Date.now();
      if (typeof minute.symbol !== 'string' || !minute.symbol) {
        worker.status = { state: 'bridge-version', checkedAt: now };
        return;
      }
      const { gold } = await readIntraday(minute, now);
      if (!(await updatePaper(state => settleTrades(state.trades, gold, now, minute.symbol)))) return;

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
      if (slot > worker.evaluated || worker.symbol !== minute.symbol) {
        try {
          const market = await marketData(now);
          if (market.gold.length >= 420 && market.goldSymbol === minute.symbol) {
            const analysis = analyze({
              ...market, mode: 'online', now, cost, events, upcoming: [],
              newsCovered: true, includeBacktests: false,
            });
            if (analysis.time >= slot) {
              worker.oil = { slot, symbol: minute.symbol, value: analysis.oil };
              quarter = { ...analysis, signals: { combined: analysis.signals.combined } };
            }
          }
        } catch (error) {
          marketError = error;
        }
      }

      const oil = worker.oil?.slot === slot && worker.oil.symbol === minute.symbol ? worker.oil.value : null;
      const short = intradaySignals({ gold, now: Date.now(), events, covered, oil, cost });
      const candidates = Object.entries(short).flatMap(([strategy, options]) => {
        if (!options[0].direction && !options[1].direction) return [];
        return [{
          time: options[0].signalAt, signalExpiresAt: options[0].expiresAt,
          goldSymbol: minute.symbol, signals: { [strategy]: options },
        }];
      });
      if (quarter) candidates.push(quarter);
      if (candidates.length) {
        const snapshot = JSON.stringify(calendar);
        let currentCalendar = false;
        const saved = await updatePaper(state => {
          currentCalendar = JSON.stringify(state.calendar) === snapshot;
          if (!currentCalendar) return false;
          const time = Date.now();
          let changed = false;
          for (const analysis of candidates) {
            changed = recordSignals(state.trades, analysis, time, cost, events) || changed;
          }
          return changed;
        });
        if (saved && currentCalendar && quarter) {
          worker.evaluated = slot;
          worker.symbol = minute.symbol;
        }
      }
      if (marketError) throw marketError;
      worker.status = { state: worker.evaluated < slot ? 'waiting-history' : 'running', checkedAt: now };
    } catch (error) {
      worker.status = { state: 'error', checkedAt: Date.now(), message: error.message };
    } finally {
      setTimeout(cycle, 10_000).unref();
    }
  }

  void cycle();
}
