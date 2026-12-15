import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  GoogleReviewStatus,
  GoogleReviewPage,
} from "@shared/google-reviews";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { formatHotelDateTime } from "@/lib/hotelTime";
import { handleSessionExpired } from "@/lib/queryClient";
import { assertSessionWriteAllowed } from "@/lib/session-write-guard";
import { RefreshCw, Star, ChevronRight } from "lucide-react";

async function request<T>(path: string, body?: unknown): Promise<T> {
  if (body !== undefined) assertSessionWriteAllowed("POST");
  const result = await fetch(`/api/reviews/google/${path}`, {
    credentials: "include",
    cache: "no-store",
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined
        ? {}
        : { "Content-Type": "application/json", "X-Maran-Google": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (result.status === 401) {
    handleSessionExpired();
    throw Error("Sesión expirada");
  }
  let data: any;
  try {
    data = await result.json();
  } catch {
    throw Error("No se pudo consultar Google. Reintentá más tarde.");
  }
  if (!result.ok)
    throw Error(
      typeof data?.error === "string"
        ? data.error
        : "No se pudo completar la operación con Google.",
    );
  return data;
}
const ErrorText = ({ error }: { error: unknown }) =>
  error ? (
    <p
      role="alert"
      className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
    >
      {error instanceof Error
        ? error.message
        : "No se pudo completar la consulta."}
    </p>
  ) : null;
const options = {
  retry: false,
  staleTime: 0,
  gcTime: 0,
  refetchOnWindowFocus: false,
} as const;

export function GoogleReviews({ canConfigure }: { canConfigure: boolean }) {
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ["google-reviews", "status"],
    queryFn: () => request<GoogleReviewStatus>("status"),
    ...options,
  });
  const [configure, setConfigure] = useState(false),
    [confirm, setConfirm] = useState(false);
  const clearCombined = async () => {
    for (const view of ["list", "analytics"]) {
      const queryKey = ["/api/reviews", view];
      await client.cancelQueries({ queryKey });
      client.removeQueries({ queryKey });
    }
  };
  const refresh = async () => {
    await clearCombined();
    client.removeQueries({ queryKey: ["google-reviews", "opinions"] });
    await client.invalidateQueries({ queryKey: ["google-reviews", "status"] });
  };
  const connect = useMutation({
    mutationFn: () => request<{ url: string }>("connect", {}),
    onSuccess: async (data) => {
      await clearCombined();
      const url = new URL(data.url);
      if (url.origin === "https://accounts.google.com")
        window.location.assign(url.toString());
    },
  });
  const disconnect = useMutation({
    mutationFn: () => request("disconnect", {}),
    onSuccess: async () => {
      await clearCombined();
      client.removeQueries({ queryKey: ["google-reviews"] });
      setConfigure(false);
      setConfirm(false);
      await status.refetch();
    },
  });
  const callback = new URLSearchParams(window.location.search).get("google");
  const cfg = status.data;
  return (
    <div className="space-y-4 min-w-0">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Reseñas de Google</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Opiniones del Perfil de Empresa del hotel, consultadas directamente
            en Google.
          </p>
          {callback === "authorization_failed" && (
            <p role="alert" className="text-sm text-destructive">
              No se completó la autorización. Volvé a conectar desde la cuenta
              que administra el perfil del hotel.
            </p>
          )}
          <ErrorText
            error={status.error || connect.error || disconnect.error}
          />
          {status.isPending && <p role="status">Consultando conexión…</p>}
          {cfg && (
            <>
              <p className="text-sm font-medium">
                {cfg.connected
                  ? cfg.location
                    ? `Perfil conectado: ${cfg.location.title}`
                    : "Cuenta conectada. Falta elegir el perfil del hotel."
                  : "Google todavía no está conectado."}
              </p>
              {!cfg.ready && (
                <p className="rounded-lg border bg-muted/30 p-3 text-sm">
                  {cfg.setupMessage} La autorización del perfil estará
                  disponible cuando termine esa preparación.
                </p>
              )}
              {canConfigure && (
                <div className="flex flex-wrap gap-2">
                  {cfg.ready && (
                    <Button
                      variant={cfg.connected ? "outline" : "default"}
                      disabled={connect.isPending}
                      onClick={() => connect.mutate()}
                    >
                      {connect.isPending
                        ? "Abriendo Google…"
                        : cfg.connected
                          ? "Volver a autorizar"
                          : "Conectar con Google"}
                    </Button>
                  )}
                  {cfg.connected && (
                    <>
                      <Button
                        variant="outline"
                        onClick={() => setConfigure((v) => !v)}
                      >
                        {configure ? "Cerrar configuración" : "Elegir perfil"}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={disconnect.isPending}
                        onClick={() => setConfirm(true)}
                      >
                        Desconectar
                      </Button>
                    </>
                  )}
                </div>
              )}
              {canConfigure &&
                (!cfg.connected || configure || !cfg.location) && (
                  <p className="text-sm text-muted-foreground">
                    La persona propietaria o administradora del Perfil de
                    Empresa debe autorizar el acceso desde Google. No hace falta
                    compartir su contraseña.
                  </p>
                )}
              {canConfigure &&
                cfg.ready &&
                cfg.connected &&
                (configure || !cfg.location) && (
                  <ProfileSelection
                    key={cfg.connectedAt}
                    onSaved={async () => {
                      setConfigure(false);
                      await refresh();
                    }}
                  />
                )}
            </>
          )}
          <AlertDialog open={confirm} onOpenChange={setConfirm}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Desconectar Google</AlertDialogTitle>
                <AlertDialogDescription>
                  Se eliminará la autorización guardada en el PMS. También podés
                  revocar el acceso de la aplicación desde tu cuenta de Google.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  onClick={(event) => {
                    event.preventDefault();
                    disconnect.mutate();
                  }}
                  disabled={disconnect.isPending}
                >
                  Desconectar
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
      {cfg?.connected && cfg.ready && cfg.location && (
        <GoogleOpinions
          key={`${cfg.connectedAt}:${cfg.location.account}:${cfg.location.name}`}
        />
      )}
    </div>
  );
}
function ProfileSelection({ onSaved }: { onSaved: () => Promise<void> }) {
  const [account, setAccount] = useState(""),
    [selected, setSelected] = useState("");
  const [accountPage, setAccountPage] = useState<string>(),
    [locationPage, setLocationPage] = useState<string>();
  const accounts = useQuery({
    queryKey: ["google-reviews", "accounts", accountPage],
    queryFn: () =>
      request<{
        accounts: { name: string; accountName?: string }[];
        nextPageToken?: string;
      }>(
        `accounts${accountPage ? `?pageToken=${encodeURIComponent(accountPage)}` : ""}`,
      ),
    ...options,
  });
  const locations = useQuery({
    queryKey: ["google-reviews", "locations", account, locationPage],
    queryFn: () =>
      request<{
        locations: { name: string; title: string; storeCode?: string }[];
        nextPageToken?: string;
      }>(
        `locations?account=${encodeURIComponent(account)}${locationPage ? `&pageToken=${encodeURIComponent(locationPage)}` : ""}`,
      ),
    enabled: Boolean(account),
    ...options,
  });
  const save = useMutation({
    mutationFn: () =>
      request("location", {
        account,
        location: selected,
        pageToken: locationPage,
      }),
    onSuccess: onSaved,
  });
  const selectClass =
    "w-full min-w-0 rounded-md border bg-background p-2 text-sm";
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <ErrorText error={accounts.error || locations.error || save.error} />
      <Label htmlFor="google-account">Cuenta de Google Business Profile</Label>
      <select
        id="google-account"
        className={selectClass}
        value={account}
        onChange={(e) => {
          setAccount(e.target.value);
          setSelected("");
          setLocationPage(undefined);
        }}
      >
        <option value="">
          {accounts.isPending ? "Buscando cuentas…" : "Seleccionar cuenta"}
        </option>
        {accounts.data?.accounts.map((a) => (
          <option key={a.name} value={a.name}>
            {a.accountName || a.name}
          </option>
        ))}
      </select>
      {accounts.data?.accounts.length === 0 && (
        <p className="text-sm">
          No hay cuentas disponibles para este usuario de Google.
        </p>
      )}
      {accounts.data?.nextPageToken && (
        <Button
          variant="outline"
          onClick={() => {
            setAccount("");
            setSelected("");
            setAccountPage(accounts.data?.nextPageToken);
          }}
        >
          Más cuentas
        </Button>
      )}
      {accountPage && (
        <Button
          variant="ghost"
          onClick={() => {
            setAccountPage(undefined);
            setAccount("");
            setSelected("");
          }}
        >
          Primeras cuentas
        </Button>
      )}
      {account && (
        <>
          <Label htmlFor="google-location">Perfil del hotel</Label>
          <select
            id="google-location"
            className={selectClass}
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">
              {locations.isFetching
                ? "Buscando perfiles…"
                : "Seleccionar perfil"}
            </option>
            {locations.data?.locations.map((l) => (
              <option key={l.name} value={l.name}>
                {l.title}
                {l.storeCode ? ` · ${l.storeCode}` : ""}
              </option>
            ))}
          </select>
          {locations.data?.locations.length === 0 && (
            <p className="text-sm">
              Esta cuenta no tiene perfiles disponibles.
            </p>
          )}
          {locations.data?.nextPageToken && (
            <Button
              variant="outline"
              onClick={() => {
                setSelected("");
                setLocationPage(locations.data?.nextPageToken);
              }}
            >
              Más perfiles
            </Button>
          )}
          {locationPage && (
            <Button
              variant="ghost"
              onClick={() => {
                setSelected("");
                setLocationPage(undefined);
              }}
            >
              Primeros perfiles
            </Button>
          )}
          <Button
            disabled={!selected || save.isPending || locations.isFetching}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Guardando…" : "Usar este perfil"}
          </Button>
        </>
      )}
    </div>
  );
}
function GoogleOpinions() {
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]),
    [search, setSearch] = useState("");
  const token = pages[pages.length - 1];
  const query = useQuery({
    queryKey: ["google-reviews", "opinions", token],
    queryFn: () =>
      request<GoogleReviewPage>(
        `opinions${token ? `?pageToken=${encodeURIComponent(token)}` : ""}`,
      ),
    ...options,
  });
  const data = query.data;
  const items =
    data?.reviews.filter((r) =>
      `${r.author} ${r.comment}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
    ) || [];
  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-lg">Opiniones recibidas</CardTitle>
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => {
              if (token) setPages([undefined]);
              else void query.refetch();
            }}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Actualizar
          </Button>
        </div>
        {data && (
          <p className="text-sm text-muted-foreground">
            {data.totalReviewCount !== undefined
              ? `${data.totalReviewCount} reseñas en Google`
              : "Reseñas de Google"}
            {data.averageRating !== undefined
              ? ` · Promedio ${new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(data.averageRating)} de 5`
              : ""}{" "}
            · Consultado {formatHotelDateTime(data.checkedAt)}
          </p>
        )}
        <Label htmlFor="google-review-search">
          Buscar nombre o texto en esta página
        </Label>
        <Input
          id="google-review-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Nombre o comentario"
        />
      </CardHeader>
      <CardContent className="space-y-4">
        <ErrorText error={query.error} />
        {query.isFetching && <p role="status">Consultando Google…</p>}
        {data && items.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {search
              ? "No hay coincidencias en esta página."
              : "No hay reseñas en esta página."}
          </p>
        )}
        {items.map((r) => (
          <article
            key={r.id}
            className="min-w-0 rounded-lg border p-4 space-y-2 break-words [overflow-wrap:anywhere]"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <h3 className="font-medium">{r.author}</h3>
              <span
                aria-label={`${r.rating} de 5 estrellas`}
                className="flex text-amber-500"
              >
                {Array.from({ length: 5 }, (_, i) => (
                  <Star
                    key={i}
                    aria-hidden="true"
                    className={`h-4 w-4 ${i < r.rating ? "fill-current" : "text-muted-foreground/30"}`}
                  />
                ))}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Google · Publicada {formatHotelDateTime(r.createdAt)}
              {r.updatedAt !== r.createdAt
                ? ` · Actualizada ${formatHotelDateTime(r.updatedAt)}`
                : ""}
            </p>
            <p className="whitespace-pre-wrap text-sm">
              {r.comment || "Reseña sin comentario."}
            </p>
            {r.reply && (
              <div className="border-l-2 pl-3">
                <p className="text-xs font-medium text-muted-foreground">
                  Respuesta del hotel en Google
                </p>
                <p className="text-sm whitespace-pre-wrap">{r.reply}</p>
              </div>
            )}
          </article>
        ))}
        {data && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="outline"
              disabled={pages.length === 1 || query.isFetching}
              onClick={() => setPages((p) => p.slice(0, -1))}
            >
              Anterior
            </Button>
            <span className="text-sm text-muted-foreground">
              Página {pages.length}
            </span>
            <Button
              variant="outline"
              disabled={!data.nextPageToken || query.isFetching}
              onClick={() => setPages((p) => [...p, data.nextPageToken])}
            >
              Siguiente
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
