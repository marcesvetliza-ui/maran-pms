import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { CreditCard, RefreshCw, ArrowUpRight } from "lucide-react";
import { useAuth } from "@/App";
import { apiRequest } from "@/lib/queryClient";
import { getLocalToday, fmtMoney } from "@/lib/utils";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import { onlineStatusLabels } from "@shared/onlinePayments";
import {
  ONLINE_PAYMENT_INBOX_PERMISSION,
  registrationLabels,
  movementProviderLabels,
  onlineMovementFilters,
  type OnlinePaymentMovement,
  type OnlinePaymentMovements,
  type OnlineMovementFilters,
} from "@shared/onlinePaymentMovements";
import { OnlinePaymentsSettings } from "@/components/configuration/online-payments-settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

const ReservationDetail = lazy(() =>
  import("@/components/planning-reservation-detail").then((m) => ({
    default: m.ReservationDetailModal,
  })),
);
const selectClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
type FilterDraft = Pick<
  OnlineMovementFilters,
  "from" | "to" | "search" | "provider" | "registration"
>;
const initialFilters = (): FilterDraft => {
  const today = getLocalToday();
  return {
    from: today.slice(0, 7) + "-01",
    to: today,
    search: "",
    provider: "all",
    registration: "all",
  };
};
function MovementRow({
  row,
  openReservation,
}: {
  row: OnlinePaymentMovement;
  openReservation?: () => void;
}) {
  const review =
    row.registration === "review" || row.registration === "annulled";
  return (
    <li
      className="rounded-xl border bg-card p-4 space-y-3"
      data-testid="online-payment-movement"
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1.1fr_1.5fr_1fr_1.4fr_1.5fr]">
        <div>
          <p className="text-xs text-muted-foreground mb-1">Fecha</p>
          <p className="text-sm">{formatDisplayDateTime(row.date)}</p>
          <p className="text-xs text-muted-foreground">
            {row.approvedAt ? "Aprobación del pago" : "Creación del enlace"}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground mb-1">
            Huésped / reserva
          </p>
          <p className="font-medium break-words">{row.guestName}</p>
          {openReservation ? (
            <Button
              variant="ghost"
              className="h-auto p-0 text-left whitespace-normal break-all"
              onClick={openReservation}
            >
              {row.reservationCode}
              <ArrowUpRight className="h-3 w-3 ml-1 shrink-0" />
              <span className="sr-only">Ver reserva</span>
            </Button>
          ) : (
            <p className="text-sm break-all">{row.reservationCode}</p>
          )}
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-1">Importe del pago</p>
          <p className="font-semibold">
            {row.providerAmount
              ? `${row.providerCurrency || "Moneda no informada"} ${fmtMoney(row.providerAmount)}`
              : row.providerPaymentId
                ? "Importe no verificable"
                : `ARS ${fmtMoney(row.expectedAmount)}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {row.providerPaymentId
              ? "Informado por Mercado Pago"
              : "Solicitado en el enlace"}
          </p>
          {row.providerPaymentId &&
            (!row.providerAmount ||
              Number(row.providerAmount) !== Number(row.expectedAmount) ||
              row.providerCurrency !== "ARS") && (
              <p className="text-xs mt-1">
                Solicitado: ARS {fmtMoney(row.expectedAmount)}
              </p>
            )}
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground mb-1">Mercado Pago</p>
          <Badge variant="outline" className="whitespace-normal">
            {movementProviderLabels[
              row.providerStatus as keyof typeof movementProviderLabels
            ] || row.providerStatus}
          </Badge>
          {row.providerPaymentId ? (
            <p className="text-xs text-muted-foreground break-all mt-1">
              Pago #{row.providerPaymentId}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground mt-1">
              {onlineStatusLabels[row.linkStatus] || row.linkStatus}
            </p>
          )}
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-1">Registro en PMS</p>
          <Badge
            variant={
              review
                ? "destructive"
                : row.registration === "registered"
                  ? "default"
                  : "outline"
            }
            className="whitespace-normal"
          >
            {registrationLabels[row.registration]}
          </Badge>
          {row.paymentId && (
            <p className="text-xs text-muted-foreground mt-1">
              {row.registration === "annulled"
                ? "Importe anulado"
                : "Anticipo registrado"}
              : ARS {fmtMoney(row.registeredAmount)}
            </p>
          )}
        </div>
      </div>
      {row.message && (
        <p
          className={`rounded-md p-3 text-sm break-words ${review ? "bg-destructive/10" : "bg-muted"}`}
        >
          {row.message}
        </p>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">Datos del enlace</summary>
        <div className="grid gap-1 pt-2">
          <span className="break-all">Identificador: {row.linkId}</span>
          <span>
            Creado: {formatDisplayDateTime(row.createdAt)} · Vence:{" "}
            {formatDisplayDateTime(row.expiresAt)}
          </span>
          {row.paymentId && (
            <span className="break-all">Cobro en PMS: {row.paymentId}</span>
          )}
        </div>
      </details>
    </li>
  );
}

export default function OnlinePaymentsPage() {
  const { user, hasPermission } = useAuth();
  const [, navigate] = useLocation();
  const allowed = !!user && hasPermission(ONLINE_PAYMENT_INBOX_PERMISSION);
  const admin = user?.role === "admin";
  const [tab, setTab] = useState(() =>
    admin &&
    new URLSearchParams(window.location.search).get("tab") === "configuration"
      ? "configuration"
      : "movements",
  );
  const [draft, setDraft] = useState(initialFilters);
  const [filters, setFilters] = useState<OnlineMovementFilters>(() =>
    onlineMovementFilters.parse(initialFilters()),
  );
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const movements = useQuery<OnlinePaymentMovements>({
    queryKey: ["online-payment-movements", user?.id, filters],
    enabled: allowed && tab === "movements",
    retry: false,
    refetchInterval: 30000,
    queryFn: async () => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters))
        if (value !== undefined && value !== "") params.set(key, String(value));
      return (
        await apiRequest("GET", `/api/online-payments/movements?${params}`)
      ).json();
    },
  });
  if (!allowed)
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold">Pagos online</h1>
        <p className="mt-3">
          No tenés permiso para consultar estos movimientos.
        </p>
      </div>
    );
  const data = movements.isError ? undefined : movements.data;
  const totalPages = Math.max(
    1,
    Math.ceil((data?.total || 0) / filters.pageSize),
  );
  return (
    <div
      className="p-4 md:p-6 space-y-6 min-w-0"
      data-testid="online-payments-page"
    >
      <div className="flex items-start gap-3">
        <CreditCard className="mt-1 h-7 w-7 text-primary shrink-0" />
        <div>
          <h1 className="text-2xl font-bold">Pagos online</h1>
          <p className="text-muted-foreground">
            Señas de reservas individuales · Mercado Pago
          </p>
        </div>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="movements">Movimientos</TabsTrigger>
          {admin && (
            <TabsTrigger value="configuration">Configuración</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="configuration" className="mt-5">
          {admin && <OnlinePaymentsSettings />}
        </TabsContent>
        <TabsContent value="movements" className="space-y-5 mt-5">
          <form
            className="rounded-xl border bg-card p-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = onlineMovementFilters.safeParse({
                ...draft,
                from: draft.from || undefined,
                to: draft.to || undefined,
                page: 1,
                pageSize: 25,
              });
              if (!parsed.success) {
                setError(
                  "Revisá las fechas: Desde debe ser anterior o igual a Hasta.",
                );
                return;
              }
              setError("");
              setFilters(parsed.data);
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
              <div className="space-y-1">
                <Label htmlFor="mp-from">Desde</Label>
                <Input
                  id="mp-from"
                  type="date"
                  value={draft.from || ""}
                  onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mp-to">Hasta</Label>
                <Input
                  id="mp-to"
                  type="date"
                  value={draft.to || ""}
                  onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mp-search">Huésped, reserva o pago</Label>
                <Input
                  id="mp-search"
                  maxLength={160}
                  placeholder="Buscar…"
                  value={draft.search}
                  onChange={(e) =>
                    setDraft({ ...draft, search: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mp-provider">Estado Mercado Pago</Label>
                <select
                  id="mp-provider"
                  className={selectClass}
                  value={draft.provider}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      provider: e.target.value as FilterDraft["provider"],
                    })
                  }
                >
                  <option value="all">Todos</option>
                  {Object.entries(movementProviderLabels).map(
                    ([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="mp-registration">Registro en PMS</Label>
                <select
                  id="mp-registration"
                  className={selectClass}
                  value={draft.registration}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      registration: e.target
                        .value as FilterDraft["registration"],
                    })
                  }
                >
                  <option value="all">Todos</option>
                  {Object.entries(registrationLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Aplicar filtros</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const next = initialFilters();
                  setDraft(next);
                  setFilters(onlineMovementFilters.parse(next));
                  setError("");
                }}
              >
                Mes actual
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void movements.refetch()}
                disabled={movements.isFetching}
              >
                <RefreshCw
                  className={`mr-2 h-4 w-4 ${movements.isFetching ? "animate-spin" : ""}`}
                />
                Actualizar
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Fecha de aprobación del pago; si todavía no hay aprobación, fecha
              de creación del enlace. Horario de Argentina.
            </p>
          </form>
          {movements.isPending && <p role="status">Consultando movimientos…</p>}
          {movements.isError && (
            <div role="alert" className="rounded-xl border p-4">
              <p>No se pudieron consultar los movimientos.</p>
              <Button
                variant="outline"
                className="mt-3"
                onClick={() => void movements.refetch()}
              >
                Reintentar
              </Button>
            </div>
          )}
          {data && (
            <>
              <p className="text-sm text-muted-foreground">
                Resultados:{" "}
                {filters.from
                  ? formatDisplayDate(filters.from)
                  : "Sin fecha inicial"}{" "}
                →{" "}
                {filters.to ? formatDisplayDate(filters.to) : "Sin fecha final"}
                . Totales de todos los resultados filtrados.
                {movements.isFetching && " Actualizando…"}
              </p>
              <div
                className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
                data-testid="online-payment-summary"
              >
                {[
                  [
                    "Registrado en PMS",
                    `ARS ${fmtMoney(data.summary.registeredAmount)}`,
                    `${data.summary.registeredCount} cobro(s) · importe bruto, sin anulados`,
                  ],
                  [
                    "Aprobados por registrar",
                    String(data.summary.approvedPending),
                    "Confirmados por Mercado Pago; registro pendiente",
                  ],
                  [
                    "Para revisar",
                    String(data.summary.review),
                    "Incluye cobros anulados en PMS",
                  ],
                  [
                    "Enlaces sin pago informado",
                    String(data.summary.withoutPayment),
                    "Todavía no se informó un pago",
                  ],
                ].map(([label, value, description]) => (
                  <div key={label} className="rounded-xl border bg-card p-4">
                    <p className="text-sm text-muted-foreground">{label}</p>
                    <p className="text-2xl font-semibold mt-1 break-words">
                      {value}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {description}
                    </p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Esta bandeja muestra operaciones generadas desde el PMS. Los
                importes registrados no representan el saldo disponible de la
                billetera ni descuentan comisiones o devoluciones.
              </p>
              {data.total === 0 ? (
                <p className="rounded-xl border p-8 text-center text-muted-foreground">
                  No hay movimientos para estos filtros.
                </p>
              ) : data.rows.length === 0 ? (
                <p className="rounded-xl border p-5">
                  La lista cambió. Volvé a la primera página para consultar los
                  resultados.
                  <Button
                    variant="ghost"
                    onClick={() => setFilters({ ...filters, page: 1 })}
                  >
                    Primera página
                  </Button>
                </p>
              ) : (
                <ul className="space-y-3">
                  {data.rows.map((row) => (
                    <MovementRow
                      key={row.rowId}
                      row={row}
                      openReservation={
                        hasPermission("sidebar:/reservations")
                          ? () => setSelected(row.reservationId)
                          : undefined
                      }
                    />
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  {data.total} resultado(s) · Página {filters.page} de{" "}
                  {totalPages}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    disabled={filters.page <= 1 || movements.isFetching}
                    onClick={() =>
                      setFilters({ ...filters, page: filters.page - 1 })
                    }
                  >
                    Anterior
                  </Button>
                  <Button
                    variant="outline"
                    disabled={
                      filters.page >= totalPages || movements.isFetching
                    }
                    onClick={() =>
                      setFilters({ ...filters, page: filters.page + 1 })
                    }
                  >
                    Siguiente
                  </Button>
                </div>
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>
      {selected && (
        <Suspense fallback={<p role="status">Abriendo reserva…</p>}>
          <ReservationDetail
            open
            reservationId={selected}
            onOpenChange={(open) => {
              if (!open) {
                setSelected(null);
                void movements.refetch();
              }
            }}
            onNavigate={navigate}
          />
        </Suspense>
      )}
    </div>
  );
}
