import { runScheduled } from './services/plans.js';
import { buildApp } from './app.js';
import { config } from './config.js';
import { db, getMeta, setMeta } from './db/index.js';
import { insertUser } from './services/accounts.js';
import { validateUsername, validatePassword, userCount } from './services/auth.js';
import { enabledTypes, notify, vapidKeys } from './services/notify.js';
import { groupBalances } from './services/groups.js';
import { purgeAudit } from './services/audit.js';
import { purgeClientOps } from './services/sync.js';
import { purgeReceipts } from './services/receipts.js';

const app = await buildApp();
const fm = (c, cur, loc = 'en') => new Intl.NumberFormat(loc, { style: 'currency', currency: cur }).format(c / 100);

function processSchedules() {
  try { runScheduled(); } catch (error) { app.log.error(error); }
}
processSchedules();
setInterval(processSchedules, 60000).unref();

// Weekly summary and reminders (only if the administrator enables those notifications).
async function weeklyJobs() {
  const now = new Date(); const key = now.toISOString().slice(0, 10);
  if (now.getUTCDay() !== 1 || now.getUTCHours() < 8 || getMeta('weekly_done') === key) return;
  setMeta('weekly_done', key);
  const en = enabledTypes(); if (!en.weekly_summary && !en.debt_reminder && !en.collection_reminder) return;
  for (const u of db.prepare('SELECT id FROM users WHERE disabled=0').all()) {
    const lines = []; const debts = [], credits = [];
    for (const g of db.prepare('SELECT g.* FROM groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=? AND g.archived=0').all(u.id)) {
      const me = groupBalances(g.id).members.find((m) => m.user_id === u.id); if (!me) continue;
      lines.push((tr) => (me.net >= 0 ? tr.t('{group}: you are owed {amount}', { group: g.name, amount: fm(me.net, g.currency, tr.locale) }) : tr.t('{group}: you owe {amount}', { group: g.name, amount: fm(-me.net, g.currency, tr.locale) })));
      if (me.net > 0) credits.push({ id: g.id, line: lines.at(-1) });
      if (me.net < 0) debts.push((tr) => `${g.name}: ${fm(-me.net, g.currency, tr.locale)}`);
    }
    if (lines.length) await notify([u.id], 'weekly_summary', (tr) => ({ title: tr.t('Weekly summary'), body: lines.map((l) => l(tr)).join(' · ') }));
    if (credits.length) await notify([u.id], 'collection_reminder', tr => ({
      title: tr.t('Weekly reminder of money owed to you'), body: credits.map(c => c.line(tr)).join(' · '),
      url: credits.length === 1 ? '/#/g/' + credits[0].id + '?start=payment' : '/',
    }));
    if (debts.length) await notify([u.id], 'debt_reminder', (tr) => ({ title: tr.t('You have pending payments'), body: debts.map((d) => d(tr)).join(' · ') }));
  }
}
setInterval(() => weeklyJobs().catch((e) => app.log.error(e)), 30 * 60e3).unref();
setInterval(() => { const t = Date.now(); db.prepare('DELETE FROM sessions WHERE expires_at<?').run(t); db.prepare('DELETE FROM challenges WHERE expires_at<?').run(t); purgeAudit(); purgeClientOps(); purgeReceipts(); }, 3600e3).unref();

if (config.adminUser && config.adminPassword && userCount() === 0) {
  validateUsername(config.adminUser); validatePassword(config.adminPassword, config.adminUser);
  await insertUser({ username: config.adminUser, password: config.adminPassword, display_name: config.adminUser });
  app.log.info('Initial administrator created');
}
vapidKeys();
const stop = async () => { await app.close(); db.close(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
await app.listen({ port: config.port, host: '0.0.0.0' });
