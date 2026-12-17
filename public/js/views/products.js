// Product management (SRS §7, §8, §11): add, edit, set price, deactivate/delete, price history.
import { state, api, html, icon, mount, $, on, toast, openModal, bindForm, confirmDialog, fmtMoney, fmtQtyUnit, fmtDateTime, catIcon, stockPill, isDecimalUnit, downloadCSV } from '../core.js';
import { refreshLowCount } from '../app.js';

let products = [];
const f = { q: '', category: '', status: 'active' };

export async function render(root) {
  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>Products</h1><div class="sub">Add products, set prices and minimum stock levels.</div></div>
      <div class="page-actions"><button class="btn" id="pr-export">${icon('download')} Export</button><button class="btn primary" id="pr-add">${icon('plus')} Add product</button></div></div>
    <div class="card">
      <div class="toolbar">
        <div class="search">${icon('search', 's')}<input class="input small" id="pr-q" type="search" placeholder="Search by name or code" value="${f.q}"></div>
        <select class="input" id="pr-cat"></select>
        <div class="seg" id="pr-status">${['active', 'inactive', 'all'].map((s) => html`<button data-s="${s}" class="${f.status === s ? 'active' : ''}">${s[0].toUpperCase() + s.slice(1)}</button>`)}</div>
      </div>
      <div class="table-wrap" id="pr-table"><div class="loading">Loading…</div></div>
    </div></div>`);
  $('#pr-q', root).addEventListener('input', (e) => { f.q = e.target.value; draw(root); });
  $('#pr-cat', root).addEventListener('change', (e) => { f.category = e.target.value; draw(root); });
  on($('#pr-status', root), 'click', '[data-s]', (e, b) => { f.status = b.dataset.s; $('#pr-status', root).querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); draw(root); });
  $('#pr-add', root).onclick = () => editProduct(root, null);
  $('#pr-export', root).onclick = () => downloadCSV('products.csv', ['Code', 'Product', 'Category', 'Unit', 'Price', 'Quantity', 'Minimum stock', 'Status'],
    filtered().map((p) => [p.sku, p.product_name, p.category, p.unit, p.selling_price.toFixed(2), p.quantity, p.minimum_stock, p.status]));
  on(root, 'click', '[data-edit]', (e, b) => editProduct(root, products.find((p) => p.product_id === Number(b.dataset.edit))));
  on(root, 'click', '[data-hist]', (e, b) => priceHistory(products.find((p) => p.product_id === Number(b.dataset.hist))));
  await load(root);
}

async function load(root) {
  products = await api('/products', { query: { include_inactive: 1 } });
  const cats = [...new Set(products.map((p) => p.category))].sort();
  mount($('#pr-cat', root), html`<option value="">All categories</option>${cats.map((c) => html`<option ${f.category === c ? 'selected' : ''}>${c}</option>`)}`);
  draw(root);
}
function filtered() {
  const t = f.q.trim().toLowerCase();
  return products.filter((p) => (f.status === 'all' || p.status === f.status) && (!f.category || p.category === f.category) &&
    (!t || p.product_name.toLowerCase().includes(t) || p.sku.toLowerCase().includes(t)));
}
function draw(root) {
  const list = filtered();
  mount($('#pr-table', root), list.length ? html`<table class="t"><thead><tr><th>Product</th><th class="hide-sm">Category</th><th class="r">Price</th><th class="r">In stock</th><th class="r hide-sm">Min. level</th><th>Status</th><th></th></tr></thead>
    <tbody>${list.map((p) => html`<tr>
      <td><div class="prod">${catIcon(p.category)}<div><div style="font-weight:600">${p.product_name}</div><div class="muted num" style="font-size:12.5px">${p.sku} · per ${p.unit}</div></div></div></td>
      <td class="hide-sm">${p.category}</td>
      <td class="r num" style="font-weight:600">${fmtMoney(p.selling_price)}<span class="subtle">/${p.unit}</span></td>
      <td class="r num">${fmtQtyUnit(p.quantity, p.unit)}</td>
      <td class="r num hide-sm muted">${fmtQtyUnit(p.minimum_stock, p.unit)}</td>
      <td>${stockPill(p)}</td>
      <td><div class="row-actions"><button class="btn sm ghost" data-hist="${p.product_id}" title="Price history">${icon('history', 'sm')}</button><button class="btn sm" data-edit="${p.product_id}">${icon('edit', 'sm')} Edit</button></div></td>
    </tr>`)}</tbody></table>` : html`<div class="empty">${icon('box', 'lg')}<p>No products found.</p></div>`);
}

function editProduct(root, p) {
  const isNew = !p;
  const cats = [...new Set(products.map((x) => x.category))].sort();
  const units = state.settings.units;
  const m = openModal({
    title: isNew ? 'Add product' : `Edit ${p.product_name}`,
    body: html`<form id="pf"><div class="form-error hidden"></div>
      <label class="field"><span>Product name *</span><input class="input" name="product_name" required maxlength="80" value="${p?.product_name || ''}" placeholder="e.g. Whole Chicken"></label>
      <div class="grid-2">
        <label class="field"><span>Category *</span><input class="input" name="category" required maxlength="40" list="cat-list" value="${p?.category || ''}" placeholder="e.g. Chicken">
          <datalist id="cat-list">${cats.map((c) => html`<option value="${c}">`)}</datalist></label>
        <label class="field"><span>Product code / SKU</span><input class="input" name="sku" maxlength="40" value="${p?.sku || ''}" placeholder="${isNew ? 'Auto-generated if empty' : ''}"></label>
      </div>
      <div class="grid-2">
        <label class="field"><span>Unit of measurement *</span><select class="input" name="unit" id="pf-unit">${units.map((u) => html`<option value="${u}" ${(p?.unit || 'kg') === u ? 'selected' : ''}>${{ kg: 'Kilogram (kg)', g: 'Gram (g)', piece: 'Piece', pack: 'Pack', carton: 'Carton', box: 'Box' }[u]}</option>`)}</select></label>
        <label class="field"><span>Selling price *</span><div class="input-affix"><span class="pre">GH₵</span><input class="input has-pre has-post num" name="selling_price" required inputmode="decimal" value="${p ? p.selling_price.toFixed(2) : ''}" placeholder="0.00"><span class="post" id="pf-per">/${p?.unit || 'kg'}</span></div>
          ${!isNew ? html`<small>New sales use the updated price immediately.</small>` : ''}</label>
      </div>
      <div class="grid-2">
        ${isNew ? html`<label class="field"><span>Opening stock *</span><div class="input-affix"><input class="input has-post num" name="quantity" required inputmode="decimal" placeholder="0"><span class="post pf-u">${'kg'}</span></div></label>`
          : html`<div class="field"><span>Current stock</span><div class="input" style="display:flex;align-items:center;background:var(--surface-2)">${fmtQtyUnit(p.quantity, p.unit)}</div><small>Change stock from Inventory.</small></div>`}
        <label class="field"><span>Minimum stock level</span><div class="input-affix"><input class="input has-post num" name="minimum_stock" inputmode="decimal" value="${p ? p.minimum_stock : ''}" placeholder="0"><span class="post pf-u">${p?.unit || 'kg'}</span></div><small>You'll be alerted at or below this level.</small></label>
      </div>
      ${!isNew ? html`<label class="check"><input type="checkbox" name="active" ${p.status === 'active' ? 'checked' : ''}> Active — available for sale</label>` : ''}
    </form>`,
    foot: html`${!isNew ? html`<button class="btn danger" id="pf-del" style="margin-right:auto">${icon('trash', 'sm')} Delete</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" type="submit" form="pf">${isNew ? 'Add product' : 'Save changes'}</button>`,
  });
  const unitSel = $('#pf-unit', m.el);
  unitSel.addEventListener('change', () => {
    $('#pf-per', m.el).textContent = '/' + unitSel.value;
    m.el.querySelectorAll('.pf-u').forEach((s) => { s.textContent = unitSel.value; });
  });
  bindForm($('#pf', m.el), async (v) => {
    const body = { product_name: v.product_name, category: v.category, sku: v.sku, unit: v.unit, selling_price: v.selling_price, minimum_stock: v.minimum_stock || 0 };
    if (!isDecimalUnit(v.unit) && v.quantity && !Number.isInteger(Number(v.quantity))) throw new Error(`Stock for products sold by ${v.unit} must be a whole number.`);
    if (isNew) {
      body.quantity = v.quantity;
      const r = await api('/products', { method: 'POST', body });
      toast(`${r.product_name} added.`, 'success');
    } else {
      body.status = v.active ? 'active' : 'inactive';
      if (Number(v.selling_price) !== p.selling_price) {
        const ok = await confirmDialog({ title: 'Change price?', message: `Change the price of ${p.product_name} from ${fmtMoney(p.selling_price)} to ${fmtMoney(Number(v.selling_price))} per ${v.unit}? New sales will use the new price.`, confirmText: 'Change price' });
        if (!ok) return;
      }
      await api('/products/' + p.product_id, { method: 'PUT', body });
      toast('Product updated.', 'success');
    }
    m.close();
    await load(root);
    refreshLowCount();
  });
  const del = $('#pf-del', m.overlay);
  if (del) del.onclick = async () => {
    const ok = await confirmDialog({ title: 'Delete product?', message: `Delete ${p.product_name}? Products that have been sold cannot be deleted — deactivate them instead so sales history stays intact.`, confirmText: 'Delete', danger: true });
    if (!ok) return;
    try {
      await api('/products/' + p.product_id, { method: 'DELETE' });
      toast('Product deleted.', 'success'); m.close(); await load(root); refreshLowCount();
    } catch (e) { toast(e.message, 'error'); }
  };
}

async function priceHistory(p) {
  const rows = await api(`/products/${p.product_id}/price-history`);
  openModal({
    title: `Price history · ${p.product_name}`,
    body: html`<table class="t"><thead><tr><th>When</th><th class="r">Old</th><th class="r">New</th><th>By</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td class="num">${fmtDateTime(r.changed_at)}</td><td class="r num muted">${r.old_price == null ? '—' : fmtMoney(r.old_price)}</td><td class="r num" style="font-weight:600">${fmtMoney(r.new_price)}</td><td>${r.user_name || ''}</td></tr>`)}
    </tbody></table>`,
    foot: html`<button class="btn primary" data-close>Close</button>`,
  });
}
