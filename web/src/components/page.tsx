import type { ReactNode } from "react"

import { PageHeader } from "@/components/common"
import { FieldError } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { useLoad } from "@/lib/api"

/** Loads a page's data; keeps the old content on screen while it reloads. */
export function Page<T>(props: { load: () => Promise<T>; render: (data: T, reload: () => Promise<void>) => ReactNode }) {
  const { data, error, reload } = useLoad(props.load)
  if (error)
    return (
      <>
        <PageHeader title="Не вдалося відкрити" crumbs={[["#/clients", "Клієнти"]]} />
        <FieldError>{error}</FieldError>
      </>
    )
  if (data) return props.render(data, reload)
  return (
    // appears only when loading takes longer than 150 ms
    <div aria-hidden className="flex animate-in flex-col gap-4 delay-150 fill-mode-backwards fade-in">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-80 w-full" />
    </div>
  )
}
