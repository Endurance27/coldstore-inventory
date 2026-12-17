// App shell: authentication, role-based navigation, routing and inactivity logout.
import { state, api, html, icon, mount, $, on, toast, bindForm, initials, setUnauthorizedHandler, openModal } from './core.js';
import { alerts, checkAlerts, startAlerts, stopAlerts, onAlerts, bellButton, openBell } from './updates.js';

const VIEWS = {
  overview: { label: 'Overview', icon: 'home', roles: ['admin'], load: () => import('./views/dashboard.js') },
  sell: { label: 'Sell', icon: 'basket', roles: ['admin', 'cashier'], load: () => import('./views/pos.js') },
  sales: { label: 'Sales', cashierLabel: 'My sales', icon: 'receipt', roles: ['admin', 'cashier'], load: () => import('./views/sales.js') },
  products: { label: 'Products', icon: 'box', roles: ['admin', 'cashier'], load: () => import('./views/products.js') },
  inventory: { label: 'Inventory', icon: 'boxes', roles: ['admin', 'cashier'], load: () => import('./views/inventory.js') },
  myreport: { label: 'My report', icon: 'fileText', roles: ['cashier'], load: () => import('./views/myreport.js') },
  reports: { label: 'Reports', icon: 'chart', roles: ['admin'], load: () => import('./views/reports.js') },
  changes: { label: 'Change log', cashierLabel: 'Admin changes', icon: 'history', roles: ['admin', 'cashier'], load: () => import('./views/changes.js') },
  staff: { label: 'Staff', icon: 'users', roles: ['admin'], load: () => import('./views/staff.js') },
  settings: { label: 'Settings', icon: 'settings', roles: ['admin'], load: () => import('./views/settings.js') },
};
const MOBILE_TABS = { admin: ['overview', 'sell', 'inventory'], cashier: ['sell', 'sales', 'inventory'] };
const app = $('#app');
let cleanup = null;

const homeFor = (u) => (u.role === 'admin' ? 'overview' : 'sell');
const allowed = (name) => VIEWS[name] && VIEWS[name].roles.includes(state.user.role);
const labelOf = (name) => (state.user.role === 'cashier' && VIEWS[name].cashierLabel) || VIEWS[name].label;

// ---------- auth ----------
async function boot() {
  setUnauthorizedHandler((msg, code) => {
    if (code === 'must_change_password') return showChangePassword(true);
    if (state.user) { state.user = null; stopIdle(); stopAlerts(); showLogin(msg || 'Your session has ended. Please sign in again.'); }
  });
  try {
    const me = await api('/auth/me');
    state.user = me.user; state.settings = me.settings;
    start();
  } catch {
    showLogin();
  }
}

