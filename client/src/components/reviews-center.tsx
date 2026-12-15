import { SurveySectorLinks, PersonalSurveySharing } from "./survey-sharing";
import { GoogleReviews } from "./google-reviews";
import type { GoogleReviewCoverage } from "@shared/unified-google-reviews";
import {
  surveySectors,
  permittedReviewSectors,
  surveySectorTargets,
  type SurveySector,
} from "@shared/survey-sectors";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { SurveyScheduleSettings } from "./survey-schedule-settings";
import { useSearch } from "wouter";
import { ReviewInboxControls } from "./review-inbox-controls";
import { ReviewInboxTable, ReviewComment } from "./review-inbox-table";
import {
  reviewToday,
  moveReviewDay,
  reviewPeriod,
  type ReviewDayMode,
} from "@/lib/review-period";
import {
  Star,
  MessageSquare,
  Plus,
  Send,
  Settings2,
  AlertTriangle,
  ChevronDown,
  ClipboardList,
} from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { useAuth } from "@/App";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatHotelDateTime } from "@/lib/hotelTime";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  reviewStates,
  reviewInboxState,
  reviewSources,
  needsReviewFollowup,
  type ReviewItem,
  type ReviewArea,
} from "@shared/reviews";
import { formatDisplayDate } from "@shared/date-display";

type Filters = Record<string, string>;
const emptyFilters: Filters = {
  search: "",
  from: "",
  to: "",
  dateField: "response",
  source: "",
  sector: "",
  sectorMode: "all",
  surveyKind: "",
  area: "",
  actionArea: "",
  rating: "",
  sentiment: "",
  status: "",
  room: "",
  roomType: "",
  channel: "",
};
const selectClass =
  "box-border h-9 min-w-0 max-w-full w-full rounded-lg border bg-background px-3 text-sm";
function SelectField({
  label,
  value,
  onChange,
  children,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm">
      <span>{label}</span>
      <select
        disabled={disabled}
        aria-label={label}
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </label>
  );
}
async function get<T>(url: string): Promise<T> {
  return (await apiRequest("GET", url)).json();
}
const invalidate = () =>
  queryClient.invalidateQueries({ queryKey: ["/api/reviews"] });
const stars = (n: number) => `${n} / 5 ★`;
const dispatchLabels: Record<string, string> = {
  queued: "Programada",
  sending: "Enviando",
  sent: "Enviada",
  failed: "Falló el envío",
  unknown: "Envío sin confirmar",
  no_email: "Falta email",
  completed: "Finalizada",
};

