import { createHash } from 'node:crypto';
import { createLimiter } from './limiter.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
export class TmsError extends Error {
  constructor(status, body) { super(`TMS ${status}`); this.status = status; this.body = body; }
}

// Create ONE client per API key: the rate limit is per key.
// `store` needs get/set. Use a database in production so it survives restarts.
export function createTms({ baseUrl, apiKey, store = new Map(), fetchFn = fetch, sleep = wait, now = Date.now }) {
  const take = createLimiter({ now, sleep });
  const inflight = new Map();

  async function request(method, path, { body, key, priority = 1, tries = 6 } = {}) {
    let last;
    for (let i = 0; i < tries; i++) {
      await take(priority);
      let wait_ms = Math.min(500 * 2 ** i, 8000) + Math.random() * 250;
      try {
        const res = await fetchFn(baseUrl + path, {
          method,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            ...(key && { 'Idempotency-Key': key }),
          },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        });
        if (res.ok) return await res.json();
        last = new TmsError(res.status, await res.text());
        if (res.status === 429) wait_ms = (Number(res.headers.get('retry-after')) || 5) * 1000;
        else if (res.status < 500) throw last;
      } catch (e) {
        if (e instanceof TmsError && e.status < 500 && e.status !== 429) throw e;
        last = e; // timeout, lost response or network error: retry with the SAME key
      }
      if (i < tries - 1) await sleep(wait_ms);
    }
    throw last;
  }

  // One write per (NDR, action). A second, different value is refused, not sent.
  function write(ndrId, awb, action, body) {
    const id = `${ndrId}:${action}`;
    const hash = createHash('sha256').update(id + JSON.stringify(body)).digest('hex');
    const running = inflight.get(id);
    if (running) return running.hash === hash ? running.p : Promise.reject(new Error('CONFLICT'));

    const p = (async () => {
      const saved = await store.get(id);
      if (saved && saved.hash !== hash) throw new Error('CONFLICT'); // hand to ops
      if (saved?.done) return saved.result;
      await store.set(id, { hash, done: false });
      try {
        const result = await request('POST', `/v1/shipments/${awb}/${action}`, { body, key: hash, priority: 0 });
        await store.set(id, { hash, done: true, result });
        return result;
      } catch (e) {
        // A clear rejection means nothing was written, so a corrected value is allowed.
        if (e.status >= 400 && e.status < 500 && e.status !== 429) await store.set(id, undefined);
        throw e;
      }
    })().finally(() => inflight.delete(id));
    inflight.set(id, { hash, p });
    return p;
  }

  return {
    write,
    ndrByAwb: awb => request('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`, { priority: 0 }),
    shipment: awb => request('GET', `/v1/shipments/${encodeURIComponent(awb)}`),
    pincode: pin => request('GET', `/v1/pincodes/${encodeURIComponent(pin)}`, { priority: 0 }),
    async *openNdrs() {
      for (let page = 1; page; ) {
        const res = await request('GET', `/v1/ndr?status=open&page=${page}&per_page=50`, { priority: 2 });
        yield res;
        page = res.next_page;
      }
    },
  };
}
