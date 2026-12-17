// Cashier's own sales report: day / week / month / year or any dates from the calendar. Export to CSV, print, reprint receipts.
import { state, api, html, icon, mount, $, on, fmtMoney, fmtQtyUnit, fmtDate, fmtTime, todayISO, shiftISO, downloadCSV, thumb } from '../core.js';
import { showReceipt } from './receipt.js';

const r = { preset: 'today', from: '', to: '', group: 'daily' };
const PRESETS = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['custom', 'Pick dates']];
const GROUPS = [['daily', 'By day'], ['weekly', 'By week'], ['monthly', 'By month'], ['yearly', 'By year']];

function applyPreset() {
  const t = todayISO();
  r.to = t;
  if (r.preset === 'today') { r.from = t; r.group = 'daily'; }
  if (r.preset === 'week') { const dow = (new Date(t + 'T00:00:00Z').getUTCDay() + 6) % 7; r.from = shiftISO(t, -dow); r.group = 'daily'; }
  if (r.preset === 'month') { r.from = t.slice(0, 8) + '01'; r.group = 'daily'; }
  if (r.preset === 'year') { r.from = t.slice(0, 5) + '01-01'; r.group = 'monthly'; }
}
const periodLabel = (p, g) => (g === 'yearly' ? p : g === 'monthly' ? fmtDate(p + '-01', { month: 'long', year: 'numeric' })
  : g === 'weekly' ? `Week of ${fmtDate(p, { day: 'numeric', month: 'short' })}` : fmtDate(p, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
const rangeText = () => (r.from === r.to ? fmtDate(r.from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`);

export async function render(root) {
  if (!r.from) applyPreset();
  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>My report</h1><div class="sub">Everything you sold, ${state.user.name.split(' ')[0]}. Choose a period, then export or print it.</div></div>
      <div class="page-actions"><button class="btn" id="mr-print">${icon('printer')} Print report</button><button class="btn primary" id="mr-csv">${icon('download')} Export CSV</button></div></div>
    <div class="card" style="margin-bottom:16px"><div class="toolbar" id="mr-tools">
      <div class="seg" id="mr-preset">${PRESETS.map(([k, l]) => html`<button data-p="${k}">${l}</button>`)}</div>
      <label class="date-pick">${icon('calendar', 'sm')}<input class="input" type="date" id="mr-from" aria-label="From"></label><span class="muted">to</span>
      <label class="date-pick">${icon('calendar', 'sm')}<input class="input" type="date" id="mr-to" aria-label="To"></label>
      <select class="input" id="mr-group" aria-label="Group by">${GROUPS.map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select>
    </div></div>
    <div class="print-area my-report" id="mr-body"><div class="loading">Loading…</div></div></div>`);

  const sync = () => {
    $('#mr-preset', root).querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.p === r.preset));
    $('#mr-from', root).value = r.from; $('#mr-to', root).value = r.to; $('#mr-group', root).value = r.group;
    $('#mr-from', root).max = todayISO(); $('#mr-to', root).max = todayISO();
  };
  on($('#mr-preset', root), 'click', '[data-p]', (e, b) => {
    r.preset = b.dataset.p;
    if (r.preset === 'custom') { sync(); $('#mr-from', root).showPicker?.(); return; }
    applyPreset(); sync(); load(root);
  });
  ['#mr-from', '#mr-to'].forEach((s) => $(s, root).addEventListener('change', () => {
    r.from = $('#mr-from', root).value || r.from; r.to = $('#mr-to', root).value || r.to;
    if (r.from > r.to) [r.from, r.to] = [r.to, r.from];
    r.preset = 'custom'; sync(); load(root);
  }));
  $('#mr-group', root).addEventListener('change', (e) => { r.group = e.target.value; load(root); });
  $('#mr-print', root).onclick = () => window.print();
  sync();
  await load(root);
}

