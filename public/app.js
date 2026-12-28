'use strict';
// Mini-CRM frontend: vanilla JS, hash routing, DOM built only via createElement/textContent (no innerHTML with data).

const main = document.getElementById('main');
const STATUS = {
  issued: ['Виставлено', '○'],
  waiting: ['Очікуємо', '◔'],
  partial: ['Частково оплачено', '◑'],
  paid: ['Оплачено', '●'],
  refund: ['Повернення', '↺'],
};
const STATUS_ORDER = Object.keys(STATUS);
const STATUS_HELP = {
  issued: 'Рахунок створено, клієнт його отримав. Ставить менеджер або власник, поки оплат немає.',
  waiting: 'Клієнт пообіцяв оплатити, чекаємо гроші. Ставить менеджер або власник, поки оплат немає.',
  partial: 'Частину суми сплачено. Ставиться автоматично після оплати.',
  paid: 'Сплачено повністю. Ставиться автоматично, коли залишок дорівнює нулю.',
  refund: 'Гроші повертаємо клієнту, рахунок не вважається боргом. Ставить лише власник.',
};
const SECTIONS = { clients: 'Клієнти', invoices: 'Рахунки', debtors: 'Хто не оплатив' };
let me = null;
let managersCache = null;
const last = {}; // path -> last full hash, so breadcrumbs return to the list with its filters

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
  fwd: 'M9 18l6-6-6-6',
  x: 'M18 6 6 18M6 6l12 12',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z',
  check: 'M20 6 9 17l-5-5',
  logo: 'M6 8h12M6 12h12M6 16h7',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 16v-4M12 8h.01',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5',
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
const today = () => new Date().toISOString().slice(0, 10); // UTC, same as the server
const addDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const daysFrom = (d) => Math.round((Date.parse(d) - Date.parse(today())) / 864e5); // >0 future, <0 past
function plural(n, [one, few, many]) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}
const daysWord = (n) => `${n} ${plural(n, ['день', 'дні', 'днів'])}`;
const invWord = (n) => plural(n, ['рахунок', 'рахунки', 'рахунків']);
const telHref = (p) => 'tel:' + p.replace(/[^\d+]/g, '');
const sevClass = (days) => (days > 30 ? 's3' : days > 7 ? 's2' : 's1');
const isOpen = (i) => i.remaining > 0 && !['paid', 'refund'].includes(i.status);
const isOverdue = (i) => isOpen(i) && i.due_date < today();
const roleNote = () => (me.role === 'owner' ? 'Ви бачите всіх менеджерів.' : 'Ви бачите лише своїх клієнтів і рахунки.');

// Due date in words: "прострочено на 14 днів" / "через 5 днів" / "сьогодні".
function dueInfo(i) {
  if (isOverdue(i)) return [`прострочено на ${daysWord(-daysFrom(i.due_date))}`, 'late'];
  if (!isOpen(i)) return ['', ''];
  const d = daysFrom(i.due_date);
  return [d === 0 ? 'строк сьогодні' : `через ${daysWord(d)}`, d <= 3 ? 'soon' : ''];
}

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
  toast.t = setTimeout(() => t.classList.remove('on'), 4000);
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
function form(attrs, fields, submitLabel, onSubmit, btnCls = 'primary') {
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'submit', class: `btn ${btnCls} block` }, submitLabel);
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

// Money input with live validation under the field. check(true) also flags an empty value; returns kopiykas or null.
let uid = 0;
function moneyField(label, { max, hint, extra } = {}) {
  const id = 'f' + ++uid;
  const input = h('input', { id, name: 'amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-describedby': `${id}-e ${id}-h` });
  const err = h('p', { class: 'field-err', id: id + '-e' });
  const check = (strict) => {
    const v = input.value.trim(), kop = parseMoney(v);
    const msg = !v ? (strict ? 'Вкажіть суму.' : '')
      : kop == null ? (/^[0\s.,]+$/.test(v) ? 'Сума має бути більше нуля.' : 'Лише цифри й кома, наприклад 1500 або 1500,50.')
      : max != null && kop > max ? `Більше за залишок. Максимум ${money(max)}.` : '';
    err.textContent = msg;
    input.setAttribute('aria-invalid', String(!!msg));
    return msg ? null : kop;
  };
  input.addEventListener('input', () => check(false));
  const el = h('div', { class: 'field' },
    h('label', { class: 'field-label', for: id }, label),
    extra ? h('span', { class: 'group' }, input, extra) : input,
    hint && h('p', { class: 'field-hint num', id: id + '-h' }, hint), err);
  return { el, input, check };
}

function managerSelect(list, name = 'manager_id') {
  return h('select', { name }, h('option', { value: '' }, 'Оберіть менеджера'), list.map((m) => h('option', { value: m.id }, m.name)));
}

