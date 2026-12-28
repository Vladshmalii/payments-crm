'use strict';
// Mini-CRM frontend: vanilla JS, hash routing, DOM built only via createElement/textContent (no innerHTML with data).

const main = document.getElementById('main');
const STATUS = {
  issued: 'Виставлено',
  waiting: 'Очікуємо',
  partial: 'Частково оплачено',
  paid: 'Оплачено',
  refund: 'Повернення',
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
  filter: 'M3 6h18M7 12h10M10 18h4',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3',
  back: 'M15 18l-6-6 6-6',
  fwd: 'M9 18l6-6-6-6',
  x: 'M18 6 6 18M6 6l12 12',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z',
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
const moneyShort = (kop) => money(kop).replace(',00', ''); // summary line only; tables keep kopiykas so digits align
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
const isOpen = (i) => i.remaining > 0 && !['paid', 'refund'].includes(i.status);
const isOverdue = (i) => isOpen(i) && i.due_date < today();
const roleNote = () => (me.role === 'owner' ? 'Ви бачите всіх менеджерів.' : 'Ви бачите лише своїх клієнтів і рахунки.');

// How urgent the due date is: "27 днів" (overdue) / "строк сьогодні" / "через 5 днів".
function dueInfo(i) {
  if (isOverdue(i)) return [daysWord(-daysFrom(i.due_date)), 'late'];
  if (!isOpen(i)) return ['', ''];
  const d = daysFrom(i.due_date);
  return [d === 0 ? 'строк сьогодні' : `через ${daysWord(d)}`, d <= 3 ? 'soon' : ''];
}

const chip = (status) => h('span', { class: `chip s-${status}` }, STATUS[status] || status);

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
  t.textContent = msg;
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
    hint && h('p', { class: 'field-hint', id: id + '-h' }, hint), err);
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

function header(title, { crumbs, note, action } = {}) {
  document.title = `${title} · Облік оплат`;
  return h('div', { class: 'ph' },
    crumbs && h('nav', { class: 'crumbs', 'aria-label': 'Ви тут' },
      h('ol', null, crumbs.map(([href, label]) => h('li', null, h('a', { href }, label))), h('li', { 'aria-current': 'page' }, title))),
    h('div', { class: 'ph-row' },
      h('div', { class: 'ph-text' }, h('h1', { tabindex: '-1' }, title), note && h('p', { class: 'ph-role' }, note)),
      action));
}

// One summary line per screen: [label, value, class?]
const summary = (items) => items.map(([label, value, cls]) => h('span', { class: 'kpi ' + (cls || '') }, label + ' ', h('span', { class: 'kpi-val' }, value)));
const overdueItem = (sum, n) => ['Прострочено', n ? `${moneyShort(sum)} (${n})` : 'немає', n ? 'bad' : ''];
const sumRest = (list) => list.reduce((s, x) => s + x.remaining, 0);

const empty = (text, action) => h('div', { class: 'empty' }, h('p', null, text), action);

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
// cfg: { label, title?, items, search?: x => text, searchPh, filters: [{key, type: chips|select|toggle, label, options?, test, more?}],
//        sorts: {key: [label, getter, 'text'|'num'|'date', words?]}, sort: 'key:dir', cols: [[label, sortKey?, cls?]], cls, row, empty, onUpdate: rows => {} }
const PER = [10, 25, 50];
const SORT_WORDS = { text: ['А → Я', 'Я → А'], num: ['спочатку менші', 'спочатку більші'], date: ['спочатку ранні', 'спочатку пізні'] };

