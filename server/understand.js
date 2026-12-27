// Rules first. The LLM is only asked when rules find nothing, and never sees addresses, phones or names.
const has = (re, s) => re.test(s);
export const R = {
  stop: /^\W*stop\b|\bstop (messag|send|bhej)|unsubscribe|message (mat|band)|நிறுத்து|संदेश बंद/i,
  abuse: /idiot|useless|go to hell|worst|bekaa?r|pagal|dimaag mat|बेकार|पागल|பயனற்ற|தொல்லை/i,
  promise: /discount|refund|free delivery|cashback|छूट|रिफंड|தள்ளுபடி/i,
  prepaid: /online|upi|prepaid|payment link|pay now|ऑनलाइन|ஆன்லைன/i,
  rto: /never ordered|not ordered|don'?t want|cancel|return it|order hi nahi|nahi chahiye|wapas|नहीं चाहिए|ऑर्डर नहीं|रद्द|वापस|வேண்டாம்|ஆர்டர் செய்யவில்லை|ரத்து/i,
  yes: /^\s*(yes|y|yeah|ok|okay|correct|haa?n|ji|sahi|theek|हाँ|हां|सही|ठीक|ஆம்|சரி)(?![a-z])/i,
  no: /^\s*(no|nope|nahi|galat|wrong|नहीं|गलत|இல்லை|தவறு)(?![a-z])/i,
};
const DAYS = [[2, /day after|parso|परसों|நாளை மறுநாள்/i], [1, /tomorrow|\bkal\b|कल|நாளை/i], [0, /today|\baaj\b|आज|இன்று/i]];
const SLOTS = [['morning', /morning|subah|सुबह|காலை/i], ['afternoon', /afternoon|dopah?ar|दोपहर|மதியம்/i], ['evening', /evening|sh?aa?m|शाम|மாலை/i]];

export function language(s, fallback = 'en') {
  if (/[\u0900-\u097F]/.test(s)) return 'hi';
  if (/[\u0B80-\u0BFF]/.test(s)) return 'ta';
  if (/\b(hai|nahi|haan|kar|karo|bhej|ghar|kal|parso|chahiye|abhi|do|toh|mera|aap)\b/i.test(s)) return 'hinglish';
  return /[a-z]{3}/i.test(s) && fallback !== 'hinglish' ? 'en' : fallback;
}

export function parseAddress(s) {
  const pincode = s.match(/\b[1-9]\d{4,6}\b/)?.[0];
  if (!pincode) return null;
  let text = s.replace(pincode, '')
    .replace(/^.*full address:?/i, '')
    .replace(/^.*?(address (is wrong|galat hai)|number (is )?missing( tha)?|पता गलत है|முகவரி தவறு)[.,।]?/i, '')
    .replace(/(it is|full address:?)/i, '')
    .replace(/(pin ?code|\bpin\b|पिनकोड|பின்கோடு)/i, '');
  const parts = text.split(',').map(p => p.trim().replace(/^[.\s]+|[.\s]+$/g, '')).filter(Boolean);
  const mark = /^(near|landmark)\b|के पास|ke paas|அருகில்/i;
  const i = parts.findIndex(p => mark.test(p));
  const landmark = i < 0 ? '' : parts.splice(i, 1)[0].replace(/^(near|landmark:?)\s*|\s*(के पास|ke paas|அருகில்)$/gi, '');
  return { line1: parts.join(', '), landmark, pincode };
}

export function parse(s) {
  if (has(R.stop, s)) return { intent: 'stop' };
  const address = parseAddress(s);
  if (address) return { intent: 'address', address };
  for (const k of ['abuse', 'promise']) if (has(R[k], s)) return { intent: k };
  const day = DAYS.find(([, re]) => re.test(s))?.[0];
  const slot = SLOTS.find(([, re]) => re.test(s))?.[0];
  if (has(R.rto, s)) return { intent: 'rto' };
  if (has(R.prepaid, s)) return { intent: 'prepaid' };
  if (day !== undefined && slot) return { intent: 'reattempt', day, slot };
  if (has(R.no, s)) return { intent: 'no' };
  if (has(R.yes, s)) return { intent: 'yes' };
  if (day !== undefined || slot) return { intent: 'reattempt', day, slot };
  return { intent: 'unknown' };
}

export async function askGemini(text, { apiKey, model, name = '', fetchFn = fetch }) {
  // Anything address-like is never sent.
  if (/\d{6}|flat|house|road|street|nagar|colony|sector|lane|पता|முகவரி/i.test(text)) return null;
  let safe = text.replace(/\d{5,}/g, '[number]');
  for (const part of name.split(' ').filter(Boolean)) safe = safe.replace(new RegExp(part, 'gi'), '[name]');
  const prompt = `A delivery failed. Classify the customer's reply. JSON only: {"intent":"reattempt|prepaid|rto|promise|abuse|yes|no|unknown","day":0-3 or null,"slot":"morning|afternoon|evening" or null}\nReply: ${JSON.stringify(safe)}`;
  try {
    const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
    });
    const out = JSON.parse((await res.json()).candidates[0].content.parts[0].text);
    return { ...out, day: out.day ?? undefined, slot: out.slot ?? undefined };
  } catch { return null; }
}