// Native <dialog>: centred modal on desktop, bottom sheet on phones (CSS).
function sheet(title, body) {
  const id = 'dlg-' + ++uid;
  const d = h('dialog', { class: 'sheet', 'aria-labelledby': id },
    h('div', { class: 'sheet-in' },
      h('div', { class: 'sheet-head' },
        h('h2', { id }, title),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Закрити', title: 'Закрити', onclick: () => d.close() }, icon('x'))),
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

const crumbHref = (path) => last[path] || '#' + path;

function header(title, { crumbs, sub, note, actions, lead } = {}) {
  document.title = `${title} · Облік оплат`;
  return h('div', { class: 'ph' },
    crumbs && h('nav', { class: 'crumbs', 'aria-label': 'Ви тут' },
      h('ol', null, crumbs.map(([href, label]) => h('li', null, h('a', { href }, label))), h('li', { 'aria-current': 'page' }, title))),
    h('div', { class: 'ph-row' },
      lead || null,
      h('div', { class: 'ph-text' },
        h('h1', { tabindex: '-1' }, title),
        sub && h('p', { class: 'ph-sub' }, sub),
        note && h('p', { class: 'ph-role' }, icon('user'), note)),
      actions && h('div', { class: 'ph-actions' }, actions)));
}

const kpi = (label, value, note, tone) => h('div', { class: 'kpi' + (tone ? ' ' + tone : '') },
  h('span', { class: 'kpi-label' }, label), h('span', { class: 'kpi-val' }, value), note && h('span', { class: 'kpi-note' }, note));

const empty = (text, ic = 'check', action) => h('div', { class: 'empty' }, h('span', { class: 'empty-ico ' + ic }, icon(ic)), h('p', null, text), action);

function page(...kids) { main.replaceChildren(...kids); }

// ---------- URL state: #/path?key=value ----------
function hashParts() {
  const [p, q = ''] = location.hash.replace(/^#/, '').split('?');
  return [p || '/clients', new URLSearchParams(q)];
}
// pushState/replaceState do not fire hashchange, so list updates never rebuild the page (search keeps focus).
function writeQuery(params, push) {
  const s = params.toString().replace(/%3A/g, ':'), url = '#' + hashParts()[0] + (s ? '?' + s : '');
  if (url === location.hash) return;
  history[push ? 'pushState' : 'replaceState'](null, '', url);
  route.cur = last[hashParts()[0]] = location.hash;
}

// ---------- list engine: search, filters, sort, pagination, all kept in the URL ----------
// cfg: { label, title?, items, search?: x => text, searchPh, filters: [{key, type: chips|select|toggle, label, options?, test}],
//        sorts: {key: [label, getter, 'text'|'num'|'date', words?]}, sort: 'key:dir', cols: [[label, sortKey?, cls?]], cls, row, empty, onUpdate? }
const PER = [10, 25, 50];
const SORT_WORDS = { text: ['А → Я', 'Я → А'], num: ['спочатку менші', 'спочатку більші'], date: ['спочатку ранні', 'спочатку пізні'] };

function listEngine(cfg) {
  const { items, row, search, cls } = cfg;
  const filters = cfg.filters.filter(Boolean);
  const sorts = Object.fromEntries(Object.entries(cfg.sorts).filter(([, v]) => v));
  const [, qs] = hashParts();
  const okSort = (v) => { const [k, d] = String(v).split(':'); return !!sorts[k] && (d === 'asc' || d === 'desc'); };
  const st = {
    q: search ? qs.get('q') || '' : '',
    sort: okSort(qs.get('sort')) ? qs.get('sort') : cfg.sort,
    page: Math.max(1, parseInt(qs.get('page'), 10) || 1),
    per: PER.includes(+qs.get('per')) ? +qs.get('per') : PER[0],
  };
  for (const f of filters) {
    const v = qs.get(f.key) || '';
    st[f.key] = f.type === 'toggle' ? (v === '1' ? '1' : '') : f.options.some(([o]) => o === v) ? v : '';
  }
  const hay = new Map(items.map((x) => [x, search ? search(x).toLowerCase() : '']));
  const match = (x, skip) => {
    const q = st.q.trim().toLowerCase();
    if (q && !hay.get(x).includes(q) && !hay.get(x).includes(q.replace(/[\s()-]/g, ''))) return false;
    return filters.every((f) => f.key === skip || !st[f.key] || f.test(x, st[f.key]));
  };
  const set = (patch, push = true) => { Object.assign(st, { page: 1 }, patch); update(push); };
  const sync = [];

  // toolbar: built once, never re-rendered, so typing keeps focus and caret
  const bar = h('div', { class: 'lv-bar' }, cfg.title && h('h2', null, cfg.title));
  let input;
  if (search) {
    input = h('input', { type: 'search', value: st.q, placeholder: cfg.searchPh, 'aria-label': cfg.searchPh, autocomplete: 'off', enterkeyhint: 'search' });
    let t;
    input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => set({ q: input.value }, false), 200); });
    bar.append(h('label', { class: 'search' }, icon('search'), input));
  }
  for (const f of filters) {
    if (f.type === 'select') {
      const s = h('select', { 'aria-label': f.label, title: f.label, 'data-f': f.key }, f.options.map(([v, l]) => h('option', { value: v }, l)));
      s.value = st[f.key];
      s.addEventListener('change', () => set({ [f.key]: s.value }));
      sync.push(() => { s.value = st[f.key]; });
      bar.append(s);
    } else if (f.type === 'toggle') {
      const c = h('input', { type: 'checkbox', checked: !!st[f.key], 'data-f': f.key });
      c.addEventListener('change', () => set({ [f.key]: c.checked ? '1' : '' }));
      sync.push(() => { c.checked = !!st[f.key]; });
      bar.append(h('label', { class: 'toggle' }, c, h('span', { class: 'sw', 'aria-hidden': 'true' }), h('span', null, f.label)));
    }
  }
  // phones have no column headers: sorting moves into a select
  const sortSel = h('select', { class: 'm', 'aria-label': 'Сортування', title: 'Сортування', 'data-sort': '' },
    Object.entries(sorts).flatMap(([k, [label, , type, words]]) =>
      ['asc', 'desc'].map((d, i) => h('option', { value: `${k}:${d}` }, `${label}: ${(words || SORT_WORDS[type])[i]}`))));
  sortSel.addEventListener('change', () => set({ sort: sortSel.value }));
  const resetAll = () => { if (input) input.value = ''; set(Object.fromEntries([['q', ''], ...filters.map((f) => [f.key, ''])])); };
  const reset = h('button', { type: 'button', class: 'btn ghost', 'data-act': 'reset', onclick: resetAll }, icon('x'), 'Скинути фільтри');
  bar.append(sortSel, reset);

  // chip filters with counts; a chip's count ignores its own filter but respects all others
  const chipRows = filters.filter((f) => f.type === 'chips').map((f) => {
    const btns = f.options.map(([v, l]) => {
      const n = h('span', { class: 'n num' });
      return { v, n, b: h('button', { type: 'button', class: 'fchip', 'data-v': v, onclick: () => set({ [f.key]: v }) }, h('span', null, l, n)) };
    });
    sync.push(() => {
      const base = items.filter((x) => match(x, f.key));
      for (const { v, n, b } of btns) {
        const c = v ? base.filter((x) => f.test(x, v)).length : base.length;
        n.textContent = String(c);
        b.hidden = !!f.hideZero && !!v && !c && st[f.key] !== v;
        b.setAttribute('aria-pressed', String(st[f.key] === v));
      }
    });
    return h('div', { class: 'chips', role: 'group', 'aria-label': f.label, 'data-f': f.key }, btns.map((x) => x.b));
  });

  // sortable column headers
  const head = h('div', { class: 'dt-head ' + cls, role: 'row' }, cfg.cols.filter(Boolean).map(([label, key, c]) => {
    const cell = h('span', { role: 'columnheader', class: c || '' });
    if (!key) return cell.append(label), cell;
    const arrow = h('span', { class: 'arr', 'aria-hidden': 'true' });
    const b = h('button', {
      type: 'button', class: 'sort-btn', title: `Сортувати за: ${label}`, 'data-sort': key,
      onclick: () => {
        const [k, d] = st.sort.split(':');
        set({ sort: k === key ? `${key}:${d === 'asc' ? 'desc' : 'asc'}` : `${key}:${sorts[key][2] === 'num' ? 'desc' : 'asc'}` });
      },
    }, label, arrow);
    sync.push(() => {
      const [k, d] = st.sort.split(':'), on = k === key;
      cell.setAttribute('aria-sort', on ? (d === 'asc' ? 'ascending' : 'descending') : 'none');
      arrow.textContent = on ? (d === 'asc' ? '↑' : '↓') : '↕';
      b.classList.toggle('on', on);
    });
    return cell.append(b), cell;
  }));
  const list = h('ul', { class: 'dt ' + cls, role: 'rowgroup' });
  const table = h('div', { class: 'lv-table', role: 'table', 'aria-label': cfg.label }, head, list);
  const emptyBox = h('div');
  const rowEl = (x) => {
    const li = row(x);
    li.setAttribute('role', 'row');
    for (const c of li.children) if (!c.hasAttribute('role')) c.setAttribute('role', 'cell');
    return li;
  };

  // footer: counter, pager, page size
  const count = h('p', { class: 'lv-count num', role: 'status' });
  const go = (p) => { set({ page: p }); if (root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' }); };
  const prev = h('button', { type: 'button', class: 'btn secondary', 'data-act': 'prev', onclick: () => go(st.page - 1) }, icon('back'), h('span', null, 'Назад'));
  const next = h('button', { type: 'button', class: 'btn secondary', 'data-act': 'next', onclick: () => go(st.page + 1) }, h('span', null, 'Далі'), icon('fwd'));
  const pageInfo = h('span', { class: 'muted num' });
  const pager = h('div', { class: 'pager' }, prev, pageInfo, next);
  const per = h('select', { 'aria-label': 'Рядків на сторінці', title: 'Рядків на сторінці' }, PER.map((n) => h('option', { value: n }, `По ${n} на сторінці`)));
  per.value = String(st.per);
  per.addEventListener('change', () => set({ per: +per.value }));
  const foot = h('div', { class: 'lv-foot' }, count, pager, per);

  const root = h('section', { class: 'panel lv', 'aria-label': cfg.label }, bar, chipRows, table, emptyBox, foot);

  function update(push) {
    const [k, d] = st.sort.split(':'), [, get, type] = sorts[k], dir = d === 'asc' ? 1 : -1;
    const rows = items.filter((x) => match(x)).sort((a, b) => {
      const x = get(a) ?? '', y = get(b) ?? '';
      return dir * (type === 'text' ? String(x).localeCompare(String(y), 'uk') : x < y ? -1 : x > y ? 1 : 0);
    });
    const pages = Math.max(1, Math.ceil(rows.length / st.per));
    st.page = Math.min(st.page, pages);
    const from = (st.page - 1) * st.per, slice = rows.slice(from, from + st.per);
    sync.forEach((f) => f());
    sortSel.value = st.sort;
    const active = !!st.q.trim() || filters.some((f) => st[f.key]);
    reset.hidden = !active;
    table.hidden = foot.hidden = !rows.length;
    list.replaceChildren(...slice.map(rowEl));
    emptyBox.replaceChildren(rows.length ? '' : items.length
      ? empty('Нічого не знайдено за цими фільтрами.', 'search', h('button', { type: 'button', class: 'btn secondary', onclick: resetAll }, 'Скинути фільтри'))
      : empty(...cfg.empty));
    count.textContent = `Показано ${from + 1}–${from + slice.length} з ${rows.length}`;
    pager.hidden = pages < 2;
    pageInfo.textContent = `${st.page} / ${pages}`;
    prev.disabled = st.page <= 1;
    next.disabled = st.page >= pages;
    per.hidden = rows.length <= PER[0] && st.per === PER[0];
    if (cfg.onUpdate) cfg.onUpdate(rows);

    const p = new URLSearchParams();
    if (st.q.trim()) p.set('q', st.q.trim());
    for (const f of filters) if (st[f.key]) p.set(f.key, st[f.key]);
    if (st.sort !== cfg.sort) p.set('sort', st.sort);
    if (st.page > 1) p.set('page', st.page);
    if (st.per !== PER[0]) p.set('per', st.per);
    writeQuery(p, push);
  }
  update(false);
  return root;
}

const mgrFilter = (mgrs) => ({
  key: 'mgr', type: 'select', label: 'Менеджер',
  options: [['', 'Усі менеджери'], ...mgrs.map((m) => [String(m.id), m.name])],
  test: (x, v) => String(x.manager_id) === v,
});
const statusFilter = { key: 'st', type: 'chips', label: 'Статус', options: [['', 'Усі'], ...STATUS_ORDER.map((s) => [s, STATUS[s][0]])], test: (i, v) => i.status === v };
const invSorts = {
  id: ['№', (i) => i.id, 'num', ['спочатку старі', 'спочатку нові']],
  amount: ['Сума', (i) => i.amount, 'num'],
  remaining: ['Залишок', (i) => i.remaining, 'num'],
  due: ['Строк', (i) => i.due_date, 'date'],
  status: ['Статус', (i) => STATUS_ORDER.indexOf(i.status), 'num', ['за порядком', 'у зворотному порядку']],
};

// ---------- login ----------
function showLogin() {
  document.getElementById('bar').hidden = true;
  document.body.classList.remove('authed');
  document.querySelectorAll('dialog').forEach((d) => d.close());
  document.title = 'Вхід · Облік оплат';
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

// ---------- sheets ----------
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
    toast(`Клієнта «${c.name}» додано`);
    location.hash = `#/clients/${c.id}`;
  }));
}

// New invoice. Without a client, the sheet starts with a searchable list of the user's clients.
async function openInvoiceSheet(client) {
  const clients = client ? null : await api('GET', '/clients');
  const picker = [];
  if (!client) {
    const none = h('p', { class: 'muted pick-none', hidden: true }, 'Немає клієнта з такою назвою.');
    const opts = clients.map((c) => [c, h('label', { class: 'pick-opt' },
      h('input', { type: 'radio', name: 'client_id', value: c.id }),
      h('span', null, h('span', { class: 'name' }, c.name),
        h('span', { class: 'sub' }, [c.phone, me.role === 'owner' && c.manager_name].filter(Boolean).join(' · ') || '—')))]);
    const q = h('input', { type: 'search', placeholder: 'Пошук: назва або телефон', 'aria-label': 'Пошук клієнта', autocomplete: 'off' });
    q.addEventListener('input', () => {
      const s = q.value.trim().toLowerCase();
      let n = 0;
      for (const [c, el] of opts) { el.hidden = !!s && !`${c.name} ${c.phone || ''}`.toLowerCase().includes(s); n += !el.hidden; }
      none.hidden = n > 0;
    });
    picker.push(h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Клієнт'),
      h('label', { class: 'search' }, icon('search'), q),
      h('div', { class: 'pick', role: 'radiogroup', 'aria-label': 'Клієнт' }, opts.map((o) => o[1]), none)));
  }
  const mf = moneyField('Сума, ₴');
  const d = sheet(client ? `Новий рахунок: ${client.name}` : 'Новий рахунок', form({ class: 'stack' }, [
    ...picker,
    h('div', { class: 'pair' }, mf.el,
      field('Оплатити до', h('input', { name: 'due_date', type: 'date', required: true, value: addDays(7) }))),
    field('Статус', h('select', { name: 'status' },
      h('option', { value: 'issued' }, STATUS.issued[0]), h('option', { value: 'waiting' }, STATUS.waiting[0]))),
  ], 'Виставити рахунок', async (fd) => {
    const clientId = client ? client.id : Number(fd.get('client_id'));
    if (!clientId) throw new ApiError('Оберіть клієнта зі списку.');
    const amount = mf.check(true);
    if (amount == null) return mf.input.focus();
    if (!fd.get('due_date')) throw new ApiError('Вкажіть дату оплати.');
    const inv = await api('POST', '/invoices', { client_id: clientId, amount, due_date: fd.get('due_date'), status: fd.get('status') });
    d.close();
    toast(`Рахунок №${inv.id} на ${money(inv.amount)} виставлено`);
    location.hash = `#/invoices/${inv.id}`;
  }));
}