function showLogin(message) {
  if (cleanup) { cleanup(); cleanup = null; }
  document.querySelectorAll('.overlay').forEach((o) => o.remove());
  document.title = 'Sign in · Nyame Ye Kese Cold Store';
  const biz = state.settings?.business_name || 'Nyame Ye Kese Cold Store';
  mount(app, html`<div class="login-split">
    <section class="login-hero">
      <div class="lh-brand"><span class="logo">${icon('snowflake')}</span><span><span class="biz-name">${biz}</span><small>Inventory &amp; Sales System</small></span></div>
      <figure class="lh-flyer"><img src="/img/flyer.jpg" alt="${biz} flyer: premium fresh meat, fresh fish and seafood"></figure>
      <ul class="lh-feats">
        <li><span>${icon('thermo')}</span><div><b>Cold storage</b>Kept at optimal freshness</div></li>
        <li><span>${icon('basket')}</span><div><b>Quick checkout</b>Tap, weigh, charge</div></li>
        <li><span>${icon('chart')}</span><div><b>Clear reports</b>Daily to monthly</div></li>
      </ul>
    </section>
    <section class="login-side">
      <form class="login" id="login-form" autocomplete="on">
        <div class="login-mobile-brand"><img src="/img/flyer.jpg" alt=""></div>
        <h1>Welcome back</h1><p class="sub">Sign in to continue to <span class="biz-name">${biz}</span>.</p>
        ${message ? html`<div class="form-error">${icon('alert', 'sm')}<span>${message}</span></div>` : html`<div class="form-error hidden"></div>`}
        <label class="field"><span>Username</span><div class="input-icon">${icon('user')}<input class="input" name="username" autocomplete="username" required autofocus autocapitalize="none" placeholder="Enter your username"></div></label>
        <label class="field"><span>Password</span><div class="input-icon">${icon('lock')}<input class="input" name="password" id="login-pw" type="password" autocomplete="current-password" required placeholder="Enter your password">
          <button type="button" class="pw-eye" id="pw-eye" aria-label="Show password">${icon('eye')}</button></div></label>
        <button class="btn primary block lg login-btn" type="submit">Sign in ${icon('arrowRight')}</button>
        <div class="demo-hint"><div class="dh-title">${icon('key', 'sm')} Demo accounts <span class="muted">· tap to fill</span></div>
          <div class="dh-row"><button type="button" class="dh-acct" data-u="admin" data-p="admin123"><span class="avatar">A</span><span><b>Administrator</b><small>admin / admin123</small></span></button>
          <button type="button" class="dh-acct" data-u="liberty" data-p="cashier123"><span class="avatar teal">C</span><span><b>Cashier</b><small>liberty / cashier123</small></span></button></div></div>
        <p class="login-foot">${icon('shield', 'sm')} Secured session · auto sign-out when idle</p>
      </form>
    </section>
  </div>`);
  // fill in the business name as set in Settings (public endpoint, no sign-in needed)
  fetch('/api/brand').then((r) => r.json()).then((b) => { if (b.business_name) document.querySelectorAll('.biz-name').forEach((e) => { e.textContent = b.business_name; }); }).catch(() => {});
  $('#pw-eye').onclick = () => { const i = $('#login-pw'); i.type = i.type === 'password' ? 'text' : 'password'; };
  on($('.demo-hint'), 'click', '.dh-acct', (e, b) => { $('[name=username]').value = b.dataset.u; $('#login-pw').value = b.dataset.p; $('.login-btn').focus(); });
  const form = $('#login-form');
  if (message) { const e = $('.form-error', form); e.classList.remove('hidden'); }
  bindForm(form, async (v) => {
    const r = await api('/auth/login', { method: 'POST', body: { username: v.username, password: v.password } });
    state.user = r.user;
    const me = await api('/auth/me');
    state.settings = me.settings;
    location.hash = '#/' + homeFor(state.user);
    start();
  });
}

