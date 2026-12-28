import { useCallback, useEffect, useRef, useState } from "react"

export type Status = "issued" | "waiting" | "partial" | "paid" | "refund"
export type User = { id: number; name: string; role: "owner" | "manager" }
export type Manager = { id: number; name: string }
export type Client = {
  id: number
  name: string
  phone: string
  manager_id: number
  manager_name: string
}
export type ClientRow = Client & { invoices_count: number; remaining_total: number }
export type Payment = { id: number; amount: number; paid_at: string }
export type Invoice = {
  id: number
  client_id: number
  client_name: string
  manager_id: number
  manager_name: string
  amount: number
  paid: number
  remaining: number
  status: Status
  due_date: string
  created_at: string
  payments?: Payment[]
}
export type Debtor = {
  invoice_id: number
  client_id: number
  client_name: string
  manager_id: number
  manager_name: string
  remaining: number
  due_date: string
  days_overdue: number
}

let onUnauthorized = () => {}
export const setOnUnauthorized = (fn: () => void) => void (onUnauthorized = fn)

export async function api<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  const res = await fetch("/api" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  })
  const data = await res.json().catch(() => null)
  if (res.status === 401 && path !== "/login") {
    onUnauthorized()
    throw new Error("Сесія завершилась. Увійдіть знову.")
  }
  if (!res.ok) throw new Error(data?.error || `Помилка сервера (${res.status})`)
  return data
}

export const get = <T>(path: string) => api<T>("GET", path)
export const getManagers = (me: User) => (me.role === "owner" ? get<Manager[]>("/managers") : Promise.resolve([]))

/** Loads page data once per mount. Pages are keyed by path, so a new path is a new mount. */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: string }>({})
  const latest = useRef(load)
  const alive = useRef(true)
  const reload = useCallback(async () => {
    try {
      const data = await latest.current()
      if (alive.current) setState({ data })
    } catch (e) {
      if (alive.current) setState({ error: (e as Error).message })
    }
  }, [])
  useEffect(() => {
    alive.current = true
    void reload()
    return () => void (alive.current = false)
  }, [reload])
  return { ...state, reload }
}