// ---------- views ----------
async function viewClients() {
  const isOwner = me.role === 'owner';
  const [clients, debtors, mgrs] = await Promise.all([api('GET', '/clients'), api('GET', '/debtors'), isOwner ? managers() : null]);
  const total = clients.reduce((s, c) => s + c.remaining_total, 0);
  const overdue = debtors.reduce((s, r) => s + r.remaining, 0);
  const late = new Map();
  for (const r of debtors) late.set(r.client_id, Math.max(late.get(r.client_id) || 0, r.days_overdue));

  page(
    header('Клієнти', {
      note: roleNote(),
      actions: h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-client', onclick: () => openClientSheet(isOwner, mgrs) }, icon('plus'), 'Додати клієнта'),
    }),
    h('div', { class: 'kpis' },
      kpi('Загалом до сплати', moneyBig(total), `${clients.filter((c) => c.remaining_total > 0).length} з ${clients.length} клієнтів мають залишок`),
      kpi('Прострочено', moneyBig(overdue), debtors.length ? `${debtors.length} ${invWord(debtors.length)} · ${late.size} ${plural(late.size, ['клієнт', 'клієнти', 'клієнтів'])}` : 'Прострочених немає', debtors.length ? 'bad' : ''),
      kpi('Клієнтів', String(clients.length), isOwner ? `${mgrs.length} ${plural(mgrs.length, ['менеджер', 'менеджери', 'менеджерів'])}` : 'Ваші клієнти')),
    listEngine({
      label: 'Список клієнтів',
      items: clients,
      search: (c) => `${c.name} ${c.phone || ''}`,
      searchPh: 'Пошук: назва або телефон',
      filters: [
        { key: 'f', type: 'chips', label: 'Показати', options: [['', 'Усі'], ['debt', 'З боргом'], ['late', 'З простроченням']], test: (c, v) => (v === 'debt' ? c.remaining_total > 0 : late.has(c.id)) },
        isOwner && mgrFilter(mgrs),
      ],
      sorts: {
        name: ['Клієнт', (c) => c.name, 'text'],
        mgr: isOwner && ['Менеджер', (c) => c.manager_name, 'text'],
        count: ['Рахунків', (c) => c.invoices_count, 'num'],
        remaining: ['Залишок', (c) => c.remaining_total, 'num'],
      },
      sort: 'name:asc',
      cls: 'dt-clients' + (isOwner ? ' own' : ''),
      cols: [['', null], ['Клієнт', 'name'], ['Телефон'], isOwner && ['Менеджер', 'mgr'], ['Рахунків', 'count', 'r'], ['Залишок', 'remaining', 'r']],
      empty: ['Клієнтів ще немає. Додайте першого кнопкою «Додати клієнта».', 'user'],
      row: (c) => {
        const days = late.get(c.id);
        return h('li', null,
          avatar(c.name),
          h('div', { class: 'cell-main' },
            h('a', { class: 'stretch name', href: `#/clients/${c.id}` }, c.name),
            h('span', { class: 'sub m' }, [c.phone, isOwner && c.manager_name].filter(Boolean).join(' · ') || '—')),
          h('span', { class: 'd muted num' }, c.phone || '—'),
          isOwner && h('span', { class: 'd' }, c.manager_name || '—'),
          h('span', { class: 'd r num muted' }, String(c.invoices_count)),
          h('div', { class: 'cell-end' },
            h('span', { class: 'amt num' + (c.remaining_total ? '' : ' zero') }, money(c.remaining_total)),
            days ? h('span', { class: 'sub late-sub ' + sevClass(days) }, `прострочено ${daysWord(days)}`)
              : h('span', { class: 'sub m' }, `${c.invoices_count} ${invWord(c.invoices_count)}`)));
      },
    }));
}