function start() {
  if (state.user.must_change_password) return showChangePassword(true);
  renderShell();
  startIdle();
  startAlerts();
  onAlerts(() => { const cur = (location.hash.match(/^#\/(\w+)/) || [])[1]; if ($('#side-nav')) updateNav(allowed(cur) ? cur : homeFor(state.user)); });
  window.onhashchange = route;
  route();
}

export async function logout(message) {
  try { await api('/auth/logout', { method: 'POST' }); } catch {}
  state.user = null; state.cart = [];
  stopIdle(); stopAlerts();
  location.hash = '';
  showLogin(message);
}

export function showChangePassword(forced = false) {
  const m = openModal({
    title: forced ? 'Set a new password' : 'Change password', size: 'narrow', dismissible: !forced,
    body: html`<form id="pw-form">
      ${forced ? html`<p class="muted" style="margin-top:0">For security, please choose a new password before continuing.</p>` : ''}
      <div class="form-error hidden"></div>
      <label class="field"><span>Current password</span><input class="input" type="password" name="current_password" autocomplete="current-password" required></label>
      <label class="field"><span>New password</span><input class="input" type="password" name="new_password" autocomplete="new-password" minlength="8" required><small>At least 8 characters.</small></label>
      <label class="field"><span>Confirm new password</span><input class="input" type="password" name="confirm" autocomplete="new-password" required></label>
    </form>`,
    foot: html`${forced ? html`<button class="btn" id="pw-logout">Sign out</button>` : html`<button class="btn" data-close>Cancel</button>`}<button class="btn primary" type="submit" form="pw-form">Save password</button>`,
  });
  if (forced) $('#pw-logout', m.overlay).onclick = () => { m.close(); logout(); };
  bindForm($('#pw-form', m.el), async (v) => {
    if (v.new_password !== v.confirm) throw new Error('The new passwords do not match.');
    await api('/auth/password', { method: 'POST', body: { current_password: v.current_password, new_password: v.new_password } });
    m.close();
    toast('Password updated.', 'success');
    if (forced) { state.user.must_change_password = false; start(); }
  });
}

// ---------- inactivity auto-logout (SRS §26.6) ----------
let idleTimer = null; let pingTimer = null; let lastActivity = Date.now(); let lastPing = Date.now();
const activity = () => { lastActivity = Date.now(); };
function startIdle() {
  stopIdle();
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => window.addEventListener(ev, activity, { passive: true }));
  lastActivity = Date.now();
  idleTimer = setInterval(() => {
    const limit = (state.settings?.inactivity_minutes || 15) * 60000;
    if (Date.now() - lastActivity > limit) logout(`You were signed out after ${state.settings.inactivity_minutes} minutes of inactivity.`);
  }, 10000);
  // keep the server session alive while the user is actively working without API calls (e.g. building a cart)
  pingTimer = setInterval(() => {
    if (lastActivity > lastPing) { lastPing = Date.now(); api('/auth/ping', { method: 'POST' }).catch(() => {}); }
  }, 60000);
}
function stopIdle() {
  clearInterval(idleTimer); clearInterval(pingTimer);
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => window.removeEventListener(ev, activity));
}

// ---------- shell ----------
function navItem(name, active) {
  const v = VIEWS[name];
  return html`<a class="nav-item ${active ? 'active' : ''}" href="#/${name}" data-nav="${name}">${icon(v.icon)}<span>${labelOf(name)}</span>
    ${name === 'inventory' && alerts.out.length + alerts.low.length ? html`<span class="nav-badge ${alerts.out.length ? 'red' : ''}">${alerts.out.length + alerts.low.length}</span>` : ''}
    ${name === 'changes' && alerts.unseen ? html`<span class="nav-badge teal">${alerts.unseen}</span>` : ''}</a>`;
}
function renderShell() {
  const u = state.user;
  const names = Object.keys(VIEWS).filter(allowed);
  mount(app, html`<div class="shell">
    <aside class="sidebar" aria-label="Main navigation">
      <div class="brand"><div class="logo">${icon('snowflake')}</div><div class="brand-txt"><b>${state.settings.business_name}</b><small>Inventory &amp; Sales</small></div></div>
      <div id="bell-slot" class="bell-slot"></div>
      <div class="nav-label">Menu</div>
      <nav id="side-nav" style="display:contents">${names.map((n) => navItem(n))}</nav>
      <div class="sidebar-foot">
        <button class="user-card" id="acct-btn" title="Account"><span class="avatar ${u.role === 'cashier' ? 'teal' : ''}">${initials(u.name)}</span>
          <span class="uc-txt"><b>${u.name}</b><small>${u.role === 'admin' ? 'Administrator' : 'Cashier'}</small></span></button>
        <button class="icon-btn" id="logout-btn" title="Sign out" aria-label="Sign out">${icon('logout')}</button>
      </div>
    </aside>
    <header class="mobile-top"><div class="logo">${icon('snowflake')}</div><h1 id="m-title"></h1><span id="bell-slot-m"></span>
      <button class="avatar ${u.role === 'cashier' ? 'teal' : ''}" id="acct-btn-m" title="${u.name}">${initials(u.name)}</button></header>
    <main class="main" id="view"></main>
    <nav class="bottom-nav" id="bottom-nav" aria-label="Main navigation"></nav>
  </div>`);
  $('#logout-btn').onclick = () => logout();
  $('#acct-btn').onclick = accountMenu;
  $('#acct-btn-m').onclick = accountMenu;
  on($('#bottom-nav'), 'click', '[data-more]', moreMenu);
  on($('.shell'), 'click', '.bell', () => openBell());
}
function updateNav(current) {
  const names = Object.keys(VIEWS).filter(allowed);
  mount($('#side-nav'), html`${names.map((n) => navItem(n, n === current))}`);
  const tabs = MOBILE_TABS[state.user.role];
  const inMore = !tabs.includes(current);
  mount($('#bottom-nav'), html`${tabs.map((n) => navItem(n, n === current))}
    <button class="nav-item ${inMore ? 'active' : ''}" data-more>${icon('menu')}<span>More</span></button>`);
  $('#m-title').textContent = labelOf(current);
  mount($('#bell-slot'), html`${bellButton('bell-d')}<span class="bell-lbl">${alerts.out.length ? html`<b class="red">${alerts.out.length} out</b>` : ''}${alerts.out.length && alerts.low.length ? ' · ' : ''}${alerts.low.length ? html`<b class="low">${alerts.low.length} low</b>` : ''}${!alerts.out.length && !alerts.low.length ? 'Stock is healthy' : ''}</span>`);
  mount($('#bell-slot-m'), bellButton('bell-m'));
}
/** Re-check stock alerts now (after a sale, a stock change or a product edit). */
export async function refreshLowCount() { await checkAlerts(); }

function accountMenu() {
  const u = state.user;
  const m = openModal({
    title: 'Account', size: 'narrow',
    body: html`<div style="display:flex;gap:14px;align-items:center;margin-bottom:16px"><span class="avatar ${u.role === 'cashier' ? 'teal' : ''}" style="width:48px;height:48px;font-size:16px">${initials(u.name)}</span>
      <div><div style="font-weight:700;font-size:16px">${u.name}</div><div class="muted">@${u.username} · ${u.role === 'admin' ? 'Administrator' : 'Cashier'}</div></div></div>
      <div class="more-list"><button id="am-pw">${icon('key')} Change password</button><button id="am-out" style="color:var(--danger)">${icon('logout')} Sign out</button></div>`,
  });
  $('#am-pw', m.el).onclick = () => { m.close(); showChangePassword(); };
  $('#am-out', m.el).onclick = () => { m.close(); logout(); };
}
function moreMenu() {
  const extra = Object.keys(VIEWS).filter((n) => allowed(n) && !MOBILE_TABS[state.user.role].includes(n));
  const m = openModal({
    title: 'More', size: 'narrow',
    body: html`<div class="more-list">${extra.map((n) => html`<button data-go="${n}">${icon(VIEWS[n].icon)} ${labelOf(n)}</button>`)}
      <button data-acct>${icon('user')} Account</button></div>`,
  });
  on(m.el, 'click', '[data-go]', (e, b) => { m.close(); location.hash = '#/' + b.dataset.go; });
  on(m.el, 'click', '[data-acct]', () => { m.close(); accountMenu(); });
}

// ---------- router ----------
let routeSeq = 0;
async function route() {
  if (!state.user) return;
  const [, name, ...rest] = (location.hash || '').split('/');
  if (!allowed(name)) { location.replace('#/' + homeFor(state.user)); return; }
  const seq = ++routeSeq;
  if (cleanup) { cleanup(); cleanup = null; }
  updateNav(name);
  document.title = `${labelOf(name)} · ${state.settings.business_name}`;
  // fresh container per route so delegated listeners from the previous view never pile up
  const view = $('#view').cloneNode(false);
  view.dataset.page = name; // lets each page pick its banner photo
  $('#view').replaceWith(view);
  mount(view, html`<div class="loading">Loading…</div>`);
  try {
    const mod = await VIEWS[name].load();
    if (seq !== routeSeq) return;
    cleanup = (await mod.render(view, rest)) || null;
  } catch (e) {
    if (seq !== routeSeq || !state.user) return;
    console.error(e);
    mount(view, html`<div class="page"><div class="card empty">${icon('alert', 'lg')}<p>${e.message || 'This page failed to load.'}</p><button class="btn" id="reload-btn">Reload</button></div></div>`);
    $('#reload-btn').onclick = () => location.reload();
  }
}

boot();
