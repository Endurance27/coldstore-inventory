// Inventory (SRS §9-10): stock levels, receive stock, adjustments with reasons, stock movement log.
import { state, api, html, icon, mount, $, on, toast, openModal, bindForm, fmtMoney, fmtQty, fmtQtyUnit, fmtDateTime, catIcon, thumb, stockPill, isDecimalUnit, todayISO, shiftISO, downloadCSV, lineTotal } from '../core.js';
import { refreshLowCount } from '../app.js';

let products = [];
const f = { q: '', level: 'all', tab: 'levels' };
const TYPE_LABEL = { initial: 'Opening stock', received: 'Received', sale: 'Sale', void: 'Sale voided', damaged: 'Damaged', spoiled: 'Spoiled', correction: 'Count correction' };

const isAdmin = () => state.user.role === 'admin';

export async function render(root, params) {
  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>Inventory</h1><div class="sub">Current stock, low-stock alerts and every stock movement.</div></div>
      ${isAdmin() ? html`<div class="page-actions"><button class="btn" id="inv-adjust">${icon('edit')} Adjust stock</button><button class="btn primary" id="inv-receive">${icon('packagePlus')} Receive stock</button></div>`
        : html`<div class="page-actions"><a class="btn" href="#/changes">${icon('history')} Admin changes</a></div>`}</div>
    ${isAdmin() ? '' : html`<div class="ro-note">${icon('eye', 'sm')}<span><b>View only.</b> You see the same stock figures as the administrator. Only the administrator can receive or adjust stock, and each adjustment shows here with who did it and why.</span></div>`}
    <div class="tabs" id="inv-tabs"><button data-tab="levels">Stock levels</button><button data-tab="moves">Stock movements</button></div>
    <div id="inv-body"></div></div>`);
  on($('#inv-tabs', root), 'click', '[data-tab]', (e, b) => { f.tab = b.dataset.tab; drawTab(root); });
  if (isAdmin()) {
    $('#inv-receive', root).onclick = () => stockDialog(root, null, 'received');
    $('#inv-adjust', root).onclick = () => stockDialog(root, null, 'damaged');
    on(root, 'click', '[data-receive]', (e, b) => stockDialog(root, Number(b.dataset.receive), 'received'));
    on(root, 'click', '[data-adjust]', (e, b) => stockDialog(root, Number(b.dataset.adjust), 'damaged'));
  }
  products = await api('/products', { query: isAdmin() ? { include_inactive: 1 } : {} });
  if (params[0] === 'low') f.level = 'low';
  drawTab(root);
  if (params[0] === 'receive' && isAdmin()) { history.replaceState(null, '', '#/inventory'); stockDialog(root, null, 'received'); }
}

function drawTab(root) {
  $('#inv-tabs', root).querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === f.tab));
  if (f.tab === 'levels') drawLevels(root); else drawMoves(root);
}

function drawLevels(root) {
  const active = products.filter((p) => p.status === 'active');
  const low = active.filter((p) => p.stock_status === 'low').length;
  const out = active.filter((p) => p.stock_status === 'out').length;
  const value = active.reduce((a, p) => a + lineTotal(p.quantity, p.selling_price), 0);
  mount($('#inv-body', root), html`
    <div class="stats four">
      <div class="card stat"><div class="label">Products in stock</div><div class="value num">${active.length - out}</div><div class="foot">of ${active.length} active</div></div>
      <div class="card stat"><div class="label">Low stock</div><div class="value num" style="color:var(--warn)">${low}</div><div class="foot">At or below minimum</div></div>
      <div class="card stat"><div class="label">Out of stock</div><div class="value num" style="color:var(--danger)">${out}</div><div class="foot">Cannot be sold</div></div>
      <div class="card stat"><div class="label">Stock value</div><div class="value num">${fmtMoney(value)}</div><div class="foot">At selling price</div></div>
    </div>
    <div class="card">
      <div class="toolbar">
        <div class="search">${icon('search', 's')}<input class="input small" id="inv-q" type="search" placeholder="Search products" value="${f.q}"></div>
        <div class="seg" id="inv-level">${[['all', 'All'], ['low', `Low & out (${low + out})`], ['ok', 'Healthy']].map(([k, l]) => html`<button data-l="${k}" class="${f.level === k ? 'active' : ''}">${l}</button>`)}</div>
        <button class="btn sm" id="inv-csv">${icon('download', 'sm')} CSV</button>
      </div>
      <div class="table-wrap" id="inv-table"></div>
    </div>`);
  $('#inv-q', root).addEventListener('input', (e) => { f.q = e.target.value; drawLevelTable(root); });
  on($('#inv-level', root), 'click', '[data-l]', (e, b) => { f.level = b.dataset.l; $('#inv-level', root).querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); drawLevelTable(root); });
  $('#inv-csv', root).onclick = () => downloadCSV(`inventory-${todayISO()}.csv`, ['Code', 'Product', 'Category', 'Unit', 'Quantity', 'Minimum', 'Status', 'Price', 'Value'],
    levelRows().map((p) => [p.sku, p.product_name, p.category, p.unit, p.quantity, p.minimum_stock, p.status === 'inactive' ? 'inactive' : p.stock_status, p.selling_price.toFixed(2), lineTotal(p.quantity, p.selling_price).toFixed(2)]));
  drawLevelTable(root);
}
function levelRows() {
  const t = f.q.trim().toLowerCase();
  return products.filter((p) => (f.level === 'all' || (f.level === 'low' ? p.stock_status !== 'ok' && p.status === 'active' : p.stock_status === 'ok')) &&
    (!t || p.product_name.toLowerCase().includes(t) || p.sku.toLowerCase().includes(t)))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1));
}
function drawLevelTable(root) {
  const rows = levelRows();
  mount($('#inv-table', root), rows.length ? html`<table class="t"><thead><tr><th>Product</th><th class="r">Current stock</th><th class="hide-sm" style="width:140px">Level</th><th class="r hide-sm">Minimum</th><th>Status</th>${isAdmin() ? html`<th></th>` : ''}</tr></thead><tbody>
    ${rows.map((p) => {
      const pct = p.minimum_stock > 0 ? Math.min(100, (p.quantity / (p.minimum_stock * 3)) * 100) : (p.quantity > 0 ? 100 : 0);
      return html`<tr><td><div class="prod">${thumb(p)}<div><div style="font-weight:600">${p.product_name}</div><div class="muted" style="font-size:12.5px">${p.sku} · ${fmtMoney(p.selling_price)}/${p.unit}</div></div></div></td>
        <td class="r num" style="font-weight:600">${fmtQtyUnit(p.quantity, p.unit)}</td>
        <td class="hide-sm"><div class="bar-track ${p.stock_status}"><i style="width:${pct}%"></i></div></td>
        <td class="r num hide-sm muted">${fmtQtyUnit(p.minimum_stock, p.unit)}</td>
        <td>${stockPill(p)}</td>
        ${isAdmin() ? html`<td><div class="row-actions"><button class="btn sm" data-adjust="${p.product_id}" title="Adjust">${icon('edit', 'sm')}<span class="hide-sm">Adjust</span></button><button class="btn sm primary" data-receive="${p.product_id}">${icon('plus', 'sm')}<span class="hide-sm">Receive</span></button></div></td>` : ''}</tr>`;
    })}</tbody></table>` : html`<div class="empty">${icon('check', 'lg')}<p>Nothing to show.</p></div>`);
}

// ---------- movements ----------
const mf = { product_id: '', type: '', from: '', to: '' };
async function drawMoves(root) {
  if (!mf.to) { mf.to = todayISO(); mf.from = shiftISO(mf.to, -6); }
  mount($('#inv-body', root), html`<div class="card">
    <div class="toolbar">
      <select class="input" id="mv-p"><option value="">All products</option>${products.map((p) => html`<option value="${p.product_id}" ${String(mf.product_id) === String(p.product_id) ? 'selected' : ''}>${p.product_name}</option>`)}</select>
      <select class="input" id="mv-t"><option value="">All movement types</option>${Object.entries(TYPE_LABEL).map(([k, l]) => html`<option value="${k}" ${mf.type === k ? 'selected' : ''}>${l}</option>`)}</select>
      <input class="input" type="date" id="mv-from" value="${mf.from}" aria-label="From"><span class="muted">to</span><input class="input" type="date" id="mv-to" value="${mf.to}" aria-label="To">
      <button class="btn sm" id="mv-csv">${icon('download', 'sm')} CSV</button>
    </div><div class="table-wrap" id="mv-table"><div class="loading">Loading…</div></div></div>`);
  const reload = async () => {
    mf.product_id = $('#mv-p', root).value; mf.type = $('#mv-t', root).value; mf.from = $('#mv-from', root).value; mf.to = $('#mv-to', root).value;
    const rows = await api('/stock/movements', { query: { ...mf, limit: 1000 } });
    $('#mv-csv', root).onclick = () => downloadCSV('stock-movements.csv', ['Date', 'Product', 'Type', 'Change', 'Unit', 'Balance after', 'Reason', 'By'],
      rows.map((r) => [r.date, r.product_name, TYPE_LABEL[r.transaction_type] || r.transaction_type, r.quantity, r.unit, r.balance_after, r.reason || '', r.user_name || '']));
    mount($('#mv-table', root), rows.length ? html`<table class="t"><thead><tr><th>When</th><th>Product</th><th>Type</th><th class="r">Change</th><th class="r hide-sm">Balance</th><th class="hide-sm">Reason</th><th class="hide-sm">By</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td class="num" style="white-space:nowrap">${fmtDateTime(r.date)}</td><td style="font-weight:600">${r.product_name}</td>
        <td><span class="pill ${r.quantity > 0 ? 'ok' : r.transaction_type === 'sale' ? 'teal' : 'low'}">${TYPE_LABEL[r.transaction_type] || r.transaction_type}</span></td>
        <td class="r num" style="font-weight:600;color:${r.quantity > 0 ? 'var(--success)' : r.quantity < 0 ? 'var(--text)' : 'var(--muted)'}">${r.quantity > 0 ? '+' : ''}${fmtQty(r.quantity)} ${r.unit}</td>
        <td class="r num hide-sm">${fmtQtyUnit(r.balance_after, r.unit)}</td><td class="hide-sm muted">${r.reason || ''}</td><td class="hide-sm">${r.user_name || ''}</td></tr>`)}
      </tbody></table>` : html`<div class="empty">No stock movements in this period.</div>`);
  };
  ['#mv-p', '#mv-t', '#mv-from', '#mv-to'].forEach((s) => $(s, root).addEventListener('change', reload));
  await reload();
}

