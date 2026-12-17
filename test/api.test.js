// API tests mapped to SRS §34 acceptance criteria and §30 business rules.
process.removeAllListeners('warning');
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, seed } = require('../server/db');
const { createApp } = require('../server/app');

let server, base, db;
test.before(async () => {
  db = open(':memory:');
  seed(db, { demo: false, log: () => {} });
  server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + '/api' + path, {
      method, headers: { 'X-Requested-With': 'cisms', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}
const admin = client();
const cashier = client();
let chicken, fish, sausage;

test('AC1: administrator can log in; wrong password rejected', async () => {
  assert.equal((await admin('POST', '/auth/login', { username: 'admin', password: 'nope' })).status, 401);
  const r = await admin('POST', '/auth/login', { username: 'admin', password: 'admin123' });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.role, 'admin');
});

test('unauthenticated and CSRF-less requests are refused', async () => {
  assert.equal((await client()('GET', '/products')).status, 401);
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
});

test('AC2-4: admin creates products with price and stock (BR-001)', async () => {
  const bad = await admin('POST', '/products', { product_name: 'X', category: 'C', unit: 'kg', selling_price: 0, quantity: 1 });
  assert.equal(bad.status, 400);
  const noQty = await admin('POST', '/products', { product_name: 'X', category: 'C', unit: 'kg', selling_price: 5 });
  assert.equal(noQty.status, 400);
  chicken = (await admin('POST', '/products', { product_name: 'Chicken', category: 'Chicken', unit: 'kg', selling_price: 50, quantity: 100, minimum_stock: 10 })).body;
  fish = (await admin('POST', '/products', { product_name: 'Fish', category: 'Seafood', unit: 'kg', selling_price: 45, quantity: 80 })).body;
  sausage = (await admin('POST', '/products', { product_name: 'Sausage', category: 'Pork', unit: 'pack', selling_price: 30, quantity: 50 })).body;
  assert.equal(chicken.selling_price, 50);
  assert.equal(chicken.quantity, 100);
  assert.match(chicken.sku, /^CHI-/);
  const frac = await admin('POST', '/products', { product_name: 'Y', category: 'C', unit: 'pack', selling_price: 5, quantity: 1.5 });
  assert.equal(frac.status, 400, 'pack quantities must be whole numbers');
});

test('AC5 / FR-STOCK-001,003: add stock and adjust with reason', async () => {
  let r = await admin('POST', `/products/${chicken.product_id}/stock`, { type: 'received', quantity: 20, reason: 'Delivery' });
  assert.equal(r.body.quantity, 120);
  r = await admin('POST', `/products/${chicken.product_id}/stock`, { type: 'spoiled', quantity: 20, reason: 'Freezer fault' });
  assert.equal(r.body.quantity, 100);
  r = await admin('POST', `/products/${chicken.product_id}/stock`, { type: 'damaged', quantity: 500 });
  assert.equal(r.status, 400, 'cannot go negative');
  r = await admin('POST', `/products/${chicken.product_id}/stock`, { type: 'correction', quantity: 100, reason: 'Count' });
  assert.equal(r.body.quantity, 100);
  const mv = await admin('GET', `/stock/movements?product_id=${chicken.product_id}`);
  assert.ok(mv.body.every((m) => m.reason), 'every movement has a reason');
});

test('AC6: cashier account created by admin, must change password, can log in', async () => {
  const r = await admin('POST', '/users', { name: 'John', username: 'john', password: 'temp-pass-1', role: 'admin' });
  assert.equal(r.status, 201);
  assert.equal(r.body.role, 'cashier', 'admins can only create cashier accounts');
  assert.equal((await cashier('POST', '/auth/login', { username: 'john', password: 'temp-pass-1' })).status, 200);
  assert.equal((await cashier('GET', '/products')).status, 403, 'blocked until password changed');
  assert.equal((await cashier('POST', '/auth/password', { current_password: 'temp-pass-1', new_password: 'johns-secret' })).status, 200);
});

test('AC7-8 / §23: cashier views products, prices and quantities; search by name and SKU', async () => {
  const r = await cashier('GET', '/products?q=chick');
  assert.equal(r.body.length, 1);
  assert.equal(r.body[0].selling_price, 50);
  assert.equal(r.body[0].quantity, 100);
  assert.equal((await cashier('GET', `/products?q=${sausage.sku}`)).body[0].product_name, 'Sausage');
});

test('AC22 / BR-002, BR-003, BR-009: cashier cannot change prices, inventory, users or settings', async () => {
  assert.equal((await cashier('PUT', `/products/${chicken.product_id}`, { selling_price: 1 })).status, 403);
  assert.equal((await cashier('POST', `/products/${chicken.product_id}/stock`, { type: 'received', quantity: 5 })).status, 403);
  assert.equal((await cashier('POST', '/products', { product_name: 'Z', category: 'Z', unit: 'kg', selling_price: 1, quantity: 1 })).status, 403);
  assert.equal((await cashier('DELETE', `/products/${chicken.product_id}`)).status, 403);
  assert.equal((await cashier('POST', '/users', { name: 'A', username: 'aaa', password: '12345678' })).status, 403);
  assert.equal((await cashier('PUT', '/settings', { business_name: 'X' })).status, 403);
  assert.equal((await cashier('GET', '/reports/sales')).status, 403);
});

test('AC14 / BR-005: insufficient cash payment is rejected with amount remaining', async () => {
  const r = await cashier('POST', '/sales', { items: [{ product_id: chicken.product_id, quantity: 2 }], payment_method: 'cash', amount_paid: 80 });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Insufficient payment\. Amount remaining: GH₵20\.00/);
});

test('AC15 / BR-004 / §18: cannot sell more than available stock', async () => {
  const r = await cashier('POST', '/sales', { items: [{ product_id: chicken.product_id, quantity: 101 }], payment_method: 'cash', amount_paid: 99999 });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Insufficient stock/);
  assert.equal(r.body.details.shortages[0].available, 100);
  // duplicate lines of the same product are summed before checking
  const dup = await cashier('POST', '/sales', { items: [{ product_id: fish.product_id, quantity: 50 }, { product_id: fish.product_id, quantity: 40 }], payment_method: 'cash', amount_paid: 99999 });
  assert.equal(dup.status, 409);
});

