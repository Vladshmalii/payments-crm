const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT ?? 3000;
const DIST = path.join(__dirname, 'web', 'dist');
const PUB = path.resolve(process.env.STATIC_DIR || (fs.existsSync(DIST) ? DIST : path.join(__dirname, 'public')));
const db = new DatabaseSync(process.env.DB_PATH || './data.db');
db.exec(`
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('owner','manager')), pass_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clients(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', manager_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS invoices(id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), amount INTEGER NOT NULL CHECK(amount>0), due_date TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), amount INTEGER NOT NULL CHECK(amount>0), paid_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
`);

// ---------- helpers ----------
const today = () => new Date().toISOString().slice(0, 10);
const addDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const isMoney = n => Number.isInteger(n) && n > 0 && n <= 1e12;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const hashPass = p => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + crypto.scryptSync(p, s, 64).toString('hex'); };
const checkPass = (p, h) => {
  const [s, k] = h.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(p, Buffer.from(s, 'hex'), 64), Buffer.from(k, 'hex'));
};
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (s, m) => { throw new HttpError(s, m); };
const NOT_FOUND = 'Не знайдено';

// ---------- seed ----------
if (db.prepare('SELECT COUNT(*) n FROM users').get().n === 0) {
  db.exec('BEGIN');
  const u = db.prepare('INSERT INTO users(login,name,role,pass_hash) VALUES(?,?,?,?)');
  u.run('owner', 'Олексій', 'owner', hashPass('owner123'));
  u.run('anna', 'Анна', 'manager', hashPass('anna123'));
  u.run('petro', 'Петро', 'manager', hashPass('petro123'));
  const c = db.prepare('INSERT INTO clients(name,phone,manager_id) VALUES(?,?,?)');
  [['ТОВ «Ромашка»', '+380501112233', 2], ['ФОП Коваленко І.', '+380671234567', 2], ['Кав\'ярня «Зерно»', '+380931112200', 2],
   ['ТОВ «Будмайстер»', '+380442223344', 2], ['Студія «Лінія»', '+380637778899', 2],
   ['ТОВ «Агро-Південь»', '+380482001122', 3], ['ФОП Мельник О.', '+380505550011', 3], ['Готель «Карпати»', '+380322334455', 3],
   ['ТОВ «Логістик Плюс»', '+380567778800', 3], ['Клініка «Здоров\'я»', '+380991230987', 3]].forEach(r => c.run(...r));
  const inv = db.prepare('INSERT INTO invoices(client_id,amount,due_date,status,created_at) VALUES(?,?,?,?,?)');
  const pay = db.prepare('INSERT INTO payments(invoice_id,amount,paid_at) VALUES(?,?,?)');
  // [client, amount(коп.), due offset (днів від сьогодні), status, [[сума, offset оплати]]]
  [[1, 1500000, -30, 'issued', []], [1, 800000, 10, 'waiting', []], [2, 2500000, -14, 'partial', [[1000000, -20]]],
   [2, 600000, -60, 'paid', [[600000, -65]]], [3, 1200000, -7, 'waiting', []], [4, 900000, 5, 'issued', []],
   [5, 4500000, -3, 'refund', [[4500000, -10]]], [6, 3000000, -45, 'issued', []], [7, 1800000, -2, 'waiting', []],
   [7, 700000, -90, 'paid', [[700000, -95]]], [8, 2200000, 20, 'partial', [[500000, -3]]], [9, 1000000, -21, 'issued', []],
   [10, 5000000, -10, 'partial', [[1200000, -15], [800000, -5]]], [10, 400000, 0, 'issued', []]].forEach(([cl, amt, off, st, ps]) => {
    const id = inv.run(cl, amt, addDays(off), st, addDays(Math.min(off, 0) - 30)).lastInsertRowid;
    ps.forEach(([a, o]) => pay.run(id, a, addDays(o)));
  });
  db.exec('COMMIT');
}

// ---------- queries ----------
const INV = `SELECT i.id,i.client_id,c.name client_name,c.manager_id,u.name manager_name,i.amount,
  COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id=i.id),0) paid,i.status,i.due_date,i.created_at
  FROM invoices i JOIN clients c ON c.id=i.client_id JOIN users u ON u.id=c.manager_id`;
