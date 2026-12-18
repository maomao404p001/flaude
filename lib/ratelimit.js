/**
 * Counting what comes to the phone's port, in memory only. A limiter allows so many hits per key (an address)
 * in a window; a breaker counts failures from everywhere and, past its limit, says "paused" for a while.
 * At most `maxKeys` addresses are remembered: past that the one seen longest ago is forgotten first, so
 * a flood of made-up addresses costs memory once and no more.
 */
const MAX_KEYS = 5000;

/** @param {{limit:number, windowMs:number, maxKeys?:number, now?:()=>number}} opts */
function createLimiter({ limit, windowMs, maxKeys = MAX_KEYS, now = Date.now }) {
  // A Map keeps the order keys were last touched in, which is the order they are forgotten in.
  const seen = new Map();

  /** Counts one hit. @returns {boolean} whether it is still within the limit */
  function hit(key) {
    const at = now();
    const was = seen.get(key);
    const fresh = !was || at - was.start >= windowMs;
    const next = fresh ? { start: at, count: 1 } : { start: was.start, count: was.count + 1 };
    seen.delete(key);
    seen.set(key, next);
    if (seen.size > maxKeys) seen.delete(seen.keys().next().value);
    return next.count <= limit;
  }

  return { hit, size: () => seen.size };
}

/** @param {{limit:number, windowMs:number, pauseMs:number, now?:()=>number}} opts */
function createBreaker({ limit, windowMs, pauseMs, now = Date.now }) {
  let fails = [];
  let pausedUntil = 0;

  const paused = () => now() < pausedUntil;

  function fail() {
    const at = now();
    fails = fails.filter((one) => at - one < windowMs).concat(at);
    if (fails.length >= limit) { pausedUntil = at + pauseMs; fails = []; }
  }

  return { fail, paused };
}

module.exports = { createLimiter, createBreaker, MAX_KEYS };
