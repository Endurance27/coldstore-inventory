// Point of Sale (SRS §12-18): search, cart, stock & payment validation, change, receipt.
import { state, api, html, icon, mount, $, $$, on, toast, openModal, fmtMoney, fmtQty, unitLabel, fmtQtyUnit, isDecimalUnit, catIcon, catStyle, catImage, productImage, thumb, lineTotal, esc } from '../core.js';
import { showReceipt } from './receipt.js';
import { refreshLowCount } from '../app.js';

let products = [];
let filter = { q: '', category: '' };
const cartKey = () => `cisms-cart-${state.user.user_id}`;
const loadCart = () => { try { state.cart = JSON.parse(sessionStorage.getItem(cartKey())) || []; } catch { state.cart = []; } };
const saveCart = () => sessionStorage.setItem(cartKey(), JSON.stringify(state.cart));
const productById = (id) => products.find((p) => p.product_id === id);
const round3 = (n) => Math.round(n * 1000) / 1000;

export async function render(root) {
  loadCart();
  mount(root, html`<div class="pos">
    <section class="pos-main">
      <div class="page-head pos-head"><div><h1>Sell</h1><div class="sub" id="pos-hello"></div></div></div>
      <div class="search">${icon('search')}<input class="input" id="pos-q" type="search" placeholder="Search products or scan a barcode" autocomplete="off" aria-label="Search products">${icon('scan', 'scan')}</div>
      <div class="chips" id="pos-chips" role="tablist"></div>
      <div class="product-grid" id="pos-grid"><div class="loading" style="grid-column:1/-1">Loading products…</div></div>
    </section>
    <aside class="cart" id="cart" aria-label="Current sale"></aside>
    <button class="cart-bar hidden" id="cart-bar"></button>
  </div>`);
  { const h = new Date().getHours(); const first = state.user.name.split(' ')[0];
    $('#pos-hello', root).textContent = `${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}, ${first} · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`; }

  const q = $('#pos-q', root);
  q.value = filter.q;
  q.addEventListener('input', () => { filter.q = q.value; renderGrid(root); });
  // Enter in the search box: exact code (barcode scanner) or a single match goes straight into the cart
  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const term = q.value.trim().toLowerCase();
    if (!term) return;
    const list = visible();
    const hit = products.find((p) => p.sku.toLowerCase() === term) || (list.length === 1 ? list[0] : null);
    if (hit) { addToCart(root, hit); q.value = ''; filter.q = ''; renderGrid(root); }
  });
  on($('#pos-chips', root), 'click', '[data-cat]', (e, b) => { filter.category = b.dataset.cat; renderChips(root); renderGrid(root); });
  on($('#pos-grid', root), 'click', '[data-pid]', (e, b) => { const p = productById(Number(b.dataset.pid)); if (p) addToCart(root, p); });
  $('#cart-bar', root).onclick = () => { $('#cart', root).classList.add('open'); };
  wireCart(root);

  const keyH = (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$('.overlay')) { e.preventDefault(); q.focus(); } };
  document.addEventListener('keydown', keyH);

  await loadProducts(root);
  if (window.matchMedia('(min-width: 761px)').matches) q.focus();
  return () => document.removeEventListener('keydown', keyH);
}

async function loadProducts(root) {
  products = await api('/products');
  // drop cart lines for products that no longer exist / are inactive
  const before = state.cart.length;
  state.cart = state.cart.filter((l) => productById(l.product_id));
  if (state.cart.length !== before) { saveCart(); toast('Some items were removed because they are no longer available.'); }
  renderChips(root); renderGrid(root); renderCart(root);
}

function visible() {
  const t = filter.q.trim().toLowerCase();
  return products.filter((p) => (!filter.category || p.category === filter.category) &&
    (!t || p.product_name.toLowerCase().includes(t) || p.sku.toLowerCase().includes(t)));
}

function renderChips(root) {
  const cats = new Map();
  products.forEach((p) => cats.set(p.category, (cats.get(p.category) || 0) + 1));
  mount($('#pos-chips', root), html`<button class="chip ${!filter.category ? 'active' : ''}" data-cat=""><span class="chip-ico">${icon('grid')}</span> All <span class="count">${products.length}</span></button>
    ${[...cats].map(([c, n]) => html`<button class="chip ${filter.category === c ? 'active' : ''}" data-cat="${c}"><img class="chip-img" src="${catImage(c)}" alt=""> ${c} <span class="count">${n}</span></button>`)}`);
}

