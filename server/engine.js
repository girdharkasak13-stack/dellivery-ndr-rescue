import { parse, language } from './understand.js';
import { T } from './messages.js';

const WHY = { CUSTOMER_NOT_REACHABLE: 'when', FUTURE_DELIVERY_REQUESTED: 'when', ADDRESS_ISSUE: 'address', COD_NOT_READY: 'cod', CUSTOMER_REFUSED: 'refused' };
export function istDate(now, offset) {
  return new Date(now.getTime() + 5.5 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
}

export function start(ndr) {
  const lang = ndr.customer?.preferred_language || 'en';
  const state = { lang, reason: ndr.reason_code, city: ndr.address?.city, status: 'open', pending: null };
  return { state, text: T[lang][WHY[ndr.reason_code] || 'when'] };
}

// Returns { state, text, action }. `action` is set only when the TMS must be written.
export async function reply(state, input, { now = new Date(), servable = async () => true, llm = async () => null } = {}) {
  const s = { ...state };
  if (s.status !== 'open' && parse(input).intent !== 'stop') return { state: s, text: null };
  let p = parse(input);
  if (p.intent !== 'stop') s.lang = language(input, s.lang);
  const m = T[s.lang];
  const out = (text, action) => ({ state: s, text, action });
  if (p.intent === 'unknown') p = (await llm(input)) || p;

  if (p.intent === 'stop') { s.status = 'opted_out'; return out(m.stopped, { action: 'opt-out', body: {} }); }
  if (p.intent === 'abuse') { s.status = 'closed'; return out(m.bye); }
  if (p.intent === 'yes' && s.pending) {
    const action = s.pending;
    s.pending = null; s.status = 'resolved';
    return out(m.done, action);
  }
  if (p.intent === 'no' && s.pending) { s.pending = null; return out(m.again); }
  if (p.intent === 'promise') return out(m.nopromise);
  if (p.intent === 'prepaid') { s.pending = { action: 'payment-mode', body: { mode: 'prepaid' } }; return out(m.confirm(m.prepaid)); }
  if (p.intent === 'rto') { s.pending = { action: 'rto', body: { reason: 'Customer does not want the order' } }; return out(m.confirm(m.rto)); }
  if (p.intent === 'address') {
    const { pincode } = p.address;
    // A message that only fixes the pincode reuses the address sent earlier.
    const { line1, landmark } = s.draft || p.address;
    if (pincode.length !== 6 || !(await servable(pincode))) {
      s.draft = { line1, landmark }; s.pending = null;
      return out(m.badpin);
    }
    s.draft = null;
    if (!line1 || !landmark) return out(m.address);
    s.pending = { action: 'address', body: { line1, landmark, city: s.city, pincode } };
    return out(m.confirm(`${line1}, ${landmark}, ${pincode}`));
  }
  if (p.intent === 'reattempt') {
    s.day = p.day ?? s.day; s.slot = p.slot ?? s.slot;
    if (s.day === undefined || s.day === null || !s.slot) return out(m.when);
    const date = istDate(now, s.day);
    if (s.day > 3 || new Date(date).getUTCDay() === 0) { s.day = undefined; return out(m.baddate); }
    s.pending = { action: 'reattempt', body: { date, slot: s.slot } };
    return out(m.confirm(`${date}, ${m[s.slot]}`));
  }
  return out(m.redirect);
}

// Call when the reply timer expires: one reminder, then the ops team.
export function remind(state) {
  if (state.status !== 'open') return { state, text: null };
  if (state.reminded) return { state: { ...state, status: 'handoff' }, text: null };
  return { state: { ...state, reminded: true }, text: T[state.lang].reminder };
}
