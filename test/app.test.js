import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

test('eval hooks: chat, confirm, one TMS write', async () => {
  const writes = [];
  const ndr = { ndr_id: 'N1', awb: 'A1', reason_code: 'CUSTOMER_NOT_REACHABLE', customer: { name: 'X Y', phone: '9', preferred_language: null }, address: { city: 'Pune' } };
  const tmsFetch = async (url, o) => {
    if (o.method === 'POST') writes.push(url);
    return new Response(JSON.stringify({ data: [ndr] }));
  };
  const server = createApp({ env: { EVAL_HOOKS: 'true', TMS_BASE_URL: 'http://tms', ADMIN_TOKEN: 't' }, tmsFetch, now: () => new Date('2026-12-21T06:00:00Z') });
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/api/eval/conversations`;
  const post = async (url, body) => (await fetch(url, { method: 'POST', body: JSON.stringify(body) })).json();
  const { conversation_id } = await post(base, { awb: 'A1', tms_api_key: 'k' });
  const url = `${base}/${conversation_id}/messages`;
  await post(url, { text: 'today evening please' });
  assert.equal(writes.length, 0); // nothing before confirmation
  await post(url, { text: 'yes' });
  await post(url, { text: 'yes' });
  assert.deepEqual(writes, ['http://tms/v1/shipments/A1/reattempt']);
  const ops = await (await fetch(base.replace('eval/conversations', 'ops'), { headers: { 'x-admin-token': 't' } })).json();
  assert.equal(ops.metrics.rescued, 1);
  const chat = await (await fetch(base.replace('eval/conversations', 'chat/' + conversation_id))).json();
  assert.ok(chat.messages.length && chat.messages.every(m => m.from !== 'system'));
  assert.equal((await fetch(base.replace('eval/conversations', 'ops'))).status, 401);
  server.close();
});