// Desktop keeps filters in the toolbar (except `more` ones); narrower screens keep all of them in the filter panel.
const wide = matchMedia('(min-width: 1024px)');
let placeFilters = () => {};
wide.addEventListener('change', () => placeFilters());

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
  const bar = h('div', { class: 'lv-bar', hidden: !items.length }, cfg.title && h('h2', null, cfg.title));
  let input;
  if (search) {
    input = h('input', { type: 'search', value: st.q, placeholder: cfg.searchPh, 'aria-label': cfg.searchPh, autocomplete: 'off', enterkeyhint: 'search' });
    let t;
    input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => set({ q: input.value }, false), 200); });
    bar.append(h('label', { class: 'search' }, icon('search'), input));
  }
  const group = (label, el) => h('div', { class: 'fg' }, h('span', { class: 'fg-l', 'aria-hidden': 'true' }, label), el);
  const controls = filters.map((f) => {
    if (f.type === 'select') {
      const s = h('select', { 'aria-label': f.label, title: f.label, 'data-f': f.key }, f.options.map(([v, l]) => h('option', { value: v }, l)));
      s.addEventListener('change', () => set({ [f.key]: s.value }));
      sync.push(() => { s.value = st[f.key]; });
      return group(f.label, s);
    }
    if (f.type === 'toggle') {
      const c = h('input', { type: 'checkbox', 'data-f': f.key });
      c.addEventListener('change', () => set({ [f.key]: c.checked ? '1' : '' }));
      sync.push(() => { c.checked = !!st[f.key]; });
      return h('label', { class: 'toggle' }, c, f.label);
    }
    // segmented bar with counts; a count ignores its own filter but respects all others
    const btns = f.options.map(([v, l]) => {
      const n = h('span', { class: 'n' });
      return { v, n, b: h('button', { type: 'button', class: 'fchip', 'data-v': v, onclick: () => set({ [f.key]: v }) }, l, n) };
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
    return group(f.label, h('div', { class: 'chips', role: 'group', 'aria-label': f.label, 'data-f': f.key }, btns.map((x) => x.b)));
  });
  // two-line rows have no column headers: sorting lives in the panel too
  const sortSel = h('select', { 'aria-label': 'Сортування', 'data-sort': '' },
    Object.entries(sorts).flatMap(([k, [label, , type, words]]) =>
      ['asc', 'desc'].map((d, i) => h('option', { value: `${k}:${d}` }, `${label}: ${(words || SORT_WORDS[type])[i]}`))));
  sortSel.addEventListener('change', () => set({ sort: sortSel.value }));
  const sortGroup = group('Сортування', sortSel);

  const resetAll = () => { if (input) input.value = ''; set(Object.fromEntries([['q', ''], ...filters.map((f) => [f.key, ''])])); };
  const reset = h('button', { type: 'button', class: 'btn ghost', 'data-act': 'reset', title: 'Скинути фільтри', onclick: resetAll }, icon('x'), 'Скинути');
  const show = h('button', { type: 'button', class: 'btn primary', onclick: () => panel.close() });
  const btns = h('div', { class: 'fbtns' }, show);
  const fields = h('div', { class: 'stack' });
  const panel = h('dialog', { class: 'fpanel', 'aria-label': 'Фільтри й сортування' }, fields);
  panel.addEventListener('click', (e) => { // outside the box = backdrop; clicks on native select options report 0,0
    const r = panel.getBoundingClientRect();
    if (e.target === panel && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right)) panel.close();
  });
  const badge = h('span', { class: 'n' });
  const opener = h('button', {
    type: 'button', class: 'btn secondary fopen', 'data-act': 'filters', 'aria-haspopup': 'dialog',
    onclick: () => {
      const r = opener.getBoundingClientRect();
      panel.style.top = r.bottom + scrollY + 4 + 'px';
      panel.style.right = document.documentElement.clientWidth - r.right + 'px';
      panel.showModal();
    },
  }, icon('filter'), 'Фільтри', badge);
  const inPanel = (f) => !wide.matches || f.more;
  const place = () => {
    if (panel.open) panel.close();
    controls.forEach((c, i) => (inPanel(filters[i]) ? fields : bar).append(c));
    fields.append(sortGroup, btns);
    if (wide.matches) bar.append(opener, reset); else { bar.append(opener); btns.prepend(reset); }
    opener.hidden = !filters.some(inPanel);
  };
  place();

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
  const count = h('p', { class: 'lv-count', role: 'status' });
  const go = (p) => { set({ page: p }); if (root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' }); };
  const prev = h('button', { type: 'button', class: 'btn secondary', 'data-act': 'prev', 'aria-label': 'Попередня сторінка', onclick: () => go(st.page - 1) }, icon('back'), h('span', null, 'Назад'));
  const next = h('button', { type: 'button', class: 'btn secondary', 'data-act': 'next', 'aria-label': 'Наступна сторінка', onclick: () => go(st.page + 1) }, h('span', null, 'Далі'), icon('fwd'));
  const pageInfo = h('span');
  const pager = h('div', { class: 'pager' }, prev, pageInfo, next);
  const per = h('select', { 'aria-label': 'Рядків на сторінці', title: 'Рядків на сторінці' }, PER.map((n) => h('option', { value: n }, `По ${n}`)));
  per.value = String(st.per);
  per.addEventListener('change', () => set({ per: +per.value }));
  const foot = h('div', { class: 'lv-foot' }, count, pager, per);

  const root = h('section', { class: 'panel lv', 'aria-label': cfg.label }, bar, panel, table, emptyBox, foot);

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
    const n = filters.filter((f) => inPanel(f) && st[f.key]).length;
    badge.textContent = String(n);
    badge.hidden = !n;
    show.textContent = `Показати (${rows.length})`;
    table.hidden = foot.hidden = !rows.length;
    list.replaceChildren(...slice.map(rowEl));
    emptyBox.replaceChildren(rows.length ? '' : items.length
      ? empty('Нічого не знайдено за цими фільтрами.', h('button', { type: 'button', class: 'btn secondary', onclick: resetAll }, 'Скинути фільтри'))
      : empty(cfg.empty));
    count.textContent = `Показано ${from + 1}–${from + slice.length} з ${rows.length}`;
    pager.hidden = pages < 2;
    pageInfo.textContent = `${st.page} / ${pages}`;
    prev.disabled = st.page <= 1;
    next.disabled = st.page >= pages;
    per.hidden = rows.length <= PER[0] && st.per === PER[0];
    cfg.onUpdate(rows);

    const p = new URLSearchParams();
    if (st.q.trim()) p.set('q', st.q.trim());
    for (const f of filters) if (st[f.key]) p.set(f.key, st[f.key]);
    if (st.sort !== cfg.sort) p.set('sort', st.sort);
    if (st.page > 1) p.set('page', st.page);
    if (st.per !== PER[0]) p.set('per', st.per);
    writeQuery(p, push);
  }
  update(false);
  placeFilters = () => { place(); update(false); };
  return root;
}

const mgrFilter = (mgrs) => ({
  key: 'mgr', type: 'select', label: 'Менеджер',
  options: [['', 'Усі менеджери'], ...mgrs.map((m) => [String(m.id), m.name])],
  test: (x, v) => String(x.manager_id) === v,
});
const statusFilter = { key: 'st', type: 'chips', label: 'Статус', options: [['', 'Усі'], ...STATUS_ORDER.map((s) => [s, STATUS[s]])], test: (i, v) => i.status === v };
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
      h('h1', null, 'Облік оплат'),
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
      h('option', { value: 'issued' }, STATUS.issued), h('option', { value: 'waiting' }, STATUS.waiting))),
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
  const late = new Map();
  for (const r of debtors) late.set(r.client_id, Math.max(late.get(r.client_id) || 0, r.days_overdue));

  const sums = h('p', { class: 'kpis' });
  page(
    header('Клієнти', {
      note: roleNote(),
      action: h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-client', onclick: () => openClientSheet(isOwner, mgrs) }, 'Додати клієнта'),
    }),
    sums,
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
        late: ['Прострочка', (c) => late.get(c.id) || 0, 'num'],
      },
      sort: 'name:asc',
      cls: 'dt-clients' + (isOwner ? ' own' : ''),
      cols: [['Клієнт', 'name'], ['Телефон'], isOwner && ['Менеджер', 'mgr'], ['Рахунків', 'count', 'r'], ['Залишок', 'remaining', 'r'], ['Прострочка', 'late', 'r']],
      empty: 'Клієнтів ще немає. Додайте першого кнопкою «Додати клієнта».',
      onUpdate: (list) => {
        const ids = new Set(list.map((c) => c.id)), od = debtors.filter((r) => ids.has(r.client_id));
        sums.replaceChildren(...summary([
          ['До сплати', moneyShort(list.reduce((s, c) => s + c.remaining_total, 0))],
          overdueItem(sumRest(od), od.length),
          ['Клієнтів', String(list.length), 'd']]));
      },
      row: (c) => {
        const days = late.get(c.id);
        return h('li', null,
          h('a', { class: 'stretch', href: `#/clients/${c.id}` }, c.name),
          h('span', { class: 'd muted' }, c.phone || '—'),
          isOwner && h('span', { class: 'd muted' }, c.manager_name || '—'),
          h('span', { class: 'd r muted' }, String(c.invoices_count)),
          h('span', { class: 'cell-end r' }, h('span', { class: 'amt' + (c.remaining_total ? '' : ' zero') }, money(c.remaining_total))),
          h('span', { class: 'd r late' }, days ? daysWord(days) : ''),
          h('span', { class: 'm' }, [c.phone, isOwner && c.manager_name].filter(Boolean).join(' · ') || 'Телефон не вказано'),
          h('span', { class: 'm r' + (days ? ' sev' : '') }, days ? daysWord(days) : `${c.invoices_count} ${invWord(c.invoices_count)}`));
      },
    }));
}

