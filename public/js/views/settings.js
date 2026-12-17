// System settings (admin only): business details for receipts, payment methods (§21), auto-logout (§26.6).
import { state, api, html, icon, mount, $, toast, bindForm } from '../core.js';

export async function render(root) {
  const s = await api('/settings');
  const pmIcon = { cash: 'cash', momo: 'phone', card: 'card', bank: 'bank' };
  mount(root, html`<div class="page" style="max-width:760px">
    <div class="page-head"><div><h1>Settings</h1><div class="sub">Business details, payment methods and security.</div></div></div>
    <form id="set-form"><div class="form-error hidden"></div>
      <div class="card card-pad" style="margin-bottom:16px"><h3 style="font-size:16px;margin-bottom:14px">Business details</h3>
        <label class="field"><span>Business name *</span><input class="input" name="business_name" required maxlength="80" value="${s.business_name}"><small>Printed at the top of every receipt.</small></label>
        <div class="grid-2">
          <label class="field"><span>Address</span><input class="input" name="business_address" maxlength="160" value="${s.business_address}"></label>
          <label class="field"><span>Phone</span><input class="input" name="business_phone" maxlength="40" value="${s.business_phone}"></label>
        </div>
        <label class="field" style="margin-bottom:0"><span>Receipt footer</span><input class="input" name="receipt_footer" maxlength="160" value="${s.receipt_footer}"></label>
      </div>
      <div class="card card-pad" style="margin-bottom:16px"><h3 style="font-size:16px;margin-bottom:4px">Payment methods</h3><p class="muted" style="margin:0 0 8px">Choose which methods cashiers can accept. Change is calculated for cash only.</p>
        ${Object.entries(s.payment_method_labels).map(([k, l]) => html`<label class="check">${''}<input type="checkbox" name="pm_${k}" ${s.payment_methods[k] ? 'checked' : ''}> ${icon(pmIcon[k])} ${l}</label>`)}
      </div>
      <div class="card card-pad" style="margin-bottom:16px"><h3 style="font-size:16px;margin-bottom:14px">Security</h3>
        <label class="field" style="max-width:260px;margin-bottom:0"><span>Automatic sign-out after inactivity</span><div class="input-affix"><input class="input has-post num" name="inactivity_minutes" type="number" min="1" max="480" required value="${s.inactivity_minutes}"><span class="post">minutes</span></div></label>
      </div>
      <div style="display:flex;justify-content:flex-end"><button class="btn primary" type="submit">${icon('check')} Save settings</button></div>
    </form></div>`);
  bindForm($('#set-form', root), async (v) => {
    const payment_methods = {};
    Object.keys(s.payment_method_labels).forEach((k) => { payment_methods[k] = !!v['pm_' + k]; });
    const r = await api('/settings', { method: 'PUT', body: {
      business_name: v.business_name, business_address: v.business_address, business_phone: v.business_phone,
      receipt_footer: v.receipt_footer, inactivity_minutes: Number(v.inactivity_minutes), payment_methods,
    } });
    state.settings = r;
    toast('Settings saved.', 'success');
  });
}