// One invoice row for both the Рахунки screen ({client, mgr}) and the client page ({prog}).
function invoiceRow({ client, mgr, prog }) {
  return (i) => {
    const [rel, relCls] = dueInfo(i);
    return h('li', null,
      h('div', { class: 'a-num' },
        h('a', { class: 'stretch name', href: `#/invoices/${i.id}` }, `Рахунок №${i.id}`),
        client && h('span', { class: 'sub m' }, [i.client_name, mgr && i.manager_name].filter(Boolean).join(' · ')),
        h('span', { class: 'sub num' + (client ? ' d' : '') }, `від ${fmtDate(i.created_at)}`)),
      client && h('span', { class: 'd name' }, i.client_name),
      mgr && h('span', { class: 'd', 'data-label': 'Менеджер' }, i.manager_name),
      h('div', { class: 'a-st' }, chip(i.status)),
      h('div', { class: 'a-due' }, h('span', { class: 'num' + (relCls === 'late' ? ' late' : '') }, fmtDate(i.due_date)), rel && h('span', { class: 'sub ' + relCls }, rel)),
      prog && h('div', { class: 'a-prog' }, progress(i.paid, i.amount, i.status), h('span', { class: 'sub num' }, `${money(i.paid)} з ${money(i.amount)}`)),
      h('span', { class: 'a-amt d r num muted' }, money(i.amount)),
      h('div', { class: 'a-rem r' },
        h('span', { class: 'amt num' + (i.remaining && i.status !== 'refund' ? '' : ' zero') }, money(i.remaining)),
        !prog && i.paid > 0 && i.remaining > 0 && h('span', { class: 'sub num' }, `з ${money(i.amount)}`)));
  };
}

