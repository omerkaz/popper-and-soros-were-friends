// store — tiny persistent key/value for views. localStorage under the 'psf:' prefix,
// JSON values, falls back to memory when storage is blocked (private mode, file://).
// Cross-tab: a change in another tab notifies subscribers here.

const PREFIX = 'psf:';
const memory = new Map();
const subs = new Map(); // key -> Set<fn>

function backend() {
  try {
    const k = PREFIX + '__probe';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    return null;
  }
}
const ls = backend();

function emit(key, value) {
  const set = subs.get(key);
  if (set) for (const fn of [...set]) { try { fn(value); } catch (e) { console.error('[store]', key, e); } }
}

export const store = {
  persistent: !!ls,

  get(key, fallback = null) {
    if (!ls) return memory.has(key) ? memory.get(key) : fallback;
    const raw = ls.getItem(PREFIX + key);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { return raw; }
  },

  set(key, value) {
    if (ls) {
      try { ls.setItem(PREFIX + key, JSON.stringify(value)); }
      catch (e) { console.warn('[store] write failed, keeping in memory:', key, e); memory.set(key, value); }
    } else memory.set(key, value);
    emit(key, value);
    return value;
  },

  remove(key) {
    if (ls) ls.removeItem(PREFIX + key);
    memory.delete(key);
    emit(key, null);
  },

  subscribe(key, fn) {
    if (!subs.has(key)) subs.set(key, new Set());
    subs.get(key).add(fn);
    return () => subs.get(key)?.delete(fn);
  },
};

window.addEventListener('storage', (e) => {
  if (!e.key || !e.key.startsWith(PREFIX)) return;
  const key = e.key.slice(PREFIX.length);
  let v = null;
  if (e.newValue != null) { try { v = JSON.parse(e.newValue); } catch { v = e.newValue; } }
  emit(key, v);
});
