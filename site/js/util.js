// Small DOM + text helpers shared by the shell. No framework.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

// Turkish-aware search folding: "Gündüz" ~ "gunduz", "İÇ" ~ "ic", "ışık" ~ "isik".
const FOLD = { ı: 'i', i̇: 'i', ş: 's', ğ: 'g', ç: 'c', ö: 'o', ü: 'u', â: 'a', î: 'i', û: 'u' };
export function fold(s) {
  return String(s ?? '')
    .toLocaleLowerCase('tr')
    .replace(/i̇|[ışğçöüâîû]/g, (c) => FOLD[c] || c)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Subsequence score: higher is better, -1 = no match. Word-start and contiguous hits weigh more.
export function score(query, text) {
  const q = fold(query).trim();
  if (!q) return 0;
  const t = fold(text);
  const at = t.indexOf(q);
  if (at === 0) return 1000 - t.length;
  if (at > 0) return (/[\s\-_/·.]/.test(t[at - 1]) ? 800 : 600) - at - t.length * 0.1;
  let ti = 0, s = 0, run = 0;
  for (const ch of q) {
    if (ch === ' ') continue;
    const k = t.indexOf(ch, ti);
    if (k < 0) return -1;
    run = k === ti ? run + 1 : 0;
    s += 10 + run * 5 - (k - ti);
    ti = k + 1;
  }
  return s;
}

export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];

export function isTyping(el = document.activeElement) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

const DTF = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export function fmtStamp(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : DTF.format(d);
}

// Focus trap for modal surfaces. Returns release().
export function trapFocus(container) {
  const sel = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';
  function onKey(e) {
    if (e.key !== 'Tab') return;
    const items = qsa(sel, container).filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  container.addEventListener('keydown', onKey);
  return () => container.removeEventListener('keydown', onKey);
}
