// Database layer: schema, helpers and seeding (SRS §31).
// Money is stored as integer pesewas; quantities as integer thousandths of a unit ("milli")
// so that kg sales like 1.25 kg never suffer floating-point drift.
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','cashier')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  product_id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  product_name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('kg','g','piece','pack','carton','box')),
  selling_price INTEGER NOT NULL CHECK (selling_price > 0),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  minimum_stock INTEGER NOT NULL DEFAULT 0 CHECK (minimum_stock >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(product_id),
  old_price INTEGER,
  new_price INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(user_id),
  changed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sales (
  sale_id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_number TEXT NOT NULL UNIQUE,
  cashier_id INTEGER NOT NULL REFERENCES users(user_id),
  total_amount INTEGER NOT NULL,
  amount_paid INTEGER NOT NULL,
  change_amount INTEGER NOT NULL,
  payment_method TEXT NOT NULL,
  payment_reference TEXT,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','voided')),
  void_reason TEXT,
  voided_by INTEGER REFERENCES users(user_id),
  voided_at TEXT,
  sale_date TEXT NOT NULL,
  sale_time TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
CREATE INDEX IF NOT EXISTS idx_sales_cashier ON sales(cashier_id);
CREATE TABLE IF NOT EXISTS sale_items (
  sale_item_id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sales(sale_id),
  product_id INTEGER NOT NULL REFERENCES products(product_id),
  product_name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL,
  subtotal INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_sale ON sale_items(sale_id);
CREATE TABLE IF NOT EXISTS stock_transactions (
  stock_transaction_id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(product_id),
  transaction_type TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT,
  user_id INTEGER REFERENCES users(user_id),
  sale_id INTEGER REFERENCES sales(sale_id),
  date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_product ON stock_transactions(product_id, date);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(user_id),
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, created_at);
`;

const DEFAULT_SETTINGS = {
  business_name: 'Nyame Ye Kese Cold Store',
  business_address: 'Accra, Ghana',
  business_phone: '024-759-1935 / 059-779-9124',
  receipt_footer: 'Thank you for your patronage!',
  currency_symbol: 'GH₵',
  inactivity_minutes: '10',
  timezone: 'Africa/Accra',
  payment_methods: JSON.stringify({ cash: true, momo: true, card: true, bank: false }),
};

// ---------- password hashing (scrypt, SRS §26.1) ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // Migrations for databases created by earlier versions.
  const cols = db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
  if (!cols.includes('image')) db.exec('ALTER TABLE products ADD COLUMN image BLOB');
  if (!cols.includes('image_type')) db.exec('ALTER TABLE products ADD COLUMN image_type TEXT');
  if (!cols.includes('image_v')) db.exec('ALTER TABLE products ADD COLUMN image_v INTEGER NOT NULL DEFAULT 0');
  const ins = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  // Databases created before the rebrand still carry the placeholder name.
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'business_name' AND value = 'ABC Cold Store'").get()) {
    db.prepare("UPDATE settings SET value = ? WHERE key = 'business_name'").run(DEFAULT_SETTINGS.business_name);
    db.prepare("UPDATE settings SET value = ? WHERE key = 'business_phone' AND value = ''").run(DEFAULT_SETTINGS.business_phone);
  }
  // Demo accounts were renamed (admin: Dominic Danso, cashier: Liberty Ifya); update older demo databases.
  db.prepare("UPDATE users SET name = 'Dominic Danso' WHERE username = 'admin' AND name = 'Kofi Mensah'").run();
  if (!db.prepare("SELECT 1 FROM users WHERE username = 'liberty'").get()) {
    db.prepare("UPDATE users SET name = 'Liberty Ifya', username = 'liberty' WHERE username = 'ama' AND name = 'Ama Owusu'").run();
  }
  // The auto sign-out default moved from 15 to 10 minutes; update databases still on the old default (once).
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'm_timeout10'").get()) {
    db.prepare("UPDATE settings SET value = '10' WHERE key = 'inactivity_minutes' AND value = '15'").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('m_timeout10', '1')").run();
  }
  return db;
}

/** Run fn inside an IMMEDIATE transaction (serialises writers so stock checks are race-free). */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
}

function getSettings(db) {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}

// ---------- seeding ----------
const SAMPLE_PRODUCTS = [
  // name, category, unit, price GH₵, stock, min — the range Ghanaian cold stores commonly carry
  ['Whole Chicken', 'Chicken', 'kg', 45, 160, 30], ['Broiler Chicken', 'Chicken', 'piece', 85, 40, 10],
  ['Chicken Wings', 'Chicken', 'kg', 38, 90, 20], ['Chicken Thighs', 'Chicken', 'kg', 40, 70, 20],
  ['Chicken Legs', 'Chicken', 'kg', 36, 85, 20], ['Chicken Breast', 'Chicken', 'kg', 55, 14, 25],
  ['Chicken Drumsticks', 'Chicken', 'kg', 38, 95, 20], ['Chicken Back', 'Chicken', 'kg', 20, 60, 15],
  ['Chicken Gizzard', 'Chicken', 'kg', 30, 9, 10], ['Chicken Intestines', 'Chicken', 'kg', 25, 30, 8],
  ['Chicken Breast (Carton)', 'Chicken', 'carton', 520, 12, 3], ['Chicken Wings (Carton)', 'Chicken', 'carton', 380, 15, 4],
  ['Whole Chicken (Carton)', 'Chicken', 'carton', 450, 10, 3],
  ['Beef', 'Beef', 'kg', 95, 80, 15], ['Cow Skin (Wele)', 'Beef', 'kg', 45, 35, 10], ['Cow Foot (Kotoje)', 'Beef', 'kg', 55, 0, 8], ['Towel (Tripe)', 'Beef', 'kg', 50, 25, 8],
  ['Goat Meat', 'Goat', 'kg', 110, 30, 8], ['Mutton', 'Goat', 'kg', 100, 22, 6],
  ['Panla', 'Fish', 'kg', 40, 70, 15], ['Tilapia', 'Fish', 'kg', 50, 55, 15], ['Mackerel', 'Fish', 'kg', 45, 65, 15],
  ['Red Fish', 'Fish', 'kg', 60, 7, 10], ['Salmon', 'Fish', 'kg', 65, 40, 10],
];

function seed(db, { demo = true, log = console.log } = {}) {
  const now = new Date().toISOString();
  const count = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (count > 0) return false;
  const addUser = db.prepare('INSERT INTO users (name, username, password_hash, role, created_at) VALUES (?,?,?,?,?)');
  tx(db, () => {
    addUser.run('Dominic Danso', 'admin', hashPassword(process.env.ADMIN_PASSWORD || 'admin123'), 'admin', now);
    if (!demo) return;
    addUser.run('Liberty Ifya', 'liberty', hashPassword('cashier123'), 'cashier', now);
    addUser.run('John Boateng', 'john', hashPassword('cashier123'), 'cashier', now);
    const addP = db.prepare(`INSERT INTO products (sku, product_name, category, unit, selling_price, quantity, minimum_stock, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    const addSt = db.prepare(`INSERT INTO stock_transactions (product_id, transaction_type, quantity, balance_after, reason, user_id, date)
      VALUES (?, 'initial', ?, ?, 'Opening stock', 1, ?)`);
    const addPh = db.prepare('INSERT INTO price_history (product_id, old_price, new_price, user_id, changed_at) VALUES (?, NULL, ?, 1, ?)');
    SAMPLE_PRODUCTS.forEach(([name, cat, unit, price, stock, min], i) => {
      const sku = cat.slice(0, 3).toUpperCase() + '-' + String(i + 1).padStart(3, '0');
      const { lastInsertRowid: id } = addP.run(sku, name, cat, unit, price * 100, stock * 1000, min * 1000, now, now);
      addSt.run(id, stock * 1000, stock * 1000, now);
      addPh.run(id, price * 100, now);
    });
  });
  log(`Seeded admin account "admin"${demo ? ', demo cashiers "liberty"/"john" and ' + SAMPLE_PRODUCTS.length + ' products' : ''}.`);
  return true;
}

module.exports = { open, tx, seed, getSettings, hashPassword, verifyPassword, DEFAULT_SETTINGS };
