import { buildApp } from './app.js';
import { config } from './config.js';
import { db, getMeta, setMeta } from './db/index.js';
import { insertUser } from './services/accounts.js';
import { validateUsername, validatePassword, userCount } from './services/auth.js';
import { enabledTypes, notify, vapidKeys } from './services/notify.js';
import { groupBalances } from './services/groups.js';
import { purgeAudit } from './services/audit.js';
import { purgeClientOps } from './services/sync.js';

const app = await buildApp();
const fm = (c, cur) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: cur }).format(c / 100);

// Resumen y recordatorios semanales (solo si el administrador habilita esos avisos).
async function weeklyJobs() {
  const now = new Date(); const key = now.toISOString().slice(0, 10);
  if (now.getUTCDay() !== 1 || now.getUTCHours() < 8 || getMeta('weekly_done') === key) return;
  setMeta('weekly_done', key);
  const en = enabledTypes(); if (!en.weekly_summary && !en.debt_reminder) return;
  for (const u of db.prepare('SELECT id FROM users WHERE disabled=0').all()) {
    const lines = []; const debts = [];
    for (const g of db.prepare('SELECT g.* FROM groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=? AND g.archived=0').all(u.id)) {
      const me = groupBalances(g.id).members.find((m) => m.user_id === u.id); if (!me) continue;
      lines.push(`${g.name}: ${me.net >= 0 ? 'te deben' : 'debes'} ${fm(Math.abs(me.net), g.currency)}`); if (me.net < 0) debts.push(`${g.name}: ${fm(-me.net, g.currency)}`);
    }
    if (lines.length) await notify([u.id], 'weekly_summary', 'Resumen semanal', lines.join(' · '), '/');
    if (debts.length) await notify([u.id], 'debt_reminder', 'Tienes pagos pendientes', debts.join(' · '), '/');
  }
}
setInterval(() => weeklyJobs().catch((e) => app.log.error(e)), 30 * 60e3).unref();
setInterval(() => { const t = Date.now(); db.prepare('DELETE FROM sessions WHERE expires_at<?').run(t); db.prepare('DELETE FROM challenges WHERE expires_at<?').run(t); purgeAudit(); purgeClientOps(); }, 3600e3).unref();

if (config.adminUser && config.adminPassword && userCount() === 0) {
  validateUsername(config.adminUser); validatePassword(config.adminPassword, config.adminUser);
  await insertUser({ username: config.adminUser, password: config.adminPassword, display_name: config.adminUser });
  app.log.info('Administrador inicial creado');
}
vapidKeys();
const stop = async () => { await app.close(); db.close(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
await app.listen({ port: config.port, host: '0.0.0.0' });
