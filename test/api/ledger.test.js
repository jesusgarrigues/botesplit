import { start, agent, PW, op, expense } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const app = await start(); test.after(() => app.close());
const admin = agent(app), beto = agent(app), eva = agent(app);
let g, m;   // grupo y miembros (beto es propietario; ana=admin se une; carlos sin cuenta)
const sync = async (who, ...ops) => (await who.post('/api/sync', { ops })).body.results;

test.before(async () => {
  await admin.post('/api/register', { username: 'adminx', password: PW, display_name: 'Admin' });
  await beto.post('/api/register', { username: 'beto', password: PW, display_name: 'Beto' });
  await eva.post('/api/register', { username: 'eva', password: PW, display_name: 'Eva' });
  g = (await beto.post('/api/groups', { name: 'Viaje' })).body.id;
  const d = (await beto.get(`/api/groups/${g}/data`)).body;
  const carlos = (await beto.post(`/api/groups/${g}/members`, { name: 'Carlos' })).body.id;
  m = { beto: d.me, carlos }; m.admin = null;
  await admin.post(`/api/join/${d.group.invite_code}`, {});
  m.admin = (await admin.get(`/api/groups/${g}/data`)).body.me;
});
const parts = () => [m.beto, m.admin, m.carlos].map((member_id) => ({ member_id, value: 1 }));

