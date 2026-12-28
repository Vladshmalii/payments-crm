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

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3',
  back: 'M15 18l-6-6 6-6',
  x: 'M18 6 6 18M6 6l12 12',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z',
  check: 'M20 6 9 17l-5-5',
  logo: 'M6 8h12M6 12h12M6 16h7',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'ico');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}

const moneyFmt = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (kop) => moneyFmt.format(kop / 100).replace(/\u202f|\u00a0/g, '\u00a0') + '\u00a0₴';
// Big figure: kopiykas and the currency sign set smaller.
function moneyBig(kop, attrs) {
  const s = money(kop), i = s.lastIndexOf(',');
  return h('span', { class: 'money', ...attrs }, s.slice(0, i), h('span', { class: 'cents' }, s.slice(i)));
}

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
function plural(n, [one, few, many]) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}
const daysWord = (n) => plural(n, ['день', 'дні', 'днів']);
const invWord = (n) => plural(n, ['рахунок', 'рахунки', 'рахунків']);
const telHref = (p) => 'tel:' + p.replace(/[^\d+]/g, '');
const sevClass = (days) => (days > 30 ? 's3' : days > 7 ? 's2' : 's1');
const isOverdue = (i) => i.remaining > 0 && !['paid', 'refund'].includes(i.status) && i.due_date < today();

function initials(name) {
  const w = String(name).split(/\s+/).map((x) => x.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  return (w.slice(0, 2).map((x) => x[0].toUpperCase()).join('')) || '•';
}
const avatar = (name, cls = '') => h('span', { class: 'av ' + cls, 'aria-hidden': 'true' }, initials(name));

function chip(status) {
  const [label, glyph] = STATUS[status] || [status, '?'];
  return h('span', { class: `chip s-${status}` }, h('span', { 'aria-hidden': 'true' }, glyph), label);
}

function progress(paid, amount, status) {
  const pct = amount ? Math.min(100, Math.round((paid / amount) * 100)) : 0;
  const fill = h('span');
  fill.style.width = pct + '%';
  return h('span', {
    class: 'prog' + (status === 'refund' ? ' refund' : pct === 100 ? ' done' : ''),
    role: 'progressbar', 'aria-label': 'Сплачено', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct),
  }, fill);
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.replaceChildren(icon('check'), h('span', null, msg));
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
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, submitLabel);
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