const fmtInv = r => ({ ...r, remaining: r.amount - r.paid });
const scopeOf = user => user.role === 'manager' ? user.id : null; // null = бачить усіх

function getClient(user, id) {
  const r = /^\d+$/.test(id) && db.prepare('SELECT c.id,c.name,c.phone,c.manager_id,u.name manager_name FROM clients c JOIN users u ON u.id=c.manager_id WHERE c.id=?').get(+id);
  if (!r || (user.role === 'manager' && r.manager_id !== user.id)) fail(404, NOT_FOUND);
  return r;
}
function getInvoice(user, id, withPayments) {
  const r = /^\d+$/.test(id) && db.prepare(INV + ' WHERE i.id=?').get(+id);
  if (!r || (user.role === 'manager' && r.manager_id !== user.id)) fail(404, NOT_FOUND);
  const out = fmtInv(r);
  if (withPayments) out.payments = db.prepare('SELECT id,amount,paid_at FROM payments WHERE invoice_id=? ORDER BY id').all(r.id);
  return out;
}
const str = (v, max, name, required = true) => {
  if (v === undefined && !required) return undefined;
  if (typeof v !== 'string' || (required && !v.trim()) || v.length > max) fail(400, `Некоректне поле «${name}»`);
  return v.trim();
};
function validManager(id) {
  if (!Number.isInteger(id) || !db.prepare("SELECT 1 FROM users WHERE id=? AND role='manager'").get(id)) fail(400, 'Вкажіть існуючого менеджера');
  return id;
}