// One invoice row for the Рахунки screen ({client, mgr}) and the client page.
function invoiceRow({ client, mgr } = {}) {
  return (i) => {
    const [rel, relCls] = dueInfo(i), href = `#/invoices/${i.id}`;
    return h('li', null,
      client && h('span', { class: 'd muted' }, `№${i.id}`),
      client
        ? h('a', { class: 'stretch', href, 'aria-label': `Рахунок №${i.id}, ${i.client_name}` }, i.client_name)
        : h('a', { class: 'stretch', href }, `Рахунок №${i.id}`),
      mgr && h('span', { class: 'd muted' }, i.manager_name),
      h('span', { class: 'd' }, chip(i.status)),
      h('span', { class: 'd' }, h('span', { class: 'muted' }, fmtDate(i.due_date)), rel && ' ', rel && relCls && h('span', { class: relCls }, relCls === 'late' ? rel : rel.replace('строк ', ''))),
      h('span', { class: 'd r muted' }, money(i.amount)),
      h('span', { class: 'a-rem r' }, h('span', { class: 'amt' + (isOpen(i) ? '' : ' zero') }, money(i.remaining)),
        i.status === 'partial' && progress(i.paid, i.amount, i.status)),
      h('span', { class: 'm' }, chip(i.status), client && ` · №${i.id}`, mgr && ` · ${i.manager_name}`),
      h('span', { class: 'm r' }, relCls ? h('span', { class: relCls }, rel) : isOpen(i) ? `до ${fmtDate(i.due_date)}` : `з ${money(i.amount)}`));
  };
}

