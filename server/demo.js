// Generates about a week of plausible sales so dashboards and reports have something to show.
'use strict';
const { createSale } = require('./services');

function seedDemoSales(db, { days = 7 } = {}) {
  const products = db.prepare("SELECT product_id, unit, selling_price FROM products WHERE status='active'").all();
  const cashiers = db.prepare("SELECT user_id FROM users WHERE role='cashier'").all().map((u) => u.user_id);
  if (!products.length || !cashiers.length) return 0;
  // opening stock is dated before the first demo sale so stock-movement reports balance
  const start = new Date(Date.now() - (days + 1) * 86400000).toISOString();
  db.prepare("UPDATE stock_transactions SET date = ? WHERE transaction_type = 'initial'").run(start);
  db.prepare('UPDATE products SET created_at = ?, updated_at = ?').run(start, start);
  db.prepare('UPDATE price_history SET changed_at = ?').run(start);
  let rnd = 42; const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  let n = 0;
  const now = Date.now();
  for (let d = days - 1; d >= 0; d--) {
    const count = d === 0 ? 3 : 4 + Math.floor(rand() * 6);
    for (let i = 0; i < count; i++) {
      const at = new Date(now - d * 86400000);
      at.setUTCHours(8 + Math.floor(rand() * 10), Math.floor(rand() * 60), Math.floor(rand() * 60));
      if (at.getTime() > now) at.setTime(now - (count - i) * 600000);
      const lines = [];
      const k = 1 + Math.floor(rand() * 3);
      for (let j = 0; j < k; j++) {
        const p = pick(products);
        const q = p.unit === 'kg' ? [0.5, 1, 1.5, 2, 3][Math.floor(rand() * 5)] : 1 + Math.floor(rand() * 2);
        lines.push({ product_id: p.product_id, quantity: q });
      }
      const method = rand() < 0.6 ? 'cash' : rand() < 0.8 ? 'momo' : 'card';
      try {
        createSale(db, { cashierId: pick(cashiers), items: lines, paymentMethod: method, amountPaid: method === 'cash' ? cashTendered(lines, products) : undefined, at });
        n++;
      } catch { /* skip lines that would exceed stock */ }
    }
  }
  console.log(`Seeded ${n} demo sales.`);
  return n;
}
// customers usually hand over a round note amount
function cashTendered(lines, products) {
  const total = lines.reduce((a, l) => a + products.find((p) => p.product_id === l.product_id).selling_price * l.quantity, 0) / 100;
  return Math.ceil(total / 50) * 50;
}
module.exports = { seedDemoSales };
