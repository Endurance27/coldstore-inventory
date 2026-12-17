// Change log: every product and stock change made by the administrator, visible to cashiers so both sides see the same thing.
import { state, api, html, raw, icon, mount, $, on, fmtDate, todayISO, shiftISO, downloadCSV } from '../core.js';
import { updateItem, describeUpdate, markSeen, lastSeen, alerts } from '../updates.js';

const f = { product_id: '', from: '', to: '', kind: '' };
const KINDS = { '': 'All changes', product: 'Products & prices', stock: 'Stock adjustments', void: 'Voided sales' };
const kindOf = (a) => (a === 'stock_adjusted' ? 'stock' : a === 'sale_voided' ? 'void' : 'product');
const plain = (v) => String(v).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

export async function render(root) {
  if (!f.to) { f.to = todayISO(); f.from = shiftISO(f.to, -29); }
  const cashier = state.user.role === 'cashier';
  const products = await api('/products');
  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>${cashier ? 'Admin changes' : 'Change log'}</h1>
      <div class="sub">${cashier ? 'Every product, price and stock change the administrator makes shows here, so you can check that the figures tally.' : 'Every product, price and stock change. Cashiers see this same list.'}</div></div>
      <div class="page-actions"><button class="btn" id="ch-csv">${icon('download')} Export</button></div></div>
    <div class="card"><div class="toolbar">
      <select class="input" id="ch-kind">${Object.entries(KINDS).map(([k, l]) => html`<option value="${k}" ${f.kind === k ? 'selected' : ''}>${l}</option>`)}</select>
      <select class="input" id="ch-p"><option value="">All products</option>${products.map((p) => html`<option value="${p.product_id}" ${String(f.product_id) === String(p.product_id) ? 'selected' : ''}>${p.product_name}</option>`)}</select>
      <input class="input" type="date" id="ch-from" value="${f.from}" aria-label="From"><span class="muted">to</span><input class="input" type="date" id="ch-to" value="${f.to}" aria-label="To">
    </div><div id="ch-list" class="ch-list"><div class="loading">Loading…</div></div></div></div>`);

  const seen = lastSeen();
  let rows = [];
  const reload = async () => {
    f.kind = $('#ch-kind', root).value; f.product_id = $('#ch-p', root).value; f.from = $('#ch-from', root).value; f.to = $('#ch-to', root).value;
    rows = (await api('/updates', { query: { product_id: f.product_id, from: f.from, to: f.to, limit: 500 } })).filter((u) => !f.kind || kindOf(u.action) === f.kind);
    const byDay = new Map();
    for (const u of rows) { const d = u.created_at.slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(u); }
    mount($('#ch-list', root), rows.length ? html`${[...byDay].map(([d, list]) => html`<div class="ch-day"><h4>${fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h4>
      <ul class="upd-list">${list.map((u) => raw(String(updateItem(u)).replace('<li class="upd">', `<li class="upd ${u.id > seen ? 'new' : ''}">`)))}</ul></div>`)}`
      : html`<div class="empty">${icon('check', 'lg')}<p>No changes in this period.</p></div>`);
  };
  root.querySelectorAll('.toolbar select, .toolbar input').forEach((el) => el.addEventListener('change', reload));
  $('#ch-csv', root).onclick = () => downloadCSV(`changes-${f.from}-to-${f.to}.csv`, ['Date & time', 'By', 'Change', 'Details'],
    rows.map((u) => { const x = describeUpdate(u); return [new Date(u.created_at).toLocaleString('en-GB'), u.user_name || '', plain(x.title), x.lines.map(plain).join('; ')]; }));
  await reload();
  markSeen(Math.max(alerts.latest, ...rows.map((u) => u.id), 0));
}
