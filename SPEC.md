# Mini-CRM обліку оплат: контракт

Стек (ponytail: нуль залежностей): Node 24, `node:http`, `node:sqlite`, ванільний HTML/CSS/JS у `public/`.
Мова інтерфейсу: українська. Суми: цілі числа в копійках у API/БД, у UI показувати як `1 234,50 ₴`.
Дати: `YYYY-MM-DD`. Сьогодні рахується на сервері (UTC-дата достатньо).

## Структура файлів і власники
- `server.js`, `test.js`, `package.json`, `Dockerfile`, `render.yaml` — бекенд-агент
- `public/index.html`, `public/app.js`, `public/style.css` — фронтенд-агент
- `README.md`, `SUBMISSION.md` — агент документації

## Дані
users(id, login, name, role 'owner'|'manager', pass_hash)
clients(id, name, phone, manager_id)
invoices(id, client_id, amount, due_date, status, created_at)
payments(id, invoice_id, amount, paid_at)
Статуси рахунка (рядки в API): `issued` виставлено, `waiting` очікуємо, `partial` частково оплачено, `paid` оплачено, `refund` повернення.
Менеджер рахунку = менеджер його клієнта (окремого поля немає).

## Правила (сервер примусово, UI лише відображає)
1. Менеджер бачить/змінює тільки клієнтів зі своїм manager_id і їхні рахунки/оплати. Чужий id → 404.
2. Власник бачить усе. Тільки власник може виставити `refund`; менеджер → 403.
3. Оплата: amount>0 і ≤ залишку, інакше 400 з `{error}` українською. На `refund` оплати вносити не можна (400).
4. Після оплати статус авто: paid_total==amount → `paid`; 0<paid_total<amount → `partial`. Менеджер вручну може ставити лише `issued`/`waiting` (і лише якщо оплат ще нема, інакше 400). Власник ще й `refund`.
5. remaining = amount − sum(payments). Для `refund` залишок все одно рахується, але такий рахунок не борг.
6. Боржник = рахунок зі статусом не `paid`/`refund`, remaining>0 і due_date < сьогодні. days_overdue = сьогодні − due_date (цілі дні).
7. Створити клієнта: менеджер → manager_id=він сам; власник обов'язково передає manager_id. Створити рахунок: client_id, amount>0, due_date, статус `issued` (за замовчуванням) або `waiting`.
8. Валідація на межі: усі тіла JSON перевіряються, SQL лише параметризований, пароль scrypt, сесія = випадковий токен у cookie `sid` (HttpOnly, SameSite=Lax) з таблиці sessions. Обмеження розміру тіла 100 КБ.

## API (усе JSON, окрім статики; 401 без сесії)
- `POST /api/login {login,password}` → `{user:{id,name,role}}` + cookie; 401 `{error}`
- `POST /api/logout` → `{ok:true}`
- `GET /api/me` → `{user}`
- `GET /api/managers` → `[{id,name}]` (власник: усі менеджери; менеджер: лише він)
- `GET /api/clients` → `[{id,name,phone,manager_id,manager_name,invoices_count,remaining_total}]`
- `POST /api/clients {name,phone,manager_id?}` → клієнт, 201
- `PATCH /api/clients/:id {name?,phone?,manager_id?}` (manager_id міняє лише власник)
- `GET /api/clients/:id` → `{client, invoices:[Invoice]}`
- `POST /api/invoices {client_id,amount,due_date,status?}` → Invoice, 201
- `PATCH /api/invoices/:id {status}` → Invoice
- `GET /api/invoices/:id` → `Invoice` з `payments:[{id,amount,paid_at}]`
- `POST /api/invoices/:id/payments {amount,paid_at?}` → Invoice, 201
- `GET /api/debtors?manager_id=` → `[{invoice_id,client_id,client_name,manager_id,manager_name,amount,paid,remaining,due_date,days_overdue}]`, сортування за days_overdue спадно. Менеджер завжди бачить лише своїх (manager_id ігнорується).
- `GET /api/invoices?status=&client_id=&manager_id=` → `[Invoice]` (client_name, manager_id, manager_name, amount, paid, remaining, status, due_date, created_at), created_at спадно, потім id спадно; без пагінації. Менеджер — лише свої (manager_id ігнорується, чужий client_id → `[]`); хибні фільтри → 400.
Invoice = `{id,client_id,client_name,manager_id,manager_name,amount,paid,remaining,status,due_date,created_at}`.

## Сід (створюється при першому старті, якщо БД порожня)
Логіни: `owner / owner123` (Олексій, власник), `anna / anna123` (Анна, менеджер), `petro / petro123` (Петро, менеджер).
Не менше 4 клієнтів на менеджера, рахунки в усіх статусах, кілька прострочених різної давності, одна часткова оплата. Дати відносно «сьогодні», щоб дані не застарівали.

## Деплой
`PORT` з env (дефолт 3000), `DB_PATH` з env (дефолт `./data.db`). Dockerfile `FROM node:24-slim`, `render.yaml` з диском або без.
