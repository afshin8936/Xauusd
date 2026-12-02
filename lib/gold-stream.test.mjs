import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { GoldStream } from './gold-stream.mjs';

class SocketFixture extends EventEmitter {
  readyState = 1;
  sent = [];

  send(value) {
    this.sent.push(JSON.parse(value));
  }

  terminate() {
    this.readyState = 3;
    this.emit('close');
  }
}

test('two observers share a connection, receive gold ticks, and close it after the last observer leaves', () => {
  const socket = new SocketFixture();
  let connections = 0;
  const stream = new GoldStream(options => {
    connections++;
    assert.equal(options.headers['X-TD-APIKEY'], 'fixture-only');
    return socket;
  });
  const a = [], b = [];
  const first = stream.subscribe('fixture-only', (event, data) => a.push([event, data]));
  const second = stream.subscribe('fixture-only', (event, data) => b.push([event, data]));
  try {
    assert.equal(connections, 1);
    socket.emit('open');
    assert.deepEqual(socket.sent[0], { action: 'subscribe', params: { symbols: 'XAU/USD' } });
    socket.emit('message', JSON.stringify({
      event: 'subscribe-status', status: 'ok', success: [{ symbol: 'XAU/USD' }], fails: [],
    }));
    const timestamp = Math.floor(Date.now() / 1000);
    socket.emit('message', JSON.stringify({ event: 'price', symbol: 'WTI/USD', price: 64, timestamp }));
    socket.emit('message', JSON.stringify({ event: 'price', symbol: 'XAU/USD', price: 4300, timestamp }));
    const tick = ['tick', { price: 4300, time: timestamp * 1000 }];
    assert.deepEqual(a.filter(item => item[0] === 'tick'), [tick]);
    assert.deepEqual(b.filter(item => item[0] === 'tick'), [tick]);
    first();
    assert.equal(socket.readyState, 1);
  } finally {
    first();
    second();
  }
  assert.equal(socket.readyState, 3);
});

test('a provider subscription refusal is visible and stops retries while subscribers remain', () => {
  const socket = new SocketFixture();
  const stream = new GoldStream(() => socket);
  const statuses = [];
  const unsubscribe = stream.subscribe('fixture-only', (_, data) => statuses.push(data.state));
  try {
    socket.emit('open');
    socket.emit('message', JSON.stringify({
      event: 'subscribe-status', status: 'error', success: [], fails: [{ symbol: 'XAU/USD' }],
    }));
    assert.equal(statuses.at(-1), 'denied');
    assert.equal(socket.readyState, 3);
    assert.equal(stream.timer, null);
  } finally {
    unsubscribe();
  }
});
