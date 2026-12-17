// Core business rules: sales (SRS §12-19, BR-004..BR-008) and stock (SRS §9-10, BR-003).
'use strict';
const { tx, getSettings } = require('./db');

class AppError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

const UNITS = ['kg', 'g', 'piece', 'pack', 'carton', 'box'];
const DECIMAL_UNITS = new Set(['kg']); // only kg may be sold in fractions; g and countable units are whole numbers
const PAYMENT_METHODS = { cash: 'Cash', momo: 'Mobile Money', card: 'Card', bank: 'Bank Transfer' };
const STOCK_TYPES = {
  received: { sign: +1, label: 'New stock received' },
  damaged: { sign: -1, label: 'Damaged product' },
  spoiled: { sign: -1, label: 'Spoiled product' },
  correction: { sign: 0, label: 'Stock-count correction' }, // sets an absolute count
};

/** Convert a user-entered quantity to milli-units, enforcing unit rules. */
function toMilli(qty, unit) {
  const n = Number(qty);
  if (!Number.isFinite(n) || n < 0) throw new AppError(400, 'Quantity must be a positive number.');
  const m = Math.round(n * 1000);
  if (Math.abs(m - n * 1000) > 1e-6) throw new AppError(400, 'Quantity can have at most 3 decimal places.');
  if (!DECIMAL_UNITS.has(unit) && m % 1000 !== 0) throw new AppError(400, `Products sold by ${unit} must be sold in whole numbers.`);
  return m;
}
const toPesewas = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new AppError(400, 'Amount must be a valid number.');
  return Math.round(n * 100);
};
/** Subtotal = Quantity × Unit Price (SRS §13), rounded to the nearest pesewa. */
const lineSubtotal = (qtyMilli, pricePesewas) => Math.round((qtyMilli * pricePesewas) / 1000);

function localParts(date, timezone) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'Africa/Accra', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}

function enabledPaymentMethods(db) {
  let cfg = {};
  try { cfg = JSON.parse(getSettings(db).payment_methods || '{}'); } catch {}
  return Object.keys(PAYMENT_METHODS).filter((k) => cfg[k]);
}

/**
 * Complete a sale atomically. Prices are always read from the database (BR-002): the client sends
 * only product ids and quantities. Throws AppError(409) with details on insufficient stock (§18)
 * and AppError(400) on insufficient payment (§16).
 */
function createSale(db, { cashierId, items, paymentMethod, amountPaid, paymentReference, at = new Date() }) {
  if (!Array.isArray(items) || items.length === 0) throw new AppError(400, 'Add at least one product to the sale.');
  if (items.length > 200) throw new AppError(400, 'Too many lines in one sale.');
  if (!PAYMENT_METHODS[paymentMethod]) throw new AppError(400, 'Choose a valid payment method.');
  if (!enabledPaymentMethods(db).includes(paymentMethod)) throw new AppError(400, `${PAYMENT_METHODS[paymentMethod]} is not enabled.`);
  const settings = getSettings(db);

  return tx(db, () => {
    // merge duplicate lines of the same product
    const merged = new Map();
    for (const it of items) {
      const id = Number(it.product_id);
      if (!Number.isInteger(id)) throw new AppError(400, 'Invalid product.');
      merged.set(id, (merged.get(id) || 0) + Number(it.quantity));
    }
    const getP = db.prepare('SELECT * FROM products WHERE product_id = ?');
    const lines = [];
    const shortages = [];
    for (const [id, qty] of merged) {
      const p = getP.get(id);
      if (!p || p.status !== 'active') throw new AppError(400, 'A product in the cart is no longer available.');
      const q = toMilli(qty, p.unit);
      if (q <= 0) throw new AppError(400, `Enter a quantity for ${p.product_name}.`);
      if (q > p.quantity) shortages.push({ product_id: id, product_name: p.product_name, unit: p.unit, available: p.quantity / 1000, requested: q / 1000 });
      lines.push({ p, q, subtotal: lineSubtotal(q, p.selling_price) });
    }
    if (shortages.length) {
      const s = shortages[0];
      throw new AppError(409, `Insufficient stock for ${s.product_name}. Available: ${s.available} ${s.unit}, requested: ${s.requested} ${s.unit}.`, { shortages });
    }
    const total = lines.reduce((a, l) => a + l.subtotal, 0);
    let paid, change;
    if (paymentMethod === 'cash') {
      paid = toPesewas(amountPaid);
      if (paid < total) {
        throw new AppError(400, `Insufficient payment. Amount remaining: ${settings.currency_symbol}${((total - paid) / 100).toFixed(2)}`, { remaining: (total - paid) / 100 });
      }
      change = paid - total; // Change = Amount Paid − Total Amount (§15)
    } else {
      paid = total; change = 0; // non-cash: paid in full, no change (§21)
    }

    const { date, time } = localParts(at, settings.timezone);
    const createdAt = at.toISOString();
    const next = db.prepare("SELECT COALESCE(MAX(CAST(receipt_number AS INTEGER)), 0) + 1 n FROM sales").get().n;
    const receipt = String(next).padStart(6, '0');
    const { lastInsertRowid: saleId } = db.prepare(`INSERT INTO sales (receipt_number, cashier_id, total_amount, amount_paid, change_amount,
      payment_method, payment_reference, sale_date, sale_time, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(receipt, cashierId, total, paid, change, paymentMethod, paymentReference ? String(paymentReference).slice(0, 60) : null, date, time, createdAt);

    const addItem = db.prepare(`INSERT INTO sale_items (sale_id, product_id, product_name, unit, quantity, unit_price, subtotal) VALUES (?,?,?,?,?,?,?)`);
    const dec = db.prepare('UPDATE products SET quantity = quantity - ?, updated_at = ? WHERE product_id = ? AND quantity >= ?');
    const mov = db.prepare(`INSERT INTO stock_transactions (product_id, transaction_type, quantity, balance_after, reason, user_id, sale_id, date)
      VALUES (?, 'sale', ?, ?, ?, ?, ?, ?)`);
    for (const l of lines) {
      addItem.run(saleId, l.p.product_id, l.p.product_name, l.p.unit, l.q, l.p.selling_price, l.subtotal);
      const r = dec.run(l.q, createdAt, l.p.product_id, l.q); // automatic deduction (§17, BR-007)
      if (r.changes !== 1) throw new AppError(409, `Insufficient stock for ${l.p.product_name}.`);
      mov.run(l.p.product_id, -l.q, l.p.quantity - l.q, `Sale #${receipt}`, cashierId, saleId, createdAt);
    }
    return getSale(db, saleId);
  });
}

