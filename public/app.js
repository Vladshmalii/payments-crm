'use strict';
// Mini-CRM frontend: vanilla JS, hash routing, DOM built only via textContent (no innerHTML with data).

const main = document.getElementById('main');
const STATUS = {
  issued: ['Виставлено', '○'],
  waiting: ['Очікуємо', '◔'],
  partial: ['Частково оплачено', '◑'],
  paid: ['Оплачено', '●'],
  refund: ['Повернення', '↺'],
};
let me = null;
let managersCache = null;

// ---------- helpers ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

const moneyFmt = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (kop) => moneyFmt.format(kop / 100).replace(/\u202f|\u00a0/g, '\u00a0') + '\u00a0₴';

// "1 234,5" / "1234.50" -> 123450 kopiykas; null when invalid.
function parseMoney(str) {
  const s = String(str).replace(/[\s\u00a0₴]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [int, frac = ''] = s.split('.');
  const kop = Number(int) * 100 + Number(frac.padEnd(2, '0'));
  return kop > 0 && Number.isSafeInteger(kop) ? kop : null;
}

const fmtDate = (d) => (d ? d.slice(0, 10).split('-').reverse().join('.') : '');
const today = () => new Date().toISOString().slice(0, 10);
const daysWord = (n) => {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return 'день';
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'дні';
  return 'днів';
};

function chip(status) {
  const [label, glyph] = STATUS[status] || [status, '?'];
  return h('span', { class: `chip s-${status}` }, h('span', { 'aria-hidden': 'true' }, glyph), label);
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), 2600);
}

class ApiError extends Error {}

async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (res.status === 401 && path !== '/login') {
    me = null;
    showLogin();
    throw new ApiError('Сесія завершилась. Увійдіть знову.');
  }
  if (!res.ok) throw new ApiError((data && data.error) || `Помилка сервера (${res.status})`);
  return data;
}

async function managers() {
  if (!managersCache) managersCache = await api('GET', '/managers');
  return managersCache;
}

// A form with an error line; submit handler gets FormData, shows server errors inline.
function form(attrs, fields, submitLabel, onSubmit) {
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'btn' }, submitLabel);
  const f = h('form', { ...attrs, novalidate: true }, fields, err, btn);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    btn.disabled = true;
    try { await onSubmit(new FormData(f), f); }
    catch (ex) { if (me || f.id === 'login') err.textContent = ex.message; }
    finally { btn.disabled = false; }
  });
  return f;
}