async function viewInvoices() {
  const isOwner = me.role === 'owner';
  const [invoices, mgrs] = await Promise.all([api('GET', '/invoices'), isOwner ? managers() : null]);
  const sums = h('p', { class: 'kpis' });
  page(
    header('Рахунки', {
      note: roleNote(),
      action: h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-invoice', onclick: () => openInvoiceSheet() }, 'Виставити рахунок'),
    }),
    sums,
    listEngine({
      label: 'Список рахунків',
      items: invoices,
      search: (i) => `№${i.id} ${i.client_name}`,
      searchPh: 'Пошук: клієнт або №',
      filters: [statusFilter, { key: 'late', type: 'toggle', label: 'Лише прострочені', test: isOverdue, more: true }, isOwner && { ...mgrFilter(mgrs), more: true }],
      sorts: { ...invSorts, client: ['Клієнт', (i) => i.client_name, 'text'] },
      sort: 'id:desc',
      cls: 'dt-invs' + (isOwner ? ' own' : ''),
      cols: [['№', 'id'], ['Клієнт', 'client'], isOwner && ['Менеджер'], ['Статус', 'status'], ['Строк', 'due'], ['Сума', 'amount', 'r'], ['Залишок', 'remaining', 'r']],
      empty: 'Рахунків ще немає. Виставте перший кнопкою «Виставити рахунок».',
      onUpdate: (list) => {
        const od = list.filter(isOverdue);
        sums.replaceChildren(...summary([['До сплати', moneyShort(sumRest(list.filter(isOpen)))], overdueItem(sumRest(od), od.length), ['Рахунків', String(list.length), 'd']]));
      },
      row: invoiceRow({ client: true, mgr: isOwner }),
    }));
}

