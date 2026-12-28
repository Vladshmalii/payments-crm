import { useEffect, useState } from "react"
import { toast } from "sonner"

import { ActionForm, Modal, MoneyField, SelectField, TextField, useMe, useMoney } from "@/components/common"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Field, FieldTitle } from "@/components/ui/field"
import { api, get } from "@/lib/api"
import type { Client, ClientRow, Invoice, Manager } from "@/lib/api"
import { addDays, money, STATUS } from "@/lib/crm"
import { navigate } from "@/lib/router"

const managerOptions = (list: Manager[]) => list.map((m): [string, string] => [String(m.id), m.name])

export function ClientDialog({ managers, onClose }: { managers: Manager[]; onClose: () => void }) {
  const isOwner = useMe().role === "owner"
  return (
    <Modal title="Новий клієнт" onClose={onClose}>
      <ActionForm
        submitLabel="Додати клієнта"
        onSubmit={async (fd) => {
          const name = String(fd.get("name")).trim()
          if (!name) throw new Error("Вкажіть назву клієнта.")
          if (isOwner && !fd.get("manager_id")) throw new Error("Оберіть менеджера.")
          const c = await api<Client>("POST", "/clients", {
            name,
            phone: String(fd.get("phone")).trim(),
            manager_id: isOwner ? Number(fd.get("manager_id")) : undefined,
          })
          toast.success(`Клієнта «${c.name}» додано`)
          navigate(`#/clients/${c.id}`)
        }}
      >
        <TextField id="client-name" label="Назва або ім’я" name="name" required maxLength={120} autoComplete="off" />
        <TextField
          id="client-phone"
          label="Телефон"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          maxLength={40}
          placeholder="+380…"
        />
        {isOwner && (
          <SelectField
            id="client-manager"
            label="Менеджер"
            name="manager_id"
            placeholder="Оберіть менеджера"
            options={managerOptions(managers)}
          />
        )}
      </ActionForm>
    </Modal>
  )
}

export function ManagerDialog(props: { client: Client; managers: Manager[]; onClose: () => void; onSaved: () => void }) {
  return (
    <Modal title="Менеджер клієнта" onClose={props.onClose}>
      <ActionForm
        submitLabel="Зберегти"
        onSubmit={async (fd) => {
          await api("PATCH", `/clients/${props.client.id}`, { manager_id: Number(fd.get("manager_id")) })
          toast.success("Менеджера змінено")
          props.onClose()
          props.onSaved()
        }}
      >
        <SelectField
          id="new-manager"
          label="Менеджер"
          name="manager_id"
          defaultValue={String(props.client.manager_id)}
          options={managerOptions(props.managers)}
        />
      </ActionForm>
    </Modal>
  )
}

/** Without a client, the form starts with a searchable list of the user's clients. */
export function InvoiceDialog({ client, onClose }: { client?: Client; onClose: () => void }) {
  const [clientId, setClientId] = useState(client?.id)
  const amount = useMoney()
  return (
    <Modal title={client ? `Новий рахунок: ${client.name}` : "Новий рахунок"} onClose={onClose}>
      <ActionForm
        submitLabel="Виставити рахунок"
        onSubmit={async (fd) => {
          if (!clientId) throw new Error("Оберіть клієнта зі списку.")
          const kop = amount.check()
          if (kop == null) return
          if (!fd.get("due_date")) throw new Error("Вкажіть дату оплати.")
          const inv = await api<Invoice>("POST", "/invoices", {
            client_id: clientId,
            amount: kop,
            due_date: fd.get("due_date"),
            status: fd.get("status"),
          })
          toast.success(`Рахунок №${inv.id} на ${money(inv.amount)} виставлено`)
          navigate(`#/invoices/${inv.id}`)
        }}
      >
        {!client && <ClientPicker value={clientId} onChange={setClientId} />}
        <div className="grid grid-cols-2 items-start gap-3">
          <MoneyField id="invoice-amount" money={amount} />
          <TextField id="invoice-due" label="Оплатити до" name="due_date" type="date" required defaultValue={addDays(7)} />
        </div>
        <SelectField
          id="invoice-status"
          label="Статус"
          name="status"
          defaultValue="issued"
          options={[
            ["issued", STATUS.issued],
            ["waiting", STATUS.waiting],
          ]}
        />
      </ActionForm>
    </Modal>
  )
}

function ClientPicker({ value, onChange }: { value?: number; onChange: (id: number) => void }) {
  const isOwner = useMe().role === "owner"
  const [clients, setClients] = useState<ClientRow[]>()
  const [error, setError] = useState("")
  useEffect(() => {
    get<ClientRow[]>("/clients").then(setClients, (e: Error) => setError(e.message))
  }, [])
  return (
    <Field>
      <FieldTitle>Клієнт</FieldTitle>
      <Command
        label="Пошук клієнта"
        className="h-auto border bg-transparent"
        filter={(_, search, keywords) => (keywords?.join(" ").toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0)}
      >
        <CommandInput placeholder="Пошук: назва або телефон" />
        <CommandList className="mt-1 max-h-48">
          {clients && <CommandEmpty>Немає клієнта з такою назвою.</CommandEmpty>}
          {error && <p className="p-2 text-destructive">{error}</p>}
          {clients?.map((c) => (
            <CommandItem
              key={c.id}
              value={String(c.id)}
              keywords={[c.name, c.phone]}
              data-checked={c.id === value}
              onSelect={() => onChange(c.id)}
              className="max-lg:min-h-11 data-[checked=true]:text-link"
            >
              <span className="min-w-0">
                <span className="block truncate">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[c.phone, isOwner && c.manager_name].filter(Boolean).join(" · ") || "—"}
                </span>
              </span>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </Field>
  )
}
