// Shared front-end helpers: API, state, safe HTML templating, formatting, modal & toast.
import { ICONS } from './icons.js';
import { PHOTOS } from './photos.js';

export const state = { user: null, settings: null, products: [], cart: [] };

// ---------- safe templating ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s));
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const val = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : v === false || v == null ? '' : esc(v));
/** Tagged template: interpolations are HTML-escaped unless wrapped with raw() or produced by html``. */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += val(v) + strings[i + 1]; });
  return new Raw(out);
}
export const icon = (name, cls = '') => raw(`<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`);
export function mount(el, content) { el.innerHTML = String(content); return el; }
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function on(root, event, selector, fn) {
  root.addEventListener(event, (e) => {
    const t = e.target.closest(selector);
    if (t && root.contains(t)) fn(e, t);
  });
}

// ---------- API ----------
export class ApiError extends Error { constructor(status, body) { super(body.error || 'Request failed'); this.status = status; this.body = body; } }
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };
export async function api(path, { method = 'GET', body, query } = {}) {
  let url = '/api' + path;
  if (query) {
    const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null));
    if ([...q].length) url += '?' + q;
  }
  let res;
  try {
    res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: { 'X-Requested-With': 'cisms', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, { error: 'Cannot reach the server. Check the connection and try again.' });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') onUnauthorized(data.error);
  if (res.status === 403 && data.code === 'must_change_password') onUnauthorized(null, 'must_change_password');
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// ---------- formatting ----------
export const cur = () => state.settings?.currency_symbol || 'GH₵';
export const fmtMoney = (n, sym = true) => (sym ? cur() : '') + Number(n || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtQty = (n) => Number(n || 0).toLocaleString('en-GH', { maximumFractionDigits: 3 });
export const unitLabel = (u, n) => (['kg', 'g'].includes(u) ? u : n === 1 ? u : { box: 'boxes' }[u] || u + 's');
export const fmtQtyUnit = (n, u) => `${fmtQty(n)} ${unitLabel(u, Number(n))}`;
export const isDecimalUnit = (u) => (state.settings?.decimal_units || ['kg']).includes(u);
export function fmtDate(d, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!d) return '';
  const dt = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00') : new Date(d);
  return dt.toLocaleDateString('en-GB', opts);
}
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtTime = (t) => (t || '').slice(0, 5);
export const todayISO = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: state.settings?.timezone || 'Africa/Accra', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
export const shiftISO = (d, days) => new Date(Date.parse(d + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');
/** Round to the nearest pesewa / thousandth in the browser the same way the server does. */
export const lineTotal = (qty, price) => Math.round(Math.round(qty * 1000) * Math.round(price * 100) / 1000) / 100;

// ---------- categories → icon + colour ----------
export function catStyle(category) {
  const c = String(category || '').toLowerCase();
  if (/chicken|poultry|turkey|gizzard|duck/.test(c)) return { cls: 'cat-chicken', ico: 'drumstick', slug: 'chicken' };
  if (/beef|cow|meat/.test(c) && !/goat|pork/.test(c)) return { cls: 'cat-beef', ico: 'beef', slug: 'beef' };
  if (/sea|fish|tuna|tilapia|prawn|shrimp/.test(c)) return { cls: 'cat-seafood', ico: /prawn|shrimp/.test(c) ? 'shrimp' : 'fish', slug: 'seafood' };
  if (/pork|pig|sausage|bacon/.test(c)) return { cls: 'cat-pork', ico: 'ham', slug: 'pork' };
  if (/goat|mutton|lamb|sheep/.test(c)) return { cls: 'cat-goat', ico: 'beef', slug: 'goat' };
  if (/dairy|milk|ice/.test(c)) return { cls: 'cat-other', ico: 'milk', slug: 'other' };
  return { cls: 'cat-other', ico: 'box', slug: 'other' };
}
export const catIcon = (category) => { const s = catStyle(category); return html`<span class="cat-ico ${s.cls}">${icon(s.ico)}</span>`; };
/** Category artwork used when a product has no photo of its own. */
const photo = (key) => (PHOTOS[key] ? `/img/photos/${key}.jpg` : null);
export const catImage = (category) => { const k = catStyle(category).slug; return photo(k) || `/img/cat/${k}.svg`; };
/** Background photo for a page area (login, dashboard banner), or null. */
export const scenePhoto = (key) => photo(key);
export const photoCredit = (key) => PHOTOS[key] || null;
// Built-in artwork matched on the product name (first match wins); falls back to the category picture.
const ART = [
  [/turkey.*tail|\btail\b/, 'tail'], [/turkey.*wing|\bwing/, 'wings'], [/turkey/, 'turkey'], [/whole.*(chicken|bird)|\bbroiler|\bhen\b/, 'whole-chicken'],
  [/breast/, 'breast'], [/thigh|drum|chicken leg|leg quarter/, 'legs'], [/gizzard/, 'gizzard'], [/heart|chicken back|\bback\b|neck|intestine/, 'chicken'],
  [/mince|minced|ground/, 'mince'], [/pork.*rib|rib.*pork/, 'pork-ribs'], [/\bribs?\b/, 'ribs'], [/chunk|cube|stew|diced/, 'chunks'],
  [/wele|cow ?skin|ponmo/, 'wele'], [/kotoje|kotodwe|cow ?(leg|foot|feet)|shank|hock|trotter/, 'cowfoot'], [/tripe|towel/, 'towel'], [/liver|kidney/, 'beef'], [/corned|tin|can\b/, 'corned'], [/steak/, 'steak'],
  [/tilapia/, 'tilapia'], [/mackerel|titus|k?w?panla|kpanla|horse mackerel/, 'mackerel'], [/red ?fish|snapper/, 'redfish'], [/hake|whiting/, 'panla'],
  [/tuna/, 'tuna'], [/salmon/, 'salmon'], [/prawn|shrimp|lobster/, 'prawn'], [/herring|sardine|anchov/, 'herring'], [/fillet/, 'fillet'],
  [/carton|box/, 'carton'], [/chop/, 'chops'], [/sausage|hot ?dog|bacon/, 'sausage'], [/mutton|lamb/, 'mutton'], [/goat/, 'goat'],
];
export function productArt(p) {
  const n = String(p.product_name || '').toLowerCase();
  const hit = ART.find(([re]) => re.test(n));
  if (!hit) return catImage(p.category);
  if (hit[1].startsWith('/')) { const k = hit[1].match(/\/(\w+)\.svg$/)[1]; return k === 'chicken' ? photo('drumstick') || hit[1] : k === 'beef' ? photo('steak') || hit[1] : k === 'pork' ? photo('sausage') || hit[1] : hit[1]; }
  return photo(hit[1]) || photo(catStyle(p.category).slug) || `/img/p/${hit[1]}.svg`;
}
/** URL of a product's picture: its uploaded photo, or built-in artwork. */
export const productImage = (p) => (p.image_v ? `/api/products/${p.product_id}/image?v=${p.image_v}` : productArt(p));
/** Small rounded picture of a product (tables, cart, lists). */
export const thumb = (p, cls = '') => html`<img class="thumb ${cls}" src="${productImage(p)}" alt="" loading="lazy" decoding="async">`;
export const stockPill = (p) => (p.status === 'inactive' ? html`<span class="pill grey">Inactive</span>`
  : p.stock_status === 'out' ? html`<span class="pill out">Out of stock</span>`
  : p.stock_status === 'low' ? html`<span class="pill low">Low stock</span>` : html`<span class="pill ok">In stock</span>`);

// ---------- toast ----------
export function toast(message, type = '') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); document.body.append(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML = String(html`${type === 'error' ? icon('alert', 'sm') : type === 'success' ? icon('check', 'sm') : ''}<span>${message}</span>`);
  box.append(t);
  setTimeout(() => t.remove(), type === 'error' ? 5000 : 3000);
}

// ---------- modal ----------
/**
 * Opens a modal. `render(modal)` returns body HTML; `foot` optional HTML. Returns { el, close, setBody, setFoot }.
 */
export function openModal({ title, body, foot, size = '', onClose, dismissible = true, className = '' }) {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = String(html`<div class="modal ${size} ${className}" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="modal-head no-print"><h2>${title}</h2>${dismissible ? html`<button class="icon-btn" data-close aria-label="Close">${icon('x')}</button>` : ''}</div>
      <div class="modal-body"></div><div class="modal-foot no-print"></div></div>`);
  const m = { el: overlay.firstElementChild, overlay };
  const bodyEl = $('.modal-body', overlay); const footEl = $('.modal-foot', overlay);
  m.setBody = (c) => { bodyEl.innerHTML = String(c); };
  m.setFoot = (c) => { footEl.innerHTML = String(c ?? ''); footEl.classList.toggle('hidden', !c); };
  m.setBody(body || ''); m.setFoot(foot);
  const prevFocus = document.activeElement;
  const keyH = (e) => { if (e.key === 'Escape' && dismissible) m.close(); };
  m.close = (result) => {
    overlay.remove(); document.removeEventListener('keydown', keyH);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
    onClose && onClose(result);
  };
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay && dismissible) m.close(); });
  on(overlay, 'click', '[data-close]', () => m.close());
  document.addEventListener('keydown', keyH);
  document.body.append(overlay);
  setTimeout(() => { const f = $('[autofocus]', overlay) || $('input:not([type=hidden]), select, textarea', bodyEl); f && f.focus(); }, 30);
  return m;
}