function inCartQty(id) { const l = state.cart.find((x) => x.product_id === id); return l ? l.quantity : 0; }

function renderGrid(root) {
  const list = visible();
  const grid = $('#pos-grid', root);
  if (!list.length) {
    mount(grid, html`<div class="empty" style="grid-column:1/-1">${icon('search', 'lg')}<p>No products match “${filter.q}”.</p></div>`);
    return;
  }
  mount(grid, html`${list.map((p) => {
    const q = inCartQty(p.product_id);
    const out = p.quantity <= 0;
    return html`<button class="p-card ${q ? 'in-cart' : ''} ${out ? 'disabled' : ''}" data-pid="${p.product_id}" ${out ? 'aria-disabled="true"' : ''}>
      <span class="p-img"><img src="${productImage(p)}" alt="" loading="lazy" decoding="async">
        <span class="p-stock num ${out ? 'out' : p.stock_status === 'low' ? 'low' : ''}">${out ? 'Sold out' : html`${fmtQtyUnit(p.quantity, p.unit)}${p.stock_status === 'low' ? ' · low' : ''}`}</span>
        ${q ? html`<span class="qty-badge num">${fmtQty(q)} in cart</span>` : ''}</span>
      <span class="p-body"><span class="name">${p.product_name}</span>
        <span class="p-foot"><span class="price num">${fmtMoney(p.selling_price)}<small>/${p.unit}</small></span><span class="p-add" aria-hidden="true">${icon(out ? 'ban' : 'plus')}</span></span></span>
    </button>`;
  })}`);
}

function addToCart(root, p) {
  if (p.quantity <= 0) { toast(`${p.product_name} is out of stock.`, 'error'); return; }
  const line = state.cart.find((l) => l.product_id === p.product_id);
  if (line) {
    if (line.quantity + 1 > p.quantity) { toast(`Insufficient stock. Available: ${fmtQtyUnit(p.quantity, p.unit)}`, 'error'); return; }
    line.quantity = round3(line.quantity + 1);
  } else {
    state.cart.push({ product_id: p.product_id, quantity: Math.min(1, p.quantity) });
  }
  saveCart(); renderGrid(root); renderCart(root);
}

function lineError(line, p) {
  const q = line.quantity;
  if (!(q > 0)) return 'Enter a quantity greater than zero.';
  if (!isDecimalUnit(p.unit) && !Number.isInteger(q)) return `${p.product_name} is sold in whole ${unitLabel(p.unit, 2)}.`;
  if (q > p.quantity) return `Insufficient stock. Available: ${fmtQtyUnit(p.quantity, p.unit)} · Requested: ${fmtQtyUnit(q, p.unit)}`;
  return null;
}
function cartTotals() {
  let total = 0; let errors = 0;
  for (const l of state.cart) {
    const p = productById(l.product_id);
    if (!p) continue;
    if (lineError(l, p)) errors++;
    total += lineTotal(l.quantity, p.selling_price);
  }
  return { total: Math.round(total * 100) / 100, errors, count: state.cart.length };
}