test('aislamiento: quien no es miembro no ve ni escribe (404, no 403: no se revela la existencia)', async () => {
  assert.equal((await eva.get(`/api/groups/${g}/data`)).status, 404);
  const r = await sync(eva, op('expense.create', { group_id: g, payload: expense({ paid_by: m.beto, parts: parts() }) }));
  assert.equal(r[0].status, 'error'); assert.equal(r[0].http, 404);
  assert.deepEqual((await eva.get('/api/groups')).body, []);
});
test('crear gasto vía /api/sync y comprobar saldos', async () => {
  const r = await sync(beto, op('expense.create', { group_id: g, payload: expense({ amount: 9000, paid_by: m.beto, parts: parts() }) }));
  assert.equal(r[0].status, 'ok'); assert.equal(r[0].version, 1);
  const d = (await beto.get(`/api/groups/${g}/data`)).body; assert.equal(d.expenses.length, 1); assert.equal(d.expenses[0].shares.reduce((a, s) => a + s.share, 0), 9000);
});
test('idempotencia: reenviar la misma operación no duplica (reintento tras corte de red)', async () => {
  const o = op('expense.create', { group_id: g, payload: expense({ description: 'Única', paid_by: m.beto, parts: parts() }) });
  const a = await sync(beto, o); const b = await sync(beto, o);
  assert.equal(a[0].id, b[0].id); const d = (await beto.get(`/api/groups/${g}/data`)).body; assert.equal(d.expenses.filter((e) => e.description === 'Única').length, 1);
});
test('validación estricta: importes, miembros ajenos, reparto inconsistente, campos desconocidos', async () => {
  const bad = async (p) => (await sync(beto, op('expense.create', { group_id: g, payload: expense({ paid_by: m.beto, parts: parts(), ...p }) })))[0];
  for (const p of [{ amount: 0 }, { amount: -5 }, { amount: 1.5 }, { amount: 1e15 }, { date: '2026-13-45' }, { date: 'ayer' }, { description: '' }, { category: 'inventada' },
    { paid_by: 999999 }, { parts: [{ member_id: 999999, value: 1 }] }, { split_type: 'exact', parts: [{ member_id: m.beto, value: 1 }] }, { split_type: 'percent', parts: [{ member_id: m.beto, value: 10 }] }]) {
    const r = await bad(p); assert.equal(r.status, 'error', JSON.stringify(p));
  }
  assert.equal((await bad({ from_pool: true, paid_by: null })).status, 'ok'); // fondo sí
});
test('cantidad enorme de operaciones o formato roto se rechaza sin romper el servidor', async () => {
  assert.equal((await beto.post('/api/sync', { ops: [] })).status, 400);
  assert.equal((await beto.post('/api/sync', { ops: Array(101).fill({}) })).status, 400);
  const r = await sync(beto, { client_id: 'no-uuid', type: 'expense.create' }); assert.equal(r[0].status, 'error');
  const r2 = await sync(beto, op('borrar.todo', {})); assert.equal(r2[0].status, 'error');
});
test('versionado: editar con versión correcta OK; con versión vieja → conflicto con el estado actual', async () => {
  const c = (await sync(beto, op('expense.create', { group_id: g, payload: expense({ description: 'Editable', paid_by: m.beto, parts: parts() }) })))[0];
  const e1 = (await sync(beto, op('expense.update', { target_id: c.id, base_version: 1, payload: expense({ description: 'Editado', paid_by: m.beto, parts: parts() }) })))[0];
  assert.equal(e1.status, 'ok'); assert.equal(e1.version, 2);
  const e2 = (await sync(beto, op('expense.update', { target_id: c.id, base_version: 1, payload: expense({ description: 'Pisado', paid_by: m.beto, parts: parts() }) })))[0];
  assert.equal(e2.status, 'conflict'); assert.equal(e2.reason, 'modified'); assert.equal(e2.current.description, 'Editado'); assert.equal(e2.current.version, 2);
  const e3 = (await sync(beto, op('expense.update', { target_id: c.id, base_version: 2, payload: expense({ description: 'Resuelto', paid_by: m.beto, parts: parts() }) })))[0]; assert.equal(e3.status, 'ok');
});
test('borrar: versión vieja → conflicto; ya borrado → éxito idempotente; editar uno borrado → conflicto «deleted»', async () => {
  const c = (await sync(beto, op('expense.create', { group_id: g, payload: expense({ description: 'Borrable', paid_by: m.beto, parts: parts() }) })))[0];
  await sync(beto, op('expense.update', { target_id: c.id, base_version: 1, payload: expense({ description: 'Borrable2', paid_by: m.beto, parts: parts() }) }));
  assert.equal((await sync(beto, op('expense.delete', { target_id: c.id, base_version: 1 })))[0].status, 'conflict');
  assert.equal((await sync(beto, op('expense.delete', { target_id: c.id, base_version: 2 })))[0].status, 'ok');
  assert.equal((await sync(beto, op('expense.delete', { target_id: c.id, base_version: 2 })))[0].status, 'ok');
  const u = (await sync(beto, op('expense.update', { target_id: c.id, base_version: 2, payload: expense({ paid_by: m.beto, parts: parts() }) })))[0]; assert.equal(u.status, 'conflict'); assert.equal(u.reason, 'deleted');
});
test('permisos de edición: un miembro normal no edita ni borra gastos ajenos; el admin del grupo sí', async () => {
  const c = (await sync(admin, op('expense.create', { group_id: g, payload: expense({ description: 'DeAdmin', paid_by: m.admin, parts: parts() }) })))[0]; assert.equal(c.status, 'ok');
  // beto es propietario del grupo (admin de grupo) → puede; creamos un tercer miembro normal para la prueba negativa
  const d = (await beto.get(`/api/groups/${g}/data`)).body; const tom = agent(app); await tom.post('/api/register', { username: 'tom', password: PW }); await tom.post(`/api/join/${d.group.invite_code}`, {});
  const r = await sync(tom, op('expense.delete', { target_id: c.id, base_version: 1 })); assert.equal(r[0].status, 'error'); assert.equal(r[0].http, 403);
  assert.equal((await sync(beto, op('expense.delete', { target_id: c.id, base_version: 1 })))[0].status, 'ok');
});
test('un cliente no puede reutilizar el client_id de otro usuario para leer su resultado', async () => {
  const o = op('pool.create', { group_id: g, payload: { member_id: m.beto, kind: 'deposit', amount: 1000, date: '2026-12-01' } });
  const a = await sync(beto, o); assert.equal(a[0].status, 'ok');
  const b = await sync(eva, o); assert.equal(b[0].status, 'error'); // eva no es miembro; el resultado de beto no se filtra
});
test('fondo: aportación + gasto desde el fondo; saldo del fondo coherente', async () => {
  const d0 = (await beto.get(`/api/groups/${g}/data`)).body;
  const total = d0.pool_moves.reduce((a, p) => a + (p.kind === 'deposit' ? p.amount : -p.amount), 0) - d0.expenses.filter((e) => e.from_pool).reduce((a, e) => a + e.amount, 0);
  const { computeBalances } = await import('../../shared/finance.js'); assert.equal(computeBalances(d0).pool.balance, total);
  assert.equal((await sync(beto, op('pool.create', { group_id: g, payload: { member_id: m.beto, kind: 'withdraw', amount: 100, date: '2026-12-02' } })))[0].status, 'ok');
});
test('pagos entre miembros: no a uno mismo', async () => {
  assert.equal((await sync(beto, op('settlement.create', { group_id: g, payload: { from_member: m.beto, to_member: m.beto, amount: 100, date: '2026-12-02' } })))[0].status, 'error');
  assert.equal((await sync(beto, op('settlement.create', { group_id: g, payload: { from_member: m.carlos, to_member: m.beto, amount: 100, date: '2026-12-02' } })))[0].status, 'ok');
});
test('grupo archivado: solo lectura', async () => {
  const g2 = (await beto.post('/api/groups', { name: 'Viejo' })).body.id; const d = (await beto.get(`/api/groups/${g2}/data`)).body;
  await beto.patch(`/api/groups/${g2}`, { archived: true });
  const r = await sync(beto, op('expense.create', { group_id: g2, payload: expense({ paid_by: d.me, parts: [{ member_id: d.me, value: 1 }] }) })); assert.equal(r[0].status, 'error');
});
test('invitaciones: se pueden reclamar participantes sin cuenta y rotar el código invalida el anterior', async () => {
  const d = (await beto.get(`/api/groups/${g}/data`)).body; const old = d.group.invite_code; const luz = agent(app); await luz.post('/api/register', { username: 'luz', password: PW });
  const pre = await luz.get(`/api/join/${old}`); assert.ok(pre.body.ghosts.find((x) => x.id === m.carlos));
  await luz.post(`/api/join/${old}`, { claim_member_id: m.carlos }); assert.equal((await luz.get(`/api/groups/${g}/data`)).body.me, m.carlos);
  await beto.post(`/api/groups/${g}/rotate-invite`); assert.equal((await agent(app).get(`/api/join/${old}`)).status, 401); // sin sesión
  const x = agent(app); await x.post('/api/register', { username: 'xavi', password: PW }); assert.equal((await x.get(`/api/join/${old}`)).status, 404);
});
