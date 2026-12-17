// User management (SRS §24): create/edit/deactivate cashiers, reset passwords, view activity.
import { state, api, html, icon, mount, $, on, toast, openModal, bindForm, confirmDialog, fmtMoney, fmtDateTime, initials } from '../core.js';

let users = [];
const ACTIONS = {
  login: 'Signed in', logout: 'Signed out', login_failed: 'Failed sign-in attempt', login_blocked_inactive: 'Blocked sign-in (inactive account)',
  password_changed: 'Changed own password', password_reset: 'Reset a password', user_created: 'Created user', user_updated: 'Updated user',
  user_activated: 'Activated user', user_deactivated: 'Deactivated user', product_created: 'Added product', product_updated: 'Updated product',
  product_deleted: 'Deleted product', product_activated: 'Activated product', product_deactivated: 'Deactivated product', price_changed: 'Changed price',
  stock_adjusted: 'Adjusted stock', sale_voided: 'Voided sale', settings_updated: 'Changed settings',
};

export async function render(root) {
  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>Staff</h1><div class="sub">Cashier accounts. Each person gets their own login.</div></div>
      <div class="page-actions"><button class="btn" id="st-audit">${icon('shield')} Activity log</button><button class="btn primary" id="st-add">${icon('plus')} Add cashier</button></div></div>
    <div class="card"><div class="table-wrap" id="st-table"><div class="loading">Loading…</div></div></div></div>`);
  $('#st-add', root).onclick = () => editUser(root, null);
  $('#st-audit', root).onclick = () => activity(null);
  on(root, 'click', '[data-edit]', (e, b) => editUser(root, users.find((u) => u.user_id === Number(b.dataset.edit))));
  on(root, 'click', '[data-reset]', (e, b) => resetPassword(users.find((u) => u.user_id === Number(b.dataset.reset))));
  on(root, 'click', '[data-act]', (e, b) => activity(users.find((u) => u.user_id === Number(b.dataset.act))));
  on(root, 'click', '[data-toggle]', async (e, b) => {
    const u = users.find((x) => x.user_id === Number(b.dataset.toggle));
    const deactivate = u.status === 'active';
    const ok = await confirmDialog({ title: `${deactivate ? 'Deactivate' : 'Reactivate'} ${u.name}?`, danger: deactivate, confirmText: deactivate ? 'Deactivate' : 'Reactivate',
      message: deactivate ? 'They will be signed out immediately and will not be able to sign in. Their sales history is kept.' : 'They will be able to sign in again.' });
    if (!ok) return;
    try { await api('/users/' + u.user_id, { method: 'PUT', body: { status: deactivate ? 'inactive' : 'active' } }); toast(`${u.name} ${deactivate ? 'deactivated' : 'reactivated'}.`, 'success'); load(root); }
    catch (err) { toast(err.message, 'error'); }
  });
  await load(root);
}

async function load(root) {
  users = await api('/users');
  mount($('#st-table', root), html`<table class="t"><thead><tr><th>Name</th><th>Role</th><th class="r hide-sm">Sales today</th><th class="hide-sm">Last sign-in</th><th>Status</th><th></th></tr></thead><tbody>
    ${users.map((u) => html`<tr>
      <td><div class="prod"><span class="avatar ${u.role === 'cashier' ? 'teal' : ''}">${initials(u.name)}</span><div><b>${u.name}</b>${u.user_id === state.user.user_id ? html` <span class="muted">(you)</span>` : ''}<div class="muted" style="font-size:12.5px">@${u.username}</div></div></div></td>
      <td>${u.role === 'admin' ? html`<span class="pill violet">Administrator</span>` : html`<span class="pill teal">Cashier</span>`}</td>
      <td class="r num hide-sm">${fmtMoney(u.sales_today)}</td>
      <td class="hide-sm num">${u.last_login_at ? fmtDateTime(u.last_login_at) : html`<span class="muted">Never</span>`}</td>
      <td>${u.status === 'active' ? html`<span class="pill ok">Active</span>` : html`<span class="pill grey">Inactive</span>`}${u.must_change_password ? html` <span class="pill low" title="Must set a new password at next sign-in">New password</span>` : ''}</td>
      <td><div class="row-actions">
        <button class="btn sm ghost" data-act="${u.user_id}" title="Activity">${icon('history', 'sm')}</button>
        <button class="btn sm ghost" data-reset="${u.user_id}" title="Reset password">${icon('key', 'sm')}</button>
        <button class="btn sm" data-edit="${u.user_id}">${icon('edit', 'sm')}<span class="hide-sm">Edit</span></button>
        ${u.user_id !== state.user.user_id ? html`<button class="btn sm ${u.status === 'active' ? 'danger' : ''}" data-toggle="${u.user_id}">${u.status === 'active' ? 'Deactivate' : 'Reactivate'}</button>` : ''}
      </div></td></tr>`)}
  </tbody></table>`);
}

function editUser(root, u) {
  const isNew = !u;
  const m = openModal({
    title: isNew ? 'Add cashier' : `Edit ${u.name}`, size: 'narrow',
    body: html`<form id="uf"><div class="form-error hidden"></div>
      <label class="field"><span>Full name *</span><input class="input" name="name" required maxlength="80" value="${u?.name || ''}"></label>
      <label class="field"><span>Username *</span><input class="input" name="username" required maxlength="40" value="${u?.username || ''}" autocapitalize="none" autocomplete="off"><small>3–40 letters, numbers, dots, dashes or underscores.</small></label>
      ${isNew ? html`<label class="field"><span>Temporary password *</span><input class="input" name="password" type="text" required minlength="8" autocomplete="off"><small>They will be asked to choose their own password at first sign-in.</small></label>` : ''}
    </form>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" type="submit" form="uf">${isNew ? 'Create account' : 'Save'}</button>`,
  });
  bindForm($('#uf', m.el), async (v) => {
    if (isNew) await api('/users', { method: 'POST', body: v });
    else await api('/users/' + u.user_id, { method: 'PUT', body: { name: v.name, username: v.username } });
    toast(isNew ? `Account created for ${v.name}.` : 'Saved.', 'success');
    m.close(); load(root);
  });
}

