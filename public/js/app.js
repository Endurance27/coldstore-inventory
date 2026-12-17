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

// Sign-in screen: a dark showcase on the left that steps through what the system does, the form on the right.
const SLIDES = [
  { t: 'Every carton, counted live', c: 'Every kilo and carton is tracked the moment it is sold or received.', v: 'stock' },
  { t: 'Kept cold from freezer to customer', c: 'Chicken, beef, offal and fish, each in its own cold zone.', v: 'cold' },
  { t: 'Weigh, charge and print in seconds', c: 'Cash, MoMo or card, with a receipt for every customer.', v: 'receipt' },
  { t: 'Running low? Everyone knows first', c: 'Admin and cashier get the same alerts and see the same figures.', v: 'alerts' },
  { t: 'Daily, weekly and yearly reports', c: 'See what sold, who sold it and what is left, for any day you pick.', v: 'report' },
];
const P = (k) => `/img/photos/${k}.jpg`;
function slideVisual(v) {
  if (v === 'stock') return html`<div class="lv-grid">${[
    ['whole-chicken', 'Whole Chicken', '152 kg', ''], ['wings', 'Chicken Wings', '87 kg', ''], ['gizzard', 'Gizzard', '4.5 kg · low', 'low'],
    ['mackerel', 'Mackerel', '64 kg', ''], ['redfish', 'Red Fish', '7 kg · low', 'low'], ['cowfoot', 'Cow Foot', 'Sold out', 'out'],
  ].map(([k, n, q, st]) => html`<div class="lv-tile"><img src="${P(k)}" alt=""><span class="lv-q ${st}">${q}</span><b>${n}</b></div>`)}</div>`;
  if (v === 'cold') return html`<div class="lv-cold">${[
    ['Cold room', 'Fish & seafood', '-22', 92], ['Chest freezer A', 'Chicken & cartons', '-18', 78], ['Display freezer', 'Beef, wele & towel', '-16', 64],
  ].map(([n, d, t, w]) => html`<div class="lv-zone"><span class="lv-snow">${icon('snowflake')}</span><div><b>${n}</b><small>${d}</small><i><em style="width:${w}%"></em></i></div><strong>${t}°C</strong></div>`)}</div>`;
  if (v === 'receipt') return html`<div class="lv-rc"><div class="lv-rc-h"><b class="biz-name">Nyame Ye Kese Cold Store</b><small>Receipt #000128 · 10:42</small></div>
    ${[['Whole Chicken', '2.5 kg × 45.00', '112.50'], ['Chicken Wings (Carton)', '1 × 380.00', '380.00'], ['Mackerel', '3 kg × 45.00', '135.00']].map(([n, d, a]) => html`<div class="lv-rc-l"><span>${n}<small>${d}</small></span><b>${a}</b></div>`)}
    <div class="lv-rc-t"><span>TOTAL</span><b>GH₵627.50</b></div><div class="lv-rc-p"><span class="lv-pill">${icon('phone', 'sm')} Paid by MoMo</span><span class="lv-pill">${icon('printer', 'sm')} Printed</span></div></div>`;
  if (v === 'alerts') return html`<div class="lv-al">
    <div class="lv-n red"><img src="${P('cowfoot')}" alt=""><span><b>Cow Foot (Kotoje) is out of stock</b><small>Admin and cashier notified · just now</small></span></div>
    <div class="lv-n amber"><img src="${P('redfish')}" alt=""><span><b>Red Fish is running low</b><small>7 kg left · minimum 10 kg</small></span></div>
    <div class="lv-n teal"><img src="${P('wings')}" alt=""><span><b>Admin received 20 cartons of wings</b><small>Stock 12 → 32 cartons · shown to the cashier</small></span></div></div>`;
  return html`<div class="lv-chart"><div class="lv-bars">${[['Mon', 46], ['Tue', 62], ['Wed', 38], ['Thu', 74], ['Fri', 88], ['Sat', 100], ['Sun', 55]].map(([d, h], i) => html`<div class="lv-bar ${i === 5 ? 'top' : ''}"><i style="height:${h}%"></i><span>${d}</span></div>`)}</div>
    <div class="lv-kpis"><span><small>This week</small><b>GH₵18,460</b></span><span><small>Sales</small><b>214</b></span><span><small>Best seller</small><b>Whole Chicken</b></span></div></div>`;
}
let slideTimer = null;
function showLogin(message) {
  if (cleanup) { cleanup(); cleanup = null; }
  document.querySelectorAll('.overlay').forEach((o) => o.remove());
  document.title = 'Sign in · Nyame Ye Kese Cold Store';
  const biz = state.settings?.business_name || 'Nyame Ye Kese Cold Store';
  mount(app, html`<div class="signin">
    <section class="lg-hero" aria-label="About ${biz}">
      <div class="lg-inner">
        <div class="lg-brand"><span class="lg-logo">${icon('snowflake')}</span><span><b class="biz-name">${biz}</b><small>Frozen foods · Accra</small></span></div>
        <div class="lg-eyebrow">Fresh · Frozen · Trusted</div>
        <h2 class="lg-title" id="lg-title">${SLIDES[0].t}</h2>
        <div class="lg-count" id="lg-count">01 / ${String(SLIDES.length).padStart(2, '0')}</div>
        <div class="lg-stage">${SLIDES.map((sl, i) => html`<div class="lg-slide ${i === 0 ? 'on' : ''}" data-i="${i}">${slideVisual(sl.v)}</div>`)}</div>
        <p class="lg-cap" id="lg-cap">${SLIDES[0].c}</p>
        <div class="lg-bars" id="lg-bars">${SLIDES.map((sl, i) => html`<button type="button" data-go="${i}" aria-label="Show: ${sl.t}"><i></i></button>`)}</div>
      </div>
    </section>
    <section class="lg-side">
      <form class="lg-form" id="login-form" autocomplete="on">
        <h1>Welcome back</h1><p class="sub">Sign in with your username and password.</p>
        ${message ? html`<div class="form-error">${icon('alert', 'sm')}<span>${message}</span></div>` : html`<div class="form-error hidden"></div>`}
        <label class="field"><span>Username</span><div class="input-icon">${icon('user')}<input class="input" name="username" autocomplete="username" required autofocus autocapitalize="none" placeholder="e.g. liberty"></div></label>
        <label class="field"><span>Password</span><div class="input-icon">${icon('lock')}<input class="input" name="password" id="login-pw" type="password" autocomplete="current-password" required placeholder="Your password">
          <button type="button" class="pw-eye" id="pw-eye" aria-label="Show password">${icon('eye')}</button></div></label>
        <button class="lg-btn login-btn" type="submit">${icon('arrowRight')} Sign in</button>
        <p class="lg-forgot">Forgot your password? <b>Ask the administrator</b> to reset it.</p>
        <div class="demo-hint"><div class="dh-title">${icon('key', 'sm')} Demo accounts <span class="muted">· tap to fill</span></div>
          <div class="dh-row"><button type="button" class="dh-acct" data-u="admin" data-p="admin123"><span class="avatar">A</span><span><b>Administrator</b><small>admin / admin123</small></span></button>
          <button type="button" class="dh-acct" data-u="liberty" data-p="cashier123"><span class="avatar teal">C</span><span><b>Cashier</b><small>liberty / cashier123</small></span></button></div></div>
        <p class="login-foot">${icon('shield', 'sm')} Secured session · auto sign-out after 10 idle minutes</p>
      </form>
    </section>
  </div>`);
  fetch('/api/brand').then((r) => r.json()).then((b) => { if (b.business_name) document.querySelectorAll('.biz-name').forEach((e) => { e.textContent = b.business_name; }); }).catch(() => {});
  $('#pw-eye').onclick = () => { const i = $('#login-pw'); i.type = i.type === 'password' ? 'text' : 'password'; };
  on($('.demo-hint'), 'click', '.dh-acct', (e, b) => { $('[name=username]').value = b.dataset.u; $('#login-pw').value = b.dataset.p; $('.login-btn').focus(); });
  // showcase: auto-advance every 5 s, the bars double as tabs
  let cur = 0;
  const show = (i) => {
    cur = (i + SLIDES.length) % SLIDES.length;
    document.querySelectorAll('.lg-slide').forEach((el) => el.classList.toggle('on', Number(el.dataset.i) === cur));
    document.querySelectorAll('#lg-bars button').forEach((el, k) => { el.classList.toggle('done', k < cur); el.classList.remove('run'); if (k === cur) { void el.offsetWidth; el.classList.add('run'); } });
    $('#lg-title').textContent = SLIDES[cur].t; $('#lg-cap').textContent = SLIDES[cur].c;
    $('#lg-count').textContent = `${String(cur + 1).padStart(2, '0')} / ${String(SLIDES.length).padStart(2, '0')}`;
  };
  clearInterval(slideTimer);
  const restart = () => { clearInterval(slideTimer); slideTimer = setInterval(() => { if (!document.querySelector(".signin")) return clearInterval(slideTimer); show(cur + 1); }, 5000); };
  on($('#lg-bars'), 'click', '[data-go]', (e, b) => { show(Number(b.dataset.go)); restart(); });
  show(0); restart();
  const form = $('#login-form');
  if (message) { const e = $('.form-error', form); e.classList.remove('hidden'); }
  bindForm(form, async (v) => {
    const r = await api('/auth/login', { method: 'POST', body: { username: v.username, password: v.password } });
    clearInterval(slideTimer);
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