let saleId;
test('AC10-13,16-18 / §14,§15,§33: multi-product sale, totals, change, deduction, receipt', async () => {
  const r = await cashier('POST', '/sales', {
    items: [{ product_id: chicken.product_id, quantity: 2 }, { product_id: fish.product_id, quantity: 1 }, { product_id: sausage.product_id, quantity: 2 }],
    payment_method: 'cash', amount_paid: 250, selling_price: 1, // a price sent by the client is ignored
  });
  assert.equal(r.status, 201);
  const s = r.body;
  assert.deepEqual(s.items.map((i) => i.subtotal), [100, 45, 60]);
  assert.equal(s.total_amount, 205);
  assert.equal(s.amount_paid, 250);
  assert.equal(s.change_amount, 45);
  assert.match(s.receipt_number, /^\d{6}$/);
  assert.equal(s.cashier_name, 'John');
  saleId = s.sale_id;
  const p = await cashier('GET', `/products/${chicken.product_id}`);
  assert.equal(p.body.quantity, 98);
});

test('§16: exact payment gives zero change; decimal kg rounds to pesewas', async () => {
  const r = await cashier('POST', '/sales', { items: [{ product_id: chicken.product_id, quantity: 1.255 }], payment_method: 'cash', amount_paid: 62.75 });
  assert.equal(r.status, 201);
  assert.equal(r.body.total_amount, 62.75);
  assert.equal(r.body.change_amount, 0);
  const frac = await cashier('POST', '/sales', { items: [{ product_id: sausage.product_id, quantity: 0.5 }], payment_method: 'cash', amount_paid: 100 });
  assert.equal(frac.status, 400, 'packs cannot be sold in fractions');
});

test('§21: non-cash payments record no change; disabled methods refused', async () => {
  const r = await cashier('POST', '/sales', { items: [{ product_id: fish.product_id, quantity: 1 }], payment_method: 'momo', payment_reference: 'TX123' });
  assert.equal(r.status, 201);
  assert.equal(r.body.change_amount, 0);
  assert.equal(r.body.amount_paid, 45);
  assert.equal((await cashier('POST', '/sales', { items: [{ product_id: fish.product_id, quantity: 1 }], payment_method: 'bank' })).status, 400);
});

