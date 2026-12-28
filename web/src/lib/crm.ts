import type { Invoice, Status, User } from "@/lib/api"

export const STATUS: Record<Status, string> = {
  issued: "Виставлено",
  waiting: "Очікуємо",
  partial: "Частково оплачено",
  paid: "Оплачено",
  refund: "Повернення",
}
export const STATUS_ORDER = Object.keys(STATUS) as Status[]
export const STATUS_HELP: Record<Status, string> = {
  issued: "Рахунок створено, клієнт його отримав. Ставить менеджер або власник, поки оплат немає.",
  waiting: "Клієнт пообіцяв оплатити, чекаємо гроші. Ставить менеджер або власник, поки оплат немає.",
  partial: "Частину суми сплачено. Ставиться автоматично після оплати.",
  paid: "Сплачено повністю. Ставиться автоматично, коли залишок дорівнює нулю.",
  refund: "Гроші повертаємо клієнту, рахунок не вважається боргом. Ставить лише власник.",
}
export const SECTIONS = { clients: "Клієнти", invoices: "Рахунки", debtors: "Хто не оплатив" }

const moneyFmt = new Intl.NumberFormat("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const money = (kop: number) => moneyFmt.format(kop / 100).replace(/[\u202f\u00a0]/g, "\u00a0") + "\u00a0₴"
/** Summary lines only; tables keep kopiykas so digits align. */
export const moneyShort = (kop: number) => money(kop).replace(",00", "")

/** "1 234,5" / "1234.50" -> 123450 kopiykas; null when invalid. */
export function parseMoney(str: string) {
  const s = str.replace(/[\s\u00a0₴]/g, "").replace(",", ".")
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const [int, frac = ""] = s.split(".")
  const kop = Number(int) * 100 + Number(frac.padEnd(2, "0"))
  return kop > 0 && Number.isSafeInteger(kop) ? kop : null
}

export const fmtDate = (d: string) => d.slice(0, 10).split("-").reverse().join(".")
export const addDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10) // UTC, same as the server
export const today = () => addDays(0)
export const daysFrom = (d: string) => Math.round((Date.parse(d) - Date.parse(today())) / 864e5) // >0 future, <0 past

const plurals = new Intl.PluralRules("uk")
function plural(n: number, one: string, few: string, many: string) {
  const rule = plurals.select(n)
  return rule === "one" ? one : rule === "few" ? few : many
}
export const daysWord = (n: number) => `${n} ${plural(n, "день", "дні", "днів")}`
export const invWord = (n: number) => plural(n, "рахунок", "рахунки", "рахунків")
export const telHref = (p: string) => "tel:" + p.replace(/[^\d+]/g, "")

export const isOpen = (i: Invoice) => i.remaining > 0 && i.status !== "paid" && i.status !== "refund"
export const isOverdue = (i: Invoice) => isOpen(i) && i.due_date < today()
export const sumRest = (list: { remaining: number }[]) => list.reduce((s, x) => s + x.remaining, 0)
export const roleNote = (me: User) =>
  me.role === "owner" ? "Ви бачите всіх менеджерів." : "Ви бачите лише своїх клієнтів і рахунки."

/** How urgent the due date is: "27 днів" (overdue) / "строк сьогодні" / "через 5 днів". */
export function dueInfo(i: Invoice): { text: string; tone: "late" | "soon" | "" } {
  if (isOverdue(i)) return { text: daysWord(-daysFrom(i.due_date)), tone: "late" }
  if (!isOpen(i)) return { text: "", tone: "" }
  const d = daysFrom(i.due_date)
  return { text: d === 0 ? "строк сьогодні" : `через ${daysWord(d)}`, tone: d <= 3 ? "soon" : "" }
}
export const toneCls = { late: "text-destructive", soon: "text-warning", "": "text-muted-foreground" }