function renderCart(root) {
  const cart = $('#cart', root);
  const { total, errors, count } = cartTotals();
  mount(cart, html`<div class="cart-head"><div class="row"><h2>${icon('basket')} Current sale</h2>
      <div style="display:flex;gap:4px">${count ? html`<button class="btn ghost sm" data-clear>${icon('trash', 'sm')} Clear</button>` : ''}
      <button class="icon-btn" data-close-cart style="display:none" aria-label="Close cart">${icon('x')}</button></div></div></div>
    <div class="cart-items">${count ? state.cart.map((l) => {
      const p = productById(l.product_id);
      if (!p) return '';
      const err = lineError(l, p);
      return html`<div class="cart-line" data-line="${p.product_id}">
        ${thumb(p)}
        <div><div class="nm">${p.product_name}</div><div class="unitp num">${fmtMoney(p.selling_price)} / ${p.unit}</div></div>
        <div class="sub num">${fmtMoney(lineTotal(l.quantity, p.selling_price))}</div>
        <div class="qty-row"><div class="stepper">
            <button data-dec aria-label="Decrease">${icon('minus', 'sm')}</button>
            <input data-qty inputmode="${isDecimalUnit(p.unit) ? 'decimal' : 'numeric'}" value="${fmtQty(l.quantity).replace(/,/g, '')}" aria-label="Quantity of ${esc(p.product_name)}">
            <button data-inc aria-label="Increase">${icon('plus', 'sm')}</button><span class="u">${p.unit}</span></div>
          <button class="icon-btn" data-remove aria-label="Remove ${esc(p.product_name)}">${icon('trash')}</button></div>
        ${err ? html`<div class="err">${err}</div>` : ''}
      </div>`;
    }) : html`<div class="cart-empty">${icon('basket')}<div style="font-weight:600;color:var(--text-2)">No items yet</div><div>Tap a product to add it to the sale.</div></div>`}</div>
    <div class="cart-foot">
      <div class="line"><span>Items</span><span class="num">${count}</span></div>
      <div class="line"><span>Subtotal</span><span class="num">${fmtMoney(total)}</span></div>
      <div class="total"><span>Total</span><strong class="num">${fmtMoney(total)}</strong></div>
      <button class="btn primary block lg" data-charge ${!count || errors ? 'disabled' : ''}>${errors ? 'Fix items to continue' : html`Charge ${fmtMoney(total)}`}</button>
    </div>`);
  const isMobile = window.matchMedia('(max-width: 760px)').matches;
  $('[data-close-cart]', cart).style.display = isMobile ? '' : 'none';
  const bar = $('#cart-bar', root);
  bar.classList.toggle('hidden', !count);
  if (!count) cart.classList.remove('open');
  mount(bar, html`<span>${icon('basket', 'lg')} ${count} item${count === 1 ? '' : 's'}</span><span class="num" style="display:flex;align-items:center;gap:8px">${fmtMoney(total)} ${icon('chevronRight')}</span>`);
}

function wireCart(root) {
  const cart = $('#cart', root);
  const lineOf = (el) => state.cart.find((l) => l.product_id === Number(el.closest('[data-line]').dataset.line));
  const update = () => { saveCart(); renderCart(root); renderGrid(root); };
  on(cart, 'click', '[data-inc]', (e, b) => {
    const l = lineOf(b); const p = productById(l.product_id);
    const next = round3(Math.floor(l.quantity) + 1);
    if (next > p.quantity) { toast(`Insufficient stock. Available: ${fmtQtyUnit(p.quantity, p.unit)}`, 'error'); return; }
    l.quantity = next; update();
  });
  on(cart, 'click', '[data-dec]', (e, b) => {
    const l = lineOf(b); const p = productById(l.product_id);
    if (l.quantity > 1) l.quantity = round3(Math.ceil(l.quantity) - 1);
    else if (isDecimalUnit(p.unit) && l.quantity > 0.25) l.quantity = round3(Math.max(0.25, l.quantity - 0.25));
    else return;
    update();
  });
  on(cart, 'click', '[data-remove]', (e, b) => { const l = lineOf(b); state.cart = state.cart.filter((x) => x !== l); update(); });
  on(cart, 'change', '[data-qty]', (e, inp) => {
    const l = lineOf(inp);
    const v = Number(String(inp.value).replace(',', '.'));
    l.quantity = Number.isFinite(v) ? round3(v) : 0;
    update();
  });
  on(cart, 'keydown', '[data-qty]', (e, inp) => { if (e.key === 'Enter') inp.blur(); });
  on(cart, 'focusin', '[data-qty]', (e, inp) => inp.select());
  on(cart, 'click', '[data-clear]', () => { state.cart = []; update(); });
  on(cart, 'click', '[data-close-cart]', () => cart.classList.remove('open'));
  on(cart, 'click', '[data-charge]', () => openPayment(root));
}

// ---------- payment (SRS §15, §16, §21) ----------
function quickAmounts(total) {
  const c = [10, 50, 100].map((s) => Math.ceil(total / s) * s);
  c.push(Math.ceil(total / 100) * 100 + 100, Math.ceil(total / 100) * 100 + 200);
  return [...new Set(c.filter((v) => v > total))].slice(0, 3);
}