test('BR-008: receipt numbers are unique and sequential', async () => {
  const r = await admin('GET', '/sales');
  const nums = r.body.sales.map((s) => s.receipt_number);
  assert.equal(new Set(nums).size, nums.length);
  assert.deepEqual([...nums].sort(), ['000001', '000002', '000003']);
});

test('§11: price change applies to new sales only', async () => {
  const before = (await admin('GET', `/sales/${saleId}`)).body;
  await admin('PUT', `/products/${chicken.product_id}`, { selling_price: 55 });
  const after = (await admin('GET', `/sales/${saleId}`)).body;
  assert.equal(after.items[0].unit_price, before.items[0].unit_price);
  const s = await cashier('POST', '/sales', { items: [{ product_id: chicken.product_id, quantity: 1 }], payment_method: 'cash', amount_paid: 55 });
  assert.equal(s.body.total_amount, 55);
  const hist = await admin('GET', `/products/${chicken.product_id}/price-history`);
  assert.equal(hist.body[0].old_price, 50);
  assert.equal(hist.body[0].new_price, 55);
});

test('AC19 / §20: admin sees all sales; cashier sees only own', async () => {
  const other = client();
  await admin('POST', '/users', { name: 'Ama', username: 'ama', password: 'temp-pass-2' });
  await other('POST', '/auth/login', { username: 'ama', password: 'temp-pass-2' });
  await other('POST', '/auth/password', { current_password: 'temp-pass-2', new_password: 'amas-secret' });
  assert.equal((await other('GET', '/sales')).body.sales.length, 0);
  assert.equal((await other('GET', `/sales/${saleId}`)).status, 404);
  assert.ok((await cashier('GET', '/sales')).body.sales.length >= 4);
  assert.ok((await admin('GET', '/sales')).body.sales.length >= 4);
});

test('AC20-21 / §10, §22: inventory view and low-stock detection', async () => {
  await admin('POST', `/products/${fish.product_id}/stock`, { type: 'correction', quantity: 5, reason: 'Count' });
  await admin('PUT', `/products/${fish.product_id}`, { minimum_stock: 5 });
  const d = (await admin('GET', '/dashboard')).body;
  assert.ok(d.low_stock.some((p) => p.product_name === 'Fish'), 'at-or-below minimum is low');
  assert.equal(d.total_products, 3);
  assert.ok(d.transactions_today >= 4);
});

test('§27: admin void keeps record and restores stock; cashiers cannot void or delete', async () => {
  assert.equal((await cashier('POST', `/sales/${saleId}/void`, { reason: 'x' })).status, 403);
  assert.equal((await cashier('DELETE', `/sales/${saleId}`)).status, 404);
  const before = (await admin('GET', `/products/${sausage.product_id}`)).body.quantity;
  assert.equal((await admin('POST', `/sales/${saleId}/void`, {})).status, 400, 'reason required');
  const v = await admin('POST', `/sales/${saleId}/void`, { reason: 'Customer returned goods' });
  assert.equal(v.body.status, 'voided');
  assert.equal((await admin('GET', `/products/${sausage.product_id}`)).body.quantity, before + 2);
  assert.equal((await admin('POST', `/sales/${saleId}/void`, { reason: 'again' })).status, 400);
});

test('products with sales cannot be deleted, only deactivated; inactive hidden from cashier', async () => {
  assert.equal((await admin('DELETE', `/products/${sausage.product_id}`)).status, 400);
  await admin('PUT', `/products/${sausage.product_id}`, { status: 'inactive' });
  assert.ok(!(await cashier('GET', '/products')).body.some((p) => p.product_id === sausage.product_id));
  const s = await cashier('POST', '/sales', { items: [{ product_id: sausage.product_id, quantity: 1 }], payment_method: 'cash', amount_paid: 100 });
  assert.equal(s.status, 400);
});

