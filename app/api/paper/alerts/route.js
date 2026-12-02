import { usesMT5 } from '../../../../lib/mt5-bridge.mjs';
import { readPaper } from '../../../../lib/paper-store.mjs';
import { strategies } from '../../../../lib/strategies.mjs';

export const runtime = 'nodejs';

export async function GET(request) {
  const oil = new URL(request.url).searchParams.get('oil') === '1';
  const now = Date.now();
  try {
    const { trades } = usesMT5() ? await readPaper() : { trades: [] };
    const signals = trades.slice(-100).filter(row => Object.hasOwn(strategies, row.strategy) &&
      row.useOil === oil && row.recordedAt >= now - 60_000 && row.entryAfter < row.validUntil &&
      row.validUntil > now && row.status !== 'expired' && (row.status !== 'skipped' || row.reason === 'position'))
      .map(row => ({
        id: row.id, direction: row.direction, strategy: row.strategy, recordedAt: row.recordedAt,
        validUntil: row.validUntil, entry: row.reference, stop: row.plannedStop ?? row.reference - row.direction * row.risk,
        target: row.reference + row.direction * row.reward,
      }));
    return Response.json({ now, signals }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'خواندن اعلان‌ها ممکن نشد.' }, { status: 502 });
  }
}