async function viewInvoices() {
  const isOwner = me.role === 'owner';
  const [invoices, mgrs] = await Promise.all([api('GET', '/invoices'), isOwner ? managers() : null]);
  page(
    header('Рахунки', {
      note: roleNote(),
      actions: h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-invoice', onclick: () => openInvoiceSheet() }, icon('plus'), 'Виставити рахунок'),
    }),
    listEngine({
      label: 'Список рахунків',
      items: invoices,
      search: (i) => `№${i.id} ${i.client_name}`,
      searchPh: 'Пошук: клієнт або №',
      filters: [statusFilter, { key: 'late', type: 'toggle', label: 'Лише прострочені', test: isOverdue }, isOwner && mgrFilter(mgrs)],
      sorts: { ...invSorts, client: ['Клієнт', (i) => i.client_name, 'text'] },
      sort: 'id:desc',
      cls: 'dt-invs' + (isOwner ? ' own' : ''),
      cols: [['Рахунок', 'id'], ['Клієнт', 'client'], isOwner && ['Менеджер'], ['Статус', 'status'], ['Строк', 'due'], ['Сума', 'amount', 'r'], ['Залишок', 'remaining', 'r']],
      empty: ['Рахунків ще немає. Виставте перший кнопкою «Виставити рахунок».', 'file'],
      row: invoiceRow({ client: true, mgr: isOwner }),
    }));
}

