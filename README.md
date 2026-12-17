# CISMS — Cold Store Inventory & Sales Management System

A web-based inventory and point-of-sale system for a startup cold store, built from the
*CISMS Software Requirements Specification v1.0*. It works on desktop, tablet and phone.

## Quick start

Requires **Node.js 22.5 or newer**. No database server needed: data is stored in a single SQLite file.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000.

On first start the system creates demo data: 24 products, a week of sample sales and these accounts:

| Role | Username | Password |
|---|---|---|
| Administrator | `admin` | `admin123` |
| Cashier | `liberty` (Liberty Ifya) | `cashier123` |
| Cashier | `john` | `cashier123` |

**Before going live**, start with an empty database and your own admin password:

```bash
rm -rf data && SEED_DEMO=0 ADMIN_PASSWORD='choose-a-strong-one' npm start
```

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_FILE` | `data/cisms.db` | SQLite database file (back this file up) |
| `SEED_DEMO` | `1` | `0` = create only the admin account on first start |
| `ADMIN_PASSWORD` | `admin123` | Password for the first admin account |
| `SECURE_COOKIES` | `0` | Set `1` when served over HTTPS |
| `TRUST_PROXY` | `0` | Set `1` behind a reverse proxy (for correct client IPs) |

Business name, receipt details, payment methods and the auto-logout period are set in **Settings**.

### Deploying on Vercel: set SESSION_SECRET

Vercel runs the app on several servers at once, and each one has its own temporary copy of the database. Set a `SESSION_SECRET` environment variable (any long random string, for example from `openssl rand -hex 32`) in the Vercel project settings. Sign-ins then work on every server instead of signing people out at random. Data such as sales still differs between servers until the app uses a shared database.

### Tests

```bash
npm test
```

22 API tests cover the SRS acceptance criteria and business rules.

## Project layout

```
server/
  index.js      entry point
  app.js        HTTP API, sessions, role checks
  services.js   sale, void and stock-adjustment rules
  db.js         schema, password hashing, seeding
  demo.js       demo sales generator
public/
  index.html, css/app.css
  js/app.js     shell, routing, auto-logout
  js/core.js    API client, safe HTML templating, formatting, dialogs
  js/views/     pos, dashboard, products, inventory, sales, reports, staff, settings, receipt
  img/          login/dashboard illustration, category art (cat/) and product art (p/)
test/api.test.js
```

## Product pictures

Every product shows a picture on the POS, in the cart, and in the product, inventory and report tables.

- **Built-in artwork:** products without a photo get an illustration matched on their name (wings, mince, prawns, salmon and so on). If no name matches, they get their category's picture.
- **Your own photos:** administrators can upload a photo in **Products → Edit → Upload photo**.
  - Accepted formats are PNG, JPEG and WebP.
  - The browser shrinks the photo to 640 px before uploading, and the server rejects anything over 600 KB.
  - Photos are stored in the database. Staff see them only when signed in.
- **On Vercel:** uploaded photos are lost whenever the demo database resets.

## Transparency between administrator and cashier

- **Cashiers can view Products and Inventory, but not change them.** They see the same prices, stock levels and stock movements as the administrator. Add, edit, receive and adjust are admin-only, and the server enforces this.
- **Admin changes** (cashier menu) / **Change log** (admin menu) lists every product added, edit (old → new values), photo change, stock adjustment (with reason and before → after) and voided sale, with who made it and when. New entries are marked NEW, and the cashier gets a notice when the administrator changes something. Each product's **History** button shows the same for one product.
- **Stock alerts for everyone.** The bell (sidebar or top bar) shows how many products are out of stock or running low. A notice pops up at sign-in and whenever a product drops to its minimum level or runs out, for example straight after a sale. The app checks again every 45 seconds.
- **My report** (cashier): sales for today, this week, this month, this year or any dates from the calendar. Totals are grouped by day, week, month or year, with payment methods, products sold and every receipt. **Export CSV** and **Print report** are on the page, and any receipt can be opened and reprinted for a customer.

## How the SRS is covered

| SRS section | Where |
|---|---|
| §5 User roles: admin & cashier permissions | Enforced on the server for every endpoint; the UI shows each role only its own pages |
| §7–8 Products & units (kg, g, piece, pack, carton, box) | Products page. Only kg can be sold in fractions; other units are whole numbers |
| §9 Stock: add, view, update with a required reason | Inventory → Receive stock / Adjust stock (received, damaged, spoiled, count correction); every change is logged |
| §10 Low stock | Minimum level per product; low and out-of-stock items show on the dashboard, in Inventory and as a badge on the nav |
| §11 Prices | Admin only. Changes apply to new sales; past receipts keep their price; full price history |
| §12–18 POS, subtotal, multiple products, payment, validation, auto-deduction | Sell screen. Stock and payment are checked in the browser *and* again on the server inside one database transaction |
| §19 Receipt | Shown after every sale, printable, and can be reopened from sales history |
| §20, §27 Sales history & transaction records | Sales page (cashiers see only their own). Sales are never deleted: an admin can **void** one with a reason, which keeps the record and returns the goods to stock |
| §21 Payment methods | Cash (with change), Mobile Money, Card, Bank Transfer; each can be enabled or disabled in Settings |
| §22 Dashboards | Admin Overview; the cashier's "My sales" page shows today's totals |
| §23 Search | By name or product code. Pressing Enter on an exact code adds it to the cart, so a USB barcode scanner works as a keyboard |
| §24–26 Users, authentication, security | Staff page; scrypt-hashed passwords; HttpOnly session cookies; lockout after 5 failed logins; forced password change for new and reset accounts; auto-logout after inactivity; deactivated users are signed out immediately; audit log |
| §28 Reports | Daily/weekly/monthly sales, by cashier, by product, current inventory, stock movement (opening → closing), product list. All export to CSV |

### Kept out of v1 on purpose

The mock-ups show a few things the SRS doesn't ask for: customer accounts and loyalty points,
Retail/Wholesale/Bulk/VIP price tiers, profit/margin (needs cost prices) and expiry-date tracking.
They are left out, in line with SRS §3 and §35. The schema leaves room to add them later.
