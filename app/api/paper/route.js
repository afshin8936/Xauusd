import { usesMT5 } from '../../../lib/mt5-bridge.mjs';
import { summarizePaper } from '../../../lib/paper-ledger.mjs';
import { exitReasons, outcomes } from '../../../lib/paper-filters.mjs';
import { readPaper } from '../../../lib/paper-store.mjs';
import { paperStatus } from '../../../lib/paper-worker.mjs';
import { signalTimeframes, strategies } from '../../../lib/strategies.mjs';

export const runtime = 'nodejs';

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const strategy = params.get('strategy') || 'combined';
  const oil = params.get('oil') || '1';
  const outcome = params.get('outcome') || 'all';
  const reason = params.get('reason') || null;
  const side = params.get('direction') || null;
  const timeframe = params.get('timeframe') || null;
  const from = params.get('from') || null, to = params.get('to') || null;
  const page = Number(params.get('page') ?? '1');
  if ((strategy !== 'all' && !Object.hasOwn(strategies, strategy)) ||
      !['all', '0', '1'].includes(oil) || !Object.hasOwn(outcomes, outcome) ||
      (timeframe && !Object.hasOwn(signalTimeframes, timeframe)) ||
      (reason && !Object.hasOwn(exitReasons, reason)) || (side && !['1', '-1'].includes(side)) ||
      (from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to) ||
      !Number.isSafeInteger(page) || page < 1) {
    return Response.json({ error: 'فیلتر یا بازهٔ تاریخ نامعتبر است.' }, { status: 400 });
  }
  const filters = params.has('page') || from || to || reason || side || timeframe || outcome !== 'all' ||
    strategy === 'all' || oil === 'all' ? { from, to, reason, outcome, timeframe, direction: side == null ? null : Number(side), page } : null;
  try {
    const { trades } = await readPaper();
    return Response.json({
      ...summarizePaper(trades, strategy === 'all' ? null : strategy, oil === 'all' ? null : oil === '1', filters),
      enabled: usesMT5(), worker: paperStatus(),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'خواندن دفتر معاملات آزمایشی ممکن نشد.' }, { status: 502 });
  }
}