// ---------- receive / adjust dialog (FR-STOCK-001, FR-STOCK-003) ----------
function stockDialog(root, productId, initialType) {
  const list = products.filter((p) => p.status === 'active' || p.product_id === productId);
  const types = state.settings.stock_types;
  const receiving = initialType === 'received';
  const m = openModal({
    title: receiving ? 'Receive stock' : 'Adjust stock',
    body: html`<form id="sf"><div class="form-error hidden"></div>
      <label class="field"><span>Product *</span><select class="input" name="product_id" id="sf-p" required>
        <option value="">Choose a product…</option>${list.map((p) => html`<option value="${p.product_id}" ${p.product_id === productId ? 'selected' : ''}>${p.product_name} (${fmtQtyUnit(p.quantity, p.unit)})</option>`)}</select></label>
      <label class="field"><span>Reason *</span><select class="input" name="type" id="sf-t">
        ${Object.entries(types).filter(([k]) => receiving ? k === 'received' : true).map(([k, l]) => html`<option value="${k}" ${k === initialType ? 'selected' : ''}>${l}</option>`)}</select></label>
      <label class="field"><span id="sf-ql">Quantity *</span><div class="input-affix"><input class="input has-post num" name="quantity" id="sf-q" inputmode="decimal" required placeholder="0"><span class="post" id="sf-u">—</span></div><small id="sf-hint"></small></label>
      <label class="field"><span>Note</span><input class="input" name="reason" maxlength="200" placeholder="${receiving ? 'e.g. Supplier delivery, invoice #123' : 'Describe what happened'}"></label>
      <div class="change-box neutral" id="sf-prev"><span>New stock level</span><strong class="num">—</strong></div>
    </form>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" type="submit" form="sf">${receiving ? 'Add to stock' : 'Save adjustment'}</button>`,
  });
  const sel = $('#sf-p', m.el); const typ = $('#sf-t', m.el); const q = $('#sf-q', m.el);
  const preview = () => {
    const p = products.find((x) => x.product_id === Number(sel.value));
    const t = typ.value;
    $('#sf-u', m.el).textContent = p ? p.unit : '—';
    $('#sf-ql', m.el).textContent = t === 'correction' ? 'Counted quantity *' : t === 'received' ? 'Quantity received *' : 'Quantity to remove *';
    $('#sf-hint', m.el).textContent = p ? `Currently ${fmtQtyUnit(p.quantity, p.unit)} in stock.${isDecimalUnit(p.unit) ? '' : ' Whole numbers only.'}` : '';
    const box = $('#sf-prev', m.el); const v = Number(q.value);
    if (!p || q.value === '' || !Number.isFinite(v)) { box.className = 'change-box neutral'; mount(box, html`<span>New stock level</span><strong class="num">—</strong>`); return; }
    const after = t === 'correction' ? v : t === 'received' ? p.quantity + v : p.quantity - v;
    box.className = 'change-box' + (after < 0 ? ' short' : t === 'received' ? '' : ' neutral');
    mount(box, html`<span>${fmtQtyUnit(p.quantity, p.unit)} → </span><strong class="num">${after < 0 ? 'Not enough stock' : fmtQtyUnit(Math.round(after * 1000) / 1000, p.unit)}</strong>`);
  };
  [sel, typ, q].forEach((el) => el.addEventListener('input', preview));
  preview();
  if (productId) setTimeout(() => q.focus(), 40);
  bindForm($('#sf', m.el), async (v) => {
    const r = await api(`/products/${v.product_id}/stock`, { method: 'POST', body: { type: v.type, quantity: v.quantity, reason: v.reason } });
    const i = products.findIndex((p) => p.product_id === r.product_id);
    products[i] = r;
    toast(`${r.product_name}: now ${fmtQtyUnit(r.quantity, r.unit)}.`, 'success');
    m.close();
    drawTab(root);
    refreshLowCount();
  });
}
