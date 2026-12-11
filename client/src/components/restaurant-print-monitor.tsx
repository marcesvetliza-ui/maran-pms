import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PRINT_PERMISSION } from "@shared/restaurantPrinting";
const root = "/api/kitchen-printing";
const labels: Record<string, string> = {
  queued: "Pendiente de envío",
  claimed: "Recibido por el conector",
  sending: "Enviando a impresora",
  spooled: "Aceptado por la cola de Windows",
  uncertain: "Revisar papel: envío sin confirmar",
  confirmed: "Papel confirmado",
  cancelled: "Detenido antes del envío",
};
const kinds: Record<string, string> = {
  order: "Comanda",
  addition: "Agregado",
  cancel: "Anulación",
  change: "Cambio",
  sale: "SALE",
  bill: "Precuenta",
  payment: "Comprobante no fiscal",
  test: "Prueba",
};
const destinations: Record<string, string> = {
  cold: "Cocina Fría",
  hot: "Cocina Caliente",
  bar: "Barra Justo",
};
export function RestaurantPrintMonitor({
  management = false,
  orderId,
}: {
  management?: boolean;
  orderId?: string;
}) {
  const { hasPermission } = useAuth(),
    allowed = hasPermission?.(PRINT_PERMISSION),
    cache = useQueryClient();
  const [code, setCode] = useState(""),
    [reason, setReason] = useState(""),
    [copy, setCopy] = useState(""),
    [message, setMessage] = useState(""),
    [page, setPage] = useState(0);
  const attempts = useRef<
    Record<string, { requestId: string; body: Record<string, unknown> }>
  >({});
  const query = useQuery<any>({
    queryKey: orderId ? [root, "status", orderId] : [root, "status"],
    queryFn: async () => {
      const r = await apiRequest(
        "GET",
        root +
          "/status" +
          (orderId ? "?orderId=" + encodeURIComponent(orderId) : ""),
      );
      return r.json();
    },
    enabled: !!allowed,
    refetchInterval: 5000,
  });
  const action = useMutation({
    mutationFn: async ({
      path,
      body,
    }: {
      path: string;
      body: unknown;
      attemptKey?: string;
    }) =>
      (
        await apiRequest(
          "POST",
          path.startsWith("/api/") ? path : root + path,
          body,
        )
      ).json(),
    onSuccess: (data, vars) => {
      if (vars.path === "/pairing") setCode(data.code);
      else {
        setCopy("");
        setReason("");
        setMessage("Acción registrada. Consultá el estado de cada impresora.");
      }
      if (vars.attemptKey) delete attempts.current[vars.attemptKey];
      cache.invalidateQueries({ queryKey: [root] });
      if (management)
        cache.invalidateQueries({ queryKey: [root + "/settings"] });
    },
    onError: (e: Error) => {
      setMessage(
        "No se pudo confirmar la acción. Actualizá el estado antes de repetir. " +
          e.message,
      );
      cache.invalidateQueries({ queryKey: [root] });
    },
  });
  const send = (path: string, extra: Record<string, unknown> = {}) => {
    const key = path + ":" + String(extra.destination || "");
    const attempt =
      attempts.current[key] ??
      (attempts.current[key] = { requestId: crypto.randomUUID(), body: extra });
    action.mutate({
      path,
      body: { requestId: attempt.requestId, ...attempt.body },
      attemptKey: key,
    });
  };
  useEffect(() => {
    setPage(0);
  }, [orderId]);
  useEffect(() => {
    if (query.data?.agents?.length) setCode("");
  }, [query.data?.agents?.length]);
  if (!allowed) return null;
  const agents = query.data?.agents || [],
    jobs = (query.data?.jobs || []).filter(
      (j: any) => !orderId || j.orderId === orderId,
    ),
    agent = agents[0],
    online = agent?.online === true;
  return (
    <section
      className="min-w-0 space-y-4 rounded-lg border p-4"
      aria-label="Estado de impresión de comandas"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Envíos a impresoras</h3>
          <p className="text-sm text-muted-foreground">
            {agent
              ? `${agent.name} · ${online ? "Conector conectado" : "Conector sin conexión reciente"}`
              : "Todavía no hay una PC vinculada."}
          </p>
        </div>
        <Button
          className="h-auto min-h-9 max-w-full whitespace-normal"
          variant="outline"
          onClick={() => query.refetch()}
        >
          Actualizar estado
        </Button>
      </div>
      {query.isError && (
        <p role="alert">No se pudo consultar el estado de impresión.</p>
      )}
      {orderId && (
        <div className="flex flex-wrap gap-2">
          <Button
            className="h-auto min-h-9 max-w-full whitespace-normal"
            variant="outline"
            disabled={action.isPending || !query.data?.enabled}
            onClick={() => send("/api/restaurant/orders/" + orderId + "/sale")}
          >
            SALE · Cocina Caliente
          </Button>
          <Button
            className="h-auto min-h-9 max-w-full whitespace-normal"
            variant="outline"
            disabled={action.isPending || !query.data?.enabled}
            onClick={() =>
              send("/api/restaurant/orders/" + orderId + "/print-bill")
            }
          >
            Enviar precuenta a Barra
          </Button>
        </div>
      )}
      {management && (
        <div className="space-y-3 rounded border p-3">
          <p className="text-sm">
            Vinculá una sola PC de Restaurant. Debe permanecer encendida y con
            la sesión de Windows abierta. Los pedidos cargados desde otros
            equipos llegan a esta PC.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              className="h-auto min-h-9 max-w-full whitespace-normal"
              asChild
              variant="outline"
            >
              <a href={root + "/connector.zip"}>
                Descargar conector para Windows
              </a>
            </Button>
            {!agent ? (
              <Button
                className="h-auto min-h-9 max-w-full whitespace-normal"
                disabled={action.isPending}
                onClick={() => action.mutate({ path: "/pairing", body: {} })}
              >
                Generar código de vinculación
              </Button>
            ) : (
              <Button
                className="h-auto min-h-9 max-w-full whitespace-normal"
                variant="outline"
                disabled={action.isPending}
                onClick={() =>
                  action.mutate({
                    path: "/agents/" + agent.id + "/revoke",
                    body: {},
                  })
                }
              >
                Desvincular PC y detener envíos
              </Button>
            )}
          </div>
          {code && (
            <p role="status" className="break-all rounded bg-muted p-3">
              Código para Instalar.cmd: <strong>{code}</strong>. Vence en 10
              minutos y se usa una sola vez.
            </p>
          )}
          <p className="text-sm">
            Extraé el ZIP, abrí Instalar.cmd e ingresá el código. El conector se
            abre y queda en Inicio de Windows. Después, probá los tres destinos
            antes de activar Restaurant.
          </p>
          {agent && (
            <>
              <ul className="break-words text-sm">
                {(agent.printers || []).map((p: string) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                {Object.entries(destinations).map(([destination, label]) => (
                  <Button
                    className="h-auto min-h-9 max-w-full whitespace-normal"
                    key={destination}
                    variant="outline"
                    disabled={!online || action.isPending}
                    onClick={() => send("/test", { destination })}
                  >
                    Probar conector · {label}
                  </Button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        La aceptación de Windows no confirma papel. Ante un envío incierto,
        verificá la impresora antes de repetir como COPIA. No se reenvía
        automáticamente.
      </p>
      {message && (
        <p role="status" className="break-words rounded bg-muted p-3 text-sm">
          {message}
        </p>
      )}
      {query.data?.counts && (
        <p className="text-sm">
          {query.data.counts.pending} pendientes de envío ·{" "}
          {query.data.counts.uncertain} para revisar. Se priorizan los
          pendientes y se muestran hasta 60 trabajos.
        </p>
      )}
      {!jobs.length && (
        <p className="text-sm text-muted-foreground">
          Sin trabajos de impresión registrados.
        </p>
      )}
      <div className="space-y-2">
        {jobs.slice(page * 10, page * 10 + 10).map((job: any) => (
          <article
            key={job.id}
            className="min-w-0 space-y-2 rounded border p-3 text-sm"
          >
            <p className="font-medium">
              {destinations[job.destination]} · {job.snapshot.number} · Mesa{" "}
              {job.snapshot.table} · {kinds[job.kind] || job.kind}
              {job.copyOf ? " · COPIA" : ""}
            </p>
            <p
              className={
                job.status === "uncertain"
                  ? "font-semibold text-amber-700 dark:text-amber-300"
                  : ""
              }
            >
              {labels[job.status]}
            </p>
            {job.detail && (
              <p className="break-words text-muted-foreground">{job.detail}</p>
            )}
            <p className="break-all text-xs text-muted-foreground">
              Trabajo: {job.id}
            </p>
            {["spooled", "uncertain", "confirmed"].includes(job.status) && (
              <div className="flex flex-wrap gap-2">
                {job.status !== "confirmed" && (
                  <Button
                    className="h-auto min-h-9 max-w-full whitespace-normal"
                    size="sm"
                    variant="outline"
                    disabled={action.isPending}
                    onClick={() =>
                      action.mutate({
                        path: "/jobs/" + job.id + "/confirm-paper",
                        body: {},
                      })
                    }
                  >
                    Sí, salió papel
                  </Button>
                )}

                <Button
                  className="h-auto min-h-9 max-w-full whitespace-normal"
                  size="sm"
                  variant="outline"
                  disabled={action.isPending}
                  onClick={() => {
                    setCopy(job.id);
                    setReason(
                      String(
                        attempts.current["/jobs/" + job.id + "/copy:"]?.body
                          .reason || "",
                      ),
                    );
                  }}
                >
                  Reimprimir como COPIA
                </Button>
              </div>
            )}
            {copy === job.id && (
              <div className="flex flex-wrap gap-2">
                <Input
                  className="min-w-0 flex-1"
                  aria-label="Motivo de la copia"
                  disabled={
                    action.isPending ||
                    !!attempts.current["/jobs/" + job.id + "/copy:"]
                  }
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Verifiqué el papel; motivo de la copia"
                />
                <Button
                  className="h-auto min-h-9 max-w-full whitespace-normal"
                  disabled={reason.trim().length < 3 || action.isPending}
                  onClick={() => send("/jobs/" + job.id + "/copy", { reason })}
                >
                  Confirmar COPIA
                </Button>
                <Button
                  className="h-auto min-h-9 max-w-full whitespace-normal"
                  variant="ghost"
                  onClick={() => setCopy("")}
                >
                  Cancelar
                </Button>
              </div>
            )}
          </article>
        ))}
      </div>
      {jobs.length > 10 && (
        <div className="flex items-center gap-3">
          <Button
            className="h-auto min-h-9 max-w-full whitespace-normal"
            variant="outline"
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            Anterior
          </Button>
          <span>Página {page + 1}</span>
          <Button
            className="h-auto min-h-9 max-w-full whitespace-normal"
            variant="outline"
            disabled={(page + 1) * 10 >= jobs.length}
            onClick={() => setPage(page + 1)}
          >
            Siguiente
          </Button>
        </div>
      )}
    </section>
  );
}
