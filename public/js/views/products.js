// Product management (SRS §7, §8, §11): add, edit, set price, deactivate/delete, price history.
import { state, api, html, icon, mount, $, on, toast, openModal, bindForm, confirmDialog, fmtMoney, fmtQtyUnit, fmtDateTime, catIcon, thumb, catImage, productImage, productArt, stockPill, isDecimalUnit, downloadCSV } from '../core.js';
import { refreshLowCount } from '../app.js';
import { updateItem } from '../updates.js';

let products = [];
const f = { q: '', category: '', status: 'active' };

const isAdmin = () => state.user.role === 'admin';

export async function render(root) {
  if (!isAdmin()) f.status = 'active';
  mount(root, html`<div class="page">
    <div class="page-head"><div><h1>Products</h1><div class="sub">${isAdmin() ? 'Add products, set prices and minimum stock levels.' : 'Every product and price set by the administrator. Tap the clock to see what changed.'}</div></div>
      <div class="page-actions"><button class="btn" id="pr-export">${icon('download')} Export</button>${isAdmin() ? html`<button class="btn primary" id="pr-add">${icon('plus')} Add product</button>` : ''}</div></div>
    ${isAdmin() ? '' : html`<div class="ro-note">${icon('eye', 'sm')}<span><b>View only.</b> Only the administrator can add or change products. Every change they make is listed under <a href="#/changes">Admin changes</a>.</span></div>`}
    <div class="card">
      <div class="toolbar">
        <div class="search">${icon('search', 's')}<input class="input small" id="pr-q" type="search" placeholder="Search by name or code" value="${f.q}"></div>
        <select class="input" id="pr-cat"></select>
        ${isAdmin() ? html`<div class="seg" id="pr-status">${['active', 'inactive', 'all'].map((s) => html`<button data-s="${s}" class="${f.status === s ? 'active' : ''}">${s[0].toUpperCase() + s.slice(1)}</button>`)}</div>` : ''}
      </div>
      <div class="table-wrap" id="pr-table"><div class="loading">Loading…</div></div>
    </div></div>`);
  $('#pr-q', root).addEventListener('input', (e) => { f.q = e.target.value; draw(root); });
  $('#pr-cat', root).addEventListener('change', (e) => { f.category = e.target.value; draw(root); });
  if (isAdmin()) on($('#pr-status', root), 'click', '[data-s]', (e, b) => { f.status = b.dataset.s; $('#pr-status', root).querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); draw(root); });
  if (isAdmin()) $('#pr-add', root).onclick = () => editProduct(root, null);
  $('#pr-export', root).onclick = () => downloadCSV('products.csv', ['Code', 'Product', 'Category', 'Unit', 'Price', 'Quantity', 'Minimum stock', 'Status'],
    filtered().map((p) => [p.sku, p.product_name, p.category, p.unit, p.selling_price.toFixed(2), p.quantity, p.minimum_stock, p.status]));
  if (isAdmin()) on(root, 'click', '[data-edit]', (e, b) => editProduct(root, products.find((p) => p.product_id === Number(b.dataset.edit))));
  on(root, 'click', '[data-hist]', (e, b) => priceHistory(products.find((p) => p.product_id === Number(b.dataset.hist))));
  await load(root);
}

async function load(root) {
  products = await api('/products', { query: isAdmin() ? { include_inactive: 1 } : {} });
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
  mount($('#pr-table', root), list.length ? html`<table class="t"><thead><tr><th>Product</th><th class="hide-sm">Category</th><th class="r">Price</th><th class="r">In stock</th><th class="r hide-sm">Min. level</th><th>Status</th><th class="hide-sm">Last updated</th><th></th></tr></thead>
    <tbody>${list.map((p) => html`<tr>
      <td><div class="prod">${thumb(p)}<div><div style="font-weight:600">${p.product_name}</div><div class="muted num" style="font-size:12.5px">${p.sku} · per ${p.unit}</div></div></div></td>
      <td class="hide-sm">${p.category}</td>
      <td class="r num" style="font-weight:600">${fmtMoney(p.selling_price)}<span class="subtle">/${p.unit}</span></td>
      <td class="r num">${fmtQtyUnit(p.quantity, p.unit)}</td>
      <td class="r num hide-sm muted">${fmtQtyUnit(p.minimum_stock, p.unit)}</td>
      <td>${stockPill(p)}</td>
      <td class="hide-sm muted num" style="white-space:nowrap">${fmtDateTime(p.updated_at)}</td>
      <td><div class="row-actions"><button class="btn sm ghost" data-hist="${p.product_id}" title="History of changes">${icon('history', 'sm')}<span class="hide-sm">${isAdmin() ? '' : 'History'}</span></button>${isAdmin() ? html`<button class="btn sm" data-edit="${p.product_id}">${icon('edit', 'sm')} Edit</button>` : ''}</div></td>
    </tr>`)}</tbody></table>` : html`<div class="empty">${icon('box', 'lg')}<p>No products found.</p></div>`);
}

