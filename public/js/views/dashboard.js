// Administrator dashboard (SRS §22).
import { state, api, html, icon, mount, $, on, fmtMoney, fmtQtyUnit, fmtDate, fmtTime, catIcon, thumb, scenePhoto } from '../core.js';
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
    <section class="hero">
      <div class="hero-txt">
        <div class="hero-date">${icon('calendar', 'sm')} ${fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h1>${greeting()}, ${first}</h1>
        <p>${d.transactions_today ? html`You've made <b>${d.transactions_today}</b> sale${d.transactions_today === 1 ? '' : 's'} worth <b class="num">${fmtMoney(d.sales_today)}</b> today.` : 'No sales yet today. Time to open the till!'}
          ${d.low_stock.length ? html` <b>${d.low_stock.length}</b> product${d.low_stock.length === 1 ? ' needs' : 's need'} restocking.` : ' All stock levels look healthy.'}</p>
        <div class="hero-actions"><a class="btn hero-primary lg" href="#/sell">${icon('basket', 'lg')} Start a sale</a><a class="btn hero-ghost lg" href="#/inventory/receive">${icon('truck', 'lg')} Receive stock</a></div>
      </div>
      <img class="hero-art" src="/img/coldroom.svg" alt="">
    </section>

    <div class="stats four">
      <div class="card stat s-teal"><span class="stat-ico">${icon('cash')}</span><div class="label">Sales today</div>
        <div class="value num">${fmtMoney(d.sales_today)}</div>
        ${change == null ? html`<div class="foot">No sales yesterday</div>` : html`<div class="foot ${change >= 0 ? 'up' : 'down'}">${icon(change >= 0 ? 'trending' : 'activity', 'sm')} ${change >= 0 ? '+' : '−'}${Math.abs(change)}% vs yesterday</div>`}</div>
      <div class="card stat s-violet"><span class="stat-ico">${icon('receipt')}</span><div class="label">Transactions</div>
        <div class="value num">${d.transactions_today}</div><div class="foot">${d.transactions_yesterday} yesterday</div></div>
      <div class="card stat s-amber"><span class="stat-ico">${icon('wallet')}</span><div class="label">Average sale</div>
        <div class="value num">${fmtMoney(d.average_sale_today)}</div><div class="foot">Per customer today</div></div>
      <div class="card stat s-green"><span class="stat-ico">${icon('trending')}</span><div class="label">Total sales value</div>
        <div class="value num">${fmtMoney(d.total_sales_value)}</div><div class="foot">${d.total_transactions} sales recorded</div></div>
    </div>

    <div class="stats">
      <div class="card stat s-sky"><span class="stat-ico">${icon('box')}</span><div class="label">Products</div>
        <div class="value num">${d.total_products}</div><div class="foot">Active products for sale</div></div>
      <div class="card stat s-rose"><span class="stat-ico">${icon('thermo')}</span><div class="label">Total stock in cold room</div>
        <div class="value num" style="font-size:24px">${stockText[0] || '0'}</div><div class="foot">${stockText.slice(1).join(' · ') || ' '} · worth ${fmtMoney(d.stock_value)}</div></div>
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
            ${thumb(p, 'lg')}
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
        ${d.top_products_today.length ? html`<ul class="list-plain top-list" style="margin-top:6px">${d.top_products_today.map((t, i) => html`<li><span class="rank">${i + 1}</span>${thumb(t)}<span class="grow"><b>${t.product_name}</b><span class="muted num">${fmtQtyUnit(t.q, t.unit)} sold</span></span><strong class="num">${fmtMoney(t.t)}</strong></li>`)}</ul>`
        : html`<div class="empty">No sales today yet.</div>`}
      </div>
    </div>
    <div class="card flyer-card">
      <img src="/img/flyer.jpg" alt="${state.settings.business_name} flyer">
      <div class="flyer-txt"><h3>${state.settings.business_name}</h3>
        <p class="muted">Your shop flyer: share it with customers on WhatsApp or print it for the counter.</p>
        ${state.settings.business_phone ? html`<p class="flyer-phone">${icon('phone')} <b>${state.settings.business_phone}</b></p>` : ''}
        <a class="btn" href="/img/flyer.jpg" target="_blank" rel="noopener">${icon('image')} Open full size</a></div>
    </div>
  </div>`);

  const heroImg = scenePhoto('hero');
  if (heroImg) $('.hero', root).style.setProperty('--hero-img', `url("${heroImg}")`);
  on(root, 'click', '[data-sale]', async (e, tr) => showReceipt(await api('/sales/' + tr.dataset.sale)));
}