const field = (label, input, extra) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), extra ? h('span', { class: 'group' }, input, extra) : input);
const moneyInput = (name) => h('input', { name, inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', required: true });

function managerSelect(list, name = 'manager_id') {
  return h('select', { name }, h('option', { value: '' }, 'Оберіть менеджера'), list.map((m) => h('option', { value: m.id }, m.name)));
}

// Native <dialog>: centred modal on desktop, bottom sheet on phones (CSS).
let dlgSeq = 0;
function sheet(title, body) {
  const id = 'dlg-' + ++dlgSeq;
  const d = h('dialog', { class: 'sheet', 'aria-labelledby': id },
    h('div', { class: 'sheet-in' },
      h('div', { class: 'sheet-head' },
        h('h2', { id }, title),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Закрити', onclick: () => d.close() }, icon('x'))),
      body));
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
  const first = d.querySelector('input, select');
  if (first) first.focus();
  return d;
}

function confirmDialog(title, text, okLabel) {
  return new Promise((resolve) => {
    let ok = false;
    const d = sheet(title, h('div', { class: 'stack' },
      h('p', { class: 'muted' }, text),
      h('div', { class: 'row-btns' },
        h('button', { type: 'button', class: 'btn secondary', onclick: () => d.close() }, 'Скасувати'),
        h('button', { type: 'button', class: 'btn danger', 'data-act': 'confirm', onclick: () => { ok = true; d.close(); } }, okLabel))));
    d.addEventListener('close', () => resolve(ok));
  });
}

function header(title, { crumb, sub, actions, lead } = {}) {
  return h('div', { class: 'ph' },
    crumb && h('a', { class: 'crumb', href: crumb[0] }, icon('back'), crumb[1]),
    h('div', { class: 'ph-row' },
      lead || null,
      h('div', { class: 'ph-text' }, h('h1', { tabindex: '-1' }, title), sub && h('p', { class: 'ph-sub' }, sub)),
      actions && h('div', { class: 'ph-actions' }, actions)));
}

const kpi = (label, value, note, tone) => h('div', { class: 'kpi' + (tone ? ' ' + tone : '') },
  h('span', { class: 'kpi-label' }, label), h('span', { class: 'kpi-val' }, value), note && h('span', { class: 'kpi-note' }, note));

const empty = (text, ic = 'check') => h('div', { class: 'empty' }, h('span', { class: 'empty-ico' }, icon(ic)), h('p', null, text));
const head = (cls, cells) => h('div', { class: 'dt-head ' + cls, 'aria-hidden': 'true' }, cells.map(([t, c]) => h('span', { class: c || '' }, t)));

function page(...kids) { main.replaceChildren(...kids); }

// ---------- login ----------
function showLogin() {
  document.getElementById('bar').hidden = true;
  document.body.classList.remove('authed');
  document.querySelectorAll('dialog').forEach((d) => d.close());
  managersCache = null;
  const f = form({ id: 'login', class: 'stack' }, [
    field('Логін', h('input', { name: 'login', autocomplete: 'username', autocapitalize: 'none', required: true })),
    field('Пароль', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  ], 'Увійти', async (fd) => {
    const data = await api('POST', '/login', { login: fd.get('login').trim(), password: fd.get('password') });
    me = data.user;
    start();
  });
  main.replaceChildren(h('div', { class: 'login-wrap' },
    h('div', { class: 'login card' },
      h('span', { class: 'logo lg', 'aria-hidden': 'true' }, icon('logo')),
      h('h1', null, 'Облік оплат'),
      h('p', { class: 'muted' }, 'Рахунки, оплати й боржники вашої команди.'),
      f)));
  f.querySelector('input').focus();
}

// ---------- views ----------
function openClientSheet(isOwner, mgrs) {
  const d = sheet('Новий клієнт', form({ class: 'stack' }, [
    field('Назва або ім’я', h('input', { name: 'name', required: true, maxlength: 120, autocomplete: 'off' })),
    field('Телефон', h('input', { name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'off', maxlength: 40, placeholder: '+380…' })),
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
    d.close();
    toast('Клієнта додано');
    location.hash = `#/clients/${c.id}`;
  }));
}

async function viewClients() {
  const isOwner = me.role === 'owner';
  const [clients, debtors, mgrs] = await Promise.all([api('GET', '/clients'), api('GET', '/debtors'), isOwner ? managers() : null]);
  const total = clients.reduce((s, c) => s + c.remaining_total, 0);
  const overdue = debtors.reduce((s, r) => s + r.remaining, 0);
  const late = new Map();
  for (const r of debtors) late.set(r.client_id, Math.max(late.get(r.client_id) || 0, r.days_overdue));

  const kpis = h('div', { class: 'kpis' },
    kpi('Загалом до сплати', moneyBig(total), `${clients.filter((c) => c.remaining_total > 0).length} з ${clients.length} клієнтів мають залишок`),
    kpi('Прострочено', moneyBig(overdue), debtors.length ? `${debtors.length} ${invWord(debtors.length)} · ${late.size} ${plural(late.size, ['клієнт', 'клієнти', 'клієнтів'])}` : 'Прострочених немає', debtors.length ? 'bad' : ''),
    kpi('Клієнтів', String(clients.length), isOwner ? `${(mgrs || []).length} ${plural((mgrs || []).length, ['менеджер', 'менеджери', 'менеджерів'])}` : 'Ваші клієнти'));

  const cls = 'dt-clients' + (isOwner ? ' own' : '');
  const rows = clients.map((c) => {
    const days = late.get(c.id);
    return h('li', { 'data-q': (c.name + ' ' + (c.phone || '')).toLowerCase(), 'data-d': (c.phone || '').replace(/\D/g, '') },
      avatar(c.name),
      h('div', { class: 'cell-main' },
        h('a', { class: 'stretch name', href: `#/clients/${c.id}` }, c.name),
        h('span', { class: 'sub m' }, [c.phone, isOwner && c.manager_name].filter(Boolean).join(' · ') || '—')),
      h('span', { class: 'd muted num' }, c.phone || '—'),
      isOwner && h('span', { class: 'd' }, c.manager_name || '—'),
      h('span', { class: 'd r num muted' }, String(c.invoices_count)),
      h('div', { class: 'cell-end' },
        h('span', { class: 'amt num' + (c.remaining_total ? '' : ' zero') },
          days && h('span', { class: 'dot ' + sevClass(days), title: `Прострочка ${days} ${daysWord(days)}` }, h('span', { class: 'sr' }, 'є прострочка, ')),
          money(c.remaining_total)),
        h('span', { class: 'sub m' }, `${c.invoices_count} ${invWord(c.invoices_count)}`)));
  });

  const noMatch = h('div', { hidden: true }, empty('Нічого не знайдено. Спробуйте іншу назву або номер.', 'search'));
  const search = h('input', { type: 'search', name: 'q', placeholder: 'Назва або телефон', 'aria-label': 'Пошук клієнта', autocomplete: 'off' });
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase(), qd = q.replace(/\D/g, '');
    let shown = 0;
    for (const li of rows) {
      const hit = !q || li.dataset.q.includes(q) || (qd.length >= 3 && li.dataset.d.includes(qd));
      li.hidden = !hit;
      if (hit) shown++;
    }
    noMatch.hidden = shown > 0;
  });

  page(
    header('Клієнти', { actions: h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-client', onclick: () => openClientSheet(isOwner, mgrs) }, icon('plus'), 'Додати клієнта') }),
    kpis,
    h('section', { class: 'panel', 'aria-label': 'Список клієнтів' },
      h('div', { class: 'panel-bar' }, h('label', { class: 'search' }, icon('search'), search)),
      clients.length
        ? [head(cls, [['', ''], ['Клієнт'], ['Телефон'], isOwner && ['Менеджер'], ['Рахунків', 'r'], ['Залишок', 'r']].filter(Boolean)),
           h('ul', { class: 'dt ' + cls }, rows), noMatch]
        : empty('Клієнтів ще немає. Додайте першого кнопкою вгорі.', 'user')));
}

function invoiceList(invoices) {
  if (!invoices.length) return empty('Рахунків ще немає. Виставте перший.', 'plus');
  return [
    head('dt-inv', [['Рахунок'], ['Статус'], ['Строк'], ['Оплата'], ['Сума', 'r'], ['Залишок', 'r']]),
    h('ul', { class: 'dt dt-inv' }, invoices.map((i) => {
      const late = isOverdue(i);
      return h('li', null,
        h('div', { class: 'a-num' }, h('a', { class: 'stretch name', href: `#/invoices/${i.id}` }, `Рахунок №${i.id}`),
          h('span', { class: 'sub' }, `від ${fmtDate(i.created_at)}`)),
        h('div', { class: 'a-st' }, chip(i.status)),
        h('span', { class: 'a-due num' + (late ? ' late' : ' muted') }, (late ? 'прострочено · ' : 'до ') + fmtDate(i.due_date)),
        h('div', { class: 'a-prog' }, progress(i.paid, i.amount, i.status), h('span', { class: 'sub num' }, `${money(i.paid)} з ${money(i.amount)}`)),
        h('span', { class: 'a-amt d r num muted' }, money(i.amount)),
        h('span', { class: 'a-rem r num amt' + (i.remaining && i.status !== 'refund' ? '' : ' zero') }, money(i.remaining)));
    })),
  ];
}

async function viewClient(id) {
  const isOwner = me.role === 'owner';
  const [{ client, invoices }, mgrs] = await Promise.all([api('GET', `/clients/${id}`), isOwner ? managers() : null]);
  const live = invoices.filter((i) => i.status !== 'refund');
  const remaining = live.reduce((s, i) => s + i.remaining, 0);
  const paid = live.reduce((s, i) => s + i.paid, 0);
  const lateList = invoices.filter(isOverdue);
  const lateSum = lateList.reduce((s, i) => s + i.remaining, 0);

  const openInvoiceSheet = () => {
    const d = sheet('Новий рахунок', form({ class: 'stack' }, [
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
      d.close();
      toast('Рахунок виставлено');
      location.hash = `#/invoices/${inv.id}`;
    }));
  };

  // Owner can reassign the client to another manager.
  const openReassign = () => {
    const s = managerSelect(mgrs);
    s.value = String(client.manager_id);
    const d = sheet('Менеджер клієнта', form({ class: 'stack' }, [field('Менеджер', s)], 'Зберегти', async (fd) => {
      if (!fd.get('manager_id')) throw new ApiError('Оберіть менеджера.');
      await api('PATCH', `/clients/${client.id}`, { manager_id: Number(fd.get('manager_id')) });
      d.close();
      toast('Менеджера змінено');
      route();
    }));
  };

  const sub = h('span', { class: 'meta' },
    client.phone ? h('a', { href: telHref(client.phone), class: 'tel' }, icon('phone'), client.phone) : h('span', null, 'Телефон не вказано'),
    h('span', null, `Менеджер: ${client.manager_name || '—'}`));

  page(
    header(client.name, {
      crumb: ['#/clients', 'Клієнти'],
      lead: avatar(client.name, 'lg'),
      sub,
      actions: [
        isOwner && h('button', { type: 'button', class: 'btn secondary', onclick: openReassign }, 'Змінити менеджера'),
        h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-invoice', onclick: openInvoiceSheet }, icon('plus'), 'Виставити рахунок'),
      ],
    }),
    h('div', { class: 'kpis' },
      kpi('До сплати', moneyBig(remaining), `${live.filter((i) => i.remaining > 0).length} ${invWord(live.filter((i) => i.remaining > 0).length)} з залишком`),
      kpi('Прострочено', moneyBig(lateSum), lateList.length ? `${lateList.length} ${invWord(lateList.length)}` : 'Усе вчасно', lateList.length ? 'bad' : ''),
      kpi('Сплачено', moneyBig(paid), `${invoices.length} ${invWord(invoices.length)} усього`)),
    h('section', { class: 'panel', 'aria-label': 'Рахунки' },
      h('div', { class: 'panel-bar' }, h('h2', null, 'Рахунки')),
      invoiceList(invoices)));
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

  const statusForm = statusChoices.length > 0 && h('section', { class: 'card' },
    h('h2', null, 'Статус рахунку'),
    form({ id: 'status-form', class: 'stack' }, [
      field('Новий статус', h('select', { name: 'status' }, statusChoices.map((s) => h('option', { value: s }, STATUS[s][0])))),
    ], 'Зберегти статус', async (fd) => {
      const s = fd.get('status');
      if (s === 'refund' && !(await confirmDialog('Позначити як повернення?', 'Рахунок зникне зі списку боржників, оплати на нього більше не прийматимуться.', 'Так, повернення'))) return;
      await api('PATCH', `/invoices/${inv.id}`, { status: s });
      toast('Статус збережено');
      route();
    }));
  if (statusForm) statusForm.querySelector('[type=submit]').className = 'btn secondary block';

  const canPay = inv.status !== 'refund' && inv.remaining > 0;
  const payForm = canPay
    ? h('section', { class: 'card' },
        h('h2', null, 'Внести оплату'),
        form({ id: 'pay-form', class: 'stack' }, [
          field('Сума, ₴', moneyInput('amount'), h('button', {
            type: 'button', class: 'btn secondary',
            onclick: (e) => { const a = e.currentTarget.form.amount; a.value = (inv.remaining / 100).toFixed(2).replace('.', ','); a.focus(); },
          }, 'Уся сума')),
          h('p', { class: 'hint num' }, `Залишок ${money(inv.remaining)}. Можна внести частинами.`),
          field('Дата оплати', h('input', { name: 'paid_at', type: 'date', value: today(), max: today() })),
        ], 'Внести оплату', async (fd) => {
          const amount = parseMoney(fd.get('amount'));
          if (!amount) throw new ApiError('Вкажіть суму оплати більше нуля.');
          if (amount > inv.remaining) throw new ApiError(`Сума більша за залишок ${money(inv.remaining)}.`);
          const body = { amount };
          if (fd.get('paid_at')) body.paid_at = fd.get('paid_at');
          await api('POST', `/invoices/${inv.id}/payments`, body);
          toast('Оплату внесено');
          route();
        }))
    : h('section', { class: 'card note' }, inv.status === 'refund'
        ? h('p', null, 'Рахунок у статусі повернення. Оплати на нього не приймаються.')
        : h('p', null, icon('check'), 'Рахунок оплачено повністю.'));

  const overdue = isOverdue(inv);
  const payments = (inv.payments || []).slice().reverse();
  const pct = inv.amount ? Math.round((inv.paid / inv.amount) * 100) : 0;

  page(
    header(`Рахунок №${inv.id}`, { crumb: [`#/clients/${inv.client_id}`, inv.client_name] }),
    h('div', { class: 'inv-grid' },
      h('section', { class: 'card inv-sum', 'aria-label': 'Підсумок рахунку' },
        h('div', { class: 'inv-top' }, chip(inv.status),
          h('span', { class: overdue ? 'late' : 'muted' }, overdue ? `прострочено з ${fmtDate(inv.due_date)}` : `оплатити до ${fmtDate(inv.due_date)}`)),
        h('span', { class: 'kpi-label' }, 'Залишок'),
        moneyBig(inv.remaining, { id: 'remaining', class: 'money big' + (inv.remaining ? '' : ' zero') }),
        progress(inv.paid, inv.amount, inv.status),
        h('p', { class: 'prog-legend num' }, h('span', null, `Сплачено ${money(inv.paid)}`), h('span', null, `${pct}% з ${money(inv.amount)}`)),
        h('dl', { class: 'facts' },
          h('div', null, h('dt', null, 'Клієнт'), h('dd', null, h('a', { href: `#/clients/${inv.client_id}` }, inv.client_name))),
          h('div', null, h('dt', null, 'Менеджер'), h('dd', null, inv.manager_name || '—')),
          h('div', null, h('dt', null, 'Сума рахунку'), h('dd', { class: 'num' }, money(inv.amount))),
          h('div', null, h('dt', null, 'Виставлено'), h('dd', { class: 'num' }, fmtDate(inv.created_at))))),
      h('div', { class: 'inv-side' }, payForm, statusForm || null),
      h('section', { class: 'card inv-hist' },
        h('h2', null, 'Історія оплат'),
        payments.length
          ? h('ul', { class: 'tl pays' }, payments.map((p) => h('li', null,
              h('span', { class: 'tl-dot', 'aria-hidden': 'true' }),
              h('span', { class: 'tl-body' }, h('strong', { class: 'num' }, money(p.amount)), h('span', { class: 'sub' }, 'Оплата')),
              h('span', { class: 'num muted' }, fmtDate(p.paid_at)))))
          : h('p', { class: 'muted' }, 'Оплат ще не було.'))));
}

async function viewDebtors() {
  const isOwner = me.role === 'owner';
  const mgrId = new URLSearchParams(location.hash.split('?')[1] || '').get('manager') || '';
  // Phones are not in the debtors payload: one /api/clients call, mapped by client_id.
  const [rows, mgrs, clients] = await Promise.all([
    api('GET', '/debtors' + (isOwner && mgrId ? `?manager_id=${encodeURIComponent(mgrId)}` : '')),
    isOwner ? managers() : null,
    api('GET', '/clients'),
  ]);
  const phones = new Map(clients.map((c) => [c.id, c.phone]));
  const total = rows.reduce((s, r) => s + r.remaining, 0);
  const people = new Set(rows.map((r) => r.client_id)).size;
  const worst = rows[0];

  let filter = null;
  if (isOwner) {
    filter = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Менеджер' },
      [{ id: '', name: 'Усі менеджери' }, ...mgrs].map((m) => {
        const r = h('input', { type: 'radio', name: 'manager', value: String(m.id), checked: String(m.id) === mgrId });
        r.addEventListener('change', () => { location.hash = '#/debtors' + (r.value ? `?manager=${r.value}` : ''); });
        return h('label', null, r, h('span', null, m.name));
      }));
  }

  const cls = 'dt-debt' + (isOwner ? ' own' : '');
  const list = rows.length
    ? [head(cls, [['Клієнт'], isOwner && ['Менеджер'], ['Прострочка'], ['Залишок', 'r'], ['', '']].filter(Boolean)),
       h('ul', { class: 'dt debt ' + cls }, rows.map((r) => {
         const sev = sevClass(r.days_overdue);
         const bar = h('span', { class: 'sevbar ' + sev, 'aria-hidden': 'true' }, h('span'));
         bar.firstChild.style.width = Math.max(6, Math.min(100, (r.days_overdue / 60) * 100)) + '%';
         const phone = phones.get(r.client_id);
         return h('li', null,
           h('div', { class: 'b-cl' },
             h('a', { class: 'stretch name', href: `#/invoices/${r.invoice_id}` }, r.client_name),
             h('span', { class: 'sub num' }, `№${r.invoice_id} · до ${fmtDate(r.due_date)}`, isOwner && h('span', { class: 'm' }, ` · ${r.manager_name}`))),
           isOwner && h('span', { class: 'd', 'data-label': 'Менеджер' }, r.manager_name),
           h('div', { class: 'b-sev' }, h('span', { class: 'sev ' + sev }, `${r.days_overdue} ${daysWord(r.days_overdue)}`), bar),
           h('div', { class: 'b-rem r' }, h('span', { class: 'amt num' }, money(r.remaining)),
             r.paid ? h('span', { class: 'sub num' }, `з ${money(r.amount)}`) : null),
           h('div', { class: 'b-call' }, phone
             ? h('a', { class: 'btn secondary call', href: telHref(phone), 'aria-label': `Подзвонити: ${r.client_name}` }, icon('phone'), h('span', null, 'Подзвонити'))
             : h('span', { class: 'muted sub' }, 'без телефону')));
       }))]
    : empty('Усі розрахувались. Боржників немає.');

  page(
    header('Хто не оплатив', { sub: 'Прострочені рахунки із залишком, найдавніші зверху.' }),
    h('div', { class: 'kpis' },
      kpi('Боржників', String(people), `${rows.length} ${invWord(rows.length)}`),
      kpi('Сума боргу', moneyBig(total), mgrId && isOwner ? (mgrs.find((m) => String(m.id) === mgrId) || {}).name : 'Усі менеджери', rows.length ? 'bad' : ''),
      kpi('Найдовша прострочка', worst ? `${worst.days_overdue} ${daysWord(worst.days_overdue)}` : '—', worst ? worst.client_name : 'Немає', worst ? sevClass(worst.days_overdue) : '')),
    filter,
    h('section', { class: 'panel', 'aria-label': 'Боржники' }, list));
}

function skeleton() {
  return h('div', { class: 'skel', 'aria-hidden': 'true' },
    h('span', { class: 'sk w30' }),
    h('div', { class: 'kpis' }, [1, 2, 3].map(() => h('span', { class: 'sk kpi-sk' }))),
    h('span', { class: 'sk block' }));
}

// ---------- router ----------
async function route() {
  if (!me) return showLogin();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/clients';
  let m;
  const tab = path.startsWith('/debtors') ? 'debtors' : 'clients';
  document.querySelectorAll('[data-tab]').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  main.setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => main.replaceChildren(skeleton()), 150);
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
    if (me) page(header('Не вдалося відкрити', { crumb: ['#/clients', 'Клієнти'] }), h('p', { class: 'err' }, ex.message));
  } finally {
    clearTimeout(slow);
    main.removeAttribute('aria-busy');
    route.moved = true;
  }
}

function start() {
  document.getElementById('bar').hidden = false;
  document.body.classList.add('authed');
  document.getElementById('who-name').textContent = me.name;
  document.getElementById('who-av').textContent = initials(me.name);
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
