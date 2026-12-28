import { createContext, Fragment, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { ComponentProps, FormEvent, ReactNode } from "react"
import { cn } from "cn"

import { Badge } from "@/components/ui/badge"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import type { Status, User } from "@/lib/api"
import { money, parseMoney, STATUS } from "@/lib/crm"

const MeContext = createContext<User | null>(null)
export const MeProvider = MeContext.Provider
export const useMe = () => useContext(MeContext)!

// The one layout breakpoint: sidebar and tables from 1024px, tab bar and two-line rows below.
const wideQuery = matchMedia("(min-width: 1024px)")
export const useWide = () =>
  useSyncExternalStore(
    (l) => {
      wideQuery.addEventListener("change", l)
      return () => wideQuery.removeEventListener("change", l)
    },
    () => wideQuery.matches
  )

const DOT: Record<Status, string> = {
  issued: "border-[1.5px] border-muted-foreground",
  waiting: "border-[1.5px] border-warning",
  partial: "bg-warning",
  paid: "bg-success",
  refund: "border-[1.5px] border-dashed border-muted-foreground",
}
/** `plain` drops the pill outline: list rows are calmer without it. */
export const StatusBadge = ({ status, plain }: { status: Status; plain?: boolean }) => (
  <Badge
    variant="outline"
    data-testid="status"
    className={cn(
      "gap-1.5 font-normal",
      plain && "h-auto border-0 p-0 align-baseline text-[length:inherit] text-inherit",
      status === "refund" && "text-muted-foreground"
    )}
  >
    <span aria-hidden className={cn("size-[7px] rounded-full", DOT[status])} />
    {STATUS[status]}
  </Badge>
)

let moved = false // no focus jump on the very first screen
export function PageHeader({
  title,
  crumbs,
  note,
  action,
}: {
  title: string
  crumbs?: [href: string, label: string][]
  note?: string
  action?: ReactNode
}) {
  const h1 = useRef<HTMLHeadingElement>(null)
  useEffect(() => void (document.title = `${title} · Облік оплат`), [title])
  useEffect(() => {
    if (moved) h1.current?.focus({ preventScroll: true })
    moved = true
    scrollTo(0, 0)
  }, [])
  return (
    <header className="flex flex-col gap-2">
      {crumbs && (
        <Breadcrumb aria-label="Ви тут" data-testid="crumbs">
          <BreadcrumbList className="text-xs">
            {crumbs.map(([href, label]) => (
              <Fragment key={href}>
                <BreadcrumbItem>
                  <BreadcrumbLink href={href} className="max-lg:py-2">
                    {label}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
              </Fragment>
            ))}
            <BreadcrumbItem>
              <BreadcrumbPage>{title}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      )}
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h1 ref={h1} tabIndex={-1} className="text-lg font-semibold tracking-tight wrap-anywhere outline-none">
            {title}
          </h1>
          {note && (
            <p data-testid="role-note" className="text-xs text-muted-foreground">
              {note}
            </p>
          )}
        </div>
        {action}
      </div>
    </header>
  )
}

/** One line of totals above a list. */
export const Summary = ({ items }: { items: [label: string, value: string, bad?: boolean][] }) => (
  <p data-testid="summary" className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
    {items.map(([label, value, bad]) => (
      <span key={label}>
        {label} <b className={cn("font-semibold", bad ? "text-destructive" : "text-foreground")}>{value}</b>
      </span>
    ))}
  </p>
)

export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl data-testid="facts" className="grid gap-x-8 gap-y-2 text-[13px] sm:grid-cols-2">
    {rows.map(([k, v]) => (
      <div key={k} className="grid grid-cols-[6.5rem_1fr] items-baseline gap-2">
        <dt className="text-muted-foreground">{k}</dt>
        <dd className="min-w-0 wrap-anywhere">{v}</dd>
      </div>
    ))}
  </dl>
)