export function confirmDialog({ title, message, confirmText = 'Confirm', danger = false, input }) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title, size: 'narrow',
      body: html`<p style="margin:0 0 14px">${message}</p>${input ? html`<label class="field"><span>${input.label}</span>
        <input class="input" id="cd-input" maxlength="200" placeholder="${input.placeholder || ''}" ${input.required ? 'required' : ''}></label><div class="form-error hidden" id="cd-err"></div>` : ''}`,
      foot: html`<button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger solid' : 'primary'}" id="cd-ok">${confirmText}</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    $('#cd-ok', m.el).addEventListener('click', () => {
      const v = input ? $('#cd-input', m.el).value.trim() : true;
      if (input?.required && !v) { const e = $('#cd-err', m.el); e.textContent = `${input.label} is required.`; e.classList.remove('hidden'); return; }
      done = true; m.close(); resolve(v);
    });
  });
}

/** Wire a <form> to submit via fn(values); shows errors inline; disables the submit button while busy. */
export function bindForm(form, fn) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]') || document.querySelector(`[form="${form.id}"][type=submit]`);
    const errBox = form.querySelector('.form-error');
    if (errBox) errBox.classList.add('hidden');
    const values = Object.fromEntries(new FormData(form));
    form.querySelectorAll('input[type=checkbox]').forEach((c) => { values[c.name] = c.checked; });
    try {
      if (btn) btn.disabled = true;
      await fn(values);
    } catch (err) {
      if (errBox) { errBox.innerHTML = String(html`${icon('alert', 'sm')}<span>${err.message}</span>`); errBox.classList.remove('hidden'); }
      else toast(err.message, 'error');
    } finally { if (btn) btn.disabled = false; }
  });
}

/** Download rows as CSV (Excel-friendly with BOM). */
export function downloadCSV(filename, headers, rows) {
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = '\ufeff' + [headers, ...rows].map((r) => r.map(q).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
