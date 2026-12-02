export class MT5BridgeError extends Error {
  status = 502;
}

export function usesMT5() {
  return process.env.MARKET_DATA_SOURCE?.trim().toLowerCase() === 'mt5';
}

export async function readMT5(endpoint) {
  const port = Number(process.env.MT5_BRIDGE_PORT || 8765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new MT5BridgeError('شمارهٔ پورت رابط MT5 معتبر نیست.');
  }
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/${endpoint}`, {
      cache: 'no-store', signal: AbortSignal.timeout(7000), redirect: 'error',
    });
  } catch {
    throw new MT5BridgeError('اتصال به رابط محلی MT5 برقرار نشد. اسکریپت رابط را اجرا کنید.');
  }
  if (!response.ok) throw new MT5BridgeError('ترمینال MT5 متصل نیست یا کندل نماد انتخابی آماده نیست.');
  const payload = await response.json().catch(() => null);
  if (!payload || typeof payload !== 'object') throw new MT5BridgeError('پاسخ رابط MT5 معتبر نیست.');
  return payload;
}

const CLOCK_TOLERANCE = 15_000;

export function mt5ClockAhead(tickTime, now) {
  return Number.isSafeInteger(tickTime) && tickTime > now + CLOCK_TOLERANCE;
}

export function assertMT5Clock(tickTime, now) {
  if (!Number.isSafeInteger(tickTime) || tickTime <= 0) {
    throw new MT5BridgeError('زمان آخرین قیمت MT5 دریافت نشد. رابط پایتون را از نسخهٔ جدید پروژه دوباره اجرا کنید.');
  }
  if (mt5ClockAhead(tickTime, now)) {
    const difference = Math.round((tickTime - now) / 60_000);
    throw new MT5BridgeError(`زمان آخرین قیمت MT5 حدود ${difference} دقیقه جلوتر از UTC است. زمان ویندوز و گزینهٔ --server-offset-minutes رابط MT5 را بررسی کنید.`);
  }
}

export function validMT5Bar(bar) {
  return bar && Number.isSafeInteger(bar.t) && bar.t > 0 &&
    [bar.open, bar.high, bar.low, bar.close].every(value => Number.isFinite(value) && value > 0) &&
    bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close);
}

export function sortedMT5Bars(bars) {
  if (!Array.isArray(bars) || bars.some(bar => !validMT5Bar(bar))) {
    throw new MT5BridgeError('یک یا چند کندل از رابط MT5 معتبر نیست.');
  }
  const sorted = bars.toSorted((a, b) => a.t - b.t);
  if (sorted.some((bar, i) => i && bar.t === sorted[i - 1].t)) {
    throw new MT5BridgeError('زمان کندل‌های MT5 تکراری است.');
  }
  return sorted;
}

export function closedMT5Bars(bars, span, now) {
  return sortedMT5Bars(bars).filter(bar => bar.t + span <= now);
}

class MT5Stream {
  listeners = new Set();
  timeout = null;
  running = false;
  status = 'connecting';
  latest = null;

  subscribe(emit) {
    this.listeners.add(emit);
    emit('stream-status', { state: this.status });
    if (this.latest) emit('bar', this.latest);
    if (!this.running && !this.timeout) this.poll();
    return () => {
      this.listeners.delete(emit);
      if (this.listeners.size) return;
      clearTimeout(this.timeout);
      this.timeout = null;
      this.latest = null;
      this.status = 'connecting';
    };
  }

  updateStatus(state) {
    if (state === this.status) return;
    this.status = state;
    for (const emit of this.listeners) emit('stream-status', { state });
  }

  async poll() {
    this.timeout = null;
    this.running = true;
    try {
      const { bar, tickTime } = await readMT5('current');
      if (!this.listeners.size) return;
      const now = Date.now();
      if (mt5ClockAhead(tickTime, now)) {
        this.updateStatus('clock-ahead');
        return;
      }
      if (!validMT5Bar(bar) || !Number.isSafeInteger(tickTime) || tickTime < bar.t) {
        this.updateStatus('waiting');
        return;
      }
      if (bar.t + 60_000 <= now) {
        this.updateStatus('waiting');
        return;
      }
      if (!this.latest || tickTime !== this.latest.tickTime ||
          ['t', 'open', 'high', 'low', 'close'].some(key => bar[key] !== this.latest[key])) {
        this.latest = { ...bar, tickTime, provisional: true };
        this.status = 'live';
        for (const emit of this.listeners) emit('bar', this.latest);
      }
    } catch {
      if (this.listeners.size) this.updateStatus('reconnecting');
    } finally {
      this.running = false;
      if (this.listeners.size) {
        this.timeout = setTimeout(() => this.poll(), ['reconnecting', 'clock-ahead'].includes(this.status) ? 2000 : 350);
      }
    }
  }
}

const singletonKey = Symbol.for('xau-gold-desk.mt5-stream');
export const mt5Stream = globalThis[singletonKey] ??= new MT5Stream();
