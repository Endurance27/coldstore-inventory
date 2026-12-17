// Receipt rendering (SRS §19) shared by the POS and sales history.
import { state, html, icon, openModal, fmtMoney, fmtQty, unitLabel, fmtDate, $ } from '../core.js';

export function receiptHTML(sale) {
  const s = state.settings;
  return html`<div class="receipt">
    <div class="c biz">${s.business_name}</div>
    ${s.business_address ? html`<div class="c">${s.business_address}</div>` : ''}
    ${s.business_phone ? html`<div class="c">Tel: ${s.business_phone}</div>` : ''}
    <hr>
    <div class="ln"><span>Receipt No:</span><span>${sale.receipt_number}</span></div>
    <div class="ln"><span>Date:</span><span>${fmtDate(sale.sale_date, { day: '2-digit', month: '2-digit', year: 'numeric' })}</span></div>
    <div class="ln"><span>Time:</span><span>${sale.sale_time}</span></div>
    <div class="ln"><span>Cashier:</span><span>${sale.cashier_name}</span></div>
    ${sale.status === 'voided' ? html`<div class="void">VOIDED${sale.void_reason ? html` — ${sale.void_reason}` : ''}</div>` : ''}
    <hr>
    ${sale.items.map((i) => html`<div class="item"><div>${i.product_name}</div>
      <div class="ln d"><span>${fmtQty(i.quantity)}${i.unit === 'kg' || i.unit === 'g' ? '' : ' '}${unitLabel(i.unit, i.quantity)} × ${fmtMoney(i.unit_price)}</span><span>${fmtMoney(i.subtotal)}</span></div></div>`)}
    <hr>
    <div class="ln big"><span>TOTAL</span><span>${fmtMoney(sale.total_amount)}</span></div>
    <div class="ln"><span>AMOUNT PAID</span><span>${fmtMoney(sale.amount_paid)}</span></div>
    <div class="ln"><span>CHANGE</span><span>${fmtMoney(sale.change_amount)}</span></div>
    <div class="ln"><span>PAYMENT</span><span>${sale.payment_method_label}</span></div>
    ${sale.payment_reference ? html`<div class="ln"><span>REF</span><span>${sale.payment_reference}</span></div>` : ''}
    <hr>
    <div class="c">${s.receipt_footer || 'Thank You!'}</div>
  </div>`;
}

/** Show a receipt. `fresh` = just completed (shows change prominently and a New sale button). */
export function showReceipt(sale, { fresh = false, onNewSale, extraFoot = '' } = {}) {
  const m = openModal({
    title: fresh ? 'Sale complete' : `Receipt #${sale.receipt_number}`, className: 'print-area',
    body: html`${fresh ? html`<div class="success-head no-print"><div class="tick">${icon('check')}</div>
        ${sale.payment_method === 'cash' ? html`<div class="muted">Change to give</div><div class="chg num">${fmtMoney(sale.change_amount)}</div>`
          : html`<div class="muted">Paid by ${sale.payment_method_label}</div><div class="chg num">${fmtMoney(sale.total_amount)}</div>`}</div>` : ''}
      ${receiptHTML(sale)}`,
    foot: html`${extraFoot}<button class="btn" id="rc-print">${icon('printer')} Print receipt</button>
      ${fresh ? html`<button class="btn primary" id="rc-new" autofocus>${icon('plus')} New sale</button>` : html`<button class="btn primary" data-close>Done</button>`}`,
    onClose: () => { if (fresh && onNewSale) onNewSale(); },
  });
  $('#rc-print', m.overlay).onclick = () => window.print();
  const nb = $('#rc-new', m.overlay);
  if (nb) nb.onclick = () => m.close();
  return m;
}
