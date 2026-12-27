import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createTms } from './tms.js';
import { start, reply, remind } from './engine.js';
import { askGemini } from './understand.js';
import { T } from './messages.js';

const FALLBACK = { en: 'Our team will confirm this with you.', hinglish: 'Hamari team aapse confirm karegi.', hi: 'हमारी टीम आपसे पुष्टि करेगी।', ta: 'எங்கள் குழு உங்களிடம் உறுதிப்படுத்தும்.' };
const fail = (status, message) => Object.assign(new Error(message), { status });

const PAGE = new URL('../public/index.html', import.meta.url);
const RESCUE = ['reattempt', 'address', 'payment-mode'];

export function createApp({ env = process.env, tmsFetch = fetch, llmFetch, now } = {}) {
  let chaos = false, llmCalls = 0, loading = null;
  // Chaos mode: the write reaches the TMS but its response is "lost" once.
  const wire = async (url, o) => {
    const res = await tmsFetch(url, o);
    if (chaos && o.method === 'POST') { chaos = false; throw new Error('chaos: response lost'); }
    return res;
  };
  const clients = new Map(), conversations = new Map(), optedOut = new Set();
  const tmsFor = apiKey => {
    if (!clients.has(apiKey)) clients.set(apiKey, createTms({ baseUrl: env.TMS_BASE_URL, apiKey, fetchFn: wire }));
    return clients.get(apiKey);
  };

  async function open({ awb, tms_api_key }) {
    if (!awb || !tms_api_key) throw fail(400, 'awb and tms_api_key required');
    const tms = tmsFor(tms_api_key);
    const ndr = (await tms.ndrByAwb(awb)).data?.[0];
    if (!ndr) throw fail(404, 'NDR not found');
    const id = randomUUID();
    const { state, text } = start(ndr);
    if (optedOut.has(ndr.customer.phone)) return { conversation_id: id, messages: [] };
    conversations.set(id, { id, tms, ndr, state, at: Date.now(), last: Date.now(), events: [{ at: new Date(), from: 'agent', text }], queue: Promise.resolve() });
    return { conversation_id: id, messages: [{ text }] };
  }

  async function handle(c, input) {
    const { tms, ndr } = c;
    const log = e => c.events.push({ at: new Date(), ...e });
    log({ from: 'customer', text: input });
    c.last = Date.now();
    const servable = async pin => {
      try { return (await tms.pincode(pin)).serviceable !== false; }
      catch (e) { if (e.status === 404 || e.status === 422) return false; throw e; }
    };
    const llm = env.GEMINI_API_KEY && (text => (llmCalls++, askGemini(text, { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, name: ndr.customer.name, fetchFn: llmFetch })));
    try {
      const res = await reply(c.state, input, { servable, ...(now && { now: now() }), ...(llm && { llm }) });
      if (res.action) {
        if (res.action.action === 'opt-out') optedOut.add(ndr.customer.phone);
        await tms.write(ndr.ndr_id, ndr.awb, res.action.action, res.action.body);
        log({ from: 'system', text: `TMS ${res.action.action} saved`, why: `customer said "${input}"`, body: res.action.body });
        c.outcome = res.action.action; c.done = Date.now();
      }
      c.state = res.state;
      if (res.text) log({ from: 'agent', text: res.text });
      return { messages: res.text ? [{ text: res.text }] : [] };
    } catch (e) {
      // Never say "done" when the write did not succeed.
      c.state = { ...c.state, status: 'handoff' };
      log({ from: 'system', text: `handoff: ${e.message}` });
      return { messages: [{ text: FALLBACK[c.state.lang] || FALLBACK.en }] };
    }
  }

  const send_ = (c, input) => {
    const result = c.queue.then(() => handle(c, input)); // one message at a time
    c.queue = result.catch(() => {});
    return result;
  };
  const view = c => ({
    id: c.id, awb: c.ndr.awb, brand: c.ndr.brand, reason: c.ndr.reason_code, lang: c.state.lang,
    name: c.ndr.customer.name?.split(' ')[0], phone: '******' + String(c.ndr.customer.phone).slice(-4),
    status: c.state.status, outcome: c.outcome || null, events: c.events,
    city: c.ndr.address?.city, amount: c.ndr.cod_amount, attempt: c.ndr.attempt_no, remark: c.ndr.courier_remark,
  });
  function metrics() {
    const all = [...conversations.values()];
    const done = all.filter(c => c.outcome);
    const rescued = done.filter(c => RESCUE.includes(c.outcome)).length;
    return {
      contacted: all.length, resolved: done.length, rescued,
      rescuedPct: all.length ? Math.round((100 * rescued) / all.length) : 0,
      avgSec: done.length ? Math.round(done.reduce((t, c) => t + c.done - c.at, 0) / done.length / 1000) : 0,
      saved: rescued * 175,
      llmCalls,
      // Estimate: set LLM_COST_INR to your real price per call.
      costPerRescue: rescued ? Number(((llmCalls * Number(env.LLM_COST_INR || 0.02)) / rescued).toFixed(2)) : 0,
    };
  }
  async function load(limit) {
    const tms_api_key = env.TMS_API_KEY;
    const known = new Set([...conversations.values()].map(c => c.ndr.awb));
    let added = 0;
    for await (const page of tmsFor(tms_api_key).openNdrs()) {
      for (const n of page.data) {
        if (added >= limit) return { added };
        if (!known.has(n.awb)) { await open({ awb: n.awb, tms_api_key }); added++; }
      }
    }
    return { added };
  }

  const loadOnce = limit => (loading ||= load(limit).finally(() => { loading = null; }));
  if (Number(env.AUTO_POLL_MIN) > 0) {
    const poll = () => conversations.size < 50 && loadOnce(5).catch(e => console.log('poll failed:', e.message));
    setTimeout(poll, 2000).unref();
    setInterval(poll, Number(env.AUTO_POLL_MIN) * 60_000).unref();
  }

  const timer = setInterval(() => {
    const wait = Number(env.REMIND_MIN || 30) * 60_000;
    for (const c of conversations.values()) {
      if (c.state.status !== 'open' || Date.now() - c.last < wait) continue;
      const r = remind(c.state);
      c.state = r.state; c.last = Date.now();
      c.events.push(r.text ? { at: new Date(), from: 'agent', text: r.text } : { at: new Date(), from: 'system', text: 'no reply: handed to ops' });
    }
  }, 30_000);
  timer.unref();

  async function read(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      if ((size += chunk.length) > 10_000) throw fail(413, 'too large');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw fail(400, 'bad JSON'); }
  }

  return http.createServer(async (req, res) => {
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    try {
      const path = req.url.split('?')[0];
      if (path === '/health') return send(200, { ok: true });
      if (req.method === 'GET' && path === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(readFileSync(PAGE));
      }
      const find = id => { const c = conversations.get(id); if (!c) throw fail(404, 'unknown conversation'); return c; };
      const text = body => { if (typeof body.text !== 'string') throw fail(400, 'text required'); return body.text; };

      let m = path.match(/^\/api\/eval\/conversations(?:\/([\w-]+)\/messages)?$/);
      if (m) {
        if (env.EVAL_HOOKS !== 'true' || req.method !== 'POST') throw fail(404, 'not found');
        const body = await read(req);
        if (!m[1]) return send(200, await open(body));
        return send(200, await send_(find(m[1]), text(body)));
      }
      if (req.method === 'GET' && path === '/chat') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(readFileSync(new URL('../public/chat.html', import.meta.url)));
      }
      // Customer side: the random conversation id is the only key; system notes stay hidden.
      const chat = path.match(/^\/api\/chat\/([\w-]+)$/);
      if (chat) {
        const c = find(chat[1]);
        if (req.method === 'POST') await send_(c, text(await read(req)));
        return send(200, { brand: c.ndr.brand, messages: c.events.filter(e => e.from !== 'system').map(e => ({ from: e.from, text: e.text, at: e.at })) });
      }
      if (!env.ADMIN_TOKEN || req.headers['x-admin-token'] !== env.ADMIN_TOKEN) throw fail(401, 'wrong token');
      if (req.method === 'GET' && path === '/api/ops') return send(200, { metrics: metrics(), list: [...conversations.values()].map(view) });
      if (req.method !== 'POST') throw fail(404, 'not found');
      const body = await read(req);
      if (path === '/api/ops/load') return send(200, await loadOnce(Math.min(Number(body.limit) || 5, 20)));
      if (path === '/api/ops/chaos') { chaos = true; return send(200, { chaos }); }
      m = path.match(/^\/api\/ops\/([\w-]+)\/(customer|takeover|agent)$/);
      if (!m) throw fail(404, 'not found');
      const c = find(m[1]);
      if (m[2] === 'customer') return send(200, await send_(c, text(body)));
      if (m[2] === 'takeover') { c.state = { ...c.state, status: 'human' }; c.events.push({ at: new Date(), from: 'system', text: 'ops took over' }); }
      else {
        if (c.state.status === 'opted_out') throw fail(409, 'customer opted out');
        c.events.push({ at: new Date(), from: 'ops', text: text(body) });
      }
      send(200, view(c));
    } catch (e) {
      send(e.status && e.status < 500 ? e.status : 502, { error: e.message });
    }
  });
}