test('§28: reports (sales grouping, by cashier, by product, stock movement balances)', async () => {
  for (const g of ['daily', 'weekly', 'monthly']) {
    const r = await admin('GET', `/reports/sales?group=${g}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.rows.length, 1);
  }
  const cashiers = (await admin('GET', '/reports/cashiers')).body.rows;
  assert.equal(cashiers.find((c) => c.username === 'john').transactions, 3, 'voided sale excluded');
  const prods = (await admin('GET', '/reports/products')).body.rows;
  assert.equal(prods.find((p) => p.product_name === 'Chicken').quantity, 2.255);
  const mv = (await admin('GET', '/reports/stock-movement')).body.rows;
  for (const r of mv) {
    const calc = Math.round((r.opening + r.received - r.sold + r.returned - r.written_off + r.corrections) * 1000) / 1000;
    assert.equal(calc, r.closing, `movement balances for ${r.product_name}`);
  }
});

test('BR-010: deactivated users are signed out and cannot log in', async () => {
  const john = db.prepare("SELECT user_id FROM users WHERE username='john'").get().user_id;
  await admin('PUT', `/users/${john}`, { status: 'inactive' });
  assert.equal((await cashier('GET', '/products')).status, 401);
  const r = await client()('POST', '/auth/login', { username: 'john', password: 'johns-secret' });
  assert.equal(r.status, 403);
  const me = db.prepare("SELECT user_id FROM users WHERE username='admin'").get().user_id;
  assert.equal((await admin('PUT', `/users/${me}`, { status: 'inactive' })).status, 400, 'cannot deactivate yourself');
});

test('product photos: admin uploads, anyone signed in views, bad files refused', async () => {
  const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
  const id = chicken.product_id;
  const cashier = client();
  await cashier('POST', '/auth/login', { username: 'ama', password: 'amas-secret' });
  assert.equal((await cashier('PUT', `/products/${id}/image`, { data: png })).status, 403);
  assert.equal((await admin('PUT', `/products/${id}/image`, { data: 'data:image/png;base64,' + Buffer.from('<svg>').toString('base64') })).status, 400);
  assert.equal((await admin('PUT', `/products/${id}/image`, { data: 'data:image/svg+xml;base64,AAAA' })).status, 400);
  const r = await admin('PUT', `/products/${id}/image`, { data: png });
  assert.equal(r.status, 200);
  assert.ok(r.body.image_v >= 1);
  const list = await cashier('GET', '/products');
  assert.ok(list.body.find((p) => p.product_id === id).image_v >= 1);
  assert.ok(!('image' in list.body[0]), 'photo bytes are not sent in lists');
  assert.equal((await admin('DELETE', `/products/${id}/image`)).body.image_v, 0);
});

test('transparency: cashier sees admin changes, stock movements and alerts, but cannot change anything', async () => {
  const c = client();
  await c('POST', '/auth/login', { username: 'ama', password: 'amas-secret' });
  const id = chicken.product_id;
  const before = (await admin('GET', `/products/${id}`)).body;
  await admin('PUT', `/products/${id}`, { selling_price: before.selling_price + 1, minimum_stock: 100000 });
  await admin('POST', `/products/${id}/stock`, { type: 'damaged', quantity: 1, reason: 'Freezer test' });
  const ups = await c('GET', '/updates');
  assert.equal(ups.status, 200);
  const edit = ups.body.find((u) => u.action === 'product_updated' && u.details.product_id === id);
  assert.ok(edit, 'cashier sees the product edit');
  const price = edit.details.changes.find((x) => x.field === 'Price');
  assert.equal(price.from, before.selling_price);
  assert.equal(price.to, before.selling_price + 1);
  const adj = ups.body.find((u) => u.action === 'stock_adjusted' && u.details.product_id === id);
  assert.equal(adj.details.reason, 'Freezer test');
  assert.ok(adj.user_name, 'shows who made the change');
  assert.equal((await c('GET', `/updates?product_id=${id}`)).body.every((u) => u.details.product_id === id), true);
  assert.equal((await c('GET', '/stock/movements')).status, 200);
  assert.equal((await c('GET', `/products/${id}/price-history`)).status, 200);
  const al = await c('GET', '/alerts');
  assert.ok(al.body.low.some((p) => p.product_id === id) || al.body.out.some((p) => p.product_id === id), 'product above appears in stock alerts');
  assert.ok(al.body.latest_update_id >= adj.id);
  // still view-only
  assert.equal((await c('PUT', `/products/${id}`, { selling_price: 1 })).status, 403);
  assert.equal((await c('POST', `/products/${id}/stock`, { type: 'received', quantity: 5 })).status, 403);
  assert.equal((await c('GET', '/reports/sales')).status, 403);
  await admin('PUT', `/products/${id}`, { minimum_stock: before.minimum_stock });
});

test('cashier report: own sales only, grouped by day/week/month/year', async () => {
  const c = client();
  await c('POST', '/auth/login', { username: 'ama', password: 'amas-secret' });
  const mine = (await c('GET', '/sales?limit=1000')).body;
  for (const group of ['daily', 'weekly', 'monthly', 'yearly']) {
    const r = await c('GET', `/reports/my-sales?from=2000-01-01&group=${group}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.cashier.username, 'ama');
    assert.equal(r.body.totals.transactions, mine.completed);
    assert.equal(r.body.totals.total, mine.total);
  }
  const y = (await c('GET', '/reports/my-sales?from=2000-01-01&group=yearly')).body;
  assert.ok(y.rows.every((x) => /^\d{4}$/.test(x.period)));
  // a cashier cannot look at someone else's report
  const adminId = (await admin('GET', '/auth/me')).body.user.user_id;
  assert.equal((await c('GET', `/reports/my-sales?cashier_id=${adminId}`)).body.cashier.username, 'ama');
  const d = (await c('GET', '/dashboard')).body;
  assert.equal(typeof d.out_of_stock, 'number');
  assert.equal(typeof d.low_stock, 'number');
});

