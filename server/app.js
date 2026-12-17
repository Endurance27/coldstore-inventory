// HTTP API and static file serving.
'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { tx, getSettings, hashPassword, verifyPassword } = require('./db');
const S = require('./services');
const { AppError } = S;

const COOKIE = 'cisms_session';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const money = (p) => Math.round(p) / 100;
const qty = (m) => Math.round(m) / 1000;

function productOut(p) {
  const status = p.quantity <= 0 ? 'out' : p.quantity <= p.minimum_stock ? 'low' : 'ok';
  return {
    product_id: p.product_id, sku: p.sku, product_name: p.product_name, category: p.category, unit: p.unit,
    selling_price: money(p.selling_price), quantity: qty(p.quantity), minimum_stock: qty(p.minimum_stock),
    status: p.status, stock_status: status, created_at: p.created_at, updated_at: p.updated_at,
    image_v: p.image_v ? Number(p.image_v) : 0,
  };
}
function saleOut(s) {
  if (!s) return s;
  return {
    ...s, total_amount: money(s.total_amount), amount_paid: money(s.amount_paid), change_amount: money(s.change_amount),
    payment_method_label: S.PAYMENT_METHODS[s.payment_method] || s.payment_method,
    items: s.items && s.items.map((i) => ({ ...i, quantity: qty(i.quantity), unit_price: money(i.unit_price), subtotal: money(i.subtotal) })),
  };
}
function cleanStr(v, { max = 100, required = false, field = 'Value' } = {}) {
  const s = (v == null ? '' : String(v)).trim();
  if (required && !s) throw new AppError(400, `${field} is required.`);
  if (s.length > max) throw new AppError(400, `${field} must be at most ${max} characters.`);
  return s;
}
const PCOLS = 'product_id, sku, product_name, category, unit, selling_price, quantity, minimum_stock, status, created_at, updated_at, image_v';
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