function useMarkReviewRead(id: string | undefined) {
  const { toast } = useToast();
  const { mutate } = useMutation({
    mutationFn: (reviewId: string) =>
      apiRequest("POST", `/api/reviews/${reviewId}/read`),
    retry: false,
    onSuccess: () => {
      void invalidate();
    },
    onError: () =>
      toast({ title: "No se pudo marcar como leída", variant: "destructive" }),
  });
  useEffect(() => {
    if (id) mutate(id);
  }, [id, mutate]);
}
function GoogleCoverage({ coverage }: { coverage?: GoogleReviewCoverage }) {
  if (!coverage) return null;
  if (coverage.state === "error") return <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
    <p className="font-medium">Google no pudo sumarse a esta consulta. El total muestra solo las opiniones disponibles del PMS.</p>
    <p>{coverage.message}</p>
  </div>;
  return <div className="rounded-lg border bg-muted/20 p-3 text-sm" role="status">
    <p>Google incluido: <strong>{coverage.count ?? 0}</strong> opiniones del período.{coverage.checkedAt && ` Consultado ${formatHotelDateTime(coverage.checkedAt)}.`}</p>
    {coverage.manualGoogleSeparate && <p className="mt-1 text-xs text-muted-foreground">Las cargas manuales de Google se consultan con su filtro para evitar duplicados en el total.</p>}
  </div>;
}
export function ReviewsCenter() {
  const { hasPermission, user } = useAuth(),
    { toast } = useToast();
  const permittedSectors = permittedReviewSectors(hasPermission);
  const scopes = hasPermission("sidebar:/reviews")
    ? undefined
    : permittedSectors;
  const canManage =
      (hasPermission("api:reviews:manage") && (!scopes || scopes.length > 0)) ||
      permittedSectors.length > 0,
    canConfigure = hasPermission("api:reviews:configure");
  const canManageHotel =
    hasPermission("sidebar:/reviews") && hasPermission("api:reviews:manage");
  const [tab, setTab] = useState(() => !scopes && new URLSearchParams(window.location.search).has("google") ? "google" : "opinions"),
    [filters, setFilters] = useState<Filters>(() => {
      const day = moveReviewDay(reviewToday(), -1);
      return { ...emptyFilters, from: day, to: day };
    }),
    [page, setPage] = useState(1);
  const [today, setToday] = useState(reviewToday);
  const [dayMode, setDayMode] = useState<ReviewDayMode>("yesterday");
  const [comment, setComment] = useState<ReviewItem | null>(null);
  useMarkReviewRead(comment?.external ? undefined : comment?.id);
  useEffect(() => {
    const timer = setInterval(() => setToday(reviewToday()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (dayMode !== "custom") setPage(1);
  }, [today, dayMode]);
  const period = reviewPeriod(dayMode, today, filters.from, filters.to);
  const chooseMode = (mode: ReviewDayMode) => {
    setDayMode(mode);
    setPage(1);
  };
  const chooseDates = (from: string, to: string) => {
    setDayMode("custom");
    setFilters((f) => ({ ...f, from, to }));
    setPage(1);
  };
  const [selected, setSelected] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("review"),
  );
  const search = useSearch();
  useEffect(() => {
    const id = new URLSearchParams(search).get("review");
    if (id) setSelected(id);
  }, [search]);
  const [questionSector, setQuestionSector] = useState<SurveySector>("hotel");
  const [manual, setManual] = useState(false),
    [editingArea, setEditingArea] = useState<ReviewArea | null>(null);
  const params = new URLSearchParams(
    Object.entries({ ...filters, ...period }).filter(([, v]) => v),
  );
  params.set("page", String(page));
  const urlParams = params.toString();
  const areas = useQuery<ReviewArea[]>({
    queryKey: ["/api/reviews", "areas"],
    queryFn: () => get("/api/reviews/areas"),
  });
  const options = useQuery<any>({
    queryKey: ["/api/reviews", "options"],
    queryFn: () => get("/api/reviews/options"),
  });
  const reviews = useQuery<{
    items: ReviewItem[];
    total: number;
    pageSize: number;
    google?: GoogleReviewCoverage;
  }>({
    queryKey: ["/api/reviews", "list", urlParams],
    queryFn: () => get("/api/reviews?" + urlParams),
    refetchInterval: 30_000,
    gcTime: 0,
    enabled: tab === "opinions" || tab === "overview",
  });
  const analytics = useQuery<any>({
    queryKey: ["/api/reviews", "analytics", urlParams],
    queryFn: () => get("/api/reviews/analytics?" + urlParams),
    refetchInterval: 30_000,
    gcTime: 0,
    enabled: tab === "opinions" || tab === "overview",
  });
  const schedule = useQuery<any>({
    queryKey: ["/api/reviews", "schedule"],
    queryFn: () => get("/api/reviews/schedule"),
    enabled: tab === "areas",
  });
  const saveSchedule = useMutation({
    mutationFn: (data: any) =>
      apiRequest("PATCH", "/api/reviews/schedule", data),
    onSuccess: () => {
      void invalidate();
      toast({ title: "Horario de encuestas guardado" });
    },
    onError: (e: any) =>
      toast({
        title: "No se pudo guardar el horario",
        description: e.message,
        variant: "destructive",
      }),
  });
  const invitations = useQuery<any[]>({
    queryKey: ["/api/reviews", "invitations"],
    queryFn: () => get("/api/reviews/invitations"),
    enabled: tab === "invitations",
    refetchInterval: tab === "invitations" ? 30_000 : false,
  });
  const retry = useMutation({
    mutationFn: async (job: any) => {
      const uncertain = ["sent", "unknown"].includes(job.status);
      if (
        uncertain &&
        !window.confirm(
          "Este correo ya se envió o su envío no pudo confirmarse. ¿Querés reenviar la misma encuesta?",
        )
      )
        return false;
      await apiRequest(
        "POST",
        `/api/reservations/${job.reservationId}/survey-invitation`,
        { acknowledge: uncertain },
      );
      return true;
    },
    onSuccess: (sent) => {
      if (sent) {
        void invalidate();
        toast({
          title: "Encuesta programada para enviar en el próximo minuto",
        });
      }
    },
    onError: (e: any) =>
      toast({
        title: "No se pudo programar la encuesta",
        description: e.message,
        variant: "destructive",
      }),
  });
  const change = (key: string, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };
  const areaName = (key: string) =>
    areas.data?.find((a) => a.key === key)?.name || key;
  const inboxSectors = new Set(
    (reviews.data?.items || []).map((r) => r.sector || "hotel"),
  );
  const displaySector = (filters.sector ||
    (scopes?.length === 1 ? scopes[0] : undefined) ||
    (inboxSectors.size === 1 ? [...inboxSectors][0] : "hotel")) as SurveySector;
  const compactInbox =
    !filters.sector && (!scopes || scopes.length > 1) && inboxSectors.size > 1;
  const stats = analytics.data,
    monthData = Object.entries(stats?.months || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([month, value]: any) => ({ month, ...value }));
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1600px] space-y-5 px-4 py-5 md:px-6 lg:py-6">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
            Experiencia del huésped
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            Reseñas y encuestas
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Las respuestas de cada día, de un vistazo.
          </p>
        </div>
        {canManage && (
          <Button
            variant="outline"
            className="h-9 shrink-0 gap-2 rounded-lg bg-card"
            onClick={() => setManual(true)}
          >
            <Plus className="h-4 w-4" />
            Cargar opinión
          </Button>
        )}
      </header>
      <Tabs value={tab} onValueChange={setTab} className="min-w-0">
        <div className="max-w-full overflow-x-auto">
          <TabsList className="h-auto w-max min-w-full justify-start gap-5 rounded-none border-b bg-transparent p-0">
            {[
              ["opinions", "Opiniones recibidas"],
              ["overview", "Resumen"],
              ...(!scopes ? [["google", "Google"]] : []),
              ...(!scopes ? [["invitations", "Envíos"]] : []),
              ["links", "Enlaces para compartir"],
              ["areas", "Áreas y preguntas"],
            ].map(([key, label]) => (
              <TabsTrigger
                key={key}
                value={key}
                className="min-h-11 rounded-none border-b-2 border-transparent bg-transparent px-1 text-sm text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none"
              >
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {["overview", "opinions"].includes(tab) && (
          <div className="mt-5 mb-5 min-w-0">
            <div
              className="mb-4 flex flex-wrap items-center gap-2"
              aria-label="Bandejas por sector"
            >
              <Button
                size="sm"
                variant={!filters.sector ? "default" : "outline"}
                onClick={() => change("sector", "")}
              >
                {scopes ? "Mi bandeja" : "Todas"}
              </Button>
              {Object.entries(surveySectors)
                .filter(
                  ([key]) => !scopes || scopes.includes(key as SurveySector),
                )
                .map(([key, label]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant={filters.sector === key ? "default" : "outline"}
                    onClick={() => change("sector", key)}
                  >
                    {label}
                  </Button>
                ))}
              {filters.sector && (
                <select
                  aria-label="Opiniones del sector"
                  className="h-9 max-w-full rounded-lg border bg-background px-2 text-sm"
                  value={filters.sectorMode}
                  onChange={(e) => change("sectorMode", e.target.value)}
                >
                  <option value="all">Propias y derivadas</option>
                  <option value="origin">Del sector</option>
                  <option value="assigned">Derivadas de otros sectores</option>
                </select>
              )}
            </div>
            <ReviewInboxControls
              filters={filters}
              from={period.from}
              to={period.to}
              today={today}
              mode={dayMode}
              onMode={chooseMode}
              onDates={chooseDates}
              onChange={change}
              onClear={() => {
                setFilters({
                  ...emptyFilters,
                  from: period.from,
                  to: period.to,
                });
                setPage(1);
              }}
              areas={areas.data || []}
              options={options.data}
            />
          </div>
        )}
        <TabsContent value="overview" className="space-y-4">
          <GoogleCoverage coverage={analytics.data?.google} />
          {analytics.isError && (
            <p role="alert">
              No se pudo cargar el resumen.{" "}
              <Button variant="ghost" onClick={() => analytics.refetch()}>
                Reintentar
              </Button>
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Opiniones", stats?.count],
              [
                "Calificación general",
                stats?.average == null
                  ? "Sin respuestas"
                  : `${stats.average} / 5`,
              ],
              ["Casos abiertos", stats?.pending],
              [
                "NPS",
                stats?.nps == null
                  ? "Sin respuestas"
                  : `${stats.nps} (${stats.npsCount} respuestas)`,
              ],
            ].map(([label, value]) => (
              <Card key={label as string}>
                <CardContent className="p-4">
                  <p className="text-sm text-muted-foreground">{label}</p>
                  <p className="text-2xl font-semibold">{value ?? "—"}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                Resultados por sector de origen
              </CardTitle>
            </CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th>Sector</th>
                    <th>Respuestas</th>
                    <th>Calificación general</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(surveySectors)
                    .filter(
                      ([key]) =>
                        !scopes ||
                        scopes.includes(key as SurveySector) ||
                        stats?.sectors?.[key]?.count > 0,
                    )
                    .map(([key, name]) => (
                      <tr key={key} className="border-t">
                        <td className="py-2">{name}</td>
                        <td>{stats?.sectors?.[key]?.count ?? 0}</td>
                        <td>
                          {stats?.sectors?.[key]?.average == null
                            ? "—"
                            : `${stats.sectors[key].average} / 5`}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <p className="mt-3 text-xs text-muted-foreground">
                {stats?.personal ?? 0} encuestas vinculadas a una estadía ·{" "}
                {stats?.generic ?? 0} respuestas por enlace genérico. Los casos
                derivados conservan su sector de origen.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Puntajes por área</CardTitle>
            </CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th>Área</th>
                    <th>Promedio</th>
                    <th>Respuestas</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(stats?.areas || {}).map(
                    ([key, value]: any) => (
                      <tr key={key} className="border-t">
                        <td className="py-2">{areaName(key)}</td>
                        <td>{value.average} / 5</td>
                        <td>{value.count}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
              {!Object.keys(stats?.areas || {}).length && (
                <p className="text-muted-foreground py-3">
                  Todavía no hay puntajes por área.
                </p>
              )}
              <p className="text-xs text-muted-foreground mt-3">
                “No corresponde” no cuenta como cero. Una encuesta cuenta como
                una opinión.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Evolución mensual</CardTitle>
            </CardHeader>
            <CardContent>
              {monthData.length ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={monthData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="month" />
                      <YAxis domain={[1, 5]} />
                      <Tooltip />
                      <Line
                        isAnimationActive={false}
                        type="monotone"
                        dataKey="average"
                        name="Promedio"
                        stroke="#176099"
                        strokeWidth={2}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-muted-foreground">
                  Se mostrará al recibir opiniones.
                </p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                Encuestas enviadas y respondidas
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xl">
                {stats?.invitations?.sent ?? 0} enviadas ·{" "}
                {stats?.invitations?.responded ?? 0} respondidas ·{" "}
                {stats?.invitations?.responseRate == null
                  ? stats?.invitations?.applicable === false
                    ? "No aplica a esta bandeja"
                    : "Sin tasa todavía"
                  : `${stats.invitations.responseRate}% de respuesta`}
              </p>
              <p className="text-xs text-muted-foreground mt-2">
                Solo invitaciones personales de Hotel por fecha de envío (correo
                o WhatsApp registrado), sin contar dos veces una misma estadía.
                No depende de los filtros de área, puntaje ni estado. “Enviada”
                confirma que el proveedor aceptó el correo, no su entrega.
                Copiar un enlace genérico no aumenta las invitaciones.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="opinions" className="min-w-0 space-y-4">
          <GoogleCoverage coverage={reviews.data?.google} />
          <ReviewInboxTable
            items={reviews.data?.items || []}
            areas={(areas.data || []).filter((a) =>
              (a.sectors || ["hotel"]).includes(displaySector),
            )}
            compact={compactInbox}
            restrictToAreas={!!filters.sector || scopes?.length === 1}
            total={reviews.data?.total || 0}
            page={page}
            loading={reviews.isLoading}
            error={reviews.isError}
            stats={stats}
            onView={(id) => {
              const item = reviews.data?.items.find(item => item.id === id);
              if (item?.external) setComment(item);
              else setSelected(id);
            }}
            onComment={setComment}
            onPage={setPage}
            onRetry={() => reviews.refetch()}
            onToday={() => chooseMode("today")}
            showToday={dayMode !== "today"}
            dateRange={period.from !== period.to}
          />
        </TabsContent>
        <TabsContent value="links">
          <SurveySectorLinks canConfigure={canConfigure} />
        </TabsContent>
        <TabsContent value="invitations" className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Últimos 200 envíos. Los pendientes se conservan al reiniciar. Un
            resultado sin confirmar requiere revisión antes de reenviar.
          </p>
          {invitations.isError && (
            <p role="alert">No se pudieron cargar los envíos.</p>
          )}
          {invitations.isLoading && <p>Cargando envíos…</p>}
          {!invitations.isLoading && !invitations.data?.length && (
            <p>
              No hay encuestas programadas todavía. Se generarán con las
              próximas salidas.
            </p>
          )}
          {invitations.data?.map((j) => (
            <Card key={j.id}>
              <CardContent className="p-4 flex flex-wrap gap-3 items-center justify-between">
                <div>
                  <strong>{j.guestName}</strong> · Hab. {j.roomNumber}
                  <p className="text-sm">
                    {dispatchLabels[j.status]} ·{" "}
                    {formatHotelDateTime(j.sentAt || j.scheduledFor)}
                  </p>
                  {j.lastError && (
                    <p className="text-sm text-destructive">{j.lastError}</p>
                  )}
                </div>
                {canManageHotel && j.status !== "completed" && (
                  <PersonalSurveySharing reservationId={j.reservationId} />
                )}
                {j.sharedAt && (
                  <p className="text-xs">
                    Compartida por WhatsApp: {formatHotelDateTime(j.sharedAt)}
                  </p>
                )}
                {canManageHotel &&
                  !["completed", "sending", "queued"].includes(j.status) && (
                    <Button
                      variant="outline"
                      disabled={retry.isPending}
                      onClick={() => retry.mutate(j)}
                    >
                      <Send className="h-4 w-4 mr-2" />
                      {j.status === "sent" ? "Reenviar encuesta" : "Reintentar"}
                    </Button>
                  )}
              </CardContent>
            </Card>
          ))}
        </TabsContent>
        <TabsContent value="areas" className="space-y-3">
          <SurveyScheduleSettings
            cfg={schedule.data}
            onSave={(data) => saveSchedule.mutate(data)}
          />
          <p className="text-sm text-muted-foreground">
            Las áreas evaluadas y las que deben intervenir se eligen por
            separado. Desactivar una pregunta conserva sus respuestas
            anteriores.
          </p>
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Encuesta a configurar"
          >
            {(Object.entries(surveySectors) as [SurveySector, string][]).map(
              ([key, label]) => (
                <Button
                  key={key}
                  variant={questionSector === key ? "default" : "outline"}
                  aria-pressed={questionSector === key}
                  onClick={() => setQuestionSector(key)}
                >
                  {label} (
                  {
                    (areas.data || []).filter(
                      (a) =>
                        (a.sectors || ["hotel"]).includes(key) &&
                        a.active &&
                        a.inSurvey,
                    ).length
                  }
                  )
                </Button>
              ),
            )}
          </div>
          <div className="rounded-lg border bg-muted/30 p-4">
            <h3 className="font-semibold">
              Encuesta de {surveySectors[questionSector]}
            </h3>
            <p className="text-sm text-muted-foreground">
              Elegí las preguntas de este sector. Las preguntas compartidas
              indican en qué otras encuestas aparecen.
            </p>
            <a
              className="text-sm text-primary underline"
              href={`/encuesta/general/${questionSector}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Ver encuesta de {surveySectors[questionSector]}
            </a>
          </div>
          {canConfigure && (
            <Button
              onClick={() =>
                setEditingArea({
                  key: "",
                  name: "",
                  question: "",
                  questionType: "rating",
                  sectors: [questionSector],
                  active: true,
                  inSurvey: true,
                  sortOrder: 10,
                  notificationArea:
                    questionSector === "hotel" ? "reception" : questionSector,
                })
              }
            >
              <Plus className="h-4 w-4 mr-2" />
              Agregar pregunta
            </Button>
          )}
          {areas.data
            ?.filter((a) => (a.sectors || ["hotel"]).includes(questionSector))
            .map((a) => (
              <Card key={a.key}>
                <CardContent className="p-4 flex justify-between gap-3">
                  <div>
                    <strong>{a.name}</strong>
                    <p className="text-sm">{a.question}</p>
                    <Badge variant="outline">
                      {a.questionType === "text"
                        ? "Respuesta escrita"
                        : "Calificación de 1 a 5"}
                    </Badge>
                    {a.required && (
                      <Badge variant="secondary" className="ml-2">
                        Obligatoria
                      </Badge>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {!a.active
                        ? "Desactivada"
                        : a.inSurvey
                          ? "Visible en la encuesta"
                          : "Fuera de la encuesta · Disponible para seguimiento"}{" "}
                      ·{" "}
                      {(a.sectors || ["hotel"])
                        .map((k) => surveySectors[k])
                        .join(" · ")}{" "}
                      · Avisos: {a.notificationArea}
                    </p>
                  </div>
                  {canConfigure && (
                    <Button variant="outline" onClick={() => setEditingArea(a)}>
                      <Settings2 className="h-4 w-4 mr-1" />
                      Editar
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
        </TabsContent>
        {!scopes && <TabsContent value="google"><GoogleReviews canConfigure={canConfigure} /></TabsContent>}
      </Tabs>
      {comment && (
        <ReviewComment
          review={comment}
          onClose={() => setComment(null)}
          onDetail={() => {
            setSelected(comment.id);
            setComment(null);
          }}
        />
      )}
      {selected && (
        <ReviewDetail
          id={selected}
          areas={areas.data || []}
          canManage={canManage}
          onClose={() => {
            setSelected(null);
            const url = new URL(window.location.href);
            url.searchParams.delete("review");
            window.history.replaceState(
              window.history.state,
              "",
              url.pathname + url.search,
            );
          }}
        />
      )}
      {manual && (
        <ManualReview
          areas={areas.data || []}
          onClose={() => setManual(false)}
        />
      )}
      {editingArea && (
        <AreaEditor
          area={editingArea}
          sector={questionSector}
          onClose={() => setEditingArea(null)}
        />
      )}
    </div>
  );
}

function ReviewDetail({
  id,
  areas,
  canManage,
  onClose,
}: {
  id: string;
  areas: ReviewArea[];
  canManage: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const detail = useQuery<{ review: ReviewItem; events: any[] }>({
    queryKey: ["/api/reviews", "detail", id],
    queryFn: () => get("/api/reviews/" + id),
  });
  const [status, setStatus] = useState("new"),
    [assigned, setAssigned] = useState(""),
    [actionAreas, setActionAreas] = useState<string[]>([]),
    [note, setNote] = useState("");
  const [managementOpen, setManagementOpen] = useState(false);
  const managementRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (managementOpen)
      managementRef.current?.scrollIntoView?.({
        block: "start",
        behavior: "smooth",
      });
  }, [managementOpen]);
  useEffect(() => {
    if (detail.data) {
      setStatus(detail.data.review.followupStatus);
      setAssigned(detail.data.review.assignedTo || "");
      setActionAreas(detail.data.review.actionAreas);
    }
  }, [
    id,
    detail.data?.review.followupStatus,
    detail.data?.review.assignedTo,
    detail.data?.review.actionAreas,
  ]);
  const save = useMutation({
    mutationFn: () =>
      apiRequest("PATCH", `/api/reviews/${id}/followup`, {
        status,
        assignedTo: assigned || null,
        actionAreas,
        note,
      }),
    onSuccess: () => {
      setNote("");
      void invalidate();
      toast({ title: "Seguimiento guardado" });
    },
    onError: (e: any) =>
      toast({
        title: "No se pudo guardar",
        description: e.message,
        variant: "destructive",
      }),
  });
  const r = detail.data?.review;
  useMarkReviewRead(r?.id);
  const globallyManaged =
    hasPermission("sidebar:/reviews") && hasPermission("api:reviews:manage");
  const writable = permittedReviewSectors(hasPermission);
  const canEditCase =
    canManage &&
    (globallyManaged ||
      (!!r &&
        writable.some(
          (s) =>
            r.sector === s ||
            areas.some(
              (a) =>
                r.actionAreas.includes(a.key) &&
                a.notificationArea === surveySectorTargets[s],
            ),
        )));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-h-[90dvh] w-[calc(100%_-_1rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left">
          <DialogTitle className="break-words text-xl">
            {r?.guestName || "Opinión y seguimiento"}
          </DialogTitle>
          <DialogDescription>
            Respuesta del huésped y seguimiento del equipo.
          </DialogDescription>
        </DialogHeader>
        <div
          className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5"
          data-testid="review-detail-scroll"
        >
          {detail.isLoading && <p role="status">Cargando opinión…</p>}
          {detail.isError && <p role="alert">No se pudo abrir la opinión.</p>}
          {r && (
            <div className="space-y-6 min-w-0">
              <section
                aria-label="Resumen de la encuesta"
                className="space-y-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {reviewSources[r.source as keyof typeof reviewSources] ||
                      r.source}
                  </Badge>
                  <Badge variant="outline">
                    {r.sector ? surveySectors[r.sector] : "Sin sector"}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {r.surveyKind === "generic"
                      ? "Enlace genérico"
                      : r.surveyKind === "personal"
                        ? "Vinculada a una estadía"
                        : "Opinión registrada"}
                  </span>
                  <Badge variant="secondary">{reviewInboxState(r)}</Badge>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border bg-primary/5 p-4">
                    <p className="text-sm text-muted-foreground">
                      Calificación general
                    </p>
                    <p className="mt-2 text-2xl font-semibold tabular-nums">
                      {r.rating}
                      <span className="text-base font-normal text-muted-foreground">
                        {" "}
                        / 5
                      </span>
                    </p>
                    <div
                      className="mt-2 flex gap-1 text-amber-500"
                      aria-hidden="true"
                    >
                      {[1, 2, 3, 4, 5].map((value) => (
                        <Star
                          key={value}
                          className={`h-4 w-4 ${value <= r.rating ? "fill-current" : "text-muted-foreground/30"}`}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-muted/20 p-4">
                    <p className="text-sm text-muted-foreground">
                      Recomendación
                    </p>
                    <p className="mt-2 text-2xl font-semibold tabular-nums">
                      {r.nps != null ? (
                        <>
                          {r.nps}
                          <span className="text-base font-normal text-muted-foreground">
                            {" "}
                            / 10
                          </span>
                        </>
                      ) : (
                        <span className="text-base font-normal text-muted-foreground">
                          Sin respuesta
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="col-span-2 rounded-lg border bg-muted/20 p-4 sm:col-span-1">
                    <p className="text-sm text-muted-foreground">
                      {r.roomNumber ? "Habitación" : "Sector evaluado"}
                    </p>
                    <p className="mt-2 text-2xl font-semibold text-primary">
                      {r.roomNumber ||
                        (r.sector ? surveySectors[r.sector] : "Sin informar")}
                    </p>
                    {r.roomType && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {r.roomType}
                      </p>
                    )}
                  </div>
                </div>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">
                      Fecha de respuesta
                    </dt>
                    <dd className="font-medium">
                      {formatDisplayDate(r.reviewDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {r.surveyKind === "generic"
                        ? "Fecha de visita"
                        : "Estadía"}
                    </dt>
                    <dd className="font-medium">
                      {r.surveyKind === "generic"
                        ? formatDisplayDate(r.visitDate)
                        : `${formatDisplayDate(r.checkIn)} → ${formatDisplayDate(r.checkOut)}`}
                    </dd>
                  </div>
                  {r.eventName && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">Evento</dt>
                      <dd className="break-words">{r.eventName}</dd>
                    </div>
                  )}
                  {(r.contactEmail || r.contactPhone) && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">
                        Contacto del huésped
                      </dt>
                      <dd className="flex flex-wrap gap-x-4 gap-y-1">
                        {r.contactEmail && (
                          <span className="break-all">{r.contactEmail}</span>
                        )}
                        {r.contactPhone && (
                          <span className="break-all">{r.contactPhone}</span>
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
                {r.contactRequested && (
                  <p
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-amber-400 bg-amber-50/50 dark:bg-amber-950/20 p-3 text-sm font-medium"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    Solicitó que el hotel lo contacte.
                  </p>
                )}
              </section>

              <section
                className="space-y-3"
                aria-labelledby="review-original-heading"
              >
                <h3
                  id="review-original-heading"
                  className="flex items-center gap-2 font-semibold"
                >
                  <MessageSquare className="h-4 w-4" />
                  Respuesta original del huésped
                </h3>
                <blockquote className="rounded-lg border bg-muted/20 p-4 whitespace-pre-wrap break-words leading-relaxed">
                  {r.content || "Sin comentario escrito."}
                </blockquote>
              </section>

              {(Object.keys(r.areaRatings).length > 0 ||
                (r.notApplicable || []).length > 0) && (
                <section
                  className="space-y-3"
                  aria-labelledby="review-ratings-heading"
                >
                  <h3 id="review-ratings-heading" className="font-semibold">
                    Puntajes por área
                  </h3>
                  <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
                    {Object.entries(r.areaRatings).map(([key, value]) => (
                      <div key={key} className="rounded-lg border p-3 min-w-0">
                        <p className="text-sm font-medium break-words">
                          {areas.find((a) => a.key === key)?.name || key}
                        </p>
                        <p className="mt-1 text-lg font-semibold tabular-nums">
                          {value}
                          <span className="text-sm font-normal text-muted-foreground">
                            {" "}
                            / 5
                          </span>
                        </p>
                        <div
                          className="mt-2 h-1.5 rounded-full bg-muted"
                          aria-hidden="true"
                        >
                          <div
                            className={`h-full rounded-full ${value <= 2 ? "bg-amber-500" : "bg-primary"}`}
                            style={{ width: `${value * 20}%` }}
                          />
                        </div>
                      </div>
                    ))}
                    {(r.notApplicable || []).map((key) => (
                      <div
                        key={key}
                        className="rounded-lg border border-dashed bg-muted/10 p-3 min-w-0"
                      >
                        <p className="text-sm font-medium break-words">
                          {areas.find((a) => a.key === key)?.name ||
                            r.areaQuestions[key] ||
                            key}
                        </p>
                        <p className="mt-2 text-xs text-muted-foreground">
                          No utilicé / No corresponde
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              {Object.entries(r.areaTextAnswers || {}).map(([key, answer]) => (
                <section key={key} className="space-y-2">
                  <h3 className="text-sm font-semibold break-words">
                    {r.areaQuestions[key] ||
                      areas.find((a) => a.key === key)?.question ||
                      key}
                  </h3>
                  <p className="rounded-lg border p-4 whitespace-pre-wrap break-words leading-relaxed">
                    {answer}
                  </p>
                </section>
              ))}
              {Object.keys(r.areaQuestions || {}).length > 0 && (
                <details className="rounded-lg border">
                  <summary className="p-4 text-sm cursor-pointer font-medium">
                    Preguntas que respondió el huésped
                  </summary>
                  <dl className="space-y-3 border-t p-4 text-sm">
                    {Object.entries(r.areaQuestions).map(([key, question]) => (
                      <div key={key}>
                        <dt className="text-muted-foreground break-words">
                          {question}
                        </dt>
                        <dd className="mt-1 whitespace-pre-wrap break-words">
                          {r.areaTextAnswers?.[key] ||
                            (r.notApplicable?.includes(key)
                              ? "No utilicé / No corresponde"
                              : r.areaRatings[key] != null
                                ? `${r.areaRatings[key]}/5`
                                : "Sin respuesta registrada")}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}

              <Collapsible
                ref={managementRef}
                open={managementOpen}
                onOpenChange={setManagementOpen}
                className="rounded-lg border"
                data-testid="review-internal-management"
              >
                <CollapsibleTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-auto w-full justify-between gap-3 p-4 text-left whitespace-normal"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <ClipboardList className="h-4 w-4 shrink-0" />
                      Gestión interna
                      <Badge variant="secondary">
                        {reviewStates[r.followupStatus]}
                      </Badge>
                      {r.assignedTo && (
                        <span className="text-xs text-muted-foreground break-words">
                          {r.assignedTo}
                        </span>
                      )}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 transition-transform ${managementOpen ? "rotate-180" : ""}`}
                    />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="space-y-4 border-t p-4">
                    <p className="text-xs text-muted-foreground">
                      Estas notas no modifican la opinión original y no se
                      envían al huésped.
                    </p>
                    {r.staffResponse && (
                      <div className="space-y-1 text-sm">
                        <p className="font-medium">
                          Respuesta previa del equipo
                        </p>
                        <p className="rounded-lg bg-muted/30 p-3 whitespace-pre-wrap break-words">
                          {r.staffResponse}
                        </p>
                      </div>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <SelectField
                        label="Estado del caso"
                        disabled={!canEditCase}
                        value={status}
                        onChange={setStatus}
                      >
                        {Object.entries(reviewStates).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </SelectField>
                      <label className="block text-sm space-y-1.5">
                        Responsable
                        <Input
                          aria-label="Responsable"
                          disabled={!canEditCase}
                          value={assigned}
                          onChange={(e) => setAssigned(e.target.value)}
                          placeholder="Nombre o equipo responsable"
                          maxLength={160}
                        />
                      </label>
                    </div>
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">
                        Áreas que deben intervenir
                      </legend>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {areas.map((area) => (
                          <label
                            key={area.key}
                            className={`flex items-start gap-2 rounded-md border p-3 text-sm min-w-0 ${actionAreas.includes(area.key) ? "border-primary/40 bg-primary/5" : ""}`}
                          >
                            <Checkbox
                              className="shrink-0 mt-0.5"
                              disabled={!canEditCase}
                              checked={actionAreas.includes(area.key)}
                              onCheckedChange={(value) =>
                                setActionAreas((previous) =>
                                  value === true
                                    ? [...previous, area.key]
                                    : previous.filter(
                                        (key) => key !== area.key,
                                      ),
                                )
                              }
                            />
                            <span className="break-words">{area.name}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    {canEditCase && (
                      <label className="block text-sm space-y-1.5">
                        Nota interna
                        <Textarea
                          aria-label="Nota interna"
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          maxLength={5000}
                          rows={3}
                        />
                      </label>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
              <details className="rounded-lg border">
                <summary className="cursor-pointer p-4 text-sm font-medium">
                  Historial del seguimiento ({detail.data?.events.length || 0})
                </summary>
                <div className="space-y-3 border-t p-4">
                  {detail.data?.events.length ? (
                    detail.data.events.map((event) => (
                      <div
                        key={event.id}
                        className="border-l-2 pl-3 text-sm space-y-1"
                      >
                        <p className="text-xs text-muted-foreground">
                          {formatHotelDateTime(event.createdAt)} · {event.actor}
                        </p>
                        <p>
                          {event.kind === "received"
                            ? "Encuesta recibida"
                            : event.kind === "created"
                              ? "Opinión registrada"
                              : event.kind === "read"
                                ? "Opinión leída"
                                : event.kind === "automatic_resolution_removed"
                                  ? "Se quitó el cierre automático; queda pendiente de revisión"
                                  : `Seguimiento: ${reviewStates[event.details.status as keyof typeof reviewStates] || event.details.status}`}
                        </p>
                        {event.details.assignedTo && (
                          <p>Responsable: {event.details.assignedTo}</p>
                        )}
                        {event.details.note && (
                          <p className="whitespace-pre-wrap break-words">
                            {event.details.note}
                          </p>
                        )}
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No hay movimientos de seguimiento registrados.
                    </p>
                  )}
                </div>
              </details>
            </div>
          )}
        </div>
        <DialogFooter className="shrink-0 border-t px-5 py-3 gap-2">
          <Button variant="outline" onClick={onClose}>
            Cerrar detalle
          </Button>
          {r &&
            canEditCase &&
            (managementOpen ? (
              <Button disabled={save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? "Guardando…" : "Guardar seguimiento"}
              </Button>
            ) : (
              <Button onClick={() => setManagementOpen(true)}>
                Gestionar seguimiento
              </Button>
            ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ManualReview({
  areas,
  onClose,
}: {
  areas: ReviewArea[];
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const managed = permittedReviewSectors(hasPermission);
  const scopes =
    hasPermission("sidebar:/reviews") && hasPermission("api:reviews:manage")
      ? undefined
      : managed;
  const [sector, setSector] = useState<SurveySector>(scopes?.[0] || "hotel");
  const [guestName, setGuestName] = useState("");
  const [search, setSearch] = useState(""),
    [delayed, setDelayed] = useState(""),
    [reservationId, setReservationId] = useState(""),
    [source, setSource] = useState("direct"),
    [rating, setRating] = useState(""),
    [content, setContent] = useState(""),
    [areaRatings, setAreaRatings] = useState<Record<string, number>>({});
  const [date, setDate] = useState(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
    }).format(new Date()),
  );
  useEffect(() => {
    const t = setTimeout(() => setDelayed(search), 300);
    return () => clearTimeout(t);
  }, [search]);
  const stays = useQuery<any[]>({
    queryKey: ["/api/reviews", "stays", delayed],
    enabled: !scopes,
    queryFn: () =>
      get("/api/reviews/stays?search=" + encodeURIComponent(delayed)),
  });
  const save = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/reviews", {
        reservationId: reservationId || null,
        ...(guestName.trim() ? { guestName: guestName.trim() } : {}),
        source,
        sector,
        rating: Number(rating),
        reviewDate: date,
        content,
        areaRatings,
      }),
    onSuccess: () => {
      void invalidate();
      onClose();
      toast({ title: "Opinión registrada" });
    },
    onError: (e: any) =>
      toast({
        title: "No se pudo registrar",
        description: e.message,
        variant: "destructive",
      }),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Cargar opinión</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          Esta carga es manual: no publica ni descarga opiniones de Google o
          Booking. Las reseñas del perfil conectado se consultan en la pestaña Google.
        </p>
        {!scopes && (
          <>
            <label className="text-sm">
              Buscar huésped o reserva
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setReservationId("");
                }}
                placeholder="Apellido, habitación o reserva"
              />
            </label>
            <SelectField
              label="Estadía"
              value={reservationId}
              onChange={setReservationId}
            >
              <option value="">Sin estadía vinculada</option>
              {stays.data?.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.guestName} · Hab. {r.roomNumber} ·{" "}
                  {formatDisplayDate(r.checkIn)} al{" "}
                  {formatDisplayDate(r.checkOut)}
                </option>
              ))}
            </SelectField>
          </>
        )}
        {!reservationId && (
          <label className="text-sm">
            {scopes ? "Nombre del cliente" : "Nombre del huésped"}
            <Input
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              maxLength={160}
              placeholder="Nombre tal como aparece en la opinión"
            />
          </label>
        )}
        <SelectField
          label="Sector de origen"
          value={sector}
          onChange={(value) => setSector(value as SurveySector)}
          disabled={scopes?.length === 1}
        >
          {Object.entries(surveySectors)
            .filter(([key]) => !scopes || scopes.includes(key as SurveySector))
            .map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
        </SelectField>
        <SelectField
          label="Origen de la opinión"
          value={source}
          onChange={setSource}
        >
          {Object.entries(reviewSources)
            .filter(([k]) => k !== "survey" && k !== "google_live")
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
        </SelectField>
        <label className="text-sm">
          Fecha de la opinión
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <SelectField
          label="Puntaje general"
          value={rating}
          onChange={setRating}
        >
          <option value="">Elegir puntaje</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {stars(n)}
            </option>
          ))}
        </SelectField>
        <label className="text-sm">
          Comentario
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            maxLength={5000}
          />
        </label>
        <details>
          <summary className="text-sm cursor-pointer">
            Puntajes por área (opcionales)
          </summary>
          <div className="space-y-2 mt-2">
            {areas
              .filter((a) => a.questionType !== "text" && a.active)
              .map((a) => (
                <SelectField
                  key={a.key}
                  label={a.name}
                  value={String(areaRatings[a.key] || "")}
                  onChange={(v) =>
                    setAreaRatings((p) => {
                      const next = { ...p };
                      if (v) next[a.key] = Number(v);
                      else delete next[a.key];
                      return next;
                    })
                  }
                >
                  <option value="">Sin evaluar</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {stars(n)}
                    </option>
                  ))}
                </SelectField>
              ))}
          </div>
        </details>
        <Button
          disabled={
            save.isPending ||
            (!reservationId && guestName.trim().length < 2) ||
            !rating ||
            !content.trim() ||
            !date
          }
          onClick={() => save.mutate()}
        >
          Guardar opinión
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function AreaEditor({
  area,
  sector,
  onClose,
}: {
  area: ReviewArea;
  sector: SurveySector;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [draft, setDraft] = useState({
    ...area,
    sectors: area.sectors || (["hotel"] as SurveySector[]),
    questionType: area.questionType || "rating",
    required: area.required || false,
  });
  const save = useMutation({
    mutationFn: () => apiRequest("POST", "/api/reviews/areas", draft),
    onSuccess: () => {
      void invalidate();
      onClose();
      toast({ title: "Pregunta guardada" });
    },
    onError: (e: any) =>
      toast({
        title: "No se pudo guardar la pregunta",
        description: e.message,
        variant: "destructive",
      }),
  });
  const remove = useMutation({
    mutationFn: () =>
      apiRequest(
        "DELETE",
        `/api/reviews/areas/${encodeURIComponent(area.key)}/surveys/${sector}`,
      ),
    onSuccess: () => {
      void invalidate();
      setConfirmRemoval(false);
      onClose();
      toast({
        title: `Pregunta eliminada de la encuesta de ${surveySectors[sector]}`,
      });
    },
    onError: (e: any) =>
      toast({
        title: "No se pudo eliminar la pregunta",
        description: e.message,
        variant: "destructive",
      }),
  });
  const otherSectors = (area.sectors || ["hotel"]).filter(
    (key) => key !== sector,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {area.key ? "Editar pregunta" : "Agregar pregunta"}
          </DialogTitle>
        </DialogHeader>
        <label className="text-sm">
          Nombre breve de la pregunta
          <Input
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            maxLength={80}
          />
        </label>
        {!area.key && (
          <label className="text-sm">
            Identificador (letras, números y guion bajo)
            <Input
              value={draft.key}
              onChange={(e) =>
                setDraft((p) => ({ ...p, key: e.target.value.toLowerCase() }))
              }
              placeholder="ejemplo: desayuno"
            />
          </label>
        )}
        <label className="text-sm">
          Pregunta
          <Input
            value={draft.question}
            onChange={(e) =>
              setDraft((p) => ({ ...p, question: e.target.value }))
            }
            maxLength={250}
          />
        </label>
        <SelectField
          label="Tipo de respuesta"
          value={draft.questionType}
          onChange={(v) =>
            setDraft((p) => ({ ...p, questionType: v as "rating" | "text" }))
          }
        >
          <option value="rating">Calificación con estrellas (1 a 5)</option>
          <option value="text">Respuesta abierta (texto)</option>
        </SelectField>
        {draft.sectors.length > 1 && (
          <p className="text-xs text-muted-foreground">
            Esta pregunta es compartida: al editarla cambia en todas las
            encuestas seleccionadas. Para otro texto, agregá una pregunta
            exclusiva del sector.
          </p>
        )}
        <label className="text-sm">
          Orden
          <Input
            type="number"
            min={0}
            max={100}
            value={draft.sortOrder}
            onChange={(e) =>
              setDraft((p) => ({ ...p, sortOrder: Number(e.target.value) }))
            }
          />
        </label>
        <SelectField
          label={
            draft.questionType === "text"
              ? "Área responsable"
              : "Destino del aviso por puntaje bajo"
          }
          value={draft.notificationArea}
          onChange={(v) => setDraft((p) => ({ ...p, notificationArea: v }))}
        >
          {[
            ["reception", "Recepción"],
            ["housekeeping", "Housekeeping"],
            ["maintenance", "Mantenimiento"],
            ["restaurant", "Restaurante"],
            ["spa", "Spa"],
            ["events", "Eventos"],
          ].map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectField>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">
            Encuestas donde aparece
          </legend>
          <div className="flex flex-wrap gap-3">
            {Object.entries(surveySectors).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={draft.sectors.includes(key as SurveySector)}
                  onCheckedChange={(value) =>
                    setDraft((p) => ({
                      ...p,
                      sectors:
                        value === true
                          ? [...p.sectors, key as SurveySector]
                          : p.sectors.filter((k) => k !== key),
                    }))
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex gap-2 text-sm">
          <Checkbox
            checked={draft.active}
            onCheckedChange={(v) =>
              setDraft((p) => ({ ...p, active: v === true }))
            }
          />
          Pregunta activa
        </label>
        <label className="flex gap-2 text-sm">
          <Checkbox
            checked={draft.inSurvey}
            onCheckedChange={(v) =>
              setDraft((p) => ({ ...p, inSurvey: v === true }))
            }
          />
          Preguntar al huésped en la encuesta
        </label>
        <label className="flex gap-2 text-sm">
          <Checkbox
            checked={draft.required}
            onCheckedChange={(v) =>
              setDraft((p) => ({ ...p, required: v === true }))
            }
          />
          Respuesta obligatoria
        </label>
        <p className="text-xs text-muted-foreground">
          El huésped deberá responderla antes de enviar. En calificaciones puede
          indicar “No corresponde”. Solo se exige si la pregunta está activa y
          visible en esa encuesta.
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {area.key &&
            area.inSurvey &&
            (area.sectors || ["hotel"]).includes(sector) && (
              <Button
                type="button"
                variant="destructive"
                disabled={save.isPending || remove.isPending}
                onClick={() => setConfirmRemoval(true)}
              >
                Eliminar de {surveySectors[sector]}
              </Button>
            )}
          <Button
            disabled={
              save.isPending ||
              remove.isPending ||
              !draft.name ||
              !draft.question ||
              !draft.key ||
              !draft.sectors.length
            }
            onClick={() => save.mutate()}
          >
            Guardar pregunta
          </Button>
        </div>
      </DialogContent>
      <AlertDialog
        open={confirmRemoval}
        onOpenChange={(open) => {
          if (!remove.isPending) setConfirmRemoval(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿Eliminar esta pregunta de {surveySectors[sector]}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              “{area.question}” dejará de aparecer en la encuesta de{" "}
              {surveySectors[sector]}. Las respuestas ya recibidas se conservan.
              {otherSectors.length > 0 &&
                ` Seguirá disponible en: ${otherSectors.map((key) => surveySectors[key]).join(", ")}.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault();
                remove.mutate();
              }}
            >
              {remove.isPending ? "Eliminando…" : "Confirmar eliminación"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
