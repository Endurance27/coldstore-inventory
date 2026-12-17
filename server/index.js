// Entry point: node server/index.js   (env: PORT, DB_FILE, SEED_DEMO=0, ADMIN_PASSWORD, SECURE_COOKIES=1)
'use strict';
process.removeAllListeners('warning'); // silence node:sqlite "experimental" notice
const path = require('path');
const { open, seed } = require('./db');
const { createApp } = require('./app');
const { seedDemoSales } = require('./demo');

const file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'cisms.db');
const db = open(file);
const demo = process.env.SEED_DEMO !== '0';
if (seed(db, { demo }) && demo) seedDemoSales(db);

const app = createApp(db, { secureCookies: process.env.SECURE_COOKIES === '1', sessionSecret: process.env.SESSION_SECRET || null });
app.set('trust proxy', process.env.TRUST_PROXY === '1');
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`CISMS running at http://localhost:${port}  (database: ${file})`));
