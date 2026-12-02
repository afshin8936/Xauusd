import { goldStream } from '../../../../lib/gold-stream.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request) {
  const key = process.env.TWELVE_DATA_API_KEY?.trim();
  const encoder = new TextEncoder();
  let cleanup;
  const stream = new ReadableStream({
    start(controller) {
      let unsubscribe;
      let ping;
      let closed = false;

      function write(chunk) {
        if (closed) return;
        try { controller.enqueue(encoder.encode(chunk)); } catch { cleanup(); }
      }
      const emit = (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(ping);
        unsubscribe?.();
        request.signal.removeEventListener('abort', cleanup);
        try { controller.close(); } catch {}
      };

      write('retry: 3000\n\n');
      if (!key) {
        emit('stream-status', { state: 'denied' });
        cleanup();
        return;
      }
      if (request.signal.aborted) {
        cleanup();
        return;
      }
      request.signal.addEventListener('abort', cleanup, { once: true });
      unsubscribe = goldStream.subscribe(key, emit);
      if (closed) {
        unsubscribe();
        return;
      }
      ping = setInterval(() => write(': keep-alive\n\n'), 15_000);
    },
    cancel() { cleanup?.(); },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
