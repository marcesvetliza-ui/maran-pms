import { BOARD_ROOT, boardBucket, type BoardItem } from "@shared/boardItems";
import { lazy, Suspense, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, MessageSquare, X } from "lucide-react";
import { useAuth } from "@/App";
import {
  NEWS,
  NEWS_AREAS,
  areaPermission,
  type NewsArea,
} from "@shared/internalNews";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";

const News = lazy(() =>
  import("./internal-news").then((m) => ({ default: m.InternalNews })),
);
async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const r = await fetch(`/api/internal-news${path}`, {
    credentials: "include",
    cache: "no-store",
    signal,
  });
  if (!r.ok) throw new Error("No se pudieron consultar las novedades");
  return r.json();
}
function useSummary(area?: NewsArea) {
  const { user, hasPermission } = useAuth();
  const scope = Object.keys(NEWS_AREAS)
    .filter((a) => hasPermission(areaPermission(a as NewsArea)))
    .join(",");
  const allowed =
    hasPermission(NEWS.view) &&
    !!scope &&
    (!area || hasPermission(areaPermission(area)));
  const query = useQuery<{ day: string; today: number; previous: number }>({
    queryKey: [
      "internal-news",
      user?.id,
      user?.role,
      "summary",
      scope,
      area ?? "",
    ],
    queryFn: ({ signal }) => read(`/summary?area=${area ?? ""}`, signal),
    enabled: !!user && allowed,
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
    refetchInterval: 60_000,
  });
  return { ...query, allowed };
}

/** Mounts beside the working screen: opening this never navigates or remounts it. */
export function AreaNewsAccess({
  area,
  compact = false,
}: {
  area?: NewsArea;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const summary = useSummary(area);
  if (!summary.allowed) return null;
  const label = area
    ? `Novedades de ${NEWS_AREAS[area]}`
    : "Novedades de mis áreas";
  return (
    <>
      <Button
        variant="outline"
        className="min-h-10 shrink-0 gap-2 rounded-xl"
        aria-label={label}
        data-testid={`area-news-${area ?? "mine"}`}
        onClick={() => {
          // A payment/editor dialog owns focus until it closes. Never stack over it.
          if (!document.querySelector('[role="dialog"][data-state="open"]'))
            setOpen(true);
        }}
      >
        <MessageSquare aria-hidden="true" className="h-4 w-4" />
        <span className={compact ? "hidden sm:inline" : ""}>Novedades</span>
        {summary.data && (
          <span
            className={
              compact
                ? "hidden lg:inline text-xs text-muted-foreground"
                : "text-xs text-muted-foreground"
            }
          >
            {summary.data.today} para hoy
            {summary.data.previous > 0
              ? ` · ${summary.data.previous} ${summary.data.previous === 1 ? "pendiente anterior" : "pendientes anteriores"}`
              : ""}
          </span>
        )}
      </Button>
      <Dialog open={open && summary.allowed} onOpenChange={setOpen}>
        <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[92dvh] sm:w-[96vw] sm:max-w-7xl sm:rounded-2xl [&>button:last-child]:hidden">
          <DialogHeader className="shrink-0 border-b bg-background px-4 py-3 text-left sm:px-6">
            <div className="flex items-center justify-between gap-3">
              <DialogTitle className="flex items-center gap-2 text-lg">
                <MessageSquare className="h-5 w-5" />
                {label}
              </DialogTitle>
              <Button
                variant="outline"
                className="min-h-10 gap-2"
                onClick={() => setOpen(false)}
              >
                <X className="h-4 w-4" />
                Cerrar
              </Button>
            </div>
            <DialogDescription>
              Consultá la pizarra y los pendientes sin salir de tu pantalla de
              trabajo.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50 p-4 sm:p-6 dark:bg-slate-950">
            {open && (
              <Suspense fallback={<p role="status">Abriendo novedades…</p>}>
                <News initialArea={area ?? ""} embedded />
              </Suspense>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function DashboardNewsCard() {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const { user, hasPermission } = useAuth();
  const summary = useSummary();
  const boards = useQuery<BoardItem[]>({
    queryKey: [
      "internal-news", user?.id, user?.role, "dashboard-board-items",
      Object.keys(NEWS_AREAS)
        .filter(a => hasPermission(areaPermission(a as NewsArea))).join(","),
      summary.allowed,
    ],
    queryFn: async ({ signal }) => {
      const r = await fetch(BOARD_ROOT, { credentials: "include", cache: "no-store", signal });
      if (!r.ok) throw Error("No se pudo consultar la Pizarra");
      return r.json();
    },
    enabled: !!user && summary.allowed,
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
    refetchInterval: 60_000,
  });
  if (!summary.allowed) return null;
  const active = (boards.data ?? []).filter(
    (b) =>
      summary.data &&
      boardBucket(b, summary.data.day) === "active" &&
      hasPermission(areaPermission(b.area)),
  );
  return (
    <section
      className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4 sm:p-5 dark:border-blue-900 dark:bg-blue-950/20"
      aria-label="Pizarra y novedades internas"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
            Tu equipo · Hoy
          </p>
          <h2 className="mt-1 text-xl font-semibold">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={contentId}
              onClick={() => setExpanded(value => !value)}
              className="inline-flex min-h-11 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              Pizarra y novedades
              <ChevronRight aria-hidden="true" className={`h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none ${expanded ? "rotate-90" : ""}`} />
            </button>
          </h2>
        </div>
        <AreaNewsAccess />
      </div>
      <div id={contentId} hidden={!expanded}>
        {summary.isError || boards.isError ? (
          <p role="alert" className="mt-3 text-sm">
            No se pudieron consultar las novedades. Podés volver a abrirlas desde
            el botón.
          </p>
        ) : active.length ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {active.map((b) => (
              <article
                key={b.id}
                className="rounded-xl border border-blue-100 bg-background p-4 shadow-sm dark:border-blue-900"
              >
                <p className="mb-2 text-xs font-semibold text-blue-700 dark:text-blue-300">
                  {NEWS_AREAS[b.area]}
                </p>
                <p className="line-clamp-5 whitespace-pre-wrap text-sm leading-relaxed">
                  {"○ " + b.text}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {summary.isPending
              ? "Consultando la pizarra…"
              : "No hay indicaciones vigentes en la pizarra de tus áreas."}
          </p>
        )}
      </div>
    </section>
  );
}
