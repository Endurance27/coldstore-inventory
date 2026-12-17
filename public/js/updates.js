// Transparency + stock alerts shared by admin and cashier:
//  - describeUpdate(): turns an admin action (product added, price changed, stock adjusted…) into readable text
//  - alerts polling: low / out-of-stock products and new admin changes, with pop-up notices and a bell panel
import { state, api, html, icon, raw, $, on, openModal, fmtMoney, fmtQtyUnit, fmtDateTime, thumb } from './core.js';

const TYPE = { received: 'Received', damaged: 'Damaged', spoiled: 'Spoiled', correction: 'Count correction', initial: 'Opening stock' };

/** { icon, tone, title, lines[] } for one entry of /api/updates. */
export function describeUpdate(u) {
  const d = u.details || {};
  const who = u.user_name || 'Someone';
  const name = d.name || 'a product';
  const unit = d.unit || '';
  const q = (n) => (unit ? fmtQtyUnit(n, unit) : String(n));
  switch (u.action) {
    case 'product_created':
      return { icon: 'plus', tone: 'ok', title: html`<b>${who}</b> added <b>${name}</b>`,
        lines: d.price != null ? [html`Price ${fmtMoney(d.price)}${unit ? '/' + unit : ''}`, html`Opening stock ${q(d.quantity)}`, html`Minimum ${q(d.minimum_stock)}`] : [] };
    case 'product_updated':
      return { icon: 'edit', tone: 'teal', title: html`<b>${who}</b> edited <b>${name}</b>`,
        lines: (d.changes || []).map((c) => html`${c.field}: <s>${c.field === 'Price' ? fmtMoney(c.from) : c.from}</s> → <b>${c.field === 'Price' ? fmtMoney(c.to) : c.to}</b>`) };
    case 'price_changed':
      return { icon: 'tag', tone: 'teal', title: html`<b>${who}</b> changed the price of <b>${name}</b>`, lines: [html`<s>${fmtMoney(d.old)}</s> → <b>${fmtMoney(d.new)}</b>`] };
    case 'product_deleted':
      return { icon: 'trash', tone: 'red', title: html`<b>${who}</b> deleted <b>${name}</b>`, lines: [] };
    case 'product_photo_changed': return { icon: 'camera', tone: 'grey', title: html`<b>${who}</b> changed the photo of <b>${name}</b>`, lines: [] };
    case 'product_photo_removed': return { icon: 'image', tone: 'grey', title: html`<b>${who}</b> removed the photo of <b>${name}</b>`, lines: [] };
    case 'stock_adjusted': {
      const up = Number(d.delta) > 0;
      return { icon: up ? 'packagePlus' : 'swap', tone: up ? 'ok' : 'low',
        title: html`<b>${who}</b> ${up ? 'added stock to' : d.type === 'correction' ? 'corrected the count of' : 'removed stock from'} <b>${name}</b>`,
        lines: [html`${TYPE[d.type] || d.type}: <b>${up ? '+' : ''}${q(d.delta)}</b>`,
          d.before != null ? html`Stock <s>${q(d.before)}</s> → <b>${q(d.after)}</b>` : '',
          d.reason ? html`Note: “${d.reason}”` : ''].filter(Boolean) };
    }
    case 'sale_voided':
      return { icon: 'undo', tone: 'red', title: html`<b>${who}</b> voided sale <b>#${d.receipt || d.sale_id}</b>`, lines: [d.reason ? html`Reason: “${d.reason}”` : ''].filter(Boolean) };
    default: return { icon: 'activity', tone: 'grey', title: html`<b>${who}</b> ${u.action}`, lines: [] };
  }
}
export const updateItem = (u) => {
  const x = describeUpdate(u);
  return html`<li class="upd"><span class="upd-ico t-${x.tone}">${icon(x.icon, 'sm')}</span><div class="upd-body"><div class="upd-title">${x.title}</div>
    ${x.lines.length ? html`<div class="upd-lines">${x.lines.map((l) => html`<span>${l}</span>`)}</div>` : ''}<time>${fmtDateTime(u.created_at)}</time></div></li>`;
};