function resetPassword(u) {
  const m = openModal({
    title: `Reset password · ${u.name}`, size: 'narrow',
    body: html`<form id="rf"><div class="form-error hidden"></div>
      <label class="field"><span>New temporary password *</span><input class="input" name="password" type="text" required minlength="8" autocomplete="off">
      <small>${u.user_id === state.user.user_id ? 'This becomes your new password.' : `${u.name.split(' ')[0]} will be signed out and must choose a new password at next sign-in.`}</small></label></form>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" type="submit" form="rf">Reset password</button>`,
  });
  bindForm($('#rf', m.el), async (v) => {
    await api(`/users/${u.user_id}/reset-password`, { method: 'POST', body: { password: v.password } });
    toast('Password reset.', 'success'); m.close();
  });
}

async function activity(u) {
  const rows = u ? await api(`/users/${u.user_id}/activity`) : await api('/audit', { query: { limit: 300 } });
  const detail = (d) => {
    if (!d) return '';
    try {
      const o = JSON.parse(d);
      if (o.old != null && o.new != null) return `${o.name}: ${fmtMoney(o.old)} → ${fmtMoney(o.new)}`;
      if (o.delta != null) return `${o.delta > 0 ? '+' : ''}${o.delta} (${o.type})${o.reason ? ' · ' + o.reason : ''}`;
      if (o.receipt) return `#${o.receipt} · ${o.reason}`;
      return o.name || o.username || '';
    } catch { return ''; }
  };
  openModal({
    title: u ? `Activity · ${u.name}` : 'Activity log', size: 'wide',
    body: rows.length ? html`<table class="t"><thead><tr><th>When</th>${u ? '' : html`<th>User</th>`}<th>Action</th><th class="hide-sm">Details</th></tr></thead><tbody>
      ${rows.map((a) => html`<tr><td class="num" style="white-space:nowrap">${fmtDateTime(a.created_at)}</td>${u ? '' : html`<td>${a.user_name || '—'}</td>`}<td>${ACTIONS[a.action] || a.action}</td><td class="hide-sm muted">${detail(a.details)}</td></tr>`)}
    </tbody></table>` : html`<div class="empty">No activity recorded yet.</div>`,
    foot: html`<button class="btn primary" data-close>Close</button>`,
  });
}