// The one thing to do next on a client, in plain words.
function nextStep(invoices) {
  const byDue = (a, b) => a.due_date.localeCompare(b.due_date);
  const late = invoices.filter(isOverdue).sort(byDue);
  if (late.length) {
    const w = late[0], d = daysWord(-daysFrom(w.due_date));
    return ['bad', late.length === 1
      ? `Є прострочений рахунок №${w.id} (${d}): внесіть оплату або зверніться до клієнта.`
      : `Прострочено ${late.length} ${invWord(late.length)}, найдавніший №${w.id} (${d}): внесіть оплату або зверніться до клієнта.`, w.id];
  }
  if (!invoices.length) return ['', 'Рахунків ще немає: виставте перший кнопкою «Виставити рахунок».'];
  const open = invoices.filter(isOpen).sort(byDue)[0];
  if (open) {
    const d = daysFrom(open.due_date);
    return ['', `Найближча оплата: рахунок №${open.id}, ${money(open.remaining)} до ${fmtDate(open.due_date)} (${d ? 'через ' + daysWord(d) : 'сьогодні'}).`, open.id];
  }
  return ['ok', 'Усі рахунки закрито, боргу немає.'];
}

async function viewClient(id) {
  const isOwner = me.role === 'owner';
  const [{ client, invoices }, mgrs] = await Promise.all([api('GET', `/clients/${id}`), isOwner ? managers() : null]);
  const live = invoices.filter((i) => i.status !== 'refund');
  const remaining = live.reduce((s, i) => s + i.remaining, 0);
  const paid = live.reduce((s, i) => s + i.paid, 0);
  const withRest = live.filter((i) => i.remaining > 0).length;
  const lateList = invoices.filter(isOverdue);
  const lateSum = lateList.reduce((s, i) => s + i.remaining, 0);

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

  const [tone, text, invId] = nextStep(invoices);
  page(
    header(client.name, {
      crumbs: [[crumbHref('/clients'), 'Клієнти']],
      lead: avatar(client.name, 'lg'),
      sub: h('span', { class: 'meta' },
        client.phone ? h('a', { href: telHref(client.phone), class: 'tel', title: `Подзвонити ${client.phone}` }, icon('phone'), client.phone) : h('span', null, 'Телефон не вказано'),
        h('span', null, `Менеджер: ${client.manager_name || '—'}`)),
      actions: [
        isOwner && h('button', { type: 'button', class: 'btn secondary', onclick: openReassign }, 'Змінити менеджера'),
        h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-invoice', onclick: () => openInvoiceSheet(client) }, icon('plus'), 'Виставити рахунок'),
      ],
    }),
    h('p', { class: 'next ' + tone }, icon(tone === 'bad' ? 'alert' : tone === 'ok' ? 'check' : 'info'),
      h('span', null, h('strong', null, 'Що далі: '), text, invId && ' ', invId && h('a', { href: `#/invoices/${invId}` }, `Відкрити №${invId}`))),
    h('div', { class: 'kpis' },
      kpi('До сплати', moneyBig(remaining), `${withRest} ${invWord(withRest)} із залишком`),
      kpi('Прострочено', moneyBig(lateSum), lateList.length ? `${lateList.length} ${invWord(lateList.length)}` : 'Усе вчасно', lateList.length ? 'bad' : ''),
      kpi('Сплачено', moneyBig(paid), `${invoices.length} ${invWord(invoices.length)} усього`)),
    listEngine({
      label: 'Рахунки клієнта',
      title: 'Рахунки',
      items: invoices,
      filters: [{ ...statusFilter, hideZero: true }],
      sorts: invSorts,
      sort: 'id:desc',
      cls: 'dt-inv',
      cols: [['Рахунок', 'id'], ['Статус', 'status'], ['Строк', 'due'], ['Оплата'], ['Сума', 'amount', 'r'], ['Залишок', 'remaining', 'r']],
      empty: ['Рахунків ще немає. Виставте перший кнопкою «Виставити рахунок».', 'file'],
      row: invoiceRow({ prog: true }),
    }));
}

function statusLegend() {
  return h('details', { class: 'legend' },
    h('summary', null, icon('info'), 'Що означають статуси'),
    h('dl', null, STATUS_ORDER.map((s) => h('div', null, h('dt', null, chip(s)), h('dd', null, STATUS_HELP[s])))));
}

