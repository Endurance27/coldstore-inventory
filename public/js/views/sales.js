// Sales history (SRS §20, §27). Admin: all sales + void. Cashier: own sales + today's summary (cashier dashboard, §22).
import { state, api, html, icon, mount, $, on, toast, confirmDialog, fmtMoney, fmtDate, fmtTime, todayISO, shiftISO, downloadCSV } from '../core.js';
import { showReceipt } from './receipt.js';
import { refreshLowCount } from '../app.js';

const f = { q: '', from: '', to: '', cashier_id: '', payment_method: '', status: '' };

export async function render(root) {
  const admin = state.user.role === 'admin';
  if (!f.to) { f.to = todayISO(); f.from = admin ? shiftISO(f.to, -6) : f.to; }
  const labels = state.settings.payment_method_labels;
  const [dash, users] = await Promise.all([admin ? null : api('/dashboard'), admin ? api('/users') : []]);

  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>${admin ? 'Sales' : 'My sales'}</h1><div class="sub">${admin ? 'Every completed sale, with receipts.' : `Your transactions, ${state.user.name.split(' ')[0]}. Tap a sale to view or print its receipt.`}</div></div>
      <div class="page-actions">${admin ? '' : html`<a class="btn" href="#/myreport">${icon('fileText')} My report</a>`}<button class="btn" id="sl-csv">${icon('download')} Export</button><a class="btn primary" href="#/sell">${icon('basket')} New sale</a></div></div>
    ${dash ? html`<div class="stats four">
      <div class="card stat s-teal"><span class="stat-ico">${icon('cash')}</span><div class="label">My sales today</div><div class="value num">${fmtMoney(dash.my_sales_today)}</div><div class="foot">${dash.my_transactions_today} transaction${dash.my_transactions_today === 1 ? '' : 's'}</div></div>
      <div class="card stat s-green"><span class="stat-ico">${icon('box')}</span><div class="label">Products available</div><div class="value num">${dash.available_products}</div><div class="foot">In stock to sell</div></div>
      <a class="card stat s-amber click-card" href="#/inventory"><span class="stat-ico">${icon('alert')}</span><div class="label">Running low</div><div class="value num" style="color:var(--warn)">${dash.low_stock}</div><div class="foot">At or below minimum</div></a>
      <a class="card stat s-rose click-card" href="#/inventory"><span class="stat-ico">${icon('packageX')}</span><div class="label">Out of stock</div><div class="value num" style="color:var(--danger)">${dash.out_of_stock}</div><div class="foot">Cannot be sold</div></a>
    </div>` : ''}
    <div class="card">
      <div class="toolbar">
        <div class="search">${icon('search', 's')}<input class="input small" id="sl-q" type="search" placeholder="Receipt number or product" value="${f.q}"></div>
        <input class="input" type="date" id="sl-from" value="${f.from}" aria-label="From"><span class="muted">to</span><input class="input" type="date" id="sl-to" value="${f.to}" aria-label="To">
        ${admin ? html`<select class="input" id="sl-cashier"><option value="">All staff</option>${users.map((u) => html`<option value="${u.user_id}" ${String(f.cashier_id) === String(u.user_id) ? 'selected' : ''}>${u.name}</option>`)}</select>` : ''}
        <select class="input" id="sl-pm"><option value="">All payments</option>${Object.entries(labels).map(([k, l]) => html`<option value="${k}" ${f.payment_method === k ? 'selected' : ''}>${l}</option>`)}</select>
        ${admin ? html`<select class="input" id="sl-st"><option value="">Any status</option><option value="completed" ${f.status === 'completed' ? 'selected' : ''}>Completed</option><option value="voided" ${f.status === 'voided' ? 'selected' : ''}>Voided</option></select>` : ''}
      </div>
      <div id="sl-sum" style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;gap:24px;flex-wrap:wrap"></div>
      <div class="table-wrap" id="sl-table"><div class="loading">Loading…</div></div>
    </div></div>`);

  let rows = [];
  let timer;
  const reload = async () => {
    f.q = $('#sl-q', root).value; f.from = $('#sl-from', root).value; f.to = $('#sl-to', root).value;
    f.payment_method = $('#sl-pm', root).value;
    if (admin) { f.cashier_id = $('#sl-cashier', root).value; f.status = $('#sl-st', root).value; }
    const r = await api('/sales', { query: { ...f, limit: 1000 } });
    rows = r.sales;
    mount($('#sl-sum', root), html`<span><span class="muted">Sales:</span> <b class="num">${r.completed}</b></span><span><span class="muted">Total:</span> <b class="num">${fmtMoney(r.total)}</b></span>
      ${r.count !== r.completed ? html`<span><span class="muted">Voided:</span> <b class="num">${r.count - r.completed}</b></span>` : ''}${r.count > rows.length ? html`<span class="muted">Showing latest ${rows.length}</span>` : ''}`);
    mount($('#sl-table', root), rows.length ? html`<table class="t"><thead><tr><th>Receipt</th><th>Date &amp; time</th>${admin ? html`<th class="hide-sm">Cashier</th>` : ''}<th class="hide-sm">Products</th><th>Payment</th><th class="r">Total</th></tr></thead><tbody>
      ${rows.map((s) => html`<tr class="click ${s.status === 'voided' ? 'voided' : ''}" data-sale="${s.sale_id}">
        <td class="num" style="font-weight:600">#${s.receipt_number}</td>
        <td class="num" style="white-space:nowrap">${fmtDate(s.sale_date, { day: 'numeric', month: 'short' })}, ${fmtTime(s.sale_time)}</td>
        ${admin ? html`<td class="hide-sm">${s.cashier_name}</td>` : ''}
        <td class="hide-sm muted" style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${s.products}</td>
        <td>${s.status === 'voided' ? html`<span class="pill red">Voided</span>` : html`<span class="pill ${s.payment_method === 'cash' ? 'ok' : 'teal'}">${s.payment_method_label}</span>`}</td>
        <td class="r num" style="font-weight:600"><span class="strike">${fmtMoney(s.total_amount)}</span></td></tr>`)}
      </tbody></table>` : html`<div class="empty">${icon('receipt', 'lg')}<p>No sales in this period.</p></div>`);
  };
  $('#sl-q', root).addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(reload, 250); });
  root.querySelectorAll('.toolbar select, .toolbar input[type=date]').forEach((el) => el.addEventListener('change', reload));
  $('#sl-csv', root).onclick = () => downloadCSV(`sales-${f.from}-to-${f.to}.csv`, ['Receipt', 'Date', 'Time', 'Cashier', 'Products', 'Payment method', 'Total', 'Amount paid', 'Change', 'Status'],
    rows.map((s) => [s.receipt_number, s.sale_date, s.sale_time, s.cashier_name, s.products, s.payment_method_label, s.total_amount.toFixed(2), s.amount_paid.toFixed(2), s.change_amount.toFixed(2), s.status]));
  on(root, 'click', '[data-sale]', async (e, tr) => openSale(Number(tr.dataset.sale), reload));
  await reload();
}

async function openSale(id, reload) {
  const sale = await api('/sales/' + id);
  const canVoid = state.user.role === 'admin' && sale.status === 'completed';
  const m = showReceipt(sale, { extraFoot: canVoid ? html`<button class="btn danger" id="rc-void" style="margin-right:auto">${icon('undo', 'sm')} Void sale</button>` : '' });
  const vb = $('#rc-void', m.overlay);
  if (vb) vb.onclick = async () => {
    const reason = await confirmDialog({ title: `Void sale #${sale.receipt_number}?`, danger: true, confirmText: 'Void sale',
      message: `The sale stays on record, marked as voided, and ${sale.items.length} item(s) are returned to stock.`, input: { label: 'Reason', required: true, placeholder: 'e.g. Customer returned goods' } });
    if (!reason) return;
    try {
      await api(`/sales/${id}/void`, { method: 'POST', body: { reason } });
      toast(`Sale #${sale.receipt_number} voided and stock restored.`, 'success');
      m.close(); reload(); refreshLowCount();
    } catch (e) { toast(e.message, 'error'); }
  };
}
