// shadcn Data Table (TanStack Table v9) with all state in the URL: ?q=&st=&sort=remaining:desc&page=2&per=25
import { useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import {
  columnFacetingFeature,
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_arrIncludes,
  functionalUpdate,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
} from "@tanstack/react-table"
import type { ColumnDef } from "@tanstack/react-table"
import { cn } from "cn"
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, ListFilter, Search, X } from "lucide-react"

import { Summary, useWide } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { parseHash, useHash, writeQuery } from "@/lib/router"

type Meta = {
  label: string
  right?: boolean
  className?: string
  /** Words for "ascending / descending" in the mobile sort menu. */
  words?: [asc: string, desc: string]
}
const features = tableFeatures({
  columnFilteringFeature,
  columnFacetingFeature,
  columnVisibilityFeature,
  rowSortingFeature,
  rowPaginationFeature,
  filteredRowModel: createFilteredRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  columnMeta: metaHelper<Meta>(),
})
type Features = typeof features
export type Column<T extends object> = ColumnDef<Features, T, any>

const WORDS = {
  text: ["А → Я", "Я → А"],
  num: ["спочатку менші", "спочатку більші"],
  date: ["спочатку ранні", "спочатку пізні"],
} satisfies Record<string, [string, string]>

/** Column shorthand: a header label, the value to sort by (omit for an unsortable column) and the cell. */
export function column<T extends object>(
  id: string,
  label: string,
  cell: (row: T) => ReactNode,
  opts: Omit<Meta, "label"> & { sort?: [(row: T) => string | number, keyof typeof WORDS] } = {}
): Column<T> {
  const { sort, ...meta } = opts
  const type = sort?.[1] ?? "text"
  return createColumnHelper<Features, T>().accessor((row) => sort?.[0](row) ?? "", {
    id,
    cell: (c) => cell(c.row.original),
    enableSorting: !!sort,
    sortDescFirst: type === "num",
    sortFn:
      type === "text"
        ? (a, b, col) => String(a.getValue(col)).localeCompare(String(b.getValue(col)), "uk")
        : sortFn_basic,
    meta: { words: WORDS[type], ...meta, label },
  })
}

export type Filter<T> = {
  id: string
  label: string
  kind: "chips" | "select" | "toggle"
  /** [value, label]; a chips or select filter also gets `all`. */
  options: [value: string, label: string][]
  all?: string
  /** Every option value this row belongs to. */
  values: (row: T) => string[]
  /** Keep it behind the «Фільтри» button on desktop too. */
  more?: boolean
  hideZero?: boolean
}

const ALL = "all" // Radix does not allow an empty option value
const PER = [10, 25, 50]

