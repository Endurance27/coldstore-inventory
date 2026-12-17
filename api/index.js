// Vercel entry point: runs the Express app as a serverless function.
// Vercel's file system is temporary, so the SQLite database lives in /tmp and is
// re-created with demo data whenever a new instance starts (demo use only).
'use strict';
process.removeAllListeners('warning');
const { open, seed } = require('../server/db');
const { createApp } = require('../server/app');
const { seedDemoSales } = require('../server/demo');

const db = open(process.env.DB_FILE || '/tmp/cisms.db');
const demo = process.env.SEED_DEMO !== '0';
if (seed(db, { demo, log: () => {} }) && demo) seedDemoSales(db);

const app = createApp(db, { secureCookies: true, sessionSecret: process.env.SESSION_SECRET || null });
app.set('trust proxy', true);
module.exports = app;