async function load(root) {
  const body = $('#mr-body', root);
  mount(body, html`<div class="loading">Loading…</div>`);
  const [d, sales] = await Promise.all([
    api('/reports/my-sales', { query: { from: r.from, to: r.to, group: r.group } }),
    api('/sales', { query: { from: r.from, to: r.to, limit: 1000 } }),
  ]);
  const s = state.settings;
  const max = Math.max(1, ...d.rows.map((x) => x.total));
  mount(body, html`
    <div class="print-head"><b>${s.business_name}</b><span>Sales report · ${d.cashier.name} (@${d.cashier.username})</span><span>${rangeText()}</span><span>Printed ${new Date().toLocaleString('en-GB')}</span></div>
    <div class="stats four">
      <div class="card stat s-teal"><span class="stat-ico">${icon('cash')}</span><div class="label">Total sold</div><div class="value num">${fmtMoney(d.totals.total)}</div><div class="foot">${rangeText()}</div></div>
      <div class="card stat s-violet"><span class="stat-ico">${icon('receipt')}</span><div class="label">Sales</div><div class="value num">${d.totals.transactions}</div><div class="foot">Completed transactions</div></div>
      <div class="card stat s-amber"><span class="stat-ico">${icon('wallet')}</span><div class="label">Average sale</div><div class="value num">${fmtMoney(d.totals.average)}</div><div class="foot">Per customer</div></div>
      <div class="card stat s-rose"><span class="stat-ico">${icon('undo')}</span><div class="label">Voided</div><div class="value num">${d.totals.voided}</div><div class="foot">${fmtMoney(d.totals.voided_total)} · voided by admin</div></div>
    </div>
    <div class="split" style="margin-bottom:16px">
      <div class="card"><div class="card-head"><div><h3>Sales ${GROUPS.find((g) => g[0] === r.group)[1].toLowerCase()}</h3><div class="sub">${rangeText()}</div></div></div>
        ${d.rows.length ? html`<div class="table-wrap"><table class="t"><thead><tr><th>Period</th><th class="r">Sales</th><th class="r hide-sm">Cash</th><th class="r hide-sm">Other</th><th class="r">Total</th></tr></thead><tbody>
          ${d.rows.map((x) => html`<tr><td><div style="font-weight:600">${periodLabel(x.period, r.group)}</div><div class="mini-bar"><i style="width:${(x.total / max) * 100}%"></i></div></td>
            <td class="r num">${x.transactions}</td><td class="r num hide-sm">${fmtMoney(x.cash)}</td><td class="r num hide-sm">${fmtMoney(x.non_cash)}</td><td class="r num" style="font-weight:700">${fmtMoney(x.total)}</td></tr>`)}
          <tr class="total-row"><td>Total</td><td class="r num">${d.totals.transactions}</td><td class="r num hide-sm">${fmtMoney(d.rows.reduce((a, x) => a + x.cash, 0))}</td><td class="r num hide-sm">${fmtMoney(d.rows.reduce((a, x) => a + x.non_cash, 0))}</td><td class="r num">${fmtMoney(d.totals.total)}</td></tr>
          </tbody></table></div>` : html`<div class="empty">${icon('receipt', 'lg')}<p>No sales in this period.</p></div>`}</div>
      <div class="card"><div class="card-head"><div><h3>Payment methods</h3><div class="sub">How customers paid</div></div></div>
        ${d.by_method.length ? html`<div class="table-wrap"><table class="t"><tbody>${d.by_method.map((m) => html`<tr><td><span class="pill ${m.payment_method === 'cash' ? 'ok' : 'teal'}">${m.label}</span></td><td class="r num">${m.transactions}</td><td class="r num" style="font-weight:700">${fmtMoney(m.total)}</td></tr>`)}</tbody></table></div>`
          : html`<div class="empty">Nothing yet.</div>`}</div>
    </div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><div><h3>Products sold</h3><div class="sub">${d.products.length} product${d.products.length === 1 ? '' : 's'}</div></div></div>
      ${d.products.length ? html`<div class="table-wrap"><table class="t"><thead><tr><th>Product</th><th class="r">Quantity</th><th class="r hide-sm">Sales</th><th class="r">Amount</th></tr></thead><tbody>
        ${d.products.map((p) => html`<tr><td><div class="prod">${thumb(p)}<b>${p.product_name}</b></div></td><td class="r num">${fmtQtyUnit(p.quantity, p.unit)}</td><td class="r num hide-sm">${p.transactions}</td><td class="r num" style="font-weight:700">${fmtMoney(p.total)}</td></tr>`)}
        </tbody></table></div>` : html`<div class="empty">No products sold in this period.</div>`}</div>
    <div class="card"><div class="card-head"><div><h3>Receipts</h3><div class="sub">Tap a receipt to view or print it for a customer</div></div></div>
      ${sales.sales.length ? html`<div class="table-wrap"><table class="t"><thead><tr><th>Receipt</th><th>Date &amp; time</th><th class="hide-sm">Products</th><th>Payment</th><th class="r">Total</th><th class="no-print"></th></tr></thead><tbody>
        ${sales.sales.map((x) => html`<tr class="click ${x.status === 'voided' ? 'voided' : ''}" data-sale="${x.sale_id}"><td class="num" style="font-weight:600">#${x.receipt_number}</td>
          <td class="num" style="white-space:nowrap">${fmtDate(x.sale_date, { day: 'numeric', month: 'short' })}, ${fmtTime(x.sale_time)}</td>
          <td class="hide-sm muted" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${x.products}</td>
          <td>${x.status === 'voided' ? html`<span class="pill red">Voided</span>` : html`<span class="pill ${x.payment_method === 'cash' ? 'ok' : 'teal'}">${x.payment_method_label}</span>`}</td>
          <td class="r num" style="font-weight:600"><span class="strike">${fmtMoney(x.total_amount)}</span></td>
          <td class="no-print r"><button class="btn sm" data-print="${x.sale_id}">${icon('printer', 'sm')}<span class="hide-sm">Receipt</span></button></td></tr>`)}
        </tbody></table></div>` : html`<div class="empty">No receipts in this period.</div>`}</div>`);

  on(body, 'click', '[data-sale]', async (e, tr) => {
    const sale = await api('/sales/' + tr.dataset.sale);
    const m = showReceipt(sale);
    if (e.target.closest('[data-print]')) setTimeout(() => $('#rc-print', m.overlay).click(), 150);
  });
  $('#mr-csv', root).onclick = () => {
    const rows = [
      ['Sales report', d.cashier.name, rangeText()], [],
      ['Period', 'Sales', 'Cash', 'Other payments', 'Total'],
      ...d.rows.map((x) => [periodLabel(x.period, r.group), x.transactions, x.cash.toFixed(2), x.non_cash.toFixed(2), x.total.toFixed(2)]),
      ['Total', d.totals.transactions, '', '', d.totals.total.toFixed(2)], [],
      ['Product', 'Quantity', 'Unit', 'Sales', 'Amount'],
      ...d.products.map((p) => [p.product_name, p.quantity, p.unit, p.transactions, p.total.toFixed(2)]), [],
      ['Receipt', 'Date', 'Time', 'Products', 'Payment', 'Total', 'Status'],
      ...sales.sales.map((x) => [x.receipt_number, x.sale_date, x.sale_time, x.products, x.payment_method_label, x.total_amount.toFixed(2), x.status]),
    ];
    downloadCSV(`my-sales-${d.cashier.username}-${r.from}-to-${r.to}.csv`, rows[0], rows.slice(1));
  };
}
