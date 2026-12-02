import { usesMT5 } from '../../../lib/mt5-bridge.mjs';
import { summarizePaper } from '../../../lib/paper-ledger.mjs';
import { readPaper } from '../../../lib/paper-store.mjs';
import { paperStatus } from '../../../lib/paper-worker.mjs';
import { strategies } from '../../../lib/strategies.mjs';

export const runtime = 'nodejs';

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const strategy = params.get('strategy') || 'combined';
  const useOil = params.get('oil') !== '0';
  if (!Object.hasOwn(strategies, strategy)) return Response.json({ error: 'روش نامعتبر است.' }, { status: 400 });
  try {
    const { trades } = await readPaper();
    return Response.json({
      ...summarizePaper(trades, strategy, useOil),
      enabled: usesMT5(), worker: paperStatus(),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'خواندن دفتر معاملات آزمایشی ممکن نشد.' }, { status: 502 });
  }
}