// ---------- alerts ----------
export const alerts = { out: [], low: [], latest: 0, unseen: 0 };
let timer = null;
let known = null; // product_id -> stock_status at the last check, to spot products that just ran low
const seenKey = () => `cisms.seenUpdate.${state.user?.user_id}`;
export const lastSeen = () => Number(localStorage.getItem(seenKey()) || 0);
export function markSeen(id = alerts.latest) { localStorage.setItem(seenKey(), String(id)); alerts.unseen = 0; listeners.forEach((f) => f()); }
const listeners = new Set();
export const onAlerts = (f) => { listeners.add(f); return () => listeners.delete(f); };

export async function checkAlerts({ initial = false } = {}) {
  if (!state.user) return;
  let r;
  try { r = await api('/alerts'); } catch { return; }
  alerts.out = r.out; alerts.low = r.low; alerts.latest = r.latest_update_id;
  const seen = lastSeen();
  const firstEver = !localStorage.getItem(seenKey());
  if (firstEver) localStorage.setItem(seenKey(), String(Math.max(0, r.latest_update_id - 5))); // show the last few on first sign-in
  const newUpdates = Math.max(0, r.latest_update_id - lastSeen());
  const prevUnseen = alerts.unseen;
  alerts.unseen = newUpdates ? await countUnseen() : 0;

  const now = new Map([...r.out, ...r.low].map((p) => [p.product_id, p.stock_status]));
  if (initial || !known) {
    if (r.out.length || r.low.length) {
      notify({ tone: r.out.length ? 'red' : 'low', icon: 'bellRing', title: 'Stock check',
        body: html`${r.out.length ? html`<b>${r.out.length}</b> out of stock` : ''}${r.out.length && r.low.length ? ' · ' : ''}${r.low.length ? html`<b>${r.low.length}</b> running low` : ''}`,
        list: [...r.out, ...r.low].slice(0, 4), action: ['View stock', '#/inventory'] });
    }
  } else {
    const fresh = [...now].filter(([id, s]) => known.get(id) !== s).map(([id]) => [...r.out, ...r.low].find((p) => p.product_id === id));
    if (fresh.length) {
      const outs = fresh.filter((p) => p.stock_status === 'out');
      notify({ tone: outs.length ? 'red' : 'low', icon: 'bellRing',
        title: fresh.length === 1 ? (outs.length ? `${fresh[0].product_name} is out of stock` : `${fresh[0].product_name} is running low`) : `${fresh.length} products need restocking`,
        body: fresh.length === 1 ? html`${fmtQtyUnit(fresh[0].quantity, fresh[0].unit)} left · minimum ${fmtQtyUnit(fresh[0].minimum_stock, fresh[0].unit)}` : '',
        list: fresh.length > 1 ? fresh.slice(0, 4) : [], action: ['View stock', '#/inventory'] });
    }
  }
  if (state.user.role === 'cashier' && alerts.unseen > prevUnseen && !initial) {
    notify({ tone: 'teal', icon: 'history', title: 'The administrator made changes', body: html`<b>${alerts.unseen}</b> new change${alerts.unseen === 1 ? '' : 's'} to products or stock. Check that they tally.`, action: ['See changes', '#/changes'] });
  } else if (state.user.role === 'cashier' && initial && alerts.unseen) {
    notify({ tone: 'teal', icon: 'history', title: 'Changes since you last looked', body: html`<b>${alerts.unseen}</b> change${alerts.unseen === 1 ? '' : 's'} to products or stock by the administrator.`, action: ['See changes', '#/changes'] });
  }
  known = now;
  listeners.forEach((f) => f());
}
async function countUnseen() {
  try { const rows = await api('/updates', { query: { limit: 200 } }); const s = lastSeen(); return rows.filter((u) => u.id > s && u.user_name !== state.user.name).length; } catch { return 0; }
}
export function startAlerts() { stopAlerts(); known = null; checkAlerts({ initial: true }); timer = setInterval(() => checkAlerts(), 45000); }
export function stopAlerts() { clearInterval(timer); timer = null; known = null; listeners.clear(); document.querySelectorAll('.notices').forEach((n) => n.remove()); }

