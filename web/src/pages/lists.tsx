import { useState } from "react"
import { Phone } from "lucide-react"

import { PageHeader, useMe } from "@/components/common"
import { column, DataList, MobileRow, RowLink } from "@/components/data-list"
import { ClientDialog, InvoiceDialog } from "@/components/dialogs"
import { Amount, invoiceColumns, invoiceMobileRow, lateFilter, managerFilter, statusFilter } from "@/components/invoice-list"
import { Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { get, getManagers } from "@/lib/api"
import type { ClientRow, Debtor, Invoice, Manager } from "@/lib/api"
import { daysWord, fmtDate, invWord, isOpen, isOverdue, moneyShort, roleNote, sumRest, telHref } from "@/lib/crm"

const overdueItem = (list: { remaining: number }[]): [string, string, boolean] => [
  "Прострочено",
  list.length ? `${moneyShort(sumRest(list))} (${list.length})` : "немає",
  list.length > 0,
]
const Late = ({ days }: { days: number }) => <span className="text-destructive">{daysWord(days)}</span>

export function ClientsPage() {
  const me = useMe()
  return (
    <Page
      load={() => Promise.all([get<ClientRow[]>("/clients"), get<Debtor[]>("/debtors"), getManagers(me)])}
      render={([clients, debtors, managers]) => <Clients {...{ clients, debtors, managers }} />}
    />
  )
}

function Clients({ clients, debtors, managers }: { clients: ClientRow[]; debtors: Debtor[]; managers: Manager[] }) {
  const me = useMe()
  const isOwner = me.role === "owner"
  const [adding, setAdding] = useState(false)
  const late = new Map<number, number>()
  for (const d of debtors) late.set(d.client_id, Math.max(late.get(d.client_id) ?? 0, d.days_overdue))
  const link = (c: ClientRow) => <RowLink href={`#/clients/${c.id}`}>{c.name}</RowLink>
  const amount = (c: ClientRow) => <Amount kop={c.remaining_total} dim={!c.remaining_total} />
  return (
    <>
      <PageHeader
        title="Клієнти"
        note={roleNote(me)}
        action={<Button onClick={() => setAdding(true)}>Додати клієнта</Button>}
      />
      <DataList
        label="Список клієнтів"
        items={clients}
        search={{ text: (c) => `${c.name} ${c.phone}`, placeholder: "Пошук: назва або телефон" }}
        filters={[
          {
            id: "f",
            kind: "chips",
            label: "Показати",
            options: [
              ["debt", "З боргом"],
              ["late", "З простроченням"],
            ],
            values: (c) => [c.remaining_total > 0 && "debt", late.has(c.id) && "late"].filter((v) => !!v) as string[],
          },
          ...(isOwner ? [managerFilter<ClientRow>(managers)] : []),
        ]}
        defaultSort="name:asc"
        columns={[
          column<ClientRow>("name", "Клієнт", link, { sort: [(c) => c.name, "text"], className: "w-1/3 max-w-0 truncate" }),
          column<ClientRow>("phone", "Телефон", (c) => c.phone || "—", { className: "text-muted-foreground" }),
          ...(isOwner
            ? [
                column<ClientRow>("mgr", "Менеджер", (c) => c.manager_name, {
                  sort: [(c) => c.manager_name, "text"],
                  className: "text-muted-foreground",
                }),
              ]
            : []),
          column<ClientRow>("count", "Рахунків", (c) => c.invoices_count, {
            sort: [(c) => c.invoices_count, "num"],
            right: true,
            className: "text-muted-foreground",
          }),
          column<ClientRow>("remaining", "Залишок", amount, { sort: [(c) => c.remaining_total, "num"], right: true }),
          column<ClientRow>("late", "Прострочка", (c) => late.has(c.id) && <Late days={late.get(c.id)!} />, {
            sort: [(c) => late.get(c.id) ?? 0, "num"],
            right: true,
          }),
        ]}
        empty="Клієнтів ще немає. Додайте першого кнопкою «Додати клієнта»."
        summary={(list) => {
          const ids = new Set(list.map((c) => c.id))
          return [
            ["До сплати", moneyShort(list.reduce((s, c) => s + c.remaining_total, 0))],
            overdueItem(debtors.filter((d) => ids.has(d.client_id))),
            ["Клієнтів", String(list.length)],
          ]
        }}
        mobileRow={(c) => (
          <MobileRow
            link={link(c)}
            amount={amount(c)}
            sub={[c.phone, isOwner && c.manager_name].filter(Boolean).join(" · ") || "Телефон не вказано"}
            side={
              late.has(c.id) ? <Late days={late.get(c.id)!} /> : `${c.invoices_count} ${invWord(c.invoices_count)}`
            }
          />
        )}
      />
      {adding && <ClientDialog managers={managers} onClose={() => setAdding(false)} />}
    </>
  )
}

export function InvoicesPage() {
  const me = useMe()
  const isOwner = me.role === "owner"
  const [adding, setAdding] = useState(false)
  return (
    <Page
      load={() => Promise.all([get<Invoice[]>("/invoices"), getManagers(me)])}
      render={([invoices, managers]) => (
        <>
          <PageHeader
            title="Рахунки"
            note={roleNote(me)}
            action={<Button onClick={() => setAdding(true)}>Виставити рахунок</Button>}
          />
          <DataList
            label="Список рахунків"
            items={invoices}
            search={{ text: (i) => `№${i.id} ${i.client_name}`, placeholder: "Пошук: клієнт або №" }}
            filters={[statusFilter, lateFilter, ...(isOwner ? [{ ...managerFilter<Invoice>(managers), more: true }] : [])]}
            defaultSort="id:desc"
            columns={invoiceColumns({ client: true, manager: isOwner })}
            empty="Рахунків ще немає. Виставте перший кнопкою «Виставити рахунок»."
            summary={(list) => [
              ["До сплати", moneyShort(sumRest(list.filter(isOpen)))],
              overdueItem(list.filter(isOverdue)),
              ["Рахунків", String(list.length)],
            ]}
            mobileRow={invoiceMobileRow({ client: true, manager: isOwner })}
          />
          {adding && <InvoiceDialog onClose={() => setAdding(false)} />}
        </>
      )}
    />
  )
}

export function DebtorsPage() {
  const me = useMe()
  // Phones are not in the debtors payload: one /api/clients call, mapped by client_id.
  return (
    <Page
      load={() => Promise.all([get<Debtor[]>("/debtors"), getManagers(me), get<ClientRow[]>("/clients")])}
      render={([debtors, managers, clients]) => <Debtors {...{ debtors, managers, clients }} />}
    />
  )
}

function Debtors({ debtors, managers, clients }: { debtors: Debtor[]; managers: Manager[]; clients: ClientRow[] }) {
  const me = useMe()
  const isOwner = me.role === "owner"
  const phones = new Map(clients.map((c) => [c.id, c.phone]))
  const link = (d: Debtor) => (
    <RowLink href={`#/invoices/${d.invoice_id}`} aria-label={`${d.client_name}, рахунок №${d.invoice_id}`}>
      {d.client_name}
    </RowLink>
  )
  const call = (d: Debtor) => {
    const phone = phones.get(d.client_id)
    return phone ? { href: telHref(phone), title: `Подзвонити ${phone}`, "aria-label": `Подзвонити: ${d.client_name}, ${phone}` } : null
  }
  return (
    <>
      <PageHeader title="Хто не оплатив" note={roleNote(me)} />
      <DataList
        label="Боржники"
        items={debtors}
        search={{ text: (d) => `№${d.invoice_id} ${d.client_name}`, placeholder: "Пошук: клієнт або №" }}
        filters={[
          {
            id: "b",
            kind: "chips",
            label: "Прострочка",
            options: [
              ["1-7", "1–7 днів"],
              ["8-30", "8–30 днів"],
              ["30+", "30+ днів"],
            ],
            values: (d) => [d.days_overdue <= 7 ? "1-7" : d.days_overdue <= 30 ? "8-30" : "30+"],
          },
          ...(isOwner ? [managerFilter<Debtor>(managers)] : []),
        ]}
        defaultSort="days:desc"
        columns={[
          column<Debtor>("client", "Клієнт", link, {
            sort: [(d) => d.client_name, "text"],
            className: "w-1/3 max-w-0 truncate",
          }),
          column<Debtor>("invoice", "Рахунок", (d) => `№${d.invoice_id}`, { className: "text-muted-foreground" }),
          ...(isOwner ? [column<Debtor>("mgr", "Менеджер", (d) => d.manager_name, { className: "text-muted-foreground" })] : []),
          column<Debtor>("due", "Строк", (d) => fmtDate(d.due_date), {
            sort: [(d) => d.due_date, "date"],
            className: "text-muted-foreground",
          }),
          column<Debtor>("days", "Прострочка", (d) => <Late days={d.days_overdue} />, {
            sort: [(d) => d.days_overdue, "num"],
            words: ["спочатку найменша", "спочатку найбільша"],
            right: true,
          }),
          column<Debtor>("remaining", "Залишок", (d) => <Amount kop={d.remaining} />, {
            sort: [(d) => d.remaining, "num"],
            right: true,
          }),
          column<Debtor>("phone", "Телефон", (d) => {
            const props = call(d)
            return (
              props && (
                <Button asChild variant="ghost" size="sm" className="relative -ml-2 font-normal text-link hover:text-link">
                  <a {...props} data-testid="call">
                    <Phone /> {phones.get(d.client_id)}
                  </a>
                </Button>
              )
            )
          }),
        ]}
        empty="Усі розрахувались. Боржників немає."
        summary={(list) => {
          const worst = Math.max(0, ...list.map((d) => d.days_overdue))
          return [
            ["Боржників", String(new Set(list.map((d) => d.client_id)).size)],
            ["Борг", moneyShort(sumRest(list)), list.length > 0],
            ...(worst ? [["Найдовше", daysWord(worst)] as [string, string]] : []),
          ]
        }}
        mobileRow={(d) => {
          const props = call(d)
          return (
            <div className="grid grid-cols-[1fr_2.75rem] items-center gap-x-1">
              <MobileRow
                link={link(d)}
                amount={<Amount kop={d.remaining} />}
                sub={[`№${d.invoice_id}`, isOwner && d.manager_name, `до ${fmtDate(d.due_date)}`].filter(Boolean).join(" · ")}
                side={<Late days={d.days_overdue} />}
              />
              {props && (
                <Button asChild variant="ghost" size="icon" className="relative -mr-3 text-link">
                  <a {...props} data-testid="call">
                    <Phone />
                  </a>
                </Button>
              )}
            </div>
          )
        }}
      />
    </>
  )
}
