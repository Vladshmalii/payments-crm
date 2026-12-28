const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-'));
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { cwd: __dirname, env: { ...process.env, PORT: '0', DB_PATH: path.join(dir, 't.db') } });
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function call(sid, method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(sid && { Cookie: 'sid=' + sid }) }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie');
  return { s: r.status, j: await r.json().catch(() => null), sid: sc && /sid=([0-9a-f]+)/.exec(sc)?.[1], sc };
}
const login = async (l, p) => { const r = await call(null, 'POST', '/api/login', { login: l, password: p }); assert.equal(r.s, 200, l); return r; };

let base;
async function main() {
  base = await new Promise((ok, no) => {
    srv.stdout.on('data', d => { const m = /listening (\d+)/.exec(d); if (m) ok('http://127.0.0.1:' + m[1]); });
    srv.on('exit', c => no(new Error('server exited ' + c)));
    setTimeout(() => no(new Error('server start timeout')), 10000);
  });

  // 401 без сесії, логін
  assert.equal((await call(null, 'GET', '/api/me')).s, 401);
  assert.equal((await call(null, 'GET', '/api/clients')).s, 401);
  assert.equal((await call(null, 'POST', '/api/login', { login: 'anna', password: 'bad' })).s, 401);
  assert.equal((await call(null, 'POST', '/api/login', { login: 1 })).s, 400);
  const o = await login('owner', 'owner123'), a = await login('anna', 'anna123'), p = await login('petro', 'petro123');
  assert.deepEqual(o.j.user, { id: 1, name: 'Олексій', role: 'owner' });
  assert.equal(a.j.user.role, 'manager');
  assert.match(a.sc, /HttpOnly/); assert.match(a.sc, /SameSite=Lax/);
  assert.equal((await call(a.sid, 'GET', '/api/me')).j.user.id, a.j.user.id);

  // ізоляція менеджерів
  const aClients = (await call(a.sid, 'GET', '/api/clients')).j;
  const pClients = (await call(p.sid, 'GET', '/api/clients')).j;
  assert.ok(aClients.length >= 4 && pClients.length >= 4);
  assert.ok(aClients.every(c => c.manager_id === a.j.user.id));
  assert.equal((await call(o.sid, 'GET', '/api/clients')).j.length, aClients.length + pClients.length);
  assert.deepEqual((await call(a.sid, 'GET', '/api/managers')).j, [{ id: a.j.user.id, name: 'Анна' }]);
  assert.equal((await call(o.sid, 'GET', '/api/managers')).j.length, 2);
  const pc = pClients[0];
  assert.equal((await call(a.sid, 'GET', '/api/clients/' + pc.id)).s, 404);
  assert.equal((await call(a.sid, 'PATCH', '/api/clients/' + pc.id, { name: 'x' })).s, 404);
  const pInv = (await call(p.sid, 'GET', '/api/clients/' + pc.id)).j.invoices;
  assert.ok(pInv.length >= 1);
  const foreign = pInv[0].id;
  assert.equal((await call(a.sid, 'GET', '/api/invoices/' + foreign)).s, 404);
  assert.equal((await call(a.sid, 'PATCH', '/api/invoices/' + foreign, { status: 'waiting' })).s, 404);
  assert.equal((await call(a.sid, 'POST', `/api/invoices/${foreign}/payments`, { amount: 1 })).s, 404);
  assert.equal((await call(a.sid, 'POST', '/api/invoices', { client_id: pc.id, amount: 100, due_date: day(1) })).s, 404);
  assert.equal((await call(a.sid, 'GET', '/api/invoices/abc')).s, 404);

  // створення клієнта / рахунку
  let r = await call(a.sid, 'POST', '/api/clients', { name: 'Тест', phone: '1', manager_id: p.j.user.id });
  assert.equal(r.s, 201); assert.equal(r.j.manager_id, a.j.user.id); // менеджер: manager_id ігнорується
  assert.equal((await call(o.sid, 'POST', '/api/clients', { name: 'Без менеджера' })).s, 400);
  assert.equal((await call(o.sid, 'POST', '/api/clients', { name: 'Тест', manager_id: 1 })).s, 400); // власник не менеджер
  assert.equal((await call(a.sid, 'PATCH', '/api/clients/' + r.j.id, { manager_id: p.j.user.id })).s, 403);
  assert.equal((await call(o.sid, 'PATCH', '/api/clients/' + r.j.id, { manager_id: p.j.user.id })).j.manager_id, p.j.user.id);
  assert.equal((await call(a.sid, 'GET', '/api/clients/' + r.j.id)).s, 404); // тепер чужий
  const cid = aClients[0].id;
  assert.equal((await call(a.sid, 'POST', '/api/invoices', { client_id: cid, amount: 0, due_date: day(1) })).s, 400);
  assert.equal((await call(a.sid, 'POST', '/api/invoices', { client_id: cid, amount: 1.5, due_date: day(1) })).s, 400);
  assert.equal((await call(a.sid, 'POST', '/api/invoices', { client_id: cid, amount: 100, due_date: '2026-13-40' })).s, 400);
  assert.equal((await call(a.sid, 'POST', '/api/invoices', { client_id: cid, amount: 100, due_date: day(1), status: 'paid' })).s, 400);
  r = await call(a.sid, 'POST', '/api/invoices', { client_id: cid, amount: 100000, due_date: day(-5) });
  assert.equal(r.s, 201); assert.equal(r.j.status, 'issued'); assert.equal(r.j.remaining, 100000);
  const inv = r.j.id;

  // повернення: менеджер 403, власник ок
  assert.equal((await call(a.sid, 'PATCH', '/api/invoices/' + inv, { status: 'refund' })).s, 403);
  assert.equal((await call(a.sid, 'PATCH', '/api/invoices/' + inv, { status: 'paid' })).s, 400);
  assert.equal((await call(a.sid, 'PATCH', '/api/invoices/' + inv, { status: 'waiting' })).j.status, 'waiting');

  // частковi оплати
  r = await call(a.sid, 'POST', `/api/invoices/${inv}/payments`, { amount: 30000 });
  assert.equal(r.s, 201); assert.equal(r.j.status, 'partial'); assert.equal(r.j.paid, 30000); assert.equal(r.j.remaining, 70000);
  r = await call(a.sid, 'POST', `/api/invoices/${inv}/payments`, { amount: 20000, paid_at: day(-1) });
  assert.equal(r.j.status, 'partial'); assert.equal(r.j.remaining, 50000); assert.equal(r.j.payments.length, 2);
  assert.equal((await call(a.sid, 'PATCH', '/api/invoices/' + inv, { status: 'issued' })).s, 400); // оплати вже є
  // у боржниках із правильними днями
  let d = (await call(a.sid, 'GET', '/api/debtors')).j.find(x => x.invoice_id === inv);
  assert.ok(d); assert.equal(d.days_overdue, 5); assert.equal(d.remaining, 50000); assert.equal(d.paid, 50000);
  // переплата та некоректні суми
  for (const amount of [50001, 0, -5, 1.5, '10', null]) assert.equal((await call(a.sid, 'POST', `/api/invoices/${inv}/payments`, { amount })).s, 400, String(amount));
  assert.match((await call(a.sid, 'POST', `/api/invoices/${inv}/payments`, { amount: 50001 })).j.error, /залишок/);
  r = await call(a.sid, 'POST', `/api/invoices/${inv}/payments`, { amount: 50000 });
  assert.equal(r.j.status, 'paid'); assert.equal(r.j.remaining, 0);
  assert.equal((await call(a.sid, 'POST', `/api/invoices/${inv}/payments`, { amount: 1 })).s, 400);
  assert.ok(!(await call(a.sid, 'GET', '/api/debtors')).j.some(x => x.invoice_id === inv)); // оплачений — не боржник

  // refund: власник; оплата на refund -> 400; менеджер не знімає refund
  r = await call(a.sid, 'POST', '/api/invoices', { client_id: cid, amount: 5000, due_date: day(-3) });
  assert.equal((await call(o.sid, 'PATCH', '/api/invoices/' + r.j.id, { status: 'refund' })).j.status, 'refund');
  assert.equal((await call(a.sid, 'POST', `/api/invoices/${r.j.id}/payments`, { amount: 100 })).s, 400);
  assert.equal((await call(o.sid, 'POST', `/api/invoices/${r.j.id}/payments`, { amount: 100 })).s, 400);
  assert.equal((await call(a.sid, 'PATCH', '/api/invoices/' + r.j.id, { status: 'issued' })).s, 403);
  assert.equal((await call(o.sid, 'GET', '/api/invoices/' + r.j.id)).j.remaining, 5000); // залишок рахується
  const refundId = r.j.id;

  // боржники: лише прострочені неоплачені
  const all = (await call(o.sid, 'GET', '/api/debtors')).j;
  assert.ok(all.length >= 4);
  for (const x of all) {
    const i = (await call(o.sid, 'GET', '/api/invoices/' + x.invoice_id)).j;
    assert.ok(!['paid', 'refund'].includes(i.status) && i.remaining > 0 && i.due_date < day(0), 'debtor ' + x.invoice_id);
    assert.equal(x.days_overdue, Math.round((Date.parse(day(0)) - Date.parse(i.due_date)) / 864e5));
    assert.equal(x.remaining, i.remaining);
  }
  assert.ok(all.every((x, k) => k === 0 || all[k - 1].days_overdue >= x.days_overdue)); // сортування
  assert.ok(!all.some(x => x.invoice_id === refundId));
  // у сіді: один рахунок із терміном «сьогодні» (не прострочений) і прострочені paid/refund не потрапляють
  assert.ok(!all.some(x => x.due_date >= day(0)));
  const aD = (await call(a.sid, 'GET', '/api/debtors')).j;
  assert.ok(aD.length && aD.every(x => x.manager_id === a.j.user.id));
  const aDforced = (await call(a.sid, 'GET', '/api/debtors?manager_id=' + p.j.user.id)).j; // менеджер: параметр ігнорується
  assert.deepEqual(aDforced, aD);
  const pD = (await call(o.sid, 'GET', '/api/debtors?manager_id=' + p.j.user.id)).j;
  assert.ok(pD.length && pD.every(x => x.manager_id === p.j.user.id));
  assert.equal(pD.length + (await call(o.sid, 'GET', '/api/debtors?manager_id=' + a.j.user.id)).j.length, all.length);
  assert.equal((await call(o.sid, 'GET', '/api/debtors?manager_id=x')).s, 400);

  // список рахунків
  const oI = (await call(o.sid, 'GET', '/api/invoices')).j, aI = (await call(a.sid, 'GET', '/api/invoices')).j;
  assert.ok(aI.length && aI.length < oI.length && aI.every(x => x.manager_id === a.j.user.id));
  assert.ok(oI.some(x => x.manager_id === p.j.user.id) && oI.some(x => x.manager_id === a.j.user.id));
  assert.ok(oI.every((x, k) => k === 0 || oI[k - 1].created_at > x.created_at || (oI[k - 1].created_at === x.created_at && oI[k - 1].id > x.id)));
  assert.ok('client_name' in oI[0] && 'remaining' in oI[0] && 'manager_name' in oI[0]);
  const oPaid = (await call(o.sid, 'GET', '/api/invoices?status=paid')).j;
  assert.ok(oPaid.length && oPaid.every(x => x.status === 'paid') && oPaid.length < oI.length);
  const oP = (await call(o.sid, 'GET', '/api/invoices?manager_id=' + p.j.user.id)).j;
  assert.ok(oP.length && oP.every(x => x.manager_id === p.j.user.id));
  assert.equal(oP.length + (await call(o.sid, 'GET', '/api/invoices?manager_id=' + a.j.user.id)).j.length, oI.length);
  assert.deepEqual((await call(a.sid, 'GET', '/api/invoices?manager_id=' + p.j.user.id)).j, aI); // менеджер: ігнорується
  const foreignCl = oI.find(x => x.manager_id === p.j.user.id).client_id;
  assert.deepEqual((await call(a.sid, 'GET', '/api/invoices?client_id=' + foreignCl)).j, []);
  assert.ok((await call(o.sid, 'GET', '/api/invoices?client_id=' + foreignCl)).j.every(x => x.client_id === foreignCl));
  assert.equal((await call(null, 'GET', '/api/invoices')).s, 401);
  assert.equal((await call(o.sid, 'GET', '/api/invoices?status=bad')).s, 400);
  assert.equal((await call(o.sid, 'GET', '/api/invoices?client_id=x')).s, 400);
  assert.equal((await call(o.sid, 'GET', '/api/invoices?manager_id=x')).s, 400);

  // сума клієнта виключає refund; тіло >100 КБ; статика
  assert.equal((await call(a.sid, 'POST', '/api/clients', { name: 'x'.repeat(120000) })).s, 413);
  r = await fetch(base + '/');
  assert.ok([200, 404].includes(r.status));
  if (r.status === 200) assert.match(r.headers.get('content-type'), /text\/html/);
  assert.notEqual((await fetch(base + '/..%2f..%2fserver.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.notEqual((await fetch(base + '/%2e%2e/server.js')).status, 500);
  assert.equal((await fetch(base + '/api/nope')).status, 401);
  assert.equal((await call(o.sid, 'GET', '/api/nope')).s, 404);

  // вихід
  assert.equal((await call(a.sid, 'POST', '/api/logout')).j.ok, true);
  assert.equal((await call(a.sid, 'GET', '/api/me')).s, 401);
  console.log('OK: all checks passed');
}

main().then(() => 0, e => { console.error(e); return 1; }).then(code => { srv.once("exit", () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(code); }); srv.kill(); });