// ---------- pop-up notices ----------
export function notify({ tone = 'teal', icon: ic = 'bell', title, body = '', list = [], action }) {
  let box = $('.notices');
  if (!box) { box = document.createElement('div'); box.className = 'notices'; box.setAttribute('role', 'alert'); document.body.append(box); }
  const n = document.createElement('div');
  n.className = `notice n-${tone}`;
  n.innerHTML = String(html`<span class="notice-ico">${icon(ic)}</span><div class="notice-body"><b class="notice-title">${title}</b>${body ? html`<div>${body}</div>` : ''}
    ${list.length ? html`<ul>${list.map((p) => html`<li>${thumb(p)}<span>${p.product_name}</span><em class="${p.stock_status}">${p.stock_status === 'out' ? 'Out' : fmtQtyUnit(p.quantity, p.unit)}</em></li>`)}</ul>` : ''}
    ${action ? html`<a class="notice-act" href="${action[1]}">${action[0]} ${icon('arrowRight', 'sm')}</a>` : ''}</div>
    <button class="notice-x" aria-label="Dismiss">${icon('x', 'sm')}</button>`);
  const close = () => { n.classList.add('bye'); setTimeout(() => n.remove(), 200); };
  n.querySelector('.notice-x').onclick = close;
  const a = n.querySelector('.notice-act'); if (a) a.addEventListener('click', close);
  box.prepend(n);
  while (box.children.length > 3) box.lastElementChild.remove();
  setTimeout(close, 12000);
}

// ---------- bell panel ----------
export const bellCount = () => alerts.out.length + alerts.low.length + alerts.unseen;
export const bellButton = (id) => html`<button class="bell" id="${id}" aria-label="Notifications" title="Notifications">${icon(bellCount() ? 'bellRing' : 'bell')}${bellCount() ? html`<span class="bell-n">${bellCount() > 99 ? '99+' : bellCount()}</span>` : ''}</button>`;

export async function openBell() {
  const updates = await api('/updates', { query: { limit: 8 } }).catch(() => []);
  const s = lastSeen();
  const row = (p) => html`<a class="al-row" href="#/inventory" data-go>${thumb(p)}<span><b>${p.product_name}</b><small>${fmtQtyUnit(p.quantity, p.unit)} left · min ${fmtQtyUnit(p.minimum_stock, p.unit)}</small></span>
    <span class="pill ${p.stock_status}">${p.stock_status === 'out' ? 'Out of stock' : 'Low'}</span></a>`;
  const m = openModal({
    title: 'Notifications', size: 'narrow',
    body: html`<div class="al-sum"><div class="al-box red"><b class="num">${alerts.out.length}</b><span>Out of stock</span></div><div class="al-box low"><b class="num">${alerts.low.length}</b><span>Running low</span></div>
        <div class="al-box teal"><b class="num">${alerts.unseen}</b><span>New changes</span></div></div>
      ${alerts.out.length ? html`<h4 class="al-h">Out of stock</h4>${alerts.out.map(row)}` : ''}
      ${alerts.low.length ? html`<h4 class="al-h">Running low</h4>${alerts.low.map(row)}` : ''}
      ${!alerts.out.length && !alerts.low.length ? html`<p class="muted">${icon('check', 'sm')} Every product is above its minimum level.</p>` : ''}
      <h4 class="al-h">Latest changes by the administrator</h4>
      ${updates.length ? html`<ul class="upd-list compact">${updates.map((u) => raw(String(updateItem(u)).replace('<li class="upd">', `<li class="upd ${u.id > s ? 'new' : ''}">`)))}</ul>` : html`<p class="muted">No changes yet.</p>`}`,
    foot: html`<a class="btn" href="#/inventory" data-go>${icon('boxes', 'sm')} Stock levels</a><a class="btn primary" href="#/changes" data-go>${icon('history', 'sm')} All changes</a>`,
  });
  on(m.overlay, 'click', '[data-go]', () => m.close());
}