const field = (label, input) => h('label', { class: 'field' }, h('span', null, label), input);
const moneyInput = (name) => h('input', { name, inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', required: true });

function managerSelect(list, name = 'manager_id', withAll = false) {
  return h('select', { name },
    withAll ? h('option', { value: '' }, 'Усі менеджери') : h('option', { value: '' }, 'Оберіть менеджера'),
    list.map((m) => h('option', { value: m.id }, m.name)));
}

function page(title, ...kids) {
  main.replaceChildren(h('h1', { tabindex: '-1' }, title), ...kids);
}

// ---------- login ----------
function showLogin() {
  document.getElementById('bar').hidden = true;
  document.body.classList.remove('authed');
  managersCache = null;
  const f = form({ id: 'login', class: 'card login' }, [
    field('Логін', h('input', { name: 'login', autocomplete: 'username', autocapitalize: 'none', required: true })),
    field('Пароль', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  ], 'Увійти', async (fd) => {
    const data = await api('POST', '/login', { login: fd.get('login').trim(), password: fd.get('password') });
    me = data.user;
    start();
  });
  main.replaceChildren(h('div', { class: 'login-wrap' }, h('h1', null, 'Облік оплат'), f));
  f.querySelector('input').focus();
}

// ---------- views ----------
async function viewClients() {
  const isOwner = me.role === 'owner';
  const [clients, mgrs] = await Promise.all([api('GET', '/clients'), isOwner ? managers() : null]);
  const total = clients.reduce((s, c) => s + c.remaining_total, 0);

  const list = clients.length
    ? h('ul', { class: 'list' }, clients.map((c) => h('li', null,
        h('a', { class: 'row', href: `#/clients/${c.id}` },
          h('span', { class: 'row-main' },
            h('strong', null, c.name),
            h('span', { class: 'muted' }, [c.phone, isOwner && c.manager_name].filter(Boolean).join(' · '))),
          h('span', { class: 'row-side' },
            h('span', { class: 'num' + (c.remaining_total ? '' : ' zero') }, money(c.remaining_total)),
            h('span', { class: 'muted' }, `рахунків: ${c.invoices_count}`))))))
    : h('p', { class: 'empty' }, 'Клієнтів ще немає. Додайте першого нижче.');

  const addForm = form({ class: 'card stack' }, [
    h('h2', null, 'Новий клієнт'),
    field('Назва або ім’я', h('input', { name: 'name', required: true, maxlength: 120 })),
    field('Телефон', h('input', { name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'off', maxlength: 40 })),
    isOwner && field('Менеджер', managerSelect(mgrs)),
  ], 'Додати клієнта', async (fd) => {
    const name = fd.get('name').trim();
    if (!name) throw new ApiError('Вкажіть назву клієнта.');
    const body = { name, phone: fd.get('phone').trim() };
    if (isOwner) {
      if (!fd.get('manager_id')) throw new ApiError('Оберіть менеджера.');
      body.manager_id = Number(fd.get('manager_id'));
    }
    const c = await api('POST', '/clients', body);
    toast('Клієнта додано');
    location.hash = `#/clients/${c.id}`;
  });

  page('Клієнти',
    h('p', { class: 'summary' }, 'Залишок до сплати: ', h('strong', { class: 'num' }, money(total))),
    list, addForm);
}

function invoiceTable(invoices, withClient) {
  if (!invoices.length) return h('p', { class: 'empty' }, 'Рахунків ще немає.');
  return h('table', { class: 'tbl' },
    h('thead', null, h('tr', null,
      h('th', null, withClient ? 'Клієнт' : 'Рахунок'), h('th', null, 'Статус'), h('th', null, 'Строк'),
      h('th', { class: 'r' }, 'Сума'), h('th', { class: 'r' }, 'Залишок'))),
    h('tbody', null, invoices.map((i) => h('tr', null,
      h('td', { 'data-label': '' }, h('a', { href: `#/invoices/${i.id}` }, withClient ? i.client_name : `Рахунок №${i.id}`)),
      h('td', { 'data-label': 'Статус' }, chip(i.status)),
      h('td', { 'data-label': 'Строк' }, fmtDate(i.due_date)),
      h('td', { 'data-label': 'Сума', class: 'r num' }, money(i.amount)),
      h('td', { 'data-label': 'Залишок', class: 'r num' + (i.remaining ? '' : ' zero') }, money(i.remaining))))));
}

async function viewClient(id) {
  const isOwner = me.role === 'owner';
  const [{ client, invoices }, mgrs] = await Promise.all([api('GET', `/clients/${id}`), isOwner ? managers() : null]);
  const remaining = invoices.filter((i) => i.status !== 'refund').reduce((s, i) => s + i.remaining, 0);

  const addForm = form({ class: 'card stack' }, [
    h('h2', null, 'Новий рахунок'),
    h('div', { class: 'pair' },
      field('Сума, ₴', moneyInput('amount')),
      field('Оплатити до', h('input', { name: 'due_date', type: 'date', required: true, value: today() }))),
    field('Статус', h('select', { name: 'status' },
      h('option', { value: 'issued' }, STATUS.issued[0]), h('option', { value: 'waiting' }, STATUS.waiting[0]))),
  ], 'Виставити рахунок', async (fd) => {
    const amount = parseMoney(fd.get('amount'));
    if (!amount) throw new ApiError('Вкажіть суму більше нуля, наприклад 1500 або 1500,50.');
    if (!fd.get('due_date')) throw new ApiError('Вкажіть дату оплати.');
    const inv = await api('POST', '/invoices', { client_id: client.id, amount, due_date: fd.get('due_date'), status: fd.get('status') });
    toast('Рахунок виставлено');
    location.hash = `#/invoices/${inv.id}`;
  });

  // Owner can reassign the client to another manager.
  const reassign = isOwner && form({ class: 'inline' }, [
    field('Менеджер', (() => { const s = managerSelect(mgrs); s.value = String(client.manager_id); return s; })()),
  ], 'Змінити менеджера', async (fd) => {
    if (!fd.get('manager_id')) throw new ApiError('Оберіть менеджера.');
    await api('PATCH', `/clients/${client.id}`, { manager_id: Number(fd.get('manager_id')) });
    toast('Менеджера змінено');
    route();
  });

  page(client.name,
    h('a', { class: 'back', href: '#/clients' }, '← Усі клієнти'),
    h('dl', { class: 'facts' },
      client.phone && [h('dt', null, 'Телефон'), h('dd', null, h('a', { href: `tel:${client.phone.replace(/[^\d+]/g, '')}` }, client.phone))],
      !isOwner ? null : [h('dt', null, 'Менеджер'), h('dd', null, client.manager_name || '—')],
      h('dt', null, 'Залишок'), h('dd', { class: 'num' }, money(remaining))),
    h('h2', null, 'Рахунки'),
    invoiceTable(invoices, false),
    addForm,
    reassign || null);
}

async function viewInvoice(id) {
  const inv = await api('GET', `/invoices/${id}`);
  const isOwner = me.role === 'owner';
  const noPayments = inv.paid === 0;

  // Allowed manual statuses, per server rules: issued/waiting only without payments; refund only for owner.
  const options = [];
  if (noPayments) options.push('issued', 'waiting');
  if (isOwner) options.push('refund');
  const statusChoices = options.filter((s) => s !== inv.status);

  const statusForm = statusChoices.length > 0 && form({ class: 'card stack' }, [
    h('h2', null, 'Змінити статус'),
    field('Новий статус', h('select', { name: 'status' }, statusChoices.map((s) => h('option', { value: s }, STATUS[s][0])))),
  ], 'Зберегти статус', async (fd) => {
    const s = fd.get('status');
    if (s === 'refund' && !confirm('Позначити рахунок як повернення? Він зникне зі списку боржників.')) return;
    await api('PATCH', `/invoices/${inv.id}`, { status: s });
    toast('Статус збережено');
    route();
  });

  const canPay = inv.status !== 'refund' && inv.remaining > 0;
  const payForm = canPay && form({ class: 'card stack' }, [
    h('h2', null, 'Внести оплату'),
    h('div', { class: 'pair' },
      field('Сума, ₴', moneyInput('amount')),
      field('Дата оплати', h('input', { name: 'paid_at', type: 'date', value: today(), max: today() }))),
    h('button', {
      type: 'button', class: 'btn ghost small',
      onclick: (e) => { e.target.form.amount.value = (inv.remaining / 100).toFixed(2).replace('.', ','); },
    }, `Уся сума: ${money(inv.remaining)}`),
  ], 'Внести оплату', async (fd) => {
    const amount = parseMoney(fd.get('amount'));
    if (!amount) throw new ApiError('Вкажіть суму оплати більше нуля.');
    if (amount > inv.remaining) throw new ApiError(`Сума більша за залишок ${money(inv.remaining)}.`);
    const body = { amount };
    if (fd.get('paid_at')) body.paid_at = fd.get('paid_at');
    await api('POST', `/invoices/${inv.id}/payments`, body);
    toast('Оплату внесено');
    route();
  });

  const overdue = inv.remaining > 0 && !['paid', 'refund'].includes(inv.status) && inv.due_date < today();
  const payments = inv.payments || [];

  page(`Рахунок №${inv.id}`,
    h('a', { class: 'back', href: `#/clients/${inv.client_id}` }, `← ${inv.client_name}`),
    h('section', { class: 'card sheet', 'aria-label': 'Підсумок рахунку' },
      h('div', { class: 'sheet-head' }, chip(inv.status),
        h('span', { class: overdue ? 'late' : 'muted' },
          `до ${fmtDate(inv.due_date)}` + (overdue ? ' · прострочено' : ''))),
      h('dl', { class: 'totals' },
        h('div', null, h('dt', null, 'Сума'), h('dd', { class: 'num' }, money(inv.amount))),
        h('div', null, h('dt', null, 'Сплачено'), h('dd', { class: 'num' }, money(inv.paid))),
        h('div', { class: 'big' }, h('dt', null, 'Залишок'), h('dd', { class: 'num' }, money(inv.remaining)))),
      h('p', { class: 'muted' }, `Менеджер: ${inv.manager_name || '—'}`)),
    payForm || null,
    h('h2', null, 'Історія оплат'),
    payments.length
      ? h('ul', { class: 'list pays' }, payments.map((p) => h('li', { class: 'row' },
          h('span', null, fmtDate(p.paid_at)), h('span', { class: 'num' }, money(p.amount)))))
      : h('p', { class: 'empty' }, 'Оплат ще не було.'),
    statusForm || null);
}

async function viewDebtors() {
  const isOwner = me.role === 'owner';
  const mgrId = new URLSearchParams(location.hash.split('?')[1] || '').get('manager') || '';
  const [rows, mgrs] = await Promise.all([
    api('GET', '/debtors' + (isOwner && mgrId ? `?manager_id=${encodeURIComponent(mgrId)}` : '')),
    isOwner ? managers() : null,
  ]);
  const total = rows.reduce((s, r) => s + r.remaining, 0);

  let filter = null;
  if (isOwner) {
    const sel = managerSelect(mgrs, 'manager', true);
    sel.value = mgrId;
    sel.addEventListener('change', () => { location.hash = '#/debtors' + (sel.value ? `?manager=${sel.value}` : ''); });
    filter = field('Менеджер', sel);
    filter.classList.add('filter');
  }

  const table = rows.length
    ? h('table', { class: 'tbl debt' },
        h('thead', null, h('tr', null,
          h('th', null, 'Клієнт'), isOwner && h('th', null, 'Менеджер'), h('th', null, 'Строк'),
          h('th', { class: 'r' }, 'Прострочка'), h('th', { class: 'r' }, 'Залишок'))),
        h('tbody', null, rows.map((r) => h('tr', null,
          h('td', { 'data-label': '' }, h('a', { href: `#/invoices/${r.invoice_id}` }, r.client_name),
            h('span', { class: 'muted sub' }, `· №${r.invoice_id}`)),
          isOwner && h('td', { 'data-label': 'Менеджер' }, r.manager_name),
          h('td', { 'data-label': 'Строк' }, fmtDate(r.due_date)),
          h('td', { 'data-label': 'Прострочка', class: 'r' },
            h('span', { class: 'late' + (r.days_overdue > 30 ? ' bad' : '') }, `${r.days_overdue} ${daysWord(r.days_overdue)}`)),
          h('td', { 'data-label': 'Залишок', class: 'r num strong' }, money(r.remaining))))))
    : h('p', { class: 'empty' }, 'Боржників немає. Усі рахунки сплачено вчасно.');

  page('Хто не оплатив',
    h('div', { class: 'toolbar' },
      h('p', { class: 'summary' }, `Боржників: ${rows.length} · разом `, h('strong', { class: 'num' }, money(total))),
      filter),
    table);
}

// ---------- router ----------
async function route() {
  if (!me) return showLogin();
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/clients';
  let m;
  const tab = path.startsWith('/debtors') ? 'debtors' : 'clients';
  document.querySelectorAll('[data-tab]').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  main.setAttribute('aria-busy', 'true');
  try {
    if (path === '/clients') await viewClients();
    else if ((m = path.match(/^\/clients\/(\d+)$/))) await viewClient(m[1]);
    else if ((m = path.match(/^\/invoices\/(\d+)$/))) await viewInvoice(m[1]);
    else if (path === '/debtors') await viewDebtors();
    else { location.hash = '#/clients'; return; }
    const h1 = main.querySelector('h1');
    if (h1 && route.moved) h1.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (ex) {
    if (me) page('Не вдалося відкрити', h('p', { class: 'err' }, ex.message), h('a', { class: 'back', href: '#/clients' }, '← До клієнтів'));
  } finally {
    main.removeAttribute('aria-busy');
    route.moved = true;
  }
}

function start() {
  document.getElementById('bar').hidden = false;
  document.body.classList.add('authed');
  document.getElementById('who-name').textContent = me.name;
  document.getElementById('who-role').textContent = me.role === 'owner' ? 'власник' : 'менеджер';
  route();
}

document.getElementById('logout').addEventListener('click', async () => {
  try { await api('POST', '/logout'); } catch { /* already logged out */ }
  me = null;
  location.hash = '';
  showLogin();
});
window.addEventListener('hashchange', route);

(async () => {
  try { me = (await api('GET', '/me')).user; start(); }
  catch { if (!me) showLogin(); }
})();