export function DataList<T extends object>(props: {
  label: string
  title?: string
  items: T[]
  columns: Column<T>[]
  filters: Filter<T>[]
  search?: { text: (row: T) => string; placeholder: string }
  defaultSort: string
  empty: string
  summary?: (rows: T[]) => [string, string, boolean?][]
  /** Row content below 1024px, where there is no table. */
  mobileRow: (row: T) => ReactNode
}) {
  const { items, columns, filters, search, defaultSort } = props
  const wide = useWide()
  useHash() // re-render when the URL changes
  const root = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)

  // ---- URL -> state
  const read = () => {
    const { query } = parseHash()
    const [id, dir] = (query.get("sort") ?? "").split(":")
    const sortOk = columns.some((c) => c.id === id && c.enableSorting) && (dir === "asc" || dir === "desc")
    return {
      q: search ? (query.get("q") ?? "").trim() : "",
      picked: Object.fromEntries(
        filters.map((f) => {
          const v = query.get(f.id) ?? ""
          return [f.id, f.options.some(([o]) => o === v) ? v : ""]
        })
      ) as Record<string, string>,
      sort: sortOk ? `${id}:${dir}` : defaultSort,
      page: Math.max(1, parseInt(query.get("page") ?? "", 10) || 1),
      per: PER.includes(Number(query.get("per"))) ? Number(query.get("per")) : PER[0],
    }
  }
  type State = ReturnType<typeof read>
  // ---- state -> URL
  const write = (s: State, replace = false) => {
    const p = new URLSearchParams()
    if (s.q) p.set("q", s.q)
    for (const f of filters) if (s.picked[f.id]) p.set(f.id, s.picked[f.id])
    if (s.sort !== defaultSort) p.set("sort", s.sort)
    if (s.page > 1) p.set("page", String(s.page))
    if (s.per !== PER[0]) p.set("per", String(s.per))
    writeQuery(p, replace)
  }
  const patch = (p: Partial<State>, replace = false) => write({ ...read(), page: 1, ...p }, replace)
  const pick = (id: string, v: string) => patch({ picked: { ...read().picked, [id]: v === ALL ? "" : v } })
  const st = read()

  // ---- search box: local text, debounced into the URL
  const [text, setText] = useState(st.q)
  const written = useRef(st.q)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    // the URL changed from outside (back, reset, a link), not from typing
    if (st.q !== written.current) {
      clearTimeout(timer.current)
      written.current = st.q
      setText(st.q)
    }
  }, [st.q])
  const type = (v: string) => {
    setText(v)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      written.current = v.trim()
      patch({ q: v.trim() }, true)
    }, 200)
  }
  const reset = () => {
    clearTimeout(timer.current)
    written.current = ""
    setText("")
    patch({ q: "", picked: {} })
  }

  // ---- table: search and filters are hidden columns, so faceted counts come from the library
  const allColumns = useMemo<Column<T>[]>(() => {
    const helper = createColumnHelper<Features, T>()
    return [
      ...columns,
      helper.accessor((row) => search?.text(row).toLowerCase() ?? "", {
        id: "f:q",
        filterFn: (row, id, q: string) => {
          const hay = row.getValue<string>(id)
          return hay.includes(q) || hay.includes(q.replace(/[\s()-]/g, "")) // "(050) 111" finds +38050111…
        },
      }),
      ...filters.map((f) =>
        helper.accessor((row) => f.values(row), {
          id: "f:" + f.id,
          filterFn: filterFn_arrIncludes,
          getUniqueValues: f.values,
        })
      ),
    ]
    // columns, filters and search are fixed for a mounted page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  const [sortId, sortDir] = st.sort.split(":")
  const sorting = [{ id: sortId, desc: sortDir === "desc" }]
  const table = useTable({
    features,
    data: items,
    columns: allColumns,
    enableSortingRemoval: false,
    autoResetPageIndex: false,
    state: {
      sorting,
      pagination: { pageIndex: st.page - 1, pageSize: st.per },
      columnFilters: [
        ...(st.q ? [{ id: "f:q", value: st.q.toLowerCase() }] : []),
        ...filters.filter((f) => st.picked[f.id]).map((f) => ({ id: "f:" + f.id, value: [st.picked[f.id]] })),
      ],
      columnVisibility: Object.fromEntries(["q", ...filters.map((f) => f.id)].map((id) => ["f:" + id, false])),
    },
    onSortingChange: (u) => {
      const [s] = functionalUpdate(u, sorting)
      patch({ sort: `${s.id}:${s.desc ? "desc" : "asc"}` })
    },
  })

  const found = table.getFilteredRowModel().rows.map((r) => r.original)
  const pages = Math.max(1, table.getPageCount())
  const page = Math.min(st.page, pages)
  useEffect(() => {
    if (st.page > pages) patch({ page: pages }, true)
  })
  const rows = table.getRowModel().rows
  const from = (page - 1) * st.per
  const go = (p: number) => {
    patch({ page: p })
    if (root.current && root.current.getBoundingClientRect().top < 0) root.current.scrollIntoView({ block: "start" })
  }

  // ---- controls
  const control = (f: Filter<T>, stacked: boolean) => {
    const value = st.picked[f.id] || ALL
    const id = "filter-" + f.id
    if (f.kind === "toggle")
      return (
        <Field key={f.id} orientation="horizontal" className="w-auto max-lg:min-h-11">
          <Checkbox id={id} checked={value !== ALL} onCheckedChange={(on) => pick(f.id, on ? f.options[0][0] : ALL)} />
          <FieldLabel htmlFor={id} className="font-normal">
            {f.label}
          </FieldLabel>
        </Field>
      )
    const options: [string, string][] = [[ALL, f.all ?? "Усі"], ...f.options]
    if (f.kind === "select")
      return (
        <Field key={f.id} className={stacked ? "" : "w-auto"}>
          {stacked && <FieldLabel htmlFor={id}>{f.label}</FieldLabel>}
          <Select value={value} onValueChange={(v) => pick(f.id, v)}>
            <SelectTrigger id={id} aria-label={f.label}>
              <SelectValue />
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
    const col = table.getColumn("f:" + f.id)!
    const counts = col.getFacetedUniqueValues()
    const count = (v: string) => (v === ALL ? col.getFacetedRowModel().rows.length : (counts.get(v) ?? 0))
    const group = (
      <ToggleGroup
        key={f.id}
        type="single"
        value={value}
        onValueChange={(v) => pick(f.id, v || ALL)}
        aria-label={f.label}
        id={id}
        spacing={stacked ? 1 : 0}
        variant="outline"
        className={stacked ? "grid w-full grid-cols-2" : ""}
      >
        {options
          .filter(([v]) => !f.hideZero || v === ALL || v === value || count(v))
          .map(([v, l]) => (
            <ToggleGroupItem
              key={v}
              value={v}
              className={cn(
                "font-normal text-muted-foreground data-[state=on]:text-foreground",
                stacked ? "justify-between" : "text-[13px]"
              )}
            >
              <span className={stacked ? "contents" : ""}>
                {l} <span className="text-xs text-muted-foreground">{count(v)}</span>
              </span>
            </ToggleGroupItem>
          ))}
      </ToggleGroup>
    )
    return stacked ? (
      <Field key={f.id}>
        <FieldTitle>{f.label}</FieldTitle>
        {group}
      </Field>
    ) : (
      group
    )
  }

  const active = !!st.q || filters.some((f) => st.picked[f.id])
  const inPanel = filters.filter((f) => !wide || f.more)
  const panelCount = inPanel.filter((f) => st.picked[f.id]).length
  const opener = (
    <Button variant="outline" className="lg:ml-auto">
      <ListFilter /> Фільтри
      {panelCount > 0 && <span className="text-link">{panelCount}</span>}
    </Button>
  )
  const resetButton = (
    <Button variant="ghost" onClick={reset}>
      <X /> Скинути
    </Button>
  )
  const sortable = table.getVisibleLeafColumns().filter((c) => c.getCanSort())

  return (
    <>
      {props.summary && <Summary items={props.summary(found)} />}
      <section
        ref={root}
        aria-label={props.label}
        className="scroll-mt-16 border-y bg-card max-lg:-mx-4 lg:rounded-xl lg:border-x"
      >
        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b p-2 max-lg:px-4">
            {props.title && <h2 className="mr-auto pl-1 text-sm font-medium">{props.title}</h2>}
            {search && (
              <InputGroup className="w-auto flex-1 lg:max-w-60 lg:min-w-44">
                <InputGroupInput
                  type="search"
                  value={text}
                  onChange={(e) => type(e.target.value)}
                  placeholder={search.placeholder}
                  aria-label={search.placeholder}
                  autoComplete="off"
                  enterKeyHint="search"
                />
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
              </InputGroup>
            )}
            {wide && filters.filter((f) => !f.more).map((f) => control(f, false))}
            {wide && active && resetButton}
            {wide && inPanel.length > 0 && (
              <Popover>
                <PopoverTrigger asChild>{opener}</PopoverTrigger>
                <PopoverContent align="end" className="gap-4 p-3" aria-label="Фільтри">
                  {inPanel.map((f) => control(f, true))}
                </PopoverContent>
              </Popover>
            )}
            {!wide && (
              <Sheet open={open} onOpenChange={setOpen}>
                <SheetTrigger asChild>{opener}</SheetTrigger>
                <SheetContent
                  aria-describedby={undefined}
                  className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md"
                >
                  <SheetHeader>
                    <SheetTitle>Фільтри й сортування</SheetTitle>
                  </SheetHeader>
                  <div className="flex flex-col gap-5 px-4">
                    {inPanel.map((f) => control(f, true))}
                    <Field>
                      <FieldLabel htmlFor="sort">Сортування</FieldLabel>
                      <Select value={st.sort} onValueChange={(sort) => patch({ sort })}>
                        <SelectTrigger id="sort">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper">
                          {sortable.flatMap((c) =>
                            (["asc", "desc"] as const).map((d, i) => (
                              <SelectItem key={c.id + d} value={`${c.id}:${d}`}>
                                {c.columnDef.meta!.label}: {c.columnDef.meta!.words![i]}
                              </SelectItem>
                            ))
                          )}
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  <SheetFooter className="flex-row *:flex-1">
                    {active && resetButton}
                    <Button onClick={() => setOpen(false)}>Показати ({found.length})</Button>
                  </SheetFooter>
                </SheetContent>
              </Sheet>
            )}
          </div>
        )}

        {found.length === 0 ? (
          <div data-testid="empty" className="flex flex-col items-center gap-3 px-4 py-12 text-center text-muted-foreground">
            <p>{items.length ? "Нічого не знайдено за цими фільтрами." : props.empty}</p>
            {items.length > 0 && (
              <Button variant="outline" onClick={reset}>
                Скинути фільтри
              </Button>
            )}
          </div>
        ) : wide ? (
          <Table aria-label={props.label}>
            <TableHeader>
              {table.getHeaderGroups().map((g) => (
                <TableRow key={g.id} className="hover:bg-transparent">
                  {g.headers.map(({ id, column: c }) => {
                    const { label, right, className } = c.columnDef.meta!
                    const dir = c.getIsSorted()
                    const Arrow = dir === "asc" ? ArrowUp : dir === "desc" ? ArrowDown : ChevronsUpDown
                    return (
                      <TableHead
                        key={id}
                        className={cn(right && "text-right", className)}
                        aria-sort={
                          !c.getCanSort() ? undefined : dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"
                        }
                      >
                        {c.getCanSort() ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            title={`Сортувати за: ${label}`}
                            onClick={() => c.toggleSorting()}
                            className={cn("text-[13px]", right ? "-mr-2" : "-ml-2", dir && "text-foreground")}
                          >
                            {label} <Arrow className={dir ? "text-link" : "opacity-40"} />
                          </Button>
                        ) : (
                          label
                        )}
                      </TableHead>
                    )
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} data-testid="row" className="relative">
                  {r.getVisibleCells().map((c) => (
                    <TableCell
                      key={c.id}
                      data-col={c.column.id}
                      className={cn(c.column.columnDef.meta!.right && "text-right", c.column.columnDef.meta!.className)}
                    >
                      <table.FlexRender cell={c} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <ul aria-label={props.label} className="divide-y">
            {rows.map((r) => (
              <li key={r.id} data-testid="row" className="relative px-4 py-2 active:bg-muted/50">
                {props.mobileRow(r.original)}
              </li>
            ))}
          </ul>
        )}

        {found.length > 0 && (
          <div className="flex min-h-11 flex-wrap items-center gap-2 border-t px-3 py-1.5 text-[13px] text-muted-foreground max-lg:px-4">
            <p role="status" data-testid="count" className={cn("mr-auto", pages > 1 && "max-sm:basis-full")}>
              Показано {from + 1}–{from + rows.length} з {found.length}
            </p>
            {pages > 1 && (
              <nav aria-label="Сторінки" className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Попередня сторінка"
                  disabled={page <= 1}
                  onClick={() => go(page - 1)}
                >
                  <ChevronLeft />
                </Button>
                <span>
                  {page} / {pages}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Наступна сторінка"
                  disabled={page >= pages}
                  onClick={() => go(page + 1)}
                >
                  <ChevronRight />
                </Button>
              </nav>
            )}
            {(found.length > PER[0] || st.per !== PER[0]) && (
              <Select value={String(st.per)} onValueChange={(v) => patch({ per: Number(v) })}>
                <SelectTrigger aria-label="Рядків на сторінці">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {PER.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      По {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        )}
      </section>
    </>
  )
}

/** The row's main link: covers the whole row. */
export const RowLink = ({ href, children, ...rest }: { href: string; children: ReactNode; "aria-label"?: string }) => (
  <a
    href={href}
    className="font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
    {...rest}
  >
    {children}
  </a>
)

/** Two lines: main link and amount, then details and urgency. */
export const MobileRow = ({ link, amount, sub, side }: Record<"link" | "amount" | "sub" | "side", ReactNode>) => (
  <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
    <div className="truncate">{link}</div>
    <div className="text-right font-medium">{amount}</div>
    <div className="truncate text-xs text-muted-foreground">{sub}</div>
    <div className="text-right text-xs text-muted-foreground">{side}</div>
  </div>
)