function openPayment(root) {
  const { total, errors } = cartTotals();
  if (errors || !state.cart.length) return;
  const methods = Object.entries(state.settings.payment_methods).filter(([, v]) => v).map(([k]) => k);
  const labels = state.settings.payment_method_labels;
  const mIcon = { cash: 'cash', momo: 'phone', card: 'card', bank: 'bank' };
  let method = methods.includes('cash') ? 'cash' : methods[0];
  let busy = false;

  const m = openModal({ title: 'Take payment', body: '', foot: '' });
  const draw = () => {
    m.setBody(html`<div class="amount-due"><span>Amount due</span><strong class="num">${fmtMoney(total)}</strong></div>
      <div class="methods">${methods.map((k) => html`<button class="method ${method === k ? 'active' : ''}" data-method="${k}">${icon(mIcon[k])} ${labels[k]}</button>`)}</div>
      ${method === 'cash' ? html`
        <label class="field" style="margin-bottom:0"><span>Cash received</span>
          <div class="input-affix cash-input"><span class="pre">₵</span><input class="input num" id="pay-amt" inputmode="decimal" autocomplete="off" placeholder="0.00" autofocus></div></label>
        <div class="quick"><button data-amt="${total}">Exact</button>${quickAmounts(total).map((a) => html`<button data-amt="${a}">₵${a}</button>`)}</div>
        <div class="change-box neutral" id="chg"><span>Change to give</span><strong class="num">—</strong></div>`
      : html`<label class="field"><span>${labels[method]} reference <span class="subtle">(optional)</span></span>
          <input class="input" id="pay-ref" maxlength="60" placeholder="${method === 'momo' ? 'e.g. MoMo transaction ID' : 'Reference number'}" autocomplete="off"></label>
        <div class="change-box neutral"><span>Amount paid: <b class="num">${fmtMoney(total)}</b></span><span>Change: <b class="num">${fmtMoney(0)}</b></span></div>`}
      <div class="form-error hidden" id="pay-err" style="margin:14px 0 0"></div>`);
    m.setFoot(html`<button class="btn" data-close>Back to cart</button><button class="btn success" id="pay-go" style="min-width:150px">Complete sale</button>`);
    const amt = $('#pay-amt', m.el);
    if (amt) {
      amt.addEventListener('input', recalc);
      amt.addEventListener('keydown', (e) => { if (e.key === 'Enter') complete(); });
      setTimeout(() => amt.focus(), 20);
    }
    $('#pay-go', m.overlay).onclick = complete;
    recalc();
  };
  const paid = () => { const a = $('#pay-amt', m.el); return a ? Number(String(a.value).replace(/[, ]/g, '')) : total; };
  function recalc() {
    const go = $('#pay-go', m.overlay);
    if (method !== 'cash') { go.disabled = busy; return; }
    const box = $('#chg', m.el); const raw = $('#pay-amt', m.el).value.trim();
    const p = paid();
    $$('[data-amt]', m.el).forEach((b) => b.classList.toggle('active', raw !== '' && Number(b.dataset.amt) === p));
    if (raw === '' || !Number.isFinite(p)) { box.className = 'change-box neutral'; mount(box, html`<span>Change to give</span><strong class="num">—</strong>`); go.disabled = true; return; }
    const diffPes = Math.round(p * 100) - Math.round(total * 100);
    if (diffPes < 0) {
      box.className = 'change-box short';
      mount(box, html`<span>Insufficient payment.<br><small>Amount remaining</small></span><strong class="num">${fmtMoney(-diffPes / 100)}</strong>`);
      go.disabled = true;
    } else {
      box.className = 'change-box';
      mount(box, html`<span>Change to give</span><strong class="num">${fmtMoney(diffPes / 100)}</strong>`);
      go.disabled = busy;
    }
  }
  on(m.el, 'click', '[data-method]', (e, b) => { method = b.dataset.method; draw(); });
  on(m.el, 'click', '[data-amt]', (e, b) => { $('#pay-amt', m.el).value = b.dataset.amt; recalc(); });

  async function complete() {
    const go = $('#pay-go', m.overlay);
    if (busy || go.disabled) return;
    busy = true; go.disabled = true; go.textContent = 'Saving…';
    const err = $('#pay-err', m.el); err.classList.add('hidden');
    try {
      const sale = await api('/sales', { method: 'POST', body: {
        items: state.cart.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
        payment_method: method, amount_paid: method === 'cash' ? paid() : undefined,
        payment_reference: method !== 'cash' ? ($('#pay-ref', m.el)?.value || undefined) : undefined,
      } });
      state.cart = []; saveCart();
      m.close();
      $('#cart', root).classList.remove('open');
      showReceipt(sale, { fresh: true, onNewSale: () => { const q = $('#pos-q', root); if (q) q.focus(); } });
      loadProducts(root).catch(() => {});
      refreshLowCount();
    } catch (e2) {
      busy = false; go.textContent = 'Complete sale';
      mount(err, html`${icon('alert', 'sm')}<span>${e2.message}</span>`); err.classList.remove('hidden');
      recalc();
      if (e2.status === 409 || e2.status === 400) loadProducts(root).catch(() => {});
    }
  }
  draw();
}
