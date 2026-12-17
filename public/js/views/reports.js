// Basic reports (SRS §28): sales (daily/weekly/monthly, by cashier, by product), inventory, stock movement, product list.
import { api, html, icon, mount, $, on, fmtMoney, fmtQty, fmtQtyUnit, fmtDate, fmtDateTime, todayISO, shiftISO, downloadCSV, catIcon, stockPill } from '../core.js';

const TABS = { sales: 'Sales', cashiers: 'By cashier', products: 'By product', inventory: 'Inventory', movement: 'Stock movement', list: 'Product list' };
const r = { tab: 'sales', group: 'daily', from: '', to: '', preset: '29' };

export async function render(root) {
  if (!r.to) { r.to = todayISO(); r.from = shiftISO(r.to, -29); }
  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>Reports</h1><div class="sub">Sales, inventory and product reports. Export any table to CSV.</div></div>
      <div class="page-actions"><button class="btn" id="rp-print">${icon('printer')} Print</button><button class="btn primary" id="rp-csv">${icon('download')} Export CSV</button></div></div>
    <div class="tabs" id="rp-tabs">${Object.entries(TABS).map(([k, l]) => html`<button data-tab="${k}">${l}</button>`)}</div>
    <div class="card print-area"><div class="toolbar no-print" id="rp-tools"></div><div id="rp-body"><div class="loading">Loading…</div></div></div></div>`);
  on($('#rp-tabs', root), 'click', '[data-tab]', (e, b) => { r.tab = b.dataset.tab; draw(root); });
  $('#rp-print', root).onclick = () => window.print();
  draw(root);
}

function tools(root, { dates = true, group = false } = {}) {
  const presets = [['0', 'Today'], ['6', '7 days'], ['29', '30 days'], ['month', 'This month'], ['custom', 'Custom']];
  mount($('#rp-tools', root), html`${dates ? html`<div class="seg" id="rp-preset">${presets.map(([k, l]) => html`<button data-p="${k}" class="${r.preset === k ? 'active' : ''}">${l}</button>`)}</div>
      <input class="input" type="date" id="rp-from" value="${r.from}" aria-label="From"><span class="muted">to</span><input class="input" type="date" id="rp-to" value="${r.to}" aria-label="To">` : ''}
    ${group ? html`<div class="seg" id="rp-group">${['daily', 'weekly', 'monthly'].map((g) => html`<button data-g="${g}" class="${r.group === g ? 'active' : ''}">${g[0].toUpperCase() + g.slice(1)}</button>`)}</div>` : ''}`);
  if (dates) {
    on($('#rp-preset', root), 'click', '[data-p]', (e, b) => {
      r.preset = b.dataset.p; r.to = todayISO();
      if (r.preset === 'month') r.from = r.to.slice(0, 8) + '01';
      else if (r.preset !== 'custom') r.from = shiftISO(r.to, -Number(r.preset));
      draw(root);
    });
    ['#rp-from', '#rp-to'].forEach((s) => $(s, root).addEventListener('change', () => { r.from = $('#rp-from', root).value; r.to = $('#rp-to', root).value; r.preset = 'custom'; draw(root); }));
  }
  if (group) on($('#rp-group', root), 'click', '[data-g]', (e, b) => { r.group = b.dataset.g; draw(root); });
}

const periodLabel = (p, g) => (g === 'monthly' ? fmtDate(p + '-01', { month: 'long', year: 'numeric' }) : g === 'weekly' ? `Week of ${fmtDate(p, { day: 'numeric', month: 'short' })}` : fmtDate(p, { weekday: 'short', day: 'numeric', month: 'short' }));
const head = (title, sub) => html`<div class="card-head" style="padding-bottom:14px"><div><h3>${title}</h3><div class="sub">${sub}</div></div></div>`;
const rangeText = () => `${fmtDate(r.from)} – ${fmtDate(r.to)}`;

async function draw(root) {
  $('#rp-tabs', root).querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === r.tab));
  const body = $('#rp-body', root);
  const csv = (name, headers, rows) => { $('#rp-csv', root).onclick = () => downloadCSV(`${name}-${r.from}-to-${r.to}.csv`, headers, rows); };
  mount(body, html`<div class="loading">Loading…</div>`);
  const q = { from: r.from, to: r.to };

  if (r.tab === 'sales') {
    tools(root, { group: true });
    const d = await api('/reports/sales', { query: { ...q, group: r.group } });
    const max = Math.max(1, ...d.rows.map((x) => x.total));
    csv(`sales-${r.group}`, ['Period', 'Transactions', 'Cash', 'Non-cash', 'Total', 'Average sale'], d.rows.map((x) => [x.period, x.transactions, x.cash.toFixed(2), x.non_cash.toFixed(2), x.total.toFixed(2), x.average.toFixed(2)]));
    mount(body, html`${head(`${r.group[0].toUpperCase() + r.group.slice(1)} sales`, rangeText())}
      <div class="stats four" style="padding:0 20px">
        <div class="card stat"><div class="label">Total sales</div><div class="value num">${fmtMoney(d.totals.total)}</div></div>
        <div class="card stat"><div class="label">Transactions</div><div class="value num">${d.totals.transactions}</div></div>
        <div class="card stat"><div class="label">Average sale</div><div class="value num">${fmtMoney(d.totals.average)}</div></div>
        <div class="card stat"><div class="label">Voided</div><div class="value num">${d.totals.voided}</div><div class="foot">${fmtMoney(d.totals.voided_total)}</div></div>
      </div>
      ${d.by_method.length ? html`<div style="padding:0 20px 16px;display:flex;gap:10px;flex-wrap:wrap">${d.by_method.map((m) => html`<span class="pill teal" style="padding:6px 12px;font-size:13px">${m.label}: ${fmtMoney(m.total)} · ${m.transactions}</span>`)}</div>` : ''}
      <div class="table-wrap">${d.rows.length ? html`<table class="t"><thead><tr><th>Period</th><th class="r">Transactions</th><th class="r hide-sm">Cash</th><th class="r hide-sm">Non-cash</th><th class="hide-sm" style="width:22%"></th><th class="r">Total</th></tr></thead><tbody>
        ${d.rows.map((x) => html`<tr><td>${periodLabel(x.period, r.group)}</td><td class="r num">${x.transactions}</td><td class="r num hide-sm">${fmtMoney(x.cash)}</td><td class="r num hide-sm">${fmtMoney(x.non_cash)}</td>
          <td class="hide-sm"><div class="bar-track"><i style="width:${(x.total / max) * 100}%"></i></div></td><td class="r num" style="font-weight:600">${fmtMoney(x.total)}</td></tr>`)}
        </tbody><tfoot><tr><td>Total</td><td class="r num">${d.totals.transactions}</td><td class="hide-sm"></td><td class="hide-sm"></td><td class="hide-sm"></td><td class="r num">${fmtMoney(d.totals.total)}</td></tr></tfoot></table>`
        : html`<div class="empty">No sales in this period.</div>`}</div>`);
  } else if (r.tab === 'cashiers') {
    tools(root);
    const d = await api('/reports/cashiers', { query: q });
    csv('sales-by-cashier', ['Cashier', 'Username', 'Transactions', 'Total', 'Average', 'Last sale'], d.rows.map((x) => [x.name, x.username, x.transactions, x.total.toFixed(2), x.average.toFixed(2), x.last_sale || '']));
    mount(body, html`${head('Sales by cashier', rangeText())}<div class="table-wrap"><table class="t"><thead><tr><th>Staff member</th><th class="r">Transactions</th><th class="r hide-sm">Average sale</th><th class="hide-sm">Last sale</th><th class="r">Total</th></tr></thead><tbody>
      ${d.rows.map((x) => html`<tr><td><b>${x.name}</b> <span class="muted">@${x.username}</span>${x.status !== 'active' ? html` <span class="pill grey">Inactive</span>` : ''}</td><td class="r num">${x.transactions}</td>
        <td class="r num hide-sm">${fmtMoney(x.average)}</td><td class="hide-sm num">${x.last_sale ? fmtDateTime(x.last_sale) : '—'}</td><td class="r num" style="font-weight:600">${fmtMoney(x.total)}</td></tr>`)}
      </tbody><tfoot><tr><td>Total</td><td class="r num">${d.rows.reduce((a, x) => a + x.transactions, 0)}</td><td class="hide-sm"></td><td class="hide-sm"></td><td class="r num">${fmtMoney(d.rows.reduce((a, x) => a + x.total, 0))}</td></tr></tfoot></table></div>`);
  } else if (r.tab === 'products') {
    tools(root);
    const d = await api('/reports/products', { query: q });
    const total = d.rows.reduce((a, x) => a + x.total, 0);
    csv('sales-by-product', ['Code', 'Product', 'Category', 'Quantity sold', 'Unit', 'Transactions', 'Total', 'Share %'], d.rows.map((x) => [x.sku, x.product_name, x.category, x.quantity, x.unit, x.transactions, x.total.toFixed(2), total ? ((x.total / total) * 100).toFixed(1) : '0']));
    mount(body, html`${head('Sales by product', rangeText())}<div class="table-wrap"><table class="t"><thead><tr><th>Product</th><th class="r">Qty sold</th><th class="r hide-sm">Sales</th><th class="hide-sm" style="width:18%">Share</th><th class="r">Total</th></tr></thead><tbody>
      ${d.rows.map((x) => html`<tr><td><div class="prod">${catIcon(x.category)}<div><b>${x.product_name}</b><div class="muted" style="font-size:12.5px">${x.category}</div></div></div></td>
        <td class="r num">${fmtQtyUnit(x.quantity, x.unit)}</td><td class="r num hide-sm">${x.transactions}</td>
        <td class="hide-sm"><div class="bar-track"><i style="width:${total ? (x.total / total) * 100 : 0}%"></i></div></td><td class="r num" style="font-weight:600">${fmtMoney(x.total)}</td></tr>`)}
      </tbody><tfoot><tr><td>Total</td><td></td><td class="hide-sm"></td><td class="hide-sm"></td><td class="r num">${fmtMoney(total)}</td></tr></tfoot></table></div>`);
  } else if (r.tab === 'inventory') {
    tools(root, { dates: false });
    const d = await api('/reports/inventory');
    const active = d.rows.filter((x) => x.status === 'active');
    const value = active.reduce((a, x) => a + x.stock_value, 0);
    const low = active.filter((x) => x.stock_status !== 'ok');
    $('#rp-csv', root).onclick = () => downloadCSV(`inventory-${todayISO()}.csv`, ['Code', 'Product', 'Category', 'Quantity', 'Unit', 'Minimum', 'Status', 'Price', 'Stock value'],
      d.rows.map((x) => [x.sku, x.product_name, x.category, x.quantity, x.unit, x.minimum_stock, x.status === 'inactive' ? 'inactive' : x.stock_status, x.selling_price.toFixed(2), x.stock_value.toFixed(2)]));
    mount(body, html`${head('Current stock', `As of ${fmtDateTime(new Date().toISOString())} · ${low.length} low-stock product(s) · stock value ${fmtMoney(value)}`)}
      <div class="table-wrap"><table class="t"><thead><tr><th>Product</th><th class="r">Quantity</th><th class="r hide-sm">Minimum</th><th>Status</th><th class="r hide-sm">Price</th><th class="r">Value</th></tr></thead><tbody>
      ${d.rows.map((x) => html`<tr><td><b>${x.product_name}</b> <span class="muted">· ${x.category}</span></td><td class="r num">${fmtQtyUnit(x.quantity, x.unit)}</td><td class="r num hide-sm muted">${fmtQtyUnit(x.minimum_stock, x.unit)}</td>
        <td>${stockPill(x)}</td><td class="r num hide-sm">${fmtMoney(x.selling_price)}</td><td class="r num" style="font-weight:600">${fmtMoney(x.stock_value)}</td></tr>`)}
      </tbody><tfoot><tr><td>Total (active products)</td><td></td><td class="hide-sm"></td><td></td><td class="hide-sm"></td><td class="r num">${fmtMoney(value)}</td></tr></tfoot></table></div>`);
  } else if (r.tab === 'movement') {
    tools(root);
    const d = await api('/reports/stock-movement', { query: q });
    const rows = d.rows.filter((x) => x.opening || x.received || x.sold || x.written_off || x.corrections || x.returned || x.closing);
    csv('stock-movement', ['Code', 'Product', 'Unit', 'Opening', 'Received', 'Sold', 'Returned (voids)', 'Damaged/spoiled', 'Corrections', 'Closing'],
      rows.map((x) => [x.sku, x.product_name, x.unit, x.opening, x.received, x.sold, x.returned, x.written_off, x.corrections, x.closing]));
    const n = (v) => (v ? fmtQty(v) : html`<span class="subtle">–</span>`);
    mount(body, html`${head('Stock movement', `${rangeText()} · Opening + received − sold + returned − written off ± corrections = closing`)}
      <div class="table-wrap"><table class="t"><thead><tr><th>Product</th><th class="r">Opening</th><th class="r">Received</th><th class="r">Sold</th><th class="r hide-sm">Returned</th><th class="r hide-sm">Damaged / spoiled</th><th class="r hide-sm">Corrections</th><th class="r">Closing</th></tr></thead><tbody>
      ${rows.map((x) => html`<tr><td><b>${x.product_name}</b> <span class="muted">(${x.unit})</span></td><td class="r num">${n(x.opening)}</td><td class="r num" style="color:var(--success)">${n(x.received)}</td>
        <td class="r num">${n(x.sold)}</td><td class="r num hide-sm">${n(x.returned)}</td><td class="r num hide-sm" style="color:var(--warn)">${n(x.written_off)}</td><td class="r num hide-sm">${n(x.corrections)}</td><td class="r num" style="font-weight:700">${fmtQty(x.closing)}</td></tr>`)}
      </tbody></table></div>`);
  } else if (r.tab === 'list') {
    tools(root, { dates: false });
    const d = await api('/reports/inventory');
    $('#rp-csv', root).onclick = () => downloadCSV(`product-list-${todayISO()}.csv`, ['Code', 'Product', 'Category', 'Unit', 'Current price', 'Available quantity', 'Status'],
      d.rows.map((x) => [x.sku, x.product_name, x.category, x.unit, x.selling_price.toFixed(2), x.quantity, x.status]));
    mount(body, html`${head('Product list', `${d.rows.length} products`)}<div class="table-wrap"><table class="t"><thead><tr><th>Code</th><th>Product</th><th class="hide-sm">Category</th><th class="r">Current price</th><th class="r">Available</th><th class="hide-sm">Status</th></tr></thead><tbody>
      ${d.rows.map((x) => html`<tr><td class="num muted">${x.sku}</td><td><b>${x.product_name}</b></td><td class="hide-sm">${x.category}</td><td class="r num">${fmtMoney(x.selling_price)}/${x.unit}</td>
        <td class="r num">${fmtQtyUnit(x.quantity, x.unit)}</td><td class="hide-sm">${x.status === 'active' ? html`<span class="pill ok">Active</span>` : html`<span class="pill grey">Inactive</span>`}</td></tr>`)}
      </tbody></table></div>`);
  }
}