const facts = (rows) => h('dl', { class: 'facts' }, rows.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));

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
  const lateList = invoices.filter(isOverdue);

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
      action: h('button', { type: 'button', class: 'btn primary', 'data-act': 'add-invoice', onclick: () => openInvoiceSheet(client) }, 'Виставити рахунок'),
    }),
    h('section', { class: 'card cl-sum', 'aria-label': 'Підсумок клієнта' },
      h('div', null, h('span', { class: 'big-l' }, 'До сплати'), h('span', { class: 'big' + (remaining ? '' : ' zero') }, money(remaining))),
      facts([
        ['Прострочено', lateList.length ? h('span', { class: 'late' }, `${money(sumRest(lateList))} (${lateList.length})`) : 'немає'],
        ['Телефон', client.phone ? h('a', { href: telHref(client.phone), title: `Подзвонити ${client.phone}` }, client.phone) : '—'],
        ['Сплачено', money(paid)],
        ['Менеджер', [client.manager_name || '—', isOwner && h('button', { type: 'button', class: 'link', 'aria-label': 'Змінити менеджера', onclick: openReassign }, 'Змінити')]],
      ]),
      h('p', { class: 'next ' + tone }, text, invId && ' ', invId && h('a', { href: `#/invoices/${invId}` }, `Відкрити №${invId}`))),
    listEngine({
      label: 'Рахунки клієнта',
      title: 'Рахунки',
      items: invoices,
      filters: [{ ...statusFilter, hideZero: true }],
      sorts: invSorts,
      sort: 'id:desc',
      cls: 'dt-inv',
      cols: [['Рахунок', 'id'], ['Статус', 'status'], ['Строк', 'due'], ['Сума', 'amount', 'r'], ['Залишок', 'remaining', 'r']],
      empty: 'Рахунків ще немає. Виставте перший кнопкою «Виставити рахунок».',
      onUpdate: () => {},
      row: invoiceRow(),
    }));
}