function editProduct(root, p) {
  const isNew = !p;
  const cats = [...new Set(products.map((x) => x.category))].sort();
  const units = state.settings.units;
  const m = openModal({
    title: isNew ? 'Add product' : `Edit ${p.product_name}`,
    body: html`<form id="pf"><div class="form-error hidden"></div>
      <div class="photo-pick">
        <img id="pf-img" src="${p ? productImage(p) : catImage('')}" alt="">
        <div class="photo-pick-txt"><b>Product photo</b><span class="muted">A clear photo helps cashiers find items fast. PNG, JPEG or WebP.</span>
          <div class="photo-pick-btns"><label class="btn sm">${icon('camera', 'sm')} <span id="pf-img-lbl">${p?.image_v ? 'Change photo' : 'Upload photo'}</span><input type="file" id="pf-file" accept="image/png,image/jpeg,image/webp" hidden></label>
          <button type="button" class="btn sm ghost ${p?.image_v ? '' : 'hidden'}" id="pf-img-rm">${icon('trash', 'sm')} Remove</button></div></div>
      </div>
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
  // photo: resized in the browser so uploads stay small and fast
  let photo = null; // null = unchanged, '' = remove, data URL = new
  const img = $('#pf-img', m.el);
  const catInput = m.el.querySelector('[name=category]');
  const nameInput = m.el.querySelector('[name=product_name]');
  const artNow = () => productArt({ product_name: nameInput.value, category: catInput.value });
  const refreshArt = () => { if (!(photo || (p?.image_v && photo !== ''))) img.src = artNow(); };
  catInput.addEventListener('input', refreshArt); nameInput.addEventListener('input', refreshArt);
  $('#pf-file', m.el).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      photo = await resizeImage(file, 640);
      img.src = photo;
      $('#pf-img-lbl', m.el).textContent = 'Change photo';
      $('#pf-img-rm', m.el).classList.remove('hidden');
    } catch (err) { toast(err.message, 'error'); }
  });
  $('#pf-img-rm', m.el).addEventListener('click', () => {
    photo = '';
    img.src = artNow();
    $('#pf-img-lbl', m.el).textContent = 'Upload photo';
    $('#pf-img-rm', m.el).classList.add('hidden');
  });
  const savePhoto = async (id) => {
    if (photo) await api(`/products/${id}/image`, { method: 'PUT', body: { data: photo } });
    else if (photo === '' && p?.image_v) await api(`/products/${id}/image`, { method: 'DELETE' });
  };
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
      try { await savePhoto(r.product_id); } catch (e) { toast(`Product added, but the photo failed: ${e.message}`, 'error'); }
      toast(`${r.product_name} added.`, 'success');
    } else {
      body.status = v.active ? 'active' : 'inactive';
      if (Number(v.selling_price) !== p.selling_price) {
        const ok = await confirmDialog({ title: 'Change price?', message: `Change the price of ${p.product_name} from ${fmtMoney(p.selling_price)} to ${fmtMoney(Number(v.selling_price))} per ${v.unit}? New sales will use the new price.`, confirmText: 'Change price' });
        if (!ok) return;
      }
      await api('/products/' + p.product_id, { method: 'PUT', body });
      await savePhoto(p.product_id);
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

/** Read an image file and return a JPEG/WebP data URL no larger than `max` px on its longest side. */
function resizeImage(file, max) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Choose a PNG, JPEG or WebP image.'));
    if (file.size > 15 * 1024 * 1024) return reject(new Error('That image is too large (max 15 MB).'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.onload = () => {
      const im = new Image();
      im.onerror = () => reject(new Error('That file is not a valid image.'));
      im.onload = () => {
        const scale = Math.min(1, max / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = Math.round(im.width * scale); c.height = Math.round(im.height * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(im, 0, 0, c.width, c.height);
        let out = c.toDataURL('image/webp', 0.82);
        if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', 0.85);
        resolve(out);
      };
      im.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function priceHistory(p) {
  const [rows, ups] = await Promise.all([api(`/products/${p.product_id}/price-history`), api('/updates', { query: { product_id: p.product_id, limit: 100 } })]);
  openModal({
    title: `History · ${p.product_name}`,
    body: html`<h4 class="al-h" style="margin-top:0">Changes by the administrator</h4>
      ${ups.length ? html`<ul class="upd-list compact">${ups.map(updateItem)}</ul>` : html`<p class="muted">No changes recorded yet.</p>`}
      <h4 class="al-h">Price history</h4><table class="t"><thead><tr><th>When</th><th class="r">Old</th><th class="r">New</th><th>By</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td class="num">${fmtDateTime(r.changed_at)}</td><td class="r num muted">${r.old_price == null ? '—' : fmtMoney(r.old_price)}</td><td class="r num" style="font-weight:600">${fmtMoney(r.new_price)}</td><td>${r.user_name || ''}</td></tr>`)}
    </tbody></table>`,
    foot: html`<button class="btn primary" data-close>Close</button>`,
  });
}