async function viewInvoice(id) {
  const inv = await api('GET', `/invoices/${id}`);
  const isOwner = me.role === 'owner';
  const sec = route.section;
  const crumbs = !sec || sec === 'clients'
    ? [[crumbHref('/clients'), 'Клієнти'], [crumbHref(`/clients/${inv.client_id}`), inv.client_name]]
    : [[crumbHref('/' + sec), SECTIONS[sec]]];

  // Manual statuses the server accepts, and plain reasons for what is missing.
  const options = [], why = [];
  if (inv.status === 'refund' && !isOwner) why.push('Рахунок у статусі «Повернення» змінює лише власник.');
  else {
    if (inv.paid === 0) options.push('issued', 'waiting');
    else why.push('Вручну статус не змінюється, коли вже є оплати: він рахується з оплат.');
    if (isOwner) options.push('refund');
    else why.push('«Повернення» ставить лише власник.');
  }
  const choices = options.filter((s) => s !== inv.status);
  const statusCard = h('section', { class: 'card st-card' },
    h('h2', null, 'Статус'),
    h('div', { class: 'st-now' }, chip(inv.status), h('p', { class: 'muted' }, STATUS_HELP[inv.status])),
    choices.length > 0 && form({ id: 'status-form', class: 'stack' }, [
      field('Змінити на', h('select', { name: 'status' }, choices.map((s) => h('option', { value: s }, STATUS[s][0])))),
    ], 'Зберегти статус', async (fd) => {
      const s = fd.get('status');
      if (s === 'refund' && !(await confirmDialog('Позначити як повернення?', 'Рахунок зникне зі списку боржників, оплати на нього більше не прийматимуться.', 'Так, повернення'))) return;
      await api('PATCH', `/invoices/${inv.id}`, { status: s });
      toast(`Статус змінено на «${STATUS[s][0]}»`);
      route();
    }, 'secondary'),
    why.map((t) => h('p', { class: 'why' }, icon('info'), t)),
    statusLegend());

  let payCard;
  if (inv.status !== 'refund' && inv.remaining > 0) {
    const mf = moneyField('Сума, ₴', {
      max: inv.remaining,
      hint: `Макс. ${money(inv.remaining)}. Можна вносити частинами.`,
      extra: h('button', {
        type: 'button', class: 'btn secondary',
        onclick: () => { mf.input.value = (inv.remaining / 100).toFixed(2).replace('.', ','); mf.check(); mf.input.focus(); },
      }, 'Уся сума'),
    });
    payCard = h('section', { class: 'card' },
      h('h2', null, 'Внести оплату'),
      form({ id: 'pay-form', class: 'stack' }, [
        mf.el,
        field('Дата оплати', h('input', { name: 'paid_at', type: 'date', value: today(), max: today() })),
      ], 'Внести оплату', async (fd) => {
        const amount = mf.check(true);
        if (amount == null) return mf.input.focus();
        const body = { amount };
        if (fd.get('paid_at')) body.paid_at = fd.get('paid_at');
        const res = await api('POST', `/invoices/${inv.id}/payments`, body);
        toast(res.remaining ? `Внесено ${money(amount)}. Залишок ${money(res.remaining)}.` : `Внесено ${money(amount)}. Рахунок оплачено повністю.`);
        await route();
        const next = main.querySelector('#pay-form [name=amount]') || main.querySelector('#remaining');
        if (next) next.focus();
      }));
  } else {
    payCard = h('section', { class: 'card note' }, inv.status === 'refund'
      ? h('p', null, icon('info'), 'Рахунок у статусі «Повернення». Оплати на нього не приймаються.')
      : h('p', null, icon('check'), 'Рахунок оплачено повністю.'));
  }

  const [rel, relCls] = dueInfo(inv);
  const payments = (inv.payments || []).slice().reverse();
  const pct = inv.amount ? Math.round((inv.paid / inv.amount) * 100) : 0;

  page(
    header(`Рахунок №${inv.id}`, { crumbs }),
    h('div', { class: 'inv-grid' },
      h('section', { class: 'card inv-sum', 'aria-label': 'Підсумок рахунку' },
        h('div', { class: 'inv-top' }, chip(inv.status),
          h('span', { class: relCls === 'late' ? 'late' : 'muted' }, `Строк ${fmtDate(inv.due_date)}${rel ? ' · ' + rel : ''}`)),
        h('span', { class: 'kpi-label' }, 'Залишок'),
        moneyBig(inv.remaining, { id: 'remaining', tabindex: '-1', class: 'money big' + (inv.remaining ? '' : ' zero') }),
        progress(inv.paid, inv.amount, inv.status),
        h('p', { class: 'prog-legend num' }, h('span', null, `Сплачено ${money(inv.paid)}`), h('span', null, `${pct}% з ${money(inv.amount)}`)),
        h('dl', { class: 'facts' },
          h('div', null, h('dt', null, 'Клієнт'), h('dd', null, h('a', { href: `#/clients/${inv.client_id}` }, inv.client_name))),
          h('div', null, h('dt', null, 'Менеджер'), h('dd', null, inv.manager_name || '—')),
          h('div', null, h('dt', null, 'Сума'), h('dd', { class: 'num' }, money(inv.amount))),
          h('div', null, h('dt', null, 'Виставлено'), h('dd', { class: 'num' }, fmtDate(inv.created_at))))),
      h('div', { class: 'inv-side' }, payCard, statusCard),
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
  // Phones are not in the debtors payload: one /api/clients call, mapped by client_id.
  const [rows, mgrs, clients] = await Promise.all([api('GET', '/debtors'), isOwner ? managers() : null, api('GET', '/clients')]);
  const phones = new Map(clients.map((c) => [c.id, c.phone]));
  const kpis = h('div', { class: 'kpis' });
  const bucket = { '1-7': (d) => d <= 7, '8-30': (d) => d > 7 && d <= 30, '30+': (d) => d > 30 };

  page(
    header('Хто не оплатив', { sub: 'Прострочені рахунки із залишком.', note: roleNote() }),
    kpis,
    listEngine({
      label: 'Боржники',
      items: rows,
      search: (r) => `№${r.invoice_id} ${r.client_name}`,
      searchPh: 'Пошук: клієнт або №',
      filters: [
        { key: 'b', type: 'chips', label: 'Прострочка', options: [['', 'Усі'], ['1-7', '1–7 днів'], ['8-30', '8–30 днів'], ['30+', '30+ днів']], test: (r, v) => bucket[v](r.days_overdue) },
        isOwner && mgrFilter(mgrs),
      ],
      sorts: {
        days: ['Прострочка', (r) => r.days_overdue, 'num', ['спочатку найменша', 'спочатку найбільша']],
        remaining: ['Залишок', (r) => r.remaining, 'num'],
        client: ['Клієнт', (r) => r.client_name, 'text'],
        due: ['Строк', (r) => r.due_date, 'date'],
      },
      sort: 'days:desc',
      cls: 'dt-debt' + (isOwner ? ' own' : ''),
      cols: [['Клієнт', 'client'], isOwner && ['Менеджер'], ['Строк', 'due'], ['Прострочка', 'days'], ['Залишок', 'remaining', 'r'], ['', null]],
      empty: ['Усі розрахувались. Боржників немає.', 'check'],
      onUpdate: (list) => {
        const worst = list.reduce((w, r) => (!w || r.days_overdue > w.days_overdue ? r : w), null);
        kpis.replaceChildren(
          kpi('Боржників', String(new Set(list.map((r) => r.client_id)).size), `${list.length} ${invWord(list.length)}`),
          kpi('Сума боргу', moneyBig(list.reduce((s, r) => s + r.remaining, 0)), list.length < rows.length ? 'за обраними фільтрами' : 'усі прострочені', list.length ? 'bad' : ''),
          kpi('Найдовша прострочка', worst ? daysWord(worst.days_overdue) : '—', worst ? worst.client_name : 'Немає', worst ? sevClass(worst.days_overdue) : ''));
      },
      row: (r) => {
        const sev = sevClass(r.days_overdue);
        const bar = h('span', { class: 'sevbar ' + sev, 'aria-hidden': 'true' }, h('span'));
        bar.firstChild.style.width = Math.max(6, Math.min(100, (r.days_overdue / 60) * 100)) + '%';
        const phone = phones.get(r.client_id);
        return h('li', null,
          h('div', { class: 'b-cl' },
            h('a', { class: 'stretch name', href: `#/invoices/${r.invoice_id}` }, r.client_name),
            h('span', { class: 'sub num' }, `Рахунок №${r.invoice_id}`, h('span', { class: 'm' }, ` · строк\u00a0${fmtDate(r.due_date)}`), isOwner && h('span', { class: 'm' }, ` · ${r.manager_name}`))),
          isOwner && h('span', { class: 'd', 'data-label': 'Менеджер' }, r.manager_name),
          h('span', { class: 'd num muted' }, fmtDate(r.due_date)),
          h('div', { class: 'b-sev' }, h('span', { class: 'sev ' + sev }, `прострочено ${daysWord(r.days_overdue)}`), bar),
          h('div', { class: 'b-rem r' }, h('span', { class: 'amt num' }, money(r.remaining)),
            r.paid ? h('span', { class: 'sub num' }, `з ${money(r.amount)}`) : null),
          h('div', { class: 'b-call' }, phone
            ? h('a', { class: 'btn call', href: telHref(phone), title: `Подзвонити ${phone}`, 'aria-label': `Подзвонити: ${r.client_name}, ${phone}` },
                icon('phone'), h('span', null, 'Подзвонити'))
            : h('span', { class: 'muted sub' }, 'Телефон не вказано')));
      },
    }));
}

function skeleton() {
  return h('div', { class: 'skel', 'aria-hidden': 'true' },
    h('span', { class: 'sk w30' }),
    h('div', { class: 'kpis' }, [1, 2, 3].map(() => h('span', { class: 'sk kpi-sk' }))),
    h('span', { class: 'sk block' }));
}

// ---------- router ----------
const ROUTES = [
  [/^\/clients$/, viewClients, 'clients'],
  [/^\/clients\/(\d+)$/, viewClient, 'clients'],
  [/^\/invoices$/, viewInvoices, 'invoices'],
  [/^\/invoices\/(\d+)$/, viewInvoice, null], // parent section = where the user came from
  [/^\/debtors$/, viewDebtors, 'debtors'],
];

async function route() {
  if (!me) return showLogin();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  const [path] = hashParts();
  const hit = ROUTES.find(([re]) => re.test(path));
  if (!hit) { location.hash = '#/clients'; return; }
  route.cur = last[path] = location.hash;
  if (hit[2]) route.section = hit[2];
  const tab = route.section || 'clients';
  document.querySelectorAll('[data-tab]').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  main.setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => main.replaceChildren(skeleton()), 150);
  try {
    await hit[1](...path.match(hit[0]).slice(1));
    const h1 = main.querySelector('h1');
    if (h1 && route.moved) h1.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (ex) {
    if (me) page(header('Не вдалося відкрити', { crumbs: [['#/clients', 'Клієнти']] }), h('p', { class: 'err' }, ex.message));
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
// Back/forward over list states fires popstate (and maybe hashchange); route once per new hash.
const onNav = () => { if (me && location.hash !== route.cur) route(); };
window.addEventListener('hashchange', onNav);
window.addEventListener('popstate', onNav);

(async () => {
  try { me = (await api('GET', '/me')).user; start(); }
  catch { if (!me) showLogin(); }
})();