export const TextLink = ({ className, ...p }: ComponentProps<"a">) => (
  <a className={cn("rounded-sm text-link underline-offset-4 hover:underline max-lg:py-2", className)} {...p} />
)

/** Centred dialog on desktop, full-height sheet below 1024px. Both are the same Radix dialog. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const wide = useWide()
  const props = { open: true, onOpenChange: (open: boolean) => !open && onClose() }
  return wide ? (
    <Dialog {...props}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="pr-8 leading-snug wrap-anywhere">{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  ) : (
    <Sheet {...props}>
      <SheetContent
        aria-describedby={undefined}
        className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetHeader className="pr-14">
          <SheetTitle className="wrap-anywhere">{title}</SheetTitle>
        </SheetHeader>
        <div className="px-4 pb-6">{children}</div>
      </SheetContent>
    </Sheet>
  )
}

/** Form with a busy state; errors thrown by onSubmit are shown above the button. */
export function ActionForm({
  onSubmit,
  submitLabel,
  variant,
  children,
  ...props
}: Omit<ComponentProps<"form">, "onSubmit"> & {
  onSubmit: (fd: FormData) => Promise<void> | void
  submitLabel: string
  variant?: ComponentProps<typeof Button>["variant"]
}) {
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    setError("")
    setBusy(true)
    try {
      await onSubmit(new FormData(e.currentTarget))
    } catch (ex) {
      setError((ex as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form noValidate className="flex flex-col gap-3.5" onSubmit={submit} {...props}>
      {children}
      <FieldError>{error}</FieldError>
      <Button type="submit" variant={variant} disabled={busy} className="w-full">
        {submitLabel}
      </Button>
    </form>
  )
}

export const TextField = ({ label, id, ...props }: ComponentProps<typeof Input> & { label: string; id: string }) => (
  <Field>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Input id={id} {...props} />
  </Field>
)

export const SelectField = ({
  label,
  id,
  options,
  placeholder,
  ...props
}: ComponentProps<typeof Select> & {
  label: string
  id: string
  options: [value: string, label: string][]
  placeholder?: string
}) => (
  <Field>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Select {...props}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </Field>
)

/** Money input state. check() returns kopiykas, or shows the error, focuses the input and returns null. */
export function useMoney(max?: number) {
  const ref = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState("")
  const [error, setError] = useState("")
  const validate = (v: string, required: boolean) => {
    const kop = parseMoney(v)
    if (!v.trim()) setError(required ? "Вкажіть суму." : "")
    else if (kop == null)
      setError(
        /^[0\s.,]+$/.test(v) ? "Сума має бути більше нуля." : "Лише цифри й кома, наприклад 1500 або 1500,50."
      )
    else if (max != null && kop > max) setError(`Більше за залишок. Максимум ${money(max)}.`)
    else {
      setError("")
      return kop
    }
    return null
  }
  return {
    ref,
    value,
    error,
    set: (v: string) => {
      setValue(v)
      validate(v, false)
    },
    check: () => {
      const kop = validate(value, true)
      if (kop == null) ref.current?.focus()
      return kop
    },
  }
}

export function MoneyField({
  money: m,
  id,
  hint,
  extra,
}: {
  money: ReturnType<typeof useMoney>
  id: string
  hint?: string
  extra?: ReactNode
}) {
  return (
    <Field data-invalid={!!m.error}>
      <FieldLabel htmlFor={id}>Сума, ₴</FieldLabel>
      <div className="flex gap-2">
        <Input
          ref={m.ref}
          id={id}
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
          value={m.value}
          onChange={(e) => m.set(e.target.value)}
          aria-invalid={!!m.error}
          aria-describedby={`${id}-error ${id}-hint`}
        />
        {extra}
      </div>
      {hint && (
        <FieldDescription id={`${id}-hint`} className="text-xs">
          {hint}
        </FieldDescription>
      )}
      <FieldError id={`${id}-error`} className="text-xs">
        {m.error}
      </FieldError>
    </Field>
  )
}