// ---------- auth ----------
function sessionUser(req) {
  const m = /(?:^|;\s*)sid=([0-9a-f]{64})/.exec(req.headers.cookie || '');
  return m && db.prepare('SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(sha(m[1]), Date.now());
}
const cookie = (req, v, maxAge) => `sid=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}` + (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
const DUMMY = hashPass('x'); // щоб час відповіді не видавав існування логіна

// ---------- http ----------
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};
const readJson = req => new Promise((ok, no) => {
  const chunks = []; let n = 0;
  req.on('data', c => { n += c.length; if (n > 102400) { no(new HttpError(413, 'Завеликий запит')); req.pause(); } else chunks.push(c); });
  req.on('end', () => {
    try {
      const j = n ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      j && typeof j === 'object' && !Array.isArray(j) ? ok(j) : no(new HttpError(400, 'Очікується JSON-об\'єкт'));
    } catch { no(new HttpError(400, 'Некоректний JSON')); }
  });
  req.on('error', no);
});

async function api(req, res, u) {
  const p = u.pathname, M = req.method;
  let m;
  const body = () => (M === 'POST' || M === 'PATCH') ? readJson(req) : {};

  if (M === 'POST' && p === '/api/login') {
    const { login, password } = await readJson(req);
    if (typeof login !== 'string' || typeof password !== 'string' || login.length > 100 || password.length > 200) fail(400, 'Вкажіть логін і пароль');
    const row = db.prepare('SELECT * FROM users WHERE login=?').get(login);
    const ok = checkPass(password, row ? row.pass_hash : DUMMY);
    if (!row || !ok) fail(401, 'Невірний логін або пароль');
    db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(sha(token), row.id, Date.now() + 7 * 864e5);
    return send(res, 200, { user: { id: row.id, name: row.name, role: row.role } }, { 'Set-Cookie': cookie(req, token, 7 * 86400) });
  }

  const user = sessionUser(req);
  if (!user) fail(401, 'Потрібен вхід');
  const scope = scopeOf(user);

  if (M === 'POST' && p === '/api/logout') {
    db.prepare('DELETE FROM sessions WHERE token=?').run(sha(/sid=([0-9a-f]{64})/.exec(req.headers.cookie)[1]));
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) });
  }
  if (M === 'GET' && p === '/api/me') return send(res, 200, { user });
  if (M === 'GET' && p === '/api/managers')
    return send(res, 200, db.prepare("SELECT id,name FROM users WHERE role='manager' AND (? IS NULL OR id=?) ORDER BY id").all(scope, scope));

  if (p === '/api/clients') {
    if (M === 'GET') return send(res, 200, db.prepare(`SELECT c.id,c.name,c.phone,c.manager_id,u.name manager_name,
      (SELECT COUNT(*) FROM invoices i WHERE i.client_id=c.id) invoices_count,
      COALESCE((SELECT SUM(i.amount-COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id=i.id),0)) FROM invoices i WHERE i.client_id=c.id AND i.status!='refund'),0) remaining_total
      FROM clients c JOIN users u ON u.id=c.manager_id WHERE (? IS NULL OR c.manager_id=?) ORDER BY c.name`).all(scope, scope));
    if (M === 'POST') {
      const b = await body();
      const name = str(b.name, 200, 'name'), phone = str(b.phone ?? '', 50, 'phone', false) ?? '';
      const mid = user.role === 'manager' ? user.id : validManager(b.manager_id);
      const id = db.prepare('INSERT INTO clients(name,phone,manager_id) VALUES(?,?,?)').run(name, phone, mid).lastInsertRowid;
      return send(res, 201, getClient(user, String(id)));
    }
  }
  if ((m = /^\/api\/clients\/([^/]+)$/.exec(p))) {
    if (M === 'GET') {
      const client = getClient(user, m[1]);
      return send(res, 200, { client, invoices: db.prepare(INV + ' WHERE i.client_id=? ORDER BY i.id DESC').all(client.id).map(fmtInv) });
    }
    if (M === 'PATCH') {
      const c = getClient(user, m[1]), b = await body();
      const name = str(b.name, 200, 'name', false), phone = str(b.phone, 50, 'phone', false);
      let mid;
      if (b.manager_id !== undefined) { if (user.role !== 'owner') fail(403, 'Змінювати менеджера може лише власник'); mid = validManager(b.manager_id); }
      db.prepare('UPDATE clients SET name=?,phone=?,manager_id=? WHERE id=?').run(name ?? c.name, phone ?? c.phone, mid ?? c.manager_id, c.id);
      return send(res, 200, getClient(user, m[1]));
    }
  }

  if (M === 'GET' && p === '/api/invoices') {
    const q = k => u.searchParams.get(k) || null;
    const st = q('status'), cl = q('client_id'), mq = q('manager_id');
    if (st && !['issued', 'waiting', 'partial', 'paid', 'refund'].includes(st)) fail(400, 'Невідомий статус');
    if (cl && !/^\d{1,15}$/.test(cl)) fail(400, 'Некоректний client_id');
    let mid = scope;
    if (scope === null && mq) { if (!/^\d{1,15}$/.test(mq)) fail(400, 'Некоректний manager_id'); mid = +mq; }
    const rows = db.prepare(INV + ' WHERE (? IS NULL OR c.manager_id=?) AND (? IS NULL OR i.status=?) AND (? IS NULL OR i.client_id=?) ORDER BY i.created_at DESC, i.id DESC')
      .all(mid, mid, st, st, cl && +cl, cl && +cl);
    return send(res, 200, rows.map(fmtInv));
  }
  if (M === 'POST' && p === '/api/invoices') {
    const b = await body();
    if (!Number.isInteger(b.client_id)) fail(400, 'Вкажіть клієнта');
    const c = getClient(user, String(b.client_id));
    if (!isMoney(b.amount)) fail(400, 'Сума має бути цілим числом копійок більше нуля');
    if (!isDate(b.due_date)) fail(400, 'Дата оплати має бути у форматі РРРР-ММ-ДД');
    const status = b.status ?? 'issued';
    if (status !== 'issued' && status !== 'waiting') fail(400, 'Новий рахунок може бути лише «виставлено» або «очікуємо»');
    const id = db.prepare('INSERT INTO invoices(client_id,amount,due_date,status,created_at) VALUES(?,?,?,?,?)').run(c.id, b.amount, b.due_date, status, today()).lastInsertRowid;
    return send(res, 201, getInvoice(user, String(id)));
  }
  if ((m = /^\/api\/invoices\/([^/]+)$/.exec(p))) {
    if (M === 'GET') return send(res, 200, getInvoice(user, m[1], true));
    if (M === 'PATCH') {
      const inv = getInvoice(user, m[1]), { status } = await body();
      if (!['issued', 'waiting', 'partial', 'paid', 'refund'].includes(status)) fail(400, 'Невідомий статус');
      if (status === 'refund' && user.role !== 'owner') fail(403, 'Повернення може встановити лише власник');
      if (inv.status === 'refund' && user.role !== 'owner') fail(403, 'Рахунок у статусі «повернення» змінює лише власник');
      if (status === 'partial' || status === 'paid') fail(400, 'Статус «частково оплачено»/«оплачено» ставиться автоматично після оплати');
      if (status !== 'refund' && inv.paid > 0) fail(400, 'Не можна вручну змінити статус рахунку, за яким уже є оплати');
      db.prepare('UPDATE invoices SET status=? WHERE id=?').run(status, inv.id);
      return send(res, 200, getInvoice(user, m[1]));
    }
  }
  if (M === 'POST' && (m = /^\/api\/invoices\/([^/]+)\/payments$/.exec(p))) {
    const inv = getInvoice(user, m[1]), b = await body();
    if (inv.status === 'refund') fail(400, 'На рахунок зі статусом «повернення» оплати вносити не можна');
    if (!isMoney(b.amount)) fail(400, 'Сума оплати має бути цілим числом копійок більше нуля');
    if (b.amount > inv.remaining) fail(400, 'Сума оплати більша за залишок до сплати');
    if (b.paid_at !== undefined && !isDate(b.paid_at)) fail(400, 'Дата оплати має бути у форматі РРРР-ММ-ДД');
    db.exec('BEGIN');
    db.prepare('INSERT INTO payments(invoice_id,amount,paid_at) VALUES(?,?,?)').run(inv.id, b.amount, b.paid_at ?? today());
    db.prepare('UPDATE invoices SET status=? WHERE id=?').run(inv.paid + b.amount === inv.amount ? 'paid' : 'partial', inv.id);
    db.exec('COMMIT');
    return send(res, 201, getInvoice(user, m[1], true));
  }

  if (M === 'GET' && p === '/api/debtors') {
    let mid = scope;
    const q = u.searchParams.get('manager_id');
    if (scope === null && q) { if (!/^\d+$/.test(q)) fail(400, 'Некоректний manager_id'); mid = +q; }
    const t = today();
    const rows = db.prepare(INV + " WHERE i.status NOT IN('paid','refund') AND i.due_date<? AND (? IS NULL OR c.manager_id=?)").all(t, mid, mid)
      .map(fmtInv).filter(r => r.remaining > 0)
      .map(r => ({ invoice_id: r.id, client_id: r.client_id, client_name: r.client_name, manager_id: r.manager_id, manager_name: r.manager_name,
        amount: r.amount, paid: r.paid, remaining: r.remaining, due_date: r.due_date, days_overdue: daysBetween(t, r.due_date) }));
    return send(res, 200, rows.sort((a, b) => b.days_overdue - a.days_overdue || a.invoice_id - b.invoice_id));
  }
  fail(404, NOT_FOUND);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { fail(400, 'Некоректний URL'); }
  if (rel.includes('\0')) fail(400, 'Некоректний URL');
  let file = path.join(PUB, rel); // join нормалізує «..»; нижче перевіряємо, що результат усередині public
  const inside = file.startsWith(PUB + path.sep);
  const isFile = inside && fs.existsSync(file) && fs.statSync(file).isFile();
  if (!isFile) {
    if (path.extname(rel)) fail(404, NOT_FOUND); // відсутній ресурс із розширенням — це 404, а не SPA-маршрут
    file = path.join(PUB, 'index.html');
    if (!fs.existsSync(file)) fail(404, NOT_FOUND);
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(file));
}

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/api/')) return await api(req, res, u);
    if (req.method !== 'GET' && req.method !== 'HEAD') fail(404, NOT_FOUND);
    serveStatic(req, res, u.pathname);
  } catch (e) {
    if (!(e instanceof HttpError)) { console.error(e); try { db.exec('ROLLBACK'); } catch {} }
    if (!res.headersSent) send(res, e.status || 500, { error: e instanceof HttpError ? e.message : 'Внутрішня помилка сервера' }, e.status === 413 ? { Connection: 'close' } : {});
  }
}).listen(PORT, '0.0.0.0', function () { console.log(`listening ${this.address().port}`); });
