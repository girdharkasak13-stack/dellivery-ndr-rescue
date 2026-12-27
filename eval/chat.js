// Chat with the agent for one sandbox shipment: node --env-file=.env eval/chat.js [AWB]
import { createInterface } from 'node:readline/promises';
const base = `http://localhost:${process.env.PORT || 3000}/api/eval/conversations`;
const post = async (url, body) => (await fetch(url, { method: 'POST', body: JSON.stringify(body) })).json();
let awb = process.argv[2];
if (!awb) {
  const r = await fetch(`${process.env.TMS_BASE_URL}/v1/ndr?status=open&per_page=1`, { headers: { Authorization: `Bearer ${process.env.TMS_API_KEY}` } });
  awb = (await r.json()).data?.[0]?.awb;
}
const first = await post(base, { awb, tms_api_key: process.env.TMS_API_KEY });
if (!first.conversation_id) { console.log(first); process.exit(1); }
console.log('AWB', awb);
first.messages.forEach(m => console.log('Agent:', m.text));
const rl = createInterface({ input: process.stdin, output: process.stdout });
for (;;) {
  const text = await rl.question('You: ');
  const r = await post(`${base}/${first.conversation_id}/messages`, { text });
  (r.messages || [r]).forEach(m => console.log('Agent:', m.text || m.error));
}
