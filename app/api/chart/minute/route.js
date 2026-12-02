import { MT5BridgeError } from '../../../../lib/mt5-bridge.mjs';
import { InputError, MarketDataError, marketMinuteChart } from '../../../../lib/data.mjs';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const chart = await marketMinuteChart(Date.now());
    return Response.json(chart, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return Response.json({
      error: (error instanceof InputError || error instanceof MarketDataError || error instanceof MT5BridgeError) ? error.message : 'دریافت نمودار آنلاین ۱ دقیقه‌ای ممکن نشد.',
    }, { status: error instanceof InputError ? 400 : (error instanceof MarketDataError || error instanceof MT5BridgeError) ? error.status : 502 });
  }
}
