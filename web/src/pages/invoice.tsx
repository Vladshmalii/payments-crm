import { useEffect, useRef, useState } from "react"
import { cn } from "cn"
import { ChevronRight } from "lucide-react"
import { toast } from "sonner"

import { ActionForm, Facts, MoneyField, PageHeader, SelectField, StatusBadge, TextField, TextLink, useMe, useMoney } from "@/components/common"
import { Page } from "@/components/page"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Progress } from "@/components/ui/progress"
import { api, get } from "@/lib/api"
import type { Invoice, Status } from "@/lib/api"
import { dueInfo, fmtDate, money, SECTIONS, STATUS, STATUS_HELP, STATUS_ORDER, today, toneCls } from "@/lib/crm"
import { crumbHref, currentSection } from "@/lib/router"

export const InvoicePage = ({ id }: { id: string }) => (
  <Page load={() => get<Invoice>(`/invoices/${id}`)} render={(inv, reload) => <View inv={inv} reload={reload} />} />
)

function View({ inv, reload }: { inv: Invoice; reload: () => Promise<void> }) {
  const [section] = useState(currentSection)
  const crumbs: [string, string][] =
    section === "clients"
      ? [
          [crumbHref("/clients"), "Клієнти"],
          [crumbHref(`/clients/${inv.client_id}`), inv.client_name],
        ]
      : [[crumbHref("/" + section), SECTIONS[section]]]
  const { text, tone } = dueInfo(inv)
  const pct = Math.round((inv.paid / inv.amount) * 100)
  const payments = [...(inv.payments ?? [])].reverse()
  const canPay = inv.status !== "refund" && inv.remaining > 0

  // After a payment the keyboard goes back to the amount, or to the remaining sum once nothing is left.
  const remainingRef = useRef<HTMLParagraphElement>(null)
  const paidBefore = useRef(inv.paid)
  useEffect(() => {
    if (inv.paid !== paidBefore.current) (document.getElementById("pay-amount") ?? remainingRef.current)?.focus()
    paidBefore.current = inv.paid
  }, [inv.paid])

  return (
    <>
      <PageHeader title={`Рахунок №${inv.id}`} crumbs={crumbs} />
      <div className="grid items-start gap-3 lg:grid-cols-[1fr_21rem] lg:grid-rows-[auto_1fr]">
        <Card size="sm" role="region" aria-label="Підсумок рахунку">
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 text-[13px]">
              <StatusBadge status={inv.status} />
              <span className={toneCls[tone]}>{tone === "late" ? `Прострочено на ${text}` : text}</span>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Залишок</p>
              <p
                ref={remainingRef}
                data-testid="remaining"
                tabIndex={-1}
                className={cn("text-3xl font-semibold tracking-tight outline-none", !inv.remaining && "text-muted-foreground")}
              >
                {money(inv.remaining)}
              </p>
              <Progress value={pct} aria-label="Сплачено" className="mt-3 mb-2" />
              <p className="text-xs text-muted-foreground">
                Сплачено {money(inv.paid)} з {money(inv.amount)} ({pct}%)
              </p>
            </div>
            <div className="border-t pt-3">
              <Facts
                rows={[
                  ["Клієнт", <TextLink href={`#/clients/${inv.client_id}`}>{inv.client_name}</TextLink>],
                  ["Строк", fmtDate(inv.due_date)],
                  ["Менеджер", inv.manager_name],
                  ["Виставлено", fmtDate(inv.created_at)],
                ]}
              />
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-3 lg:row-span-2">
          <Card size="sm">
            {canPay ? (
              <>
                <CardHeader>
                  <CardTitle>Внести оплату</CardTitle>
                </CardHeader>
                <CardContent>
                  <PayForm key={inv.paid} inv={inv} reload={reload} />
                </CardContent>
              </>
            ) : (
              <CardContent className="text-muted-foreground">
                {inv.status === "refund"
                  ? "Рахунок у статусі «Повернення». Оплати на нього не приймаються."
                  : "Рахунок оплачено повністю."}
              </CardContent>
            )}
          </Card>
          <StatusCard key={inv.status} inv={inv} reload={reload} />
        </div>

        <Card size="sm">
          <CardHeader>
            <CardTitle>Історія оплат</CardTitle>
          </CardHeader>
          <CardContent className="text-[13px]">
            {payments.length ? (
              <ul aria-label="Історія оплат" className="divide-y">
                {payments.map((p) => (
                  <li key={p.id} className="flex justify-between py-2 first:pt-0 last:pb-0">
                    <span className="text-muted-foreground">{fmtDate(p.paid_at)}</span>
                    <span className="font-medium">{money(p.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Оплат ще не було.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  )
}

function PayForm({ inv, reload }: { inv: Invoice; reload: () => Promise<void> }) {
  const amount = useMoney(inv.remaining)
  return (
    <ActionForm
      aria-label="Внести оплату"
      submitLabel="Внести оплату"
      onSubmit={async (fd) => {
        const kop = amount.check()
        if (kop == null) return
        const res = await api<Invoice>("POST", `/invoices/${inv.id}/payments`, {
          amount: kop,
          paid_at: fd.get("paid_at") || undefined,
        })
        toast.success(
          res.remaining
            ? `Внесено ${money(kop)}. Залишок ${money(res.remaining)}.`
            : `Внесено ${money(kop)}. Рахунок оплачено повністю.`
        )
        await reload()
      }}
    >
      <MoneyField
        id="pay-amount"
        money={amount}
        hint={`Макс. ${money(inv.remaining)}. Можна вносити частинами.`}
        extra={
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              amount.set((inv.remaining / 100).toFixed(2).replace(".", ","))
              amount.ref.current?.focus()
            }}
          >
            Уся сума
          </Button>
        }
      />
      <TextField id="pay-date" label="Дата оплати" name="paid_at" type="date" defaultValue={today()} max={today()} />
    </ActionForm>
  )
}

function StatusCard({ inv, reload }: { inv: Invoice; reload: () => Promise<void> }) {
  const isOwner = useMe().role === "owner"
  const [confirming, setConfirming] = useState(false)

  // Manual statuses the server accepts, and plain reasons for what is missing.
  const options: Status[] = []
  const why: string[] = []
  if (inv.status === "refund" && !isOwner) why.push("Рахунок у статусі «Повернення» змінює лише власник.")
  else {
    if (inv.paid === 0) options.push("issued", "waiting")
    else why.push("Вручну статус не змінюється, коли вже є оплати: він рахується з оплат.")
    if (isOwner) options.push("refund")
    else why.push("«Повернення» ставить лише власник.")
  }
  const choices = options.filter((s) => s !== inv.status)
  const save = async (status: Status) => {
    await api("PATCH", `/invoices/${inv.id}`, { status })
    toast.success(`Статус змінено на «${STATUS[status]}»`)
    await reload()
  }

  return (
    <Card size="sm" role="region" aria-label="Статус">
      <CardHeader>
        <CardTitle>Статус</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {choices.length > 0 && (
          <ActionForm
            aria-label="Змінити статус"
            submitLabel="Зберегти статус"
            variant="outline"
            onSubmit={(fd) => {
              const status = fd.get("status") as Status
              if (status === "refund") return setConfirming(true)
              return save(status)
            }}
          >
            <SelectField
              id="new-status"
              label="Змінити на"
              name="status"
              defaultValue={choices[0]}
              options={choices.map((s) => [s, STATUS[s]])}
            />
          </ActionForm>
        )}
        {why.map((t) => (
          <p key={t} className="text-xs text-muted-foreground">
            {t}
          </p>
        ))}
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="group -ml-2 font-normal text-muted-foreground max-lg:h-11">
              <ChevronRight className="transition-transform group-data-[state=open]:rotate-90" /> Що означають статуси
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <dl className="flex flex-col gap-2.5 pt-2 text-xs">
              {STATUS_ORDER.map((s) => (
                <div key={s} className="flex flex-col gap-1">
                  <dt>
                    <StatusBadge status={s} />
                  </dt>
                  <dd className="text-muted-foreground">{STATUS_HELP[s]}</dd>
                </div>
              ))}
            </dl>
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Позначити як повернення?</AlertDialogTitle>
            <AlertDialogDescription>
              Рахунок зникне зі списку боржників, оплати на нього більше не прийматимуться.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Скасувати</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => save("refund").catch((e: Error) => toast.error(e.message))}
            >
              Так, повернення
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
