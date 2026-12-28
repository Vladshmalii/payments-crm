import { useState } from "react"
import { cn } from "cn"

import { Facts, PageHeader, TextLink, useMe } from "@/components/common"
import { DataList } from "@/components/data-list"
import { InvoiceDialog, ManagerDialog } from "@/components/dialogs"
import { invoiceColumns, invoiceMobileRow, statusFilter } from "@/components/invoice-list"
import { Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { get, getManagers } from "@/lib/api"
import type { Client, Invoice, Manager } from "@/lib/api"
import { daysFrom, daysWord, fmtDate, invWord, isOpen, isOverdue, money, sumRest, telHref } from "@/lib/crm"
import { crumbHref } from "@/lib/router"

/** The one thing to do next on a client, in plain words. */
function nextStep(invoices: Invoice[]): { text: string; tone?: string; id?: number } {
  const byDue = (a: Invoice, b: Invoice) => a.due_date.localeCompare(b.due_date)
  const late = invoices.filter(isOverdue).sort(byDue)
  if (late.length) {
    const [{ id, due_date }] = late
    const d = daysWord(-daysFrom(due_date))
    const what =
      late.length === 1
        ? `Є прострочений рахунок №${id} (${d})`
        : `Прострочено ${late.length} ${invWord(late.length)}, найдавніший №${id} (${d})`
    return { text: `${what}: внесіть оплату або зверніться до клієнта.`, tone: "text-destructive", id }
  }
  if (!invoices.length) return { text: "Рахунків ще немає: виставте перший кнопкою «Виставити рахунок»." }
  const [open] = invoices.filter(isOpen).sort(byDue)
  if (!open) return { text: "Усі рахунки закрито, боргу немає.", tone: "text-success" }
  const d = daysFrom(open.due_date)
  return {
    text: `Найближча оплата: рахунок №${open.id}, ${money(open.remaining)} до ${fmtDate(open.due_date)} (${d ? "через " + daysWord(d) : "сьогодні"}).`,
    id: open.id,
  }
}

type Data = [{ client: Client; invoices: Invoice[] }, Manager[]]

export function ClientPage({ id }: { id: string }) {
  const me = useMe()
  return (
    <Page<Data>
      load={() => Promise.all([get<Data[0]>(`/clients/${id}`), getManagers(me)])}
      render={([{ client, invoices }, managers], reload) => <View {...{ client, invoices, managers, reload }} />}
    />
  )
}

function View(props: { client: Client; invoices: Invoice[]; managers: Manager[]; reload: () => void }) {
  const { client, invoices } = props
  const isOwner = useMe().role === "owner"
  const [dialog, setDialog] = useState<"invoice" | "manager" | null>(null)
  const close = () => setDialog(null)
  const live = invoices.filter((i) => i.status !== "refund")
  const remaining = sumRest(live)
  const late = invoices.filter(isOverdue)
  const next = nextStep(invoices)
  return (
    <>
      <PageHeader
        title={client.name}
        crumbs={[[crumbHref("/clients"), "Клієнти"]]}
        action={<Button onClick={() => setDialog("invoice")}>Виставити рахунок</Button>}
      />
      <Card size="sm" role="region" aria-label="Підсумок клієнта">
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-[14rem_1fr] lg:items-center">
            <div>
              <p className="text-xs text-muted-foreground">До сплати</p>
              <p className={cn("text-2xl font-semibold tracking-tight", !remaining && "text-muted-foreground")}>
                {money(remaining)}
              </p>
            </div>
            <Facts
              rows={[
                [
                  "Прострочено",
                  late.length ? <span className="text-destructive">{`${money(sumRest(late))} (${late.length})`}</span> : "немає",
                ],
                ["Телефон", client.phone ? <TextLink href={telHref(client.phone)} title={`Подзвонити ${client.phone}`}>{client.phone}</TextLink> : "—"],
                ["Сплачено", money(live.reduce((s, i) => s + i.paid, 0))],
                [
                  "Менеджер",
                  <>
                    {client.manager_name}{" "}
                    {isOwner && (
                      <Button
                        variant="link"
                        aria-label="Змінити менеджера"
                        onClick={() => setDialog("manager")}
                        className="-my-3 h-auto px-1 text-[13px] font-normal text-link max-lg:h-11 max-lg:px-1"
                      >
                        Змінити
                      </Button>
                    )}
                  </>,
                ],
              ]}
            />
          </div>
          <p className="border-t pt-3 text-[13px]">
            <span className={next.tone}>{next.text}</span>{" "}
            {next.id && <TextLink href={`#/invoices/${next.id}`}>Відкрити №{next.id}</TextLink>}
          </p>
        </CardContent>
      </Card>
      <DataList
        label="Рахунки клієнта"
        title="Рахунки"
        items={invoices}
        filters={[{ ...statusFilter, hideZero: true }]}
        defaultSort="id:desc"
        columns={invoiceColumns()}
        empty="Рахунків ще немає. Виставте перший кнопкою «Виставити рахунок»."
        mobileRow={invoiceMobileRow()}
      />
      {dialog === "invoice" && <InvoiceDialog client={client} onClose={close} />}
      {dialog === "manager" && (
        <ManagerDialog client={client} managers={props.managers} onClose={close} onSaved={props.reload} />
      )}
    </>
  )
}
