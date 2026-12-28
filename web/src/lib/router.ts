// Hash routing with list state in the query: #/invoices?st=partial&page=2
import { useSyncExternalStore } from "react"

const LISTS = ["clients", "invoices", "debtors"] as const
export type Section = (typeof LISTS)[number]

const listeners = new Set<() => void>()
const last: Record<string, string> = {} // path -> last full hash, so breadcrumbs return to a list with its filters
let section: Section = "clients" // the list the user came from

export function parseHash(hash = location.hash) {
  const [path, query = ""] = hash.replace(/^#/, "").split("?")
  return { path: path || "/clients", query: new URLSearchParams(query) }
}

function changed() {
  const { path } = parseHash()
  last[path] = location.hash
  const top = path.split("/")
  const hit = LISTS.find((s) => s === top[1])
  // an invoice page keeps the section it was opened from
  if (hit && !(hit === "invoices" && top[2])) section = hit
  listeners.forEach((l) => l())
}
addEventListener("hashchange", changed)
addEventListener("popstate", changed)
changed()

export function navigate(hash: string, { replace = false } = {}) {
  if (hash === location.hash) return
  history[replace ? "replaceState" : "pushState"](null, "", hash)
  changed()
}

export function writeQuery(params: URLSearchParams, replace: boolean) {
  const s = params.toString().replace(/%3A/g, ":")
  navigate("#" + parseHash().path + (s ? "?" + s : ""), { replace })
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export const useHash = () => useSyncExternalStore(subscribe, () => location.hash)
export const crumbHref = (path: string) => last[path] ?? "#" + path
export const currentSection = () => section