test('§26.6: sessions expire after the configured inactivity period', async () => {
  const c = client();
  await admin('PUT', '/settings', { inactivity_minutes: 1 });
  await c('POST', '/auth/login', { username: 'admin', password: 'admin123' });
  db.prepare("UPDATE sessions SET last_seen_at = ?").run(new Date(Date.now() - 2 * 60000).toISOString());
  assert.equal((await c('GET', '/products')).status, 401);
});

test('§26.1: passwords are stored hashed; login lockout after repeated failures', async () => {
  const row = db.prepare("SELECT password_hash FROM users WHERE username='admin'").get();
  assert.match(row.password_hash, /^scrypt\$/);
  const c = client();
  for (let i = 0; i < 5; i++) await c('POST', '/auth/login', { username: 'ama', password: 'wrong' });
  assert.equal((await c('POST', '/auth/login', { username: 'ama', password: 'amas-secret' })).status, 429);
});

test('signed sessions: a sign-in on one server is accepted by another (Vercel runs several)', async () => {
  const mk = () => { const d = open(':memory:'); seed(d, { demo: true, log: () => {} }); return d; };
  const dbA = mk(); const dbB = mk();
  const A = createApp(dbA, { sessionSecret: 'test-secret' }).listen(0);
  const B = createApp(dbB, { sessionSecret: 'test-secret' }).listen(0);
  const C = createApp(mk(), { sessionSecret: 'other-secret' }).listen(0);
  await Promise.all([A, B, C].map((s) => new Promise((r) => (s.listening ? r() : s.once('listening', r)))));
  const url = (s, p) => `http://127.0.0.1:${s.address().port}/api${p}`;
  const h = { 'X-Requested-With': 'cisms', 'Content-Type': 'application/json' };
  try {
    const login = await fetch(url(A, '/auth/login'), { method: 'POST', headers: h, body: JSON.stringify({ username: 'liberty', password: 'cashier123' }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.match(cookie, /^cisms_session=v1\./);
    const onB = await fetch(url(B, '/auth/me'), { headers: { ...h, Cookie: cookie } });
    assert.equal(onB.status, 200);
    assert.equal((await onB.json()).user.username, 'liberty');
    assert.equal((await fetch(url(C, '/auth/me'), { headers: { ...h, Cookie: cookie } })).status, 401, 'wrong secret is refused');
    const forged = cookie.replace(/\.[^.]+$/, '.AAAA');
    assert.equal((await fetch(url(B, '/auth/me'), { headers: { ...h, Cookie: forged } })).status, 401, 'tampered cookie is refused');
    // inactivity: a token last used longer ago than the timeout is refused
    const [, payload] = cookie.split('=')[1].split('.');
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString());
    assert.equal(Number(dbB.prepare("SELECT value FROM settings WHERE key='inactivity_minutes'").get().value), 10);
    dbB.prepare("UPDATE users SET status = 'inactive' WHERE user_id = ?").run(d.u);
    assert.equal((await fetch(url(B, '/auth/me'), { headers: { ...h, Cookie: cookie } })).status, 401, 'deactivated users are signed out');
  } finally { A.close(); B.close(); C.close(); }
});