function createApp(db, { secureCookies = false, sessionSecret = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  const smallJson = express.json({ limit: '200kb' });
  const imageJson = express.json({ limit: '1mb' });
  app.use((req, res, next) => (/^\/api\/products\/\d+\/image$/.test(req.path) ? imageJson : smallJson)(req, res, next));

  // security headers
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    });
    next();
  });

  const audit = (userId, action, details) =>
    db.prepare('INSERT INTO audit_log (user_id, action, details, created_at) VALUES (?,?,?,?)').run(userId ?? null, action, details ? JSON.stringify(details) : null, new Date().toISOString());

  // ---------- session handling ----------
  function readCookie(req) {
    const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_.-]+)`));
    return m ? m[1] : null;
  }
  function setCookie(res, token, maxAge) {
    res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${secureCookies ? '; Secure' : ''}${maxAge != null ? `; Max-Age=${maxAge}` : ''}`);
  }
  // Signed sessions (used when SESSION_SECRET is set, e.g. on Vercel where several servers run at once,
  // each with its own copy of the database): the cookie itself proves who is signed in, so any server can check it.
  const secret = sessionSecret ? crypto.createHash('sha256').update(String(sessionSecret)).digest() : null;
  const MAX_SESSION_MS = 14 * 3600000; // sign in again at least once a day
  const hmac = (s) => crypto.createHmac('sha256', secret).update(s).digest('base64url');
  function signToken(user, lastSeen, issued) {
    const payload = Buffer.from(JSON.stringify({ u: user.user_id, n: user.username, t: lastSeen, i: issued })).toString('base64url');
    return `v1.${payload}.${hmac(payload)}`;
  }
  function loadSignedSession(token) {
    const [, payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const good = Buffer.from(hmac(payload)); const got = Buffer.from(sig);
    if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
    let d; try { d = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
    const minutes = Math.max(1, Number(getSettings(db).inactivity_minutes) || 10);
    if (!Number.isFinite(d.t) || !Number.isFinite(d.i) || Date.now() - d.t > minutes * 60000 || Date.now() - d.i > MAX_SESSION_MS) return null;
    const u = db.prepare('SELECT * FROM users WHERE user_id = ? AND username = ?').get(d.u, d.n);
    if (!u || u.status !== 'active') return null;
    return { ...u, token_hash: null, signed: true, issued_at: d.i, last_seen_at: new Date(d.t).toISOString() };
  }

  function loadSession(req) {
    const token = readCookie(req);
    if (!token) return null;
    if (token.startsWith('v1.')) return secret ? loadSignedSession(token) : null;
    const row = db.prepare(`SELECT s.token_hash, s.last_seen_at, u.* FROM sessions s JOIN users u ON u.user_id = s.user_id WHERE s.token_hash = ?`).get(sha256(token));
    if (!row) return null;
    const minutes = Math.max(1, Number(getSettings(db).inactivity_minutes) || 10);
    if (row.status !== 'active' || Date.now() - Date.parse(row.last_seen_at) > minutes * 60000) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
      return null;
    }
    return row;
  }

  // CSRF defence in depth on top of SameSite=Strict: mutating API calls must carry a custom header.
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Requested-With') !== 'cisms') return res.status(403).json({ error: 'Forbidden.' });
    next();
  });

  // ---------- auth ----------
  const failures = new Map(); // key -> {count, until}
  app.post('/api/auth/login', (req, res) => {
    const username = cleanStr(req.body.username, { max: 50 });
    const password = String(req.body.password || '');
    const key = `${req.ip}|${username.toLowerCase()}`;
    const f = failures.get(key);
    if (f && f.count >= 5 && f.until > Date.now()) {
      return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil((f.until - Date.now()) / 60000)} minute(s).` });
    }
    const user = username && db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    const ok = user && verifyPassword(password, user.password_hash);
    if (!ok) {
      const nf = f && f.until > Date.now() ? f : { count: 0, until: 0 };
      nf.count += 1; nf.until = Date.now() + 15 * 60000; failures.set(key, nf);
      audit(user ? user.user_id : null, 'login_failed', { username });
      return res.status(401).json({ error: 'Incorrect username or password.' });
    }
    if (user.status !== 'active') { // BR-010
      audit(user.user_id, 'login_blocked_inactive');
      return res.status(403).json({ error: 'This account has been deactivated. Contact the administrator.' });
    }
    failures.delete(key);
    const now = new Date().toISOString();
    let token;
    if (secret) token = signToken(user, Date.now(), Date.now());
    else {
      token = crypto.randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at) VALUES (?,?,?,?)').run(sha256(token), user.user_id, now, now);
    }
    db.prepare('UPDATE users SET last_login_at = ? WHERE user_id = ?').run(now, user.user_id);
    audit(user.user_id, 'login');
    setCookie(res, token);
    res.json({ user: userOut(user) });
  });

  function userOut(u) {
    return { user_id: u.user_id, name: u.name, username: u.username, role: u.role, status: u.status, must_change_password: !!u.must_change_password, last_login_at: u.last_login_at, created_at: u.created_at };
  }

  // public branding for the sign-in screen (name and phone only)
  app.get('/api/brand', (req, res) => {
    const st = getSettings(db);
    res.json({ business_name: st.business_name, business_phone: st.business_phone });
  });

  // authentication for the rest of the API
  app.use('/api', (req, res, next) => {
    const s = loadSession(req);
    if (!s) return res.status(401).json({ error: 'Your session has ended. Please sign in again.' });
    req.user = s;
    if (Date.now() - Date.parse(s.last_seen_at) > 15000) {
      if (s.signed) setCookie(res, signToken(s, Date.now(), s.issued_at)); // slide the inactivity window
      else db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(new Date().toISOString(), s.token_hash);
    }
    if (s.must_change_password && !['/auth/me', '/auth/logout', '/auth/password', '/auth/ping'].includes(req.path)) {
      return res.status(403).json({ error: 'You must change your password before continuing.', code: 'must_change_password' });
    }
    next();
  });
  const adminOnly = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Only the administrator can do this.' }));

  app.get('/api/auth/me', (req, res) => {
    const st = getSettings(db);
    res.json({ user: userOut(req.user), settings: publicSettings(st) });
  });
  app.post('/api/auth/ping', (req, res) => res.json({ ok: true }));
  app.post('/api/auth/logout', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.user.token_hash);
    audit(req.user.user_id, 'logout');
    setCookie(res, '', 0);
    res.json({ ok: true });
  });
  app.post('/api/auth/password', (req, res) => {
    const { current_password, new_password } = req.body;
    if (!verifyPassword(String(current_password || ''), req.user.password_hash)) throw new AppError(400, 'Current password is incorrect.');
    validatePassword(new_password);
    if (String(new_password) === String(current_password)) throw new AppError(400, 'Choose a password different from the current one.');
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE user_id = ?').run(hashPassword(String(new_password)), req.user.user_id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.user_id, req.user.token_hash);
    audit(req.user.user_id, 'password_changed');
    res.json({ ok: true });
  });
  function validatePassword(p) {
    p = String(p || '');
    if (p.length < 8) throw new AppError(400, 'Password must be at least 8 characters.');
    if (p.length > 128) throw new AppError(400, 'Password is too long.');
  }

  // ---------- settings ----------
  function publicSettings(st) {
    let pm = {};
    try { pm = JSON.parse(st.payment_methods); } catch {}
    return {
      business_name: st.business_name, business_address: st.business_address, business_phone: st.business_phone,
      receipt_footer: st.receipt_footer, currency_symbol: st.currency_symbol, inactivity_minutes: Number(st.inactivity_minutes),
      timezone: st.timezone, payment_methods: pm, payment_method_labels: S.PAYMENT_METHODS, units: S.UNITS,
      decimal_units: [...S.DECIMAL_UNITS], stock_types: Object.fromEntries(Object.entries(S.STOCK_TYPES).map(([k, v]) => [k, v.label])),
    };
  }
  app.get('/api/settings', (req, res) => res.json(publicSettings(getSettings(db))));
  app.put('/api/settings', adminOnly, (req, res) => {
    const b = req.body || {};
    const upd = {};
    if ('business_name' in b) upd.business_name = cleanStr(b.business_name, { max: 80, required: true, field: 'Business name' });
    if ('business_address' in b) upd.business_address = cleanStr(b.business_address, { max: 160 });
    if ('business_phone' in b) upd.business_phone = cleanStr(b.business_phone, { max: 40 });
    if ('receipt_footer' in b) upd.receipt_footer = cleanStr(b.receipt_footer, { max: 160 });
    if ('inactivity_minutes' in b) {
      const n = Number(b.inactivity_minutes);
      if (!Number.isInteger(n) || n < 1 || n > 480) throw new AppError(400, 'Auto-logout must be between 1 and 480 minutes.');
      upd.inactivity_minutes = String(n);
    }
    if ('payment_methods' in b) {
      const pm = {};
      for (const k of Object.keys(S.PAYMENT_METHODS)) pm[k] = !!(b.payment_methods || {})[k];
      if (!Object.values(pm).some(Boolean)) throw new AppError(400, 'At least one payment method must be enabled.');
      upd.payment_methods = JSON.stringify(pm);
    }
    const st = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
    tx(db, () => { for (const [k, v] of Object.entries(upd)) st.run(v, k); });
    audit(req.user.user_id, 'settings_updated', upd);
    res.json(publicSettings(getSettings(db)));
  });

  // ---------- products ----------
  app.get('/api/products', (req, res) => {
    const where = [];
    const args = [];
    const showAll = req.user.role === 'admin' && req.query.include_inactive === '1';
    if (!showAll) where.push("status = 'active'");
    if (req.query.q) { where.push('(product_name LIKE ? OR sku LIKE ?)'); const q = `%${String(req.query.q).slice(0, 60)}%`; args.push(q, q); }
    if (req.query.category) { where.push('category = ?'); args.push(String(req.query.category)); }
    const rows = db.prepare(`SELECT ${PCOLS} FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY product_id`).all(...args);
    res.json(rows.map(productOut));
  });
  app.get('/api/products/:id', (req, res) => {
    const p = db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(Number(req.params.id));
    if (!p || (p.status !== 'active' && req.user.role !== 'admin')) throw new AppError(404, 'Product not found.');
    res.json(productOut(p));
  });

  function readProductBody(b, existing) {
    const out = {};
    out.product_name = cleanStr(b.product_name ?? existing?.product_name, { max: 80, required: true, field: 'Product name' });
    out.category = cleanStr(b.category ?? existing?.category, { max: 40, required: true, field: 'Category' });
    out.unit = String(b.unit ?? existing?.unit ?? '');
    if (!S.UNITS.includes(out.unit)) throw new AppError(400, 'Choose a valid unit of measurement.');
    const price = b.selling_price != null ? S.toPesewas(b.selling_price) : existing?.selling_price;
    if (!price || price <= 0) throw new AppError(400, 'Selling price must be greater than zero.'); // BR-001
    out.selling_price = price;
    out.minimum_stock = b.minimum_stock != null && b.minimum_stock !== '' ? S.toMilli(b.minimum_stock, out.unit) : existing?.minimum_stock ?? 0;
    out.sku = cleanStr(b.sku ?? existing?.sku, { max: 40, field: 'Product code' }).toUpperCase();
    return out;
  }
  function nextSku(category) {
    const prefix = (category.replace(/[^A-Za-z]/g, '').slice(0, 3) || 'PRD').toUpperCase();
    const n = db.prepare('SELECT COUNT(*) c FROM products').get().c + 1;
    let sku; let i = n;
    do { sku = `${prefix}-${String(i++).padStart(3, '0')}`; } while (db.prepare('SELECT 1 FROM products WHERE sku = ?').get(sku));
    return sku;
  }

  app.post('/api/products', adminOnly, (req, res) => {
    const d = readProductBody(req.body || {});
    if (req.body.quantity == null || req.body.quantity === '') throw new AppError(400, 'Initial stock quantity is required.'); // BR-001
    const q = S.toMilli(req.body.quantity, d.unit);
    if (!d.sku) d.sku = nextSku(d.category);
    if (db.prepare('SELECT 1 FROM products WHERE sku = ?').get(d.sku)) throw new AppError(400, `Product code ${d.sku} is already in use.`);
    const now = new Date().toISOString();
    const id = tx(db, () => {
      const { lastInsertRowid } = db.prepare(`INSERT INTO products (sku, product_name, category, unit, selling_price, quantity, minimum_stock, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(d.sku, d.product_name, d.category, d.unit, d.selling_price, q, d.minimum_stock, now, now);
      db.prepare(`INSERT INTO stock_transactions (product_id, transaction_type, quantity, balance_after, reason, user_id, date) VALUES (?, 'initial', ?, ?, 'Opening stock', ?, ?)`)
        .run(lastInsertRowid, q, q, req.user.user_id, now);
      db.prepare('INSERT INTO price_history (product_id, old_price, new_price, user_id, changed_at) VALUES (?, NULL, ?, ?, ?)').run(lastInsertRowid, d.selling_price, req.user.user_id, now);
      return lastInsertRowid;
    });
    audit(req.user.user_id, 'product_created', { product_id: Number(id), name: d.product_name, unit: d.unit, price: money(d.selling_price), quantity: qty(q), minimum_stock: qty(d.minimum_stock) });
    res.status(201).json(productOut(db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id)));
  });

  app.put('/api/products/:id', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id);
    if (!p) throw new AppError(404, 'Product not found.');
    if ('quantity' in (req.body || {})) throw new AppError(400, 'Use Inventory → Adjust stock to change quantities (a reason is required).');
    const d = readProductBody(req.body || {}, p);
    if (!d.sku) d.sku = p.sku;
    if (d.unit !== p.unit && !S.DECIMAL_UNITS.has(d.unit) && p.quantity % 1000 !== 0) throw new AppError(400, `Current stock (${qty(p.quantity)}) is not a whole number of ${d.unit}s.`);
    if (db.prepare('SELECT 1 FROM products WHERE sku = ? AND product_id != ?').get(d.sku, id)) throw new AppError(400, `Product code ${d.sku} is already in use.`);
    const status = req.body.status && ['active', 'inactive'].includes(req.body.status) ? req.body.status : p.status;
    const now = new Date().toISOString();
    tx(db, () => {
      db.prepare(`UPDATE products SET sku=?, product_name=?, category=?, unit=?, selling_price=?, minimum_stock=?, status=?, updated_at=? WHERE product_id=?`)
        .run(d.sku, d.product_name, d.category, d.unit, d.selling_price, d.minimum_stock, status, now, id);
      if (d.selling_price !== p.selling_price) {
        db.prepare('INSERT INTO price_history (product_id, old_price, new_price, user_id, changed_at) VALUES (?,?,?,?,?)').run(id, p.selling_price, d.selling_price, req.user.user_id, now);
      }
    });
    // record exactly what changed (old -> new) so cashiers can see it in "Admin changes"
    const changes = [];
    const fmt = (k, v) => (k === 'selling_price' ? money(v) : k === 'minimum_stock' ? qty(v) : v);
    for (const [k, label] of [['product_name', 'Name'], ['category', 'Category'], ['unit', 'Unit'], ['selling_price', 'Price'], ['minimum_stock', 'Minimum stock'], ['sku', 'Code']]) {
      if (d[k] !== p[k]) changes.push({ field: label, from: fmt(k, p[k]), to: fmt(k, d[k]) });
    }
    if (status !== p.status) changes.push({ field: 'Status', from: p.status, to: status });
    if (changes.length) audit(req.user.user_id, 'product_updated', { product_id: id, name: d.product_name, unit: d.unit, changes });
    res.json(productOut(db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id)));
  });

  // Delete only if the product has never been sold; otherwise it must be deactivated to keep history intact.
  app.delete('/api/products/:id', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id);
    if (!p) throw new AppError(404, 'Product not found.');
    if (db.prepare('SELECT 1 FROM sale_items WHERE product_id = ? LIMIT 1').get(id)) {
      throw new AppError(400, 'This product has sales history, so it cannot be deleted. Deactivate it instead.');
    }
    tx(db, () => {
      db.prepare('DELETE FROM stock_transactions WHERE product_id = ?').run(id);
      db.prepare('DELETE FROM price_history WHERE product_id = ?').run(id);
      db.prepare('DELETE FROM products WHERE product_id = ?').run(id);
    });
    audit(req.user.user_id, 'product_deleted', { product_id: id, name: p.product_name });
    res.json({ ok: true });
  });

  // ---------- product photos ----------
  const IMAGE_TYPES = { 'image/png': 1, 'image/jpeg': 1, 'image/webp': 1 };
  app.get('/api/products/:id/image', (req, res) => {
    const r = db.prepare('SELECT image, image_type FROM products WHERE product_id = ?').get(Number(req.params.id));
    if (!r || !r.image) throw new AppError(404, 'No photo.');
    res.set({ 'Content-Type': r.image_type, 'Cache-Control': 'private, max-age=31536000, immutable' });
    res.end(Buffer.from(r.image));
  });
  app.put('/api/products/:id/image', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id);
    if (!p) throw new AppError(404, 'Product not found.');
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.data || ''));
    if (!m || !IMAGE_TYPES[m[1]]) throw new AppError(400, 'Upload a PNG, JPEG or WebP photo.');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 600 * 1024) throw new AppError(400, 'Photo is too large (max 600 KB).');
    // Check magic bytes so the stored file really is the declared image type.
    const ok = (m[1] === 'image/png' && buf.subarray(0, 4).toString('hex') === '89504e47')
      || (m[1] === 'image/jpeg' && buf.subarray(0, 3).toString('hex') === 'ffd8ff')
      || (m[1] === 'image/webp' && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP');
    if (!ok) throw new AppError(400, 'That file is not a valid image.');
    db.prepare('UPDATE products SET image = ?, image_type = ?, image_v = image_v + 1, updated_at = ? WHERE product_id = ?').run(buf, m[1], new Date().toISOString(), id);
    audit(req.user.user_id, 'product_photo_changed', { product_id: id, name: p.product_name });
    res.json(productOut(db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id)));
  });
  app.delete('/api/products/:id/image', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id);
    if (!p) throw new AppError(404, 'Product not found.');
    db.prepare('UPDATE products SET image = NULL, image_type = NULL, image_v = 0, updated_at = ? WHERE product_id = ?').run(new Date().toISOString(), id);
    audit(req.user.user_id, 'product_photo_removed', { product_id: id, name: p.product_name });
    res.json(productOut(db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id)));
  });

  app.get('/api/products/:id/price-history', (req, res) => {
    res.json(db.prepare(`SELECT h.*, u.name AS user_name FROM price_history h LEFT JOIN users u ON u.user_id = h.user_id WHERE product_id = ? ORDER BY h.id DESC`)
      .all(Number(req.params.id)).map((h) => ({ ...h, old_price: h.old_price == null ? null : money(h.old_price), new_price: money(h.new_price) })));
  });

  // ---------- stock ----------
  app.post('/api/products/:id/stock', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    const r = S.adjustStock(db, { productId: id, userId: req.user.user_id, type: req.body.type, quantity: req.body.quantity, reason: req.body.reason });
    const pn = db.prepare('SELECT product_name, unit FROM products WHERE product_id = ?').get(id);
    audit(req.user.user_id, 'stock_adjusted', { product_id: id, name: pn.product_name, unit: pn.unit, type: req.body.type, delta: qty(r.delta), before: qty(r.before), after: qty(r.after), reason: req.body.reason || null });
    res.json(productOut(db.prepare(`SELECT ${PCOLS} FROM products WHERE product_id = ?`).get(id)));
  });

  app.get('/api/stock/movements', (req, res) => {
    const where = []; const args = [];
    if (req.query.product_id) { where.push('t.product_id = ?'); args.push(Number(req.query.product_id)); }
    if (req.query.type) { where.push('t.transaction_type = ?'); args.push(String(req.query.type)); }
    if (isDate(req.query.from)) { where.push('t.date >= ?'); args.push(req.query.from); }
    if (isDate(req.query.to)) { where.push('t.date < ?'); args.push(nextDay(req.query.to)); }
    const limit = Math.min(Number(req.query.limit) || 300, 2000);
    const rows = db.prepare(`SELECT t.*, p.product_name, p.unit, u.name AS user_name FROM stock_transactions t
      JOIN products p ON p.product_id = t.product_id LEFT JOIN users u ON u.user_id = t.user_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.stock_transaction_id DESC LIMIT ?`).all(...args, limit);
    res.json(rows.map((r) => ({ ...r, quantity: qty(r.quantity), balance_after: qty(r.balance_after) })));
  });
  const nextDay = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);

  // ---------- sales ----------
  app.post('/api/sales', (req, res) => {
    const b = req.body || {};
    const sale = S.createSale(db, { cashierId: req.user.user_id, items: b.items, paymentMethod: b.payment_method, amountPaid: b.amount_paid, paymentReference: b.payment_reference });
    res.status(201).json(saleOut(sale));
  });

  app.get('/api/sales', (req, res) => {
    const where = []; const args = [];
    if (req.user.role !== 'admin') { where.push('s.cashier_id = ?'); args.push(req.user.user_id); } // cashier: own sales only
    else if (req.query.cashier_id) { where.push('s.cashier_id = ?'); args.push(Number(req.query.cashier_id)); }
    if (isDate(req.query.from)) { where.push('s.sale_date >= ?'); args.push(req.query.from); }
    if (isDate(req.query.to)) { where.push('s.sale_date <= ?'); args.push(req.query.to); }
    if (req.query.payment_method) { where.push('s.payment_method = ?'); args.push(String(req.query.payment_method)); }
    if (req.query.status) { where.push('s.status = ?'); args.push(String(req.query.status)); }
    if (req.query.q) {
      where.push('(s.receipt_number LIKE ? OR EXISTS (SELECT 1 FROM sale_items i WHERE i.sale_id = s.sale_id AND i.product_name LIKE ?))');
      const q = `%${String(req.query.q).slice(0, 60)}%`; args.push(q, q);
    }
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const rows = db.prepare(`SELECT s.*, u.name AS cashier_name,
        (SELECT GROUP_CONCAT(product_name, ', ') FROM sale_items i WHERE i.sale_id = s.sale_id) AS products,
        (SELECT COUNT(*) FROM sale_items i WHERE i.sale_id = s.sale_id) AS item_count
      FROM sales s JOIN users u ON u.user_id = s.cashier_id ${w} ORDER BY s.sale_id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    const sum = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN s.status='completed' THEN total_amount END),0) total,
      SUM(s.status='completed') completed FROM sales s ${w}`).get(...args);
    res.json({ sales: rows.map(saleOut), count: sum.n, completed: sum.completed || 0, total: money(sum.total) });
  });

  app.get('/api/sales/:id', (req, res) => {
    const s = S.getSale(db, Number(req.params.id));
    if (!s || (req.user.role !== 'admin' && s.cashier_id !== req.user.user_id)) throw new AppError(404, 'Sale not found.');
    res.json(saleOut(s));
  });
  app.post('/api/sales/:id/void', adminOnly, (req, res) => {
    const s = S.voidSale(db, { saleId: Number(req.params.id), userId: req.user.user_id, reason: req.body.reason });
    audit(req.user.user_id, 'sale_voided', { sale_id: s.sale_id, receipt: s.receipt_number, reason: s.void_reason });
    res.json(saleOut(s));
  });

  // ---------- dashboards ----------
  const today = () => S.localParts(new Date(), getSettings(db).timezone).date;
  const shiftDate = (d, days) => new Date(Date.parse(d + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
  const daySum = (date, cashierId) => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total_amount),0) t FROM sales WHERE status='completed' AND sale_date = ? ${cashierId ? 'AND cashier_id = ?' : ''}`)
    .get(...(cashierId ? [date, cashierId] : [date]));

  app.get('/api/dashboard', (req, res) => {
    const d = today();
    if (req.user.role !== 'admin') {
      const t = daySum(d, req.user.user_id);
      const recent = db.prepare(`SELECT s.*, u.name cashier_name FROM sales s JOIN users u ON u.user_id=s.cashier_id WHERE cashier_id = ? ORDER BY sale_id DESC LIMIT 5`).all(req.user.user_id);
      return res.json({
        date: d, my_sales_today: money(t.t), my_transactions_today: t.n,
        available_products: db.prepare("SELECT COUNT(*) c FROM products WHERE status='active' AND quantity > 0").get().c,
        out_of_stock: db.prepare("SELECT COUNT(*) c FROM products WHERE status='active' AND quantity <= 0").get().c,
        low_stock: db.prepare("SELECT COUNT(*) c FROM products WHERE status='active' AND quantity > 0 AND quantity <= minimum_stock").get().c,
        recent: recent.map(saleOut),
      });
    }
    const t = daySum(d); const y = daySum(shiftDate(d, -1));
    const week = [];
    for (let i = 6; i >= 0; i--) { const dd = shiftDate(d, -i); const r = daySum(dd); week.push({ date: dd, total: money(r.t), transactions: r.n }); }
    const products = db.prepare(`SELECT ${PCOLS} FROM products WHERE status='active'`).all();
    const low = products.filter((p) => p.quantity <= p.minimum_stock).sort((a, b) => a.quantity / (a.minimum_stock || 1) - b.quantity / (b.minimum_stock || 1));
    const byUnit = {};
    let stockValue = 0;
    for (const p of products) { byUnit[p.unit] = (byUnit[p.unit] || 0) + p.quantity; stockValue += lineSubtotal(p.quantity, p.selling_price); }
    const allTime = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_amount),0) t FROM sales WHERE status='completed'").get();
    const top = db.prepare(`SELECT i.product_id, i.product_name, i.unit, p.category, p.image_v, SUM(i.quantity) q, SUM(i.subtotal) t FROM sale_items i JOIN sales s ON s.sale_id=i.sale_id LEFT JOIN products p ON p.product_id=i.product_id
      WHERE s.status='completed' AND s.sale_date = ? GROUP BY i.product_id ORDER BY t DESC LIMIT 5`).all(d);
    const recent = db.prepare(`SELECT s.*, u.name cashier_name FROM sales s JOIN users u ON u.user_id=s.cashier_id ORDER BY sale_id DESC LIMIT 6`).all();
    res.json({
      date: d, sales_today: money(t.t), transactions_today: t.n, sales_yesterday: money(y.t), transactions_yesterday: y.n,
      average_sale_today: t.n ? money(t.t / t.n) : 0, total_sales_value: money(allTime.t), total_transactions: allTime.n,
      total_products: products.length, stock_by_unit: Object.fromEntries(Object.entries(byUnit).map(([k, v]) => [k, qty(v)])), stock_value: money(stockValue),
      low_stock: low.map(productOut), week, top_products_today: top.map((r) => ({ ...r, q: qty(r.q), t: money(r.t) })), recent: recent.map(saleOut),
    });
  });
  const lineSubtotal = S.lineSubtotal;

  // ---------- reports (SRS §28) ----------
  function range(req) {
    const to = isDate(req.query.to) ? req.query.to : today();
    const from = isDate(req.query.from) ? req.query.from : shiftDate(to, -29);
    if (from > to) throw new AppError(400, 'The start date must be before the end date.');
    return { from, to };
  }
  app.get('/api/reports/sales', adminOnly, (req, res) => {
    const { from, to } = range(req);
    const group = ['daily', 'weekly', 'monthly'].includes(req.query.group) ? req.query.group : 'daily';
    // weeks start on Monday: the period key is the Monday's date
    const key = { daily: 'sale_date', weekly: "date(sale_date, '-' || ((CAST(strftime('%w', sale_date) AS INTEGER) + 6) % 7) || ' days')", monthly: 'substr(sale_date,1,7)' }[group];
    const rows = db.prepare(`SELECT ${key} period, COUNT(*) transactions, SUM(total_amount) total,
        SUM(CASE WHEN payment_method='cash' THEN total_amount ELSE 0 END) cash,
        SUM(CASE WHEN payment_method!='cash' THEN total_amount ELSE 0 END) non_cash
      FROM sales WHERE status='completed' AND sale_date BETWEEN ? AND ? GROUP BY period ORDER BY period`).all(from, to);
    const byMethod = db.prepare(`SELECT payment_method, COUNT(*) transactions, SUM(total_amount) total FROM sales WHERE status='completed' AND sale_date BETWEEN ? AND ? GROUP BY payment_method ORDER BY total DESC`).all(from, to);
    const voided = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total_amount),0) t FROM sales WHERE status='voided' AND sale_date BETWEEN ? AND ?`).get(from, to);
    const tot = rows.reduce((a, r) => ({ n: a.n + r.transactions, t: a.t + r.total }), { n: 0, t: 0 });
    res.json({
      from, to, group, rows: rows.map((r) => ({ ...r, total: money(r.total), cash: money(r.cash), non_cash: money(r.non_cash), average: money(r.total / r.transactions) })),
      by_method: byMethod.map((r) => ({ ...r, label: S.PAYMENT_METHODS[r.payment_method], total: money(r.total) })),
      totals: { transactions: tot.n, total: money(tot.t), average: tot.n ? money(tot.t / tot.n) : 0, voided: voided.n, voided_total: money(voided.t) },
    });
  });
  app.get('/api/reports/cashiers', adminOnly, (req, res) => {
    const { from, to } = range(req);
    const rows = db.prepare(`SELECT u.user_id, u.name, u.username, u.status, COUNT(s.sale_id) transactions, COALESCE(SUM(s.total_amount),0) total,
        MAX(s.created_at) last_sale FROM users u LEFT JOIN sales s ON s.cashier_id = u.user_id AND s.status='completed' AND s.sale_date BETWEEN ? AND ?
      GROUP BY u.user_id HAVING transactions > 0 OR u.role = 'cashier' ORDER BY total DESC`).all(from, to);
    res.json({ from, to, rows: rows.map((r) => ({ ...r, total: money(r.total), average: r.transactions ? money(r.total / r.transactions) : 0 })) });
  });
  app.get('/api/reports/products', adminOnly, (req, res) => {
    const { from, to } = range(req);
    const rows = db.prepare(`SELECT p.product_id, p.sku, p.product_name, p.category, p.unit, p.image_v, COALESCE(SUM(i.quantity),0) quantity, COALESCE(SUM(i.subtotal),0) total,
        COUNT(DISTINCT i.sale_id) transactions
      FROM products p LEFT JOIN sale_items i ON i.product_id = p.product_id AND i.sale_id IN (SELECT sale_id FROM sales WHERE status='completed' AND sale_date BETWEEN ? AND ?)
      GROUP BY p.product_id ORDER BY total DESC, p.product_name`).all(from, to);
    res.json({ from, to, rows: rows.map((r) => ({ ...r, quantity: qty(r.quantity), total: money(r.total) })) });
  });
  app.get('/api/reports/inventory', adminOnly, (req, res) => {
    const rows = db.prepare(`SELECT ${PCOLS} FROM products ORDER BY category, product_name`).all();
    res.json({ rows: rows.map((p) => ({ ...productOut(p), stock_value: money(lineSubtotal(p.quantity, p.selling_price)) })) });
  });
  app.get('/api/reports/stock-movement', adminOnly, (req, res) => {
    const { from, to } = range(req);
    const end = nextDay(to);
    // Opening balance = current quantity minus every movement since `from`; closing = minus movements after `to`.
    const rows = db.prepare(`SELECT p.product_id, p.sku, p.product_name, p.category, p.unit, p.quantity current,
        COALESCE((SELECT SUM(quantity) FROM stock_transactions t WHERE t.product_id = p.product_id AND t.date >= ?),0) since_from,
        COALESCE((SELECT SUM(quantity) FROM stock_transactions t WHERE t.product_id = p.product_id AND t.date >= ?),0) since_to,
        COALESCE((SELECT SUM(quantity) FROM stock_transactions t WHERE t.product_id = p.product_id AND t.date >= ? AND t.date < ? AND transaction_type IN ('initial','received')),0) received,
        COALESCE((SELECT -SUM(quantity) FROM stock_transactions t WHERE t.product_id = p.product_id AND t.date >= ? AND t.date < ? AND transaction_type = 'sale'),0) sold,
        COALESCE((SELECT SUM(quantity) FROM stock_transactions t WHERE t.product_id = p.product_id AND t.date >= ? AND t.date < ? AND transaction_type = 'void'),0) returned,
        COALESCE((SELECT -SUM(quantity) FROM stock_transactions t WHERE t.product_id = p.product_id AND t.date >= ? AND t.date < ? AND transaction_type IN ('damaged','spoiled')),0) written_off,
        COALESCE((SELECT SUM(quantity) FROM stock_transactions t WHERE t.product_id = p.product_id AND t.date >= ? AND t.date < ? AND transaction_type = 'correction'),0) corrections
      FROM products p ORDER BY p.category, p.product_name`).all(from, end, from, end, from, end, from, end, from, end, from, end);
    res.json({ from, to, rows: rows.map((r) => ({
      product_id: r.product_id, sku: r.sku, product_name: r.product_name, category: r.category, unit: r.unit,
      opening: qty(r.current - r.since_from), received: qty(r.received), sold: qty(r.sold), returned: qty(r.returned),
      written_off: qty(r.written_off), corrections: qty(r.corrections), closing: qty(r.current - r.since_to),
    })) });
  });

  // ---------- transparency: what the administrator changed (visible to every signed-in user) ----------
  const UPDATE_ACTIONS = ['product_created', 'product_updated', 'product_deleted', 'product_photo_changed', 'product_photo_removed', 'stock_adjusted', 'sale_voided'];
  app.get('/api/updates', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const where = [`a.action IN (${UPDATE_ACTIONS.map(() => '?').join(',')})`]; const args = [...UPDATE_ACTIONS];
    if (req.query.product_id) { where.push("json_extract(a.details, '$.product_id') = ?"); args.push(Number(req.query.product_id)); }
    if (isDate(req.query.from)) { where.push('a.created_at >= ?'); args.push(req.query.from); }
    if (isDate(req.query.to)) { where.push('a.created_at < ?'); args.push(nextDay(req.query.to)); }
    const rows = db.prepare(`SELECT a.id, a.action, a.details, a.created_at, u.name user_name, u.role user_role FROM audit_log a LEFT JOIN users u ON u.user_id = a.user_id
      WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT ?`).all(...args, limit);
    res.json(rows.map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : {} })));
  });
  // Stock alerts for everyone: out-of-stock and low-stock products, plus the newest admin change id (for "new" badges).
  app.get('/api/alerts', (req, res) => {
    const rows = db.prepare(`SELECT ${PCOLS} FROM products WHERE status='active' AND quantity <= minimum_stock ORDER BY quantity * 1.0 / MAX(minimum_stock, 1), product_name`).all().map(productOut);
    const latest = db.prepare(`SELECT MAX(id) m FROM audit_log WHERE action IN (${UPDATE_ACTIONS.map(() => '?').join(',')})`).get(...UPDATE_ACTIONS).m || 0;
    res.json({ out: rows.filter((p) => p.stock_status === 'out'), low: rows.filter((p) => p.stock_status === 'low'), latest_update_id: latest });
  });

  // Sales report for one cashier (a cashier always gets their own; an admin may pass cashier_id).
  app.get('/api/reports/my-sales', (req, res) => {
    const { from, to } = range(req);
    const cashierId = req.user.role === 'admin' && req.query.cashier_id ? Number(req.query.cashier_id) : req.user.user_id;
    const who = db.prepare('SELECT user_id, name, username FROM users WHERE user_id = ?').get(cashierId);
    if (!who) throw new AppError(404, 'Staff member not found.');
    const group = ['daily', 'weekly', 'monthly', 'yearly'].includes(req.query.group) ? req.query.group : 'daily';
    const key = { daily: 'sale_date', weekly: "date(sale_date, '-' || ((CAST(strftime('%w', sale_date) AS INTEGER) + 6) % 7) || ' days')", monthly: 'substr(sale_date,1,7)', yearly: 'substr(sale_date,1,4)' }[group];
    const base = "status='completed' AND cashier_id = ? AND sale_date BETWEEN ? AND ?";
    const rows = db.prepare(`SELECT ${key} period, COUNT(*) transactions, SUM(total_amount) total,
        SUM(CASE WHEN payment_method='cash' THEN total_amount ELSE 0 END) cash, SUM(CASE WHEN payment_method!='cash' THEN total_amount ELSE 0 END) non_cash
      FROM sales WHERE ${base} GROUP BY period ORDER BY period`).all(cashierId, from, to);
    const products = db.prepare(`SELECT i.product_id, i.product_name, i.unit, p.category, p.image_v, SUM(i.quantity) quantity, SUM(i.subtotal) total, COUNT(DISTINCT i.sale_id) transactions
      FROM sale_items i JOIN sales s ON s.sale_id = i.sale_id LEFT JOIN products p ON p.product_id = i.product_id
      WHERE s.status='completed' AND s.cashier_id = ? AND s.sale_date BETWEEN ? AND ? GROUP BY i.product_id, i.unit ORDER BY total DESC`).all(cashierId, from, to);
    const byMethod = db.prepare(`SELECT payment_method, COUNT(*) transactions, SUM(total_amount) total FROM sales WHERE ${base} GROUP BY payment_method ORDER BY total DESC`).all(cashierId, from, to);
    const voided = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_amount),0) t FROM sales WHERE status='voided' AND cashier_id = ? AND sale_date BETWEEN ? AND ?").get(cashierId, from, to);
    const tot = rows.reduce((a, r) => ({ n: a.n + r.transactions, t: a.t + r.total }), { n: 0, t: 0 });
    res.json({
      from, to, group, cashier: who,
      rows: rows.map((r) => ({ ...r, total: money(r.total), cash: money(r.cash), non_cash: money(r.non_cash), average: money(r.total / r.transactions) })),
      products: products.map((r) => ({ ...r, quantity: qty(r.quantity), total: money(r.total) })),
      by_method: byMethod.map((r) => ({ ...r, label: S.PAYMENT_METHODS[r.payment_method], total: money(r.total) })),
      totals: { transactions: tot.n, total: money(tot.t), average: tot.n ? money(tot.t / tot.n) : 0, voided: voided.n, voided_total: money(voided.t) },
    });
  });

  // ---------- users (SRS §24) ----------
  app.get('/api/users', adminOnly, (req, res) => {
    const rows = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM sales s WHERE s.cashier_id=u.user_id AND s.status='completed') sales_count,
      (SELECT COALESCE(SUM(total_amount),0) FROM sales s WHERE s.cashier_id=u.user_id AND s.status='completed' AND s.sale_date = ?) sales_today
      FROM users u ORDER BY u.role, u.name`).all(today());
    res.json(rows.map((u) => ({ ...userOut(u), sales_count: u.sales_count, sales_today: money(u.sales_today) })));
  });
  app.post('/api/users', adminOnly, (req, res) => {
    const b = req.body || {};
    const name = cleanStr(b.name, { max: 80, required: true, field: 'Full name' });
    const username = cleanStr(b.username, { max: 40, required: true, field: 'Username' }).toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new AppError(400, 'Username must be 3–40 letters, numbers, dots, dashes or underscores.');
    // Administrators may only create cashier accounts (SRS §5.1, §24).
    validatePassword(b.password);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new AppError(400, 'That username is already taken.');
    const { lastInsertRowid } = db.prepare(`INSERT INTO users (name, username, password_hash, role, must_change_password, created_at) VALUES (?,?,?,?,1,?)`)
      .run(name, username, hashPassword(String(b.password)), 'cashier', new Date().toISOString());
    audit(req.user.user_id, 'user_created', { user_id: Number(lastInsertRowid), username });
    res.status(201).json(userOut(db.prepare('SELECT * FROM users WHERE user_id = ?').get(lastInsertRowid)));
  });
  app.put('/api/users/:id', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    const u = db.prepare('SELECT * FROM users WHERE user_id = ?').get(id);
    if (!u) throw new AppError(404, 'User not found.');
    const b = req.body || {};
    const name = 'name' in b ? cleanStr(b.name, { max: 80, required: true, field: 'Full name' }) : u.name;
    let username = u.username;
    if ('username' in b) {
      username = cleanStr(b.username, { max: 40, required: true, field: 'Username' }).toLowerCase();
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new AppError(400, 'Username must be 3–40 letters, numbers, dots, dashes or underscores.');
      if (db.prepare('SELECT 1 FROM users WHERE username = ? AND user_id != ?').get(username, id)) throw new AppError(400, 'That username is already taken.');
    }
    let status = u.status;
    if ('status' in b) {
      if (!['active', 'inactive'].includes(b.status)) throw new AppError(400, 'Invalid status.');
      if (id === req.user.user_id && b.status !== 'active') throw new AppError(400, 'You cannot deactivate your own account.');
      if (u.role === 'admin' && b.status !== 'active') {
        const admins = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active'").get().c;
        if (admins <= 1) throw new AppError(400, 'The last active administrator cannot be deactivated.');
      }
      status = b.status;
    }
    db.prepare('UPDATE users SET name=?, username=?, status=? WHERE user_id=?').run(name, username, status, id);
    if (status !== 'active') db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); // immediate lock-out (BR-010)
    if (status !== u.status) audit(req.user.user_id, status === 'active' ? 'user_activated' : 'user_deactivated', { user_id: id, username });
    else audit(req.user.user_id, 'user_updated', { user_id: id, username });
    res.json(userOut(db.prepare('SELECT * FROM users WHERE user_id = ?').get(id)));
  });
  app.post('/api/users/:id/reset-password', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    const u = db.prepare('SELECT * FROM users WHERE user_id = ?').get(id);
    if (!u) throw new AppError(404, 'User not found.');
    validatePassword(req.body.password);
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = ? WHERE user_id = ?').run(hashPassword(String(req.body.password)), id === req.user.user_id ? 0 : 1, id);
    if (id !== req.user.user_id) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    audit(req.user.user_id, 'password_reset', { user_id: id, username: u.username });
    res.json({ ok: true });
  });
  app.get('/api/users/:id/activity', adminOnly, (req, res) => {
    const id = Number(req.params.id);
    res.json(db.prepare('SELECT * FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT 200').all(id));
  });
  app.get('/api/audit', adminOnly, (req, res) => {
    res.json(db.prepare(`SELECT a.*, u.name user_name FROM audit_log a LEFT JOIN users u ON u.user_id = a.user_id ORDER BY a.id DESC LIMIT ?`).all(Math.min(Number(req.query.limit) || 200, 1000)));
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // ---------- static front-end ----------
  const pub = path.join(__dirname, '..', 'public');
  app.use(express.static(pub, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (p.endsWith('.html')) res.set('Cache-Control', 'no-cache'); } }));
  app.get('*', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(pub, 'index.html')));

  // ---------- errors ----------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}

module.exports = { createApp };
