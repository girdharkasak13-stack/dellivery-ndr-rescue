import test from 'node:test';
import assert from 'node:assert/strict';
import { createTms } from '../server/tms.js';

const reply = (status, data = {}) => new Response(JSON.stringify(data), { status });
function setup(handler) {
  let t = 0; const calls = [];
  const tms = createTms({
    baseUrl: 'http://x', apiKey: 'k', now: () => t, sleep: async ms => { t += ms; },
    fetchFn: async (url, o) => { calls.push({ url, o, t }); return handler(calls.length); },
  });
  return { tms, calls };
}

test('lost response: retries with the same key, repeat call sends nothing', async () => {
  const { tms, calls } = setup(n => { if (n === 1) throw new Error('socket hang up'); return reply(200, { ok: 1 }); });
  const body = { date: '2026-12-26', slot: 'morning' };
  await tms.write('N1', 'A1', 'reattempt', body);
  await tms.write('N1', 'A1', 'reattempt', body);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].o.headers['Idempotency-Key'], calls[1].o.headers['Idempotency-Key']);
});

test('second, different reschedule is refused', async () => {
  const { tms, calls } = setup(() => reply(200));
  await tms.write('N1', 'A1', 'reattempt', { slot: 'morning' });
  await assert.rejects(tms.write('N1', 'A1', 'reattempt', { slot: 'evening' }), /CONFLICT/);
  assert.equal(calls.length, 1);
});

test('500 is retried, 400 is not', async () => {
  const a = setup(n => reply(n < 3 ? 500 : 200));
  await a.tms.shipment('A1');
  assert.equal(a.calls.length, 3);
  const b = setup(() => reply(400));
  await assert.rejects(b.tms.shipment('A1'), /400/);
  assert.equal(b.calls.length, 1);
});

test('31st call waits for the next minute', async () => {
  const { tms, calls } = setup(() => reply(200));
  await Promise.all(Array.from({ length: 31 }, () => tms.shipment('A1')));
  assert.ok(calls[30].t >= 60_000);
});
