// Sliding window: at most `max` calls per `windowMs`. Lower priority number goes first.
export function createLimiter({ max = 30, windowMs = 60_000, now = Date.now, sleep }) {
  const sent = [], queue = [];
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    while (queue.length) {
      while (sent.length && now() - sent[0] >= windowMs) sent.shift();
      if (sent.length >= max) { await sleep(windowMs - (now() - sent[0])); continue; }
      queue.sort((a, b) => a.priority - b.priority);
      sent.push(now());
      queue.shift().go();
    }
    running = false;
  }
  return (priority = 1) => new Promise(go => { queue.push({ priority, go }); drain(); });
}
