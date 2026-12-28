import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import { cn } from "cn"
import { ClockAlert, FileText, LogOut, Users } from "lucide-react"

import { ActionForm, MeProvider, TextField, useWide } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Toaster } from "@/components/ui/sonner"
import { api, get, setOnUnauthorized } from "@/lib/api"
import type { User } from "@/lib/api"
import { SECTIONS } from "@/lib/crm"
import { currentSection, navigate, parseHash, useHash } from "@/lib/router"
import { ClientPage } from "@/pages/client"
import { InvoicePage } from "@/pages/invoice"
import { ClientsPage, DebtorsPage, InvoicesPage } from "@/pages/lists"

const ROUTES: [RegExp, (id: string) => ReactNode][] = [
  [/^\/clients$/, () => <ClientsPage />],
  [/^\/clients\/(\d+)$/, (id) => <ClientPage id={id} />],
  [/^\/invoices$/, () => <InvoicesPage />],
  [/^\/invoices\/(\d+)$/, (id) => <InvoicePage id={id} />],
  [/^\/debtors$/, () => <DebtorsPage />],
]

export default function App() {
  const [me, setMe] = useState<User | null>() // undefined = still asking the server
  const wide = useWide()
  useEffect(() => {
    setOnUnauthorized(() => setMe(null))
    get<{ user: User }>("/me").then(
      (r) => setMe(r.user),
      () => setMe(null)
    )
  }, [])
  if (me === undefined) return null
  return (
    <>
      {me ? (
        <MeProvider value={me}>
          <Shell me={me} onLogout={() => setMe(null)} />
        </MeProvider>
      ) : (
        <Login onLogin={setMe} />
      )}
      {/* on phones the toast sits above the tab bar */}
      <Toaster
        position={wide ? "bottom-right" : "bottom-center"}
        mobileOffset={{ bottom: 72 }}
        containerAriaLabel="Сповіщення"
      />
    </>
  )
}

function Login({ onLogin }: { onLogin: (me: User) => void }) {
  useEffect(() => void (document.title = "Вхід · Облік оплат"), [])
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full max-w-xs">
        <CardHeader>
          <h1 className="text-lg font-semibold">Облік оплат</h1>
        </CardHeader>
        <CardContent>
          <ActionForm
            aria-label="Вхід"
            submitLabel="Увійти"
            onSubmit={async (fd) => {
              const { user } = await api<{ user: User }>("POST", "/login", {
                login: String(fd.get("login")).trim(),
                password: fd.get("password"),
              })
              onLogin(user)
            }}
          >
            <TextField id="login" label="Логін" name="login" autoComplete="username" autoCapitalize="none" required autoFocus />
            <TextField id="password" label="Пароль" name="password" type="password" autoComplete="current-password" required />
          </ActionForm>
        </CardContent>
      </Card>
    </main>
  )
}

const NAV = [
  ["clients", Users],
  ["invoices", FileText],
  ["debtors", ClockAlert],
] as const

function Shell({ me, onLogout }: { me: User; onLogout: () => void }) {
  useHash()
  const wide = useWide()
  const { path } = parseHash()
  const hit = ROUTES.find(([re]) => re.test(path))
  useEffect(() => {
    if (!hit) navigate("#/clients", { replace: true })
  }, [hit])

  const logout = async () => {
    await api("POST", "/logout").catch(() => {}) // already logged out
    navigate("#/clients")
    onLogout()
  }
  const brand = (
    <a href="#/clients" className="font-semibold tracking-tight">
      Облік оплат
    </a>
  )
  const who = (
    <div className="flex min-w-0 items-center gap-1 text-[13px]">
      <span className="min-w-0 flex-1 truncate">
        {me.name}{" "}
        <span data-testid="role" className="text-muted-foreground">
          {me.role === "owner" ? "власник" : "менеджер"}
        </span>
      </span>
      <Button variant="ghost" size="icon" aria-label="Вийти" title="Вийти" onClick={logout}>
        <LogOut />
      </Button>
    </div>
  )
  const nav = (
    <nav
      aria-label="Розділи"
      className={wide ? "flex flex-col gap-0.5" : "fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t bg-background pb-[env(safe-area-inset-bottom)]"}
    >
      {NAV.map(([id, Icon]) => (
        <Button
          key={id}
          asChild
          variant="ghost"
          className={cn(
            "text-muted-foreground aria-[current=page]:text-foreground",
            wide
              ? "justify-start gap-2.5 aria-[current=page]:bg-muted"
              : "h-14 flex-col gap-1 rounded-none text-[11px] max-lg:h-14 max-lg:px-1 aria-[current=page]:text-link"
          )}
        >
          <a href={`#/${id}`} aria-current={currentSection() === id ? "page" : undefined}>
            <Icon className={wide ? "" : "size-5"} />
            {SECTIONS[id]}
          </a>
        </Button>
      ))}
    </nav>
  )

  return (
    <div className="lg:grid lg:grid-cols-[11.5rem_1fr] xl:grid-cols-[13rem_1fr]">
      <Button asChild className="fixed top-2 left-2 z-50 not-focus:sr-only">
        <a
          href="#main"
          onClick={(e) => {
            e.preventDefault() // the hash is the router's
            document.getElementById("main")?.focus()
          }}
        >
          До вмісту
        </a>
      </Button>
      {wide ? (
        <aside className="sticky top-0 flex h-dvh flex-col gap-4 border-r p-3">
          <div className="px-2.5 pt-1">{brand}</div>
          {nav}
          <div className="mt-auto pl-2.5">{who}</div>
        </aside>
      ) : (
        <>
          <div className="sticky top-0 z-40 flex min-h-12 items-center justify-between gap-3 border-b bg-background pt-[env(safe-area-inset-top)] pr-1 pl-4">
            {brand}
            {who}
          </div>
          {nav}
        </>
      )}
      <main
        id="main"
        tabIndex={-1}
        className="flex min-w-0 flex-col gap-3 p-4 outline-none max-lg:pb-24 xl:px-6"
      >
        <div key={path} className="contents">
          {hit?.[1](path.match(hit[0])![1])}
        </div>
      </main>
    </div>
  )
}
