// Administrator dashboard (SRS §22).
import { state, api, html, icon, mount, $, on, fmtMoney, fmtQtyUnit, fmtDate, fmtTime, catIcon } from '../core.js';
import { showReceipt } from './receipt.js';

function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

function niceMax(v) {
  if (v <= 0) return 100;
  const mag = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s * 4 >= v);
  return step * 4;
}

export async function render(root) {
  const d = await api('/dashboard');
  const first = state.user.name.split(' ')[0];
  const change = d.sales_yesterday ? Math.round(((d.sales_today - d.sales_yesterday) / d.sales_yesterday) * 100) : null;
  const max = niceMax(Math.max(...d.week.map((w) => w.total)));
  const weekTotal = d.week.reduce((a, w) => a + w.total, 0);
  const stockText = Object.entries(d.stock_by_unit).map(([u, q]) => fmtQtyUnit(q, u));

  mount(root, html`<div class="page">
    <div class="page-head">
      <div><h1>${greeting()}, ${first}</h1><div class="sub">${fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
      <div class="page-actions"><a class="btn" href="#/inventory/receive">${icon('packagePlus')} Receive stock</a><a class="btn primary" href="#/sell">${icon('basket')} Start a sale</a></div>
    </div>

    <div class="stats">
      <div class="card stat"><div class="label">Sales today</div><span class="badge-ico tint-teal">${icon('cash')}</span>
        <div class="value num">${fmtMoney(d.sales_today)}</div>
        ${change == null ? html`<div class="foot">No sales yesterday</div>` : html`<div class="foot ${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}% vs yesterday</div>`}</div>
      <div class="card stat"><div class="label">Transactions</div><span class="badge-ico tint-violet">${icon('receipt')}</span>
        <div class="value num">${d.transactions_today}</div><div class="foot">${d.transactions_yesterday} yesterday</div></div>
      <div class="card stat"><div class="label">Average sale</div><span class="badge-ico tint-amber">${icon('wallet')}</span>
        <div class="value num">${fmtMoney(d.average_sale_today)}</div><div class="foot">Per customer today</div></div>
      <div class="card stat"><div class="label">Total sales value</div><span class="badge-ico tint-green">${icon('trending')}</span>
        <div class="value num">${fmtMoney(d.total_sales_value)}</div><div class="foot">${d.total_transactions} sales recorded</div></div>
    </div>

    <div class="stats">
      <div class="card stat"><div class="label">Products</div><span class="badge-ico tint-teal">${icon('box')}</span>
        <div class="value num">${d.total_products}</div><div class="foot">Active products for sale</div></div>
      <div class="card stat"><div class="label">Total stock</div><span class="badge-ico tint-violet">${icon('boxes')}</span>
        <div class="value num" style="font-size:22px">${stockText[0] || '0'}</div><div class="foot">${stockText.slice(1).join(' · ') || ' '} · worth ${fmtMoney(d.stock_value)}</div></div>
    </div>

    <div class="split" style="margin-bottom:16px">
      <div class="card">
        <div class="card-head"><div><h3>Sales this week</h3><div class="sub">${fmtMoney(weekTotal)} over the last 7 days</div></div><a href="#/reports" class="btn ghost sm">Reports</a></div>
        <div class="chart">
          <div class="axis num">${[4, 3, 2, 1, 0].map((i) => html`<span>₵${Math.round((max / 4) * i).toLocaleString()}</span>`)}</div>
          <div class="bars">${d.week.map((w, i) => html`<div class="bar ${i === 6 ? 'today' : ''}">
              <span class="tip num">${fmtMoney(w.total)} · ${w.transactions} sale${w.transactions === 1 ? '' : 's'}</span>
              <i style="height:${(w.total / max) * 100}%"></i><b>${i === 6 ? 'Today' : fmtDate(w.date, { weekday: 'short' })}</b></div>`)}</div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><div><h3>Needs attention</h3><div class="sub">${d.low_stock.length} low-stock product${d.low_stock.length === 1 ? '' : 's'}</div></div><a href="#/inventory" class="btn ghost sm">Inventory</a></div>
        ${d.low_stock.length ? html`<ul class="attn">${d.low_stock.slice(0, 6).map((p) => html`<li>
            <span class="cat-ico ${p.stock_status === 'out' ? 'tint-red' : 'tint-amber'}">${icon(p.stock_status === 'out' ? 'ban' : 'alert')}</span>
            <div class="grow"><div class="t1">${p.product_name}</div><div class="t2 num">${fmtQtyUnit(p.quantity, p.unit)} left · reorder at ${fmtQtyUnit(p.minimum_stock, p.unit)}</div></div>
            <span class="pill ${p.stock_status === 'out' ? 'out' : 'low'}">${p.stock_status === 'out' ? 'Out' : 'Low'}</span></li>`)}</ul>
          ${d.low_stock.length > 6 ? html`<div style="padding:0 20px 16px"><a href="#/inventory">View all ${d.low_stock.length} →</a></div>` : ''}`
        : html`<div class="empty">${icon('check', 'lg')}<p>All products are above their minimum stock level.</p></div>`}
      </div>
    </div>

    <div class="split">
      <div class="card">
        <div class="card-head"><div><h3>Recent sales</h3></div><a href="#/sales" class="btn ghost sm">All sales</a></div>
        ${d.recent.length ? html`<div class="table-wrap" style="margin-top:12px"><table class="t"><thead><tr><th>Receipt</th><th>Time</th><th class="hide-sm">Cashier</th><th>Payment</th><th class="r">Total</th></tr></thead>
          <tbody>${d.recent.map((s) => html`<tr class="click ${s.status === 'voided' ? 'voided' : ''}" data-sale="${s.sale_id}"><td class="num">#${s.receipt_number}</td>
            <td class="num">${fmtDate(s.sale_date, { day: 'numeric', month: 'short' })}, ${fmtTime(s.sale_time)}</td><td class="hide-sm">${s.cashier_name}</td>
            <td>${s.status === 'voided' ? html`<span class="pill red">Voided</span>` : s.payment_method_label}</td><td class="r num"><span class="strike">${fmtMoney(s.total_amount)}</span></td></tr>`)}</tbody></table></div>`
        : html`<div class="empty">No sales yet.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><div><h3>Top products today</h3></div></div>
        ${d.top_products_today.length ? html`<ul class="list-plain" style="margin-top:6px">${d.top_products_today.map((t) => html`<li><span>${t.product_name} <span class="muted num">· ${fmtQtyUnit(t.q, t.unit)}</span></span><strong class="num">${fmtMoney(t.t)}</strong></li>`)}</ul>`
        : html`<div class="empty">No sales today yet.</div>`}
      </div>
    </div>
  </div>`);

  on(root, 'click', '[data-sale]', async (e, tr) => showReceipt(await api('/sales/' + tr.dataset.sale)));
}