function statusLegend() {
  return h('details', { class: 'legend' },
    h('summary', null, 'Що означають статуси'),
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
  const statusCard = h('section', { class: 'st-card' },
    h('h2', null, 'Статус'),
    choices.length > 0 && form({ id: 'status-form', class: 'stack' }, [
      field('Змінити на', h('select', { name: 'status' }, choices.map((s) => h('option', { value: s }, STATUS[s])))),
    ], 'Зберегти статус', async (fd) => {
      const s = fd.get('status');
      if (s === 'refund' && !(await confirmDialog('Позначити як повернення?', 'Рахунок зникне зі списку боржників, оплати на нього більше не прийматимуться.', 'Так, повернення'))) return;
      await api('PATCH', `/invoices/${inv.id}`, { status: s });
      toast(`Статус змінено на «${STATUS[s]}»`);
      route();
    }, 'secondary'),
    why.map((t) => h('p', { class: 'why' }, t)),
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
    payCard = h('section', null,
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
    payCard = h('section', null, h('p', { class: 'muted' }, inv.status === 'refund'
      ? 'Рахунок у статусі «Повернення». Оплати на нього не приймаються.'
      : 'Рахунок оплачено повністю.'));
  }

  const [rel, relCls] = dueInfo(inv);
  const payments = (inv.payments || []).slice().reverse();
  const pct = inv.amount ? Math.round((inv.paid / inv.amount) * 100) : 0;

  page(
    header(`Рахунок №${inv.id}`, { crumbs }),
    h('div', { class: 'inv-grid' },
      h('section', { class: 'card inv-sum', 'aria-label': 'Підсумок рахунку' },
        h('div', { class: 'inv-top' }, chip(inv.status),
          h('span', { class: relCls || 'muted' }, relCls === 'late' ? `Прострочено на ${rel}` : rel)),
        h('span', { class: 'big-l' }, 'Залишок'),
        h('span', { id: 'remaining', tabindex: '-1', class: 'big' + (inv.remaining ? '' : ' zero') }, money(inv.remaining)),
        progress(inv.paid, inv.amount, inv.status),
        h('p', { class: 'prog-legend' }, `Сплачено ${money(inv.paid)} з ${money(inv.amount)} (${pct}%)`),
        facts([
          ['Клієнт', h('a', { href: `#/clients/${inv.client_id}` }, inv.client_name)],
          ['Строк', fmtDate(inv.due_date)],
          ['Менеджер', inv.manager_name || '—'],
          ['Виставлено', fmtDate(inv.created_at)],
        ])),
      h('div', { class: 'card inv-side' }, payCard, statusCard),
      h('section', { class: 'card inv-hist' },
        h('h2', null, 'Історія оплат'),
        payments.length
          ? h('ul', { class: 'pays' }, payments.map((p) => h('li', null, h('span', { class: 'muted' }, fmtDate(p.paid_at)), h('span', { class: 'amt' }, money(p.amount)))))
          : h('p', { class: 'muted' }, 'Оплат ще не було.'))));
}

async function viewDebtors() {
  const isOwner = me.role === 'owner';
  // Phones are not in the debtors payload: one /api/clients call, mapped by client_id.
  const [rows, mgrs, clients] = await Promise.all([api('GET', '/debtors'), isOwner ? managers() : null, api('GET', '/clients')]);
  const phones = new Map(clients.map((c) => [c.id, c.phone]));
  const sums = h('p', { class: 'kpis' });
  const bucket = { '1-7': (d) => d <= 7, '8-30': (d) => d > 7 && d <= 30, '30+': (d) => d > 30 };

  page(
    header('Хто не оплатив', { note: roleNote() }),
    sums,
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
      cols: [['Клієнт', 'client'], ['Рахунок'], isOwner && ['Менеджер'], ['Строк', 'due'], ['Прострочка', 'days', 'r'], ['Залишок', 'remaining', 'r'], ['Телефон']],
      empty: 'Усі розрахувались. Боржників немає.',
      onUpdate: (list) => {
        const worst = Math.max(0, ...list.map((r) => r.days_overdue));
        sums.replaceChildren(...summary([
          ['Боржників', String(new Set(list.map((r) => r.client_id)).size)],
          ['Борг', moneyShort(sumRest(list)), list.length ? 'bad' : ''],
          ...(worst ? [['Найдовше', daysWord(worst), 'd']] : [])]));
      },
      row: (r) => {
        const phone = phones.get(r.client_id);
        return h('li', null,
          h('a', { class: 'stretch', href: `#/invoices/${r.invoice_id}`, 'aria-label': `${r.client_name}, рахунок №${r.invoice_id}` }, r.client_name),
          h('span', { class: 'd muted' }, `№${r.invoice_id}`),
          isOwner && h('span', { class: 'd muted', 'data-label': 'Менеджер' }, r.manager_name),
          h('span', { class: 'd muted' }, fmtDate(r.due_date)),
          h('span', { class: 'd r sev' }, daysWord(r.days_overdue)),
          h('span', { class: 'b-rem r' }, h('span', { class: 'amt' }, money(r.remaining))),
          h('span', { class: 'm' }, [`№${r.invoice_id}`, isOwner && r.manager_name, `до ${fmtDate(r.due_date)}`].filter(Boolean).join(' · ')),
          h('span', { class: 'm r sev' }, daysWord(r.days_overdue)),
          h('span', { class: 'b-call' }, phone && h('a', { class: 'btn call', href: telHref(phone), title: `Подзвонити ${phone}`, 'aria-label': `Подзвонити: ${r.client_name}, ${phone}` },
            icon('phone'), h('span', null, phone))));
      },
    }));
}

function skeleton() {
  return h('div', { class: 'skel', 'aria-hidden': 'true' },
    h('span', { class: 'sk w30' }),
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
