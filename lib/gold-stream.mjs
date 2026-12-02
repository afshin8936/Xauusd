import WebSocket from 'ws';

const URL = 'wss://ws.twelvedata.com/v1/quotes/price';
const SYMBOL = 'XAU/USD';

export class GoldStream {
  listeners = new Set();
  status = { state: 'connecting' };
  socket = null;
  timer = null;
  delay = 2000;
  latest = null;

  constructor(openSocket = options => new WebSocket(URL, options)) {
    this.openSocket = openSocket;
  }

  publish(event, value) {
    if (event === 'stream-status') this.status = value;
    if (event === 'tick') this.latest = value;
    for (const listener of this.listeners) listener(event, value);
  }

  subscribe(key, listener) {
    this.listeners.add(listener);
    listener('stream-status', this.status);
    if (this.socket?.readyState === WebSocket.OPEN && this.latest && Date.now() - this.latest.time < 60_000) listener('tick', this.latest);
    if (!this.socket && !this.timer && this.status.state !== 'denied') this.connect(key);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size) return;
      clearTimeout(this.timer);
      this.timer = null;
      const socket = this.socket;
      this.socket = null;
      socket?.terminate();
      this.status = { state: 'connecting' };
      this.delay = 2000;
      this.latest = null;
    };
  }

  connect(key) {
    if (!this.listeners.size) return;
    this.publish('stream-status', { state: 'connecting' });
    const socket = this.openSocket({
      headers: { 'X-TD-APIKEY': key },
      handshakeTimeout: 10_000,
      maxPayload: 64 * 1024,
    });
    this.socket = socket;
    let heartbeat;
    let subscriptionTimeout;
    const isCurrent = () => this.socket === socket;

    socket.on('open', () => {
      if (!isCurrent()) return;
      socket.send(JSON.stringify({ action: 'subscribe', params: { symbols: SYMBOL } }));
      heartbeat = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send('{"action":"heartbeat"}', error => {
          if (error) socket.terminate();
        });
      }, 10_000);
      subscriptionTimeout = setTimeout(() => socket.terminate(), 12_000);
    });

    socket.on('message', raw => {
      if (!isCurrent()) return;
      let payload;
      try { payload = JSON.parse(raw.toString()); } catch { return; }
      if (!payload || typeof payload !== 'object') return;
      if (payload.event === 'subscribe-status') {
        if (payload.success?.some?.(item => item?.symbol === SYMBOL)) {
          clearTimeout(subscriptionTimeout);
          this.delay = 2000;
          this.publish('stream-status', { state: 'waiting' });
        } else {
          this.deny(socket);
        }
        return;
      }
      if (payload.event !== 'price' || payload.symbol !== SYMBOL) return;
      const price = Number(payload.price);
      const time = Number(payload.timestamp) * 1000;
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(time) || time <= 0 || time > Date.now() + 10_000) return;
      clearTimeout(subscriptionTimeout);
      this.delay = 2000;
      if (!this.latest || time >= this.latest.time) this.publish('tick', { price, time });
    });

    socket.on('unexpected-response', (request, response) => {
      response.resume();
      if ([401, 403].includes(response.statusCode)) this.deny(socket);
      request.destroy();
      socket.terminate();
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(subscriptionTimeout);
      if (!isCurrent()) return;
      this.socket = null;
      if (!this.listeners.size || this.status.state === 'denied') return;
      this.publish('stream-status', { state: 'reconnecting' });
      this.timer = setTimeout(() => {
        this.timer = null;
        this.connect(key);
      }, this.delay);
      this.delay = Math.min(this.delay * 2, 30_000);
    });
  }

  deny(socket) {
    if (this.socket !== socket) return;
    this.publish('stream-status', { state: 'denied' });
    socket.terminate();
  }
}

const singletonKey = Symbol.for('xau-gold-desk.gold-stream');
export const goldStream = globalThis[singletonKey] ??= new GoldStream();
