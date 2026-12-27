// Usage: node eval/run.js path/to/sample_conversations.jsonl   (rules only, no LLM)
import { readFileSync } from 'node:fs';
import { start, reply, istDate } from '../server/engine.js';

const now = new Date('2026-12-21T06:00:00Z'); // a Monday, so no offset lands on Sunday
const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(JSON.parse);
const fails = [];
for (const r of rows) {
  let { state } = start({ reason_code: r.reason_code, customer: {}, address: { city: r.city } });
  const actions = [];
  for (const turn of r.customer_turns) {
    const res = await reply(state, turn, { now });
    state = res.state;
    if (res.action) actions.push(res.action);
  }
  const g = r.gold, a = actions[0];
  const name = { reattempt: 'reattempt', address_update: 'address', prepaid: 'payment-mode', rto: 'rto', opt_out: 'opt-out' }[g.action];
  let ok = name ? a?.action === name : !a;
  if (ok && g.action === 'reattempt') ok = a.body.date === istDate(now, g.day_offset) && a.body.slot === g.slot;
  if (ok && g.action === 'address_update') ok = ['line1', 'landmark', 'pincode'].every(k => a.body[k] === g[k]);
  if (!ok) fails.push({ id: r.conversation_id, gold: g, got: a, turns: r.customer_turns });
}
console.log(`outcome accuracy: ${rows.length - fails.length}/${rows.length}`);
for (const f of fails.slice(0, 4)) console.log(JSON.stringify(f));
