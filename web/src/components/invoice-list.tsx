// Columns, filters and mobile rows shared by the Рахунки screen and the client page.
import { StatusBadge } from "@/components/common"
import { column, MobileRow, RowLink } from "@/components/data-list"
import type { Filter } from "@/components/data-list"
import { Progress } from "@/components/ui/progress"
import type { Invoice, Manager } from "@/lib/api"
import { dueInfo, fmtDate, isOpen, isOverdue, money, STATUS, STATUS_ORDER, toneCls } from "@/lib/crm"
import { cn } from "cn"

export const managerFilter = <T extends { manager_id: number }>(managers: Manager[]): Filter<T> => ({
  id: "mgr",
  kind: "select",
  label: "Менеджер",
  all: "Усі менеджери",
  options: managers.map((m) => [String(m.id), m.name]),
  values: (x) => [String(x.manager_id)],
})
export const statusFilter: Filter<Invoice> = {
  id: "st",
  kind: "chips",
  label: "Статус",
  options: STATUS_ORDER.map((s) => [s, STATUS[s]]),
  values: (i) => [i.status],
}
export const lateFilter: Filter<Invoice> = {
  id: "late",
  kind: "toggle",
  label: "Лише прострочені",
  options: [["1", "Так"]],
  values: (i) => (isOverdue(i) ? ["1"] : []),
  more: true,
}

export const Amount = ({ kop, dim }: { kop: number; dim?: boolean }) => (
  <span data-testid="amount" className={dim ? "font-normal text-muted-foreground" : "font-medium"}>
    {money(kop)}
  </span>
)

const Remaining = ({ i }: { i: Invoice }) => (
  <span className="relative inline-block">
    <Amount kop={i.remaining} dim={!isOpen(i)} />
    {i.status === "partial" && (
      <Progress
        value={(i.paid / i.amount) * 100}
        aria-label="Сплачено"
        className="absolute inset-x-0 -bottom-0.5 h-0.5"
      />
    )}
  </span>
)

export function invoiceColumns({ client = false, manager = false } = {}) {
  const href = (i: Invoice) => `#/invoices/${i.id}`
  const words: [string, string] = ["спочатку старі", "спочатку нові"]
  return [
    client
      ? column<Invoice>("id", "№", (i) => `№${i.id}`, { sort: [(i) => i.id, "num"], words, className: "text-muted-foreground" })
      : column<Invoice>("id", "Рахунок", (i) => <RowLink href={href(i)}>Рахунок №{i.id}</RowLink>, {
          sort: [(i) => i.id, "num"],
          words,
          className: "w-1/4",
        }),
    client &&
      column<Invoice>(
        "client",
        "Клієнт",
        (i) => (
          <RowLink href={href(i)} aria-label={`Рахунок №${i.id}, ${i.client_name}`}>
            {i.client_name}
          </RowLink>
        ),
        { sort: [(i) => i.client_name, "text"], className: "w-1/3 max-w-0 truncate" }
      ),
    manager && column<Invoice>("mgr", "Менеджер", (i) => i.manager_name, { className: "text-muted-foreground" }),
    column<Invoice>("status", "Статус", (i) => <StatusBadge status={i.status} plain />, {
      sort: [(i) => STATUS_ORDER.indexOf(i.status), "num"],
      words: ["за порядком", "у зворотному порядку"],
    }),
    column<Invoice>(
      "due",
      "Строк",
      (i) => {
        const { text, tone } = dueInfo(i)
        return (
          <span className="text-muted-foreground">
            {fmtDate(i.due_date)} {tone && <span className={toneCls[tone]}>{text.replace("строк ", "")}</span>}
          </span>
        )
      },
      { sort: [(i) => i.due_date, "date"] }
    ),
    column<Invoice>("amount", "Сума", (i) => money(i.amount), {
      sort: [(i) => i.amount, "num"],
      right: true,
      className: "text-muted-foreground",
    }),
    column<Invoice>("remaining", "Залишок", (i) => <Remaining i={i} />, { sort: [(i) => i.remaining, "num"], right: true }),
  ].filter((c) => !!c)
}

export const invoiceMobileRow =
  ({ client = false, manager = false } = {}) =>
  (i: Invoice) => {
    const { text, tone } = dueInfo(i)
    return (
      <MobileRow
        link={
          <RowLink href={`#/invoices/${i.id}`} aria-label={client ? `Рахунок №${i.id}, ${i.client_name}` : undefined}>
            {client ? i.client_name : `Рахунок №${i.id}`}
          </RowLink>
        }
        amount={<Remaining i={i} />}
        sub={
          <>
            <StatusBadge status={i.status} plain />
            {client && ` · №${i.id}`}
            {manager && ` · ${i.manager_name}`}
          </>
        }
        side={
          <span className={cn(tone && toneCls[tone])}>
            {tone ? text : isOpen(i) ? `до ${fmtDate(i.due_date)}` : `з ${money(i.amount)}`}
          </span>
        }
      />
    )
  }