function getSale(db, saleId) {
  const sale = db.prepare(`SELECT s.*, u.name AS cashier_name, v.name AS voided_by_name FROM sales s
    JOIN users u ON u.user_id = s.cashier_id LEFT JOIN users v ON v.user_id = s.voided_by WHERE s.sale_id = ?`).get(saleId);
  if (!sale) return null;
  sale.items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY sale_item_id').all(saleId);
  return sale;
}

/** Admin-only void: keeps the record (§27 — never deleted) and returns the goods to stock. */
function voidSale(db, { saleId, userId, reason }) {
  if (!reason || !String(reason).trim()) throw new AppError(400, 'A reason is required to void a sale.');
  return tx(db, () => {
    const sale = getSale(db, saleId);
    if (!sale) throw new AppError(404, 'Sale not found.');
    if (sale.status === 'voided') throw new AppError(400, 'This sale is already voided.');
    const now = new Date().toISOString();
    db.prepare("UPDATE sales SET status='voided', void_reason=?, voided_by=?, voided_at=? WHERE sale_id=?").run(String(reason).trim().slice(0, 200), userId, now, saleId);
    const inc = db.prepare('UPDATE products SET quantity = quantity + ?, updated_at = ? WHERE product_id = ?');
    const bal = db.prepare('SELECT quantity FROM products WHERE product_id = ?');
    const mov = db.prepare(`INSERT INTO stock_transactions (product_id, transaction_type, quantity, balance_after, reason, user_id, sale_id, date)
      VALUES (?, 'void', ?, ?, ?, ?, ?, ?)`);
    for (const it of sale.items) {
      inc.run(it.quantity, now, it.product_id);
      mov.run(it.product_id, it.quantity, bal.get(it.product_id).quantity, `Void of sale #${sale.receipt_number}: ${String(reason).trim().slice(0, 120)}`, userId, saleId, now);
    }
    return getSale(db, saleId);
  });
}

/** Manual stock change by an administrator; always requires a reason (FR-STOCK-001/003). */
function adjustStock(db, { productId, userId, type, quantity, reason }) {
  const t = STOCK_TYPES[type];
  if (!t) throw new AppError(400, 'Choose a valid stock adjustment type.');
  return tx(db, () => {
    const p = db.prepare('SELECT * FROM products WHERE product_id = ?').get(productId);
    if (!p) throw new AppError(404, 'Product not found.');
    const q = toMilli(quantity, p.unit);
    let delta;
    if (t.sign === 0) delta = q - p.quantity;
    else {
      if (q <= 0) throw new AppError(400, 'Quantity must be greater than zero.');
      delta = t.sign * q;
    }
    const after = p.quantity + delta;
    if (after < 0) throw new AppError(400, `Cannot remove more than the ${p.quantity / 1000} ${p.unit} in stock.`);
    const why = String(reason || '').trim() || t.label;
    const now = new Date().toISOString();
    db.prepare('UPDATE products SET quantity = ?, updated_at = ? WHERE product_id = ?').run(after, now, productId);
    db.prepare(`INSERT INTO stock_transactions (product_id, transaction_type, quantity, balance_after, reason, user_id, date) VALUES (?,?,?,?,?,?,?)`)
      .run(productId, type, delta, after, why.slice(0, 200), userId, now);
    return { before: p.quantity, after, delta };
  });
}

module.exports = { AppError, UNITS, DECIMAL_UNITS, PAYMENT_METHODS, STOCK_TYPES, toMilli, toPesewas, lineSubtotal, localParts,
  enabledPaymentMethods, createSale, getSale, voidSale, adjustStock };
