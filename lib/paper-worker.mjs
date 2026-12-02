import { MINUTE, QUARTER, marketData } from './data.mjs';
import { analyze } from './engine.mjs';
import { marketCalendar, NEWS_WINDOW } from './market-calendar.mjs';
import { assertMT5Clock, closedMT5Bars, readMT5, usesMT5 } from './mt5-bridge.mjs';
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
  const inputCost = Number(process.env.PAPER_COST_PER_OUNCE ?? '0.6');
  const cost = Number.isFinite(inputCost) && inputCost >= 0 && inputCost <= 100 ? inputCost : 0.6;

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
      if (slot > worker.evaluated) {
        const market = await marketData(now);
        if (market.gold.length < 420 || market.goldSymbol !== minute.symbol) {
          worker.status = { state: 'waiting-history', checkedAt: now };
          return;
        }
        const analysis = analyze({
          ...market, mode: 'online', now, cost, events, upcoming: [],
          newsCovered: true, includeBacktests: false,
        });
        if (analysis.time >= slot) {
          const calendarSnapshot = JSON.stringify(calendar);
          let currentCalendar = false;
          const saved = await updatePaper(state => {
            currentCalendar = JSON.stringify(state.calendar) === calendarSnapshot;
            return currentCalendar && recordSignals(state.trades, analysis, Date.now(), cost, events);
          });
          if (saved && currentCalendar) worker.evaluated = slot;
        }
      }
      worker.status = { state: 'running', checkedAt: now };
    } catch (error) {
      // The next cycle retries without discarding the journal.
      worker.status = { state: 'error', checkedAt: Date.now(), message: error.message };
    } finally {
      setTimeout(cycle, 30_000).unref();
    }
  }

  void cycle();
}
