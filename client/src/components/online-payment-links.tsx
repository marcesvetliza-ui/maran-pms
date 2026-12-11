import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Link2, RefreshCw, ExternalLink } from "lucide-react";
import { useAuth } from "@/App";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Label } from "./ui/label";
import { Badge } from "./ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import {
  apiRequest,
  parseApiError,
  parseApiErrorPayload,
} from "@/lib/queryClient";
import { formatDisplayDateTime } from "@shared/date-display";
import {
  ONLINE_PAYMENT_PERMISSION,
  onlineLinkInput,
  onlineLinkAttemptResolved,
  onlineStatusLabels,
  type OnlineLink,
  type OnlineLinkInput,
} from "@shared/onlinePayments";

const localInput = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
const paymentShareMessage = (url: string) =>
  `Maran Suites & Towers te envía el siguiente enlace de pago:\n\n${url}`;
export function OnlinePaymentLinks({
  reservationId,
  suggestedAmount,
  onRecorded,
}: {
  reservationId: string;
  suggestedAmount: number;
  onRecorded: () => void;
}) {
  const { user, hasPermission } = useAuth();
  const [open, setOpen] = useState(false),
    [amount, setAmount] = useState(
      suggestedAmount > 0 ? suggestedAmount.toFixed(2) : "",
    ),
    [expires, setExpires] = useState(() =>
      localInput(new Date(Date.now() + 86400000)),
    ),
    [copied, setCopied] = useState(""),
    [error, setError] = useState("");
  const [paymentIds, setPaymentIds] = useState<Record<string, string>>({});
  const key = `mp-link:${user?.id}:${reservationId}`;
  const [pending, setPending] = useState<OnlineLinkInput | null>(() => {
    try {
      const value = onlineLinkInput.safeParse(
        JSON.parse(sessionStorage.getItem(key) || "null"),
      );
      return value.success && value.data.reservationId === reservationId
        ? value.data
        : null;
    } catch {
      return null;
    }
  });
  const seen = useRef(new Set<string>()),
    qc = useQueryClient();
  const allowed = !!user && hasPermission(ONLINE_PAYMENT_PERMISSION);
  const availability = useQuery<{ configured: boolean }>({
    queryKey: ["online-payment-status", user?.id],
    enabled: allowed,
    retry: false,
    queryFn: async () =>
      (await apiRequest("GET", "/api/online-payments/status")).json(),
  });
  const links = useQuery<OnlineLink[]>({
    queryKey: ["online-payment-links", user?.id, reservationId],
    enabled: open && allowed,
    retry: false,
    refetchInterval: 15000,
    queryFn: async () => {
      const r = await apiRequest(
        "GET",
        `/api/online-payments/links?reservationId=${encodeURIComponent(reservationId)}`,
      );
      return r.json();
    },
  });
  useEffect(() => {
    if (
      pending &&
      links.data?.some(
        (link) => link.id === pending.id && onlineLinkAttemptResolved(link),
      )
    ) {
      sessionStorage.removeItem(key);
      setPending(null);
    }
    for (const link of links.data ?? [])
      for (const receipt of link.receipts)
        if (receipt.paymentId && !seen.current.has(receipt.paymentId)) {
          seen.current.add(receipt.paymentId);
          onRecorded();
          void qc.invalidateQueries({
            predicate: (q) =>
              ["/api/payments", "/api/folios", "/api/cash"].some((prefix) =>
                String(q.queryKey[0]).startsWith(prefix),
              ),
          });
        }
  }, [links.data, pending, key]);
  const create = useMutation({
    mutationFn: async () => {
      if (!pending && !Number.isFinite(Date.parse(expires)))
        throw new Error("Elegí un vencimiento válido.");
      const parsed = onlineLinkInput.safeParse(
        pending ?? {
          id: crypto.randomUUID(),
          reservationId,
          amount,
          expiresAt: new Date(expires).toISOString(),
        },
      );
      if (!parsed.success)
        throw new Error("Revisá el importe y el vencimiento del enlace.");
      const body = parsed.data;
      sessionStorage.setItem(key, JSON.stringify(body));
      setPending(body);
      const response = await apiRequest(
        "POST",
        "/api/online-payments/links",
        body,
      );
      return (await response.json()) as OnlineLink;
    },
    onSuccess: async (link) => {
      setError("");
      if (onlineLinkAttemptResolved(link)) {
        sessionStorage.removeItem(key);
        setPending(null);
      }
      await links.refetch();
    },
    onError: (e) => {
      setError(parseApiError(e));
      if ((parseApiErrorPayload(e) as any)?.notCreated === true) {
        try {
          const saved = onlineLinkInput.parse(
            JSON.parse(sessionStorage.getItem(key) || "null"),
          );
          setAmount(saved.amount);
          setExpires(localInput(new Date(saved.expiresAt)));
        } catch {
          /* Preserve the current form. */
        }
        sessionStorage.removeItem(key);
        setPending(null);
      }
    },
  });
  const refresh = useMutation({
    mutationFn: async (
      lookup: string | { linkId: string; paymentId: string },
    ) => {
      const response = await apiRequest(
        "POST",
        typeof lookup === "string"
          ? `/api/online-payments/links/${lookup}/refresh`
          : `/api/online-payments/links/${lookup.linkId}/payment`,
        typeof lookup === "string"
          ? undefined
          : { paymentId: lookup.paymentId },
      );
      return (await response.json()) as OnlineLink;
    },
    onSuccess: async (link) => {
      setError("");
      if (pending?.id === link.id && onlineLinkAttemptResolved(link)) {
        sessionStorage.removeItem(key);
        setPending(null);
      }
      await links.refetch();
    },
    onError: (e) => setError(parseApiError(e)),
  });
  if (!allowed || !availability.data?.configured) return null;
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="gap-2"
        onClick={() => setOpen(true)}
      >
        <Link2 className="h-4 w-4" />
        Enlace de pago
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Seña con Mercado Pago</DialogTitle>
            <DialogDescription>
              El huésped paga desde el enlace y el anticipo se registra una vez
              que Mercado Pago lo confirma.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
            El importe se cobra en pesos argentinos a través de Mercado Pago.
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="mp-link-amount">Importe de la seña (ARS)</Label>
              <Input
                id="mp-link-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={pending?.amount ?? amount}
                disabled={!!pending || create.isPending}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="mp-link-expires">Vencimiento</Label>
              <Input
                id="mp-link-expires"
                type="datetime-local"
                value={
                  pending ? localInput(new Date(pending.expiresAt)) : expires
                }
                disabled={!!pending || create.isPending}
                onChange={(e) => setExpires(e.target.value)}
              />
            </div>
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-destructive p-3 text-sm"
            >
              {error}
            </p>
          )}
          {pending && (
            <p
              role="status"
              className="text-sm text-amber-800 dark:text-amber-200"
            >
              Conservamos el intento. Consultá su resultado antes de generar
              otro enlace.
            </p>
          )}
          <Button
            disabled={
              create.isPending ||
              refresh.isPending ||
              (!pending && (!amount || !expires || Number(amount) <= 0))
            }
            onClick={() => create.mutate()}
          >
            {create.isPending
              ? "Consultando Mercado Pago…"
              : pending
                ? "Consultar mismo intento"
                : "Generar enlace de pago"}
          </Button>
          <div className="space-y-3 border-t pt-4">
            <h3 className="font-semibold">Enlaces de esta reserva</h3>
            {links.isPending ? (
              <p role="status">Consultando enlaces…</p>
            ) : links.isError ? (
              <p role="alert">
                No se pudieron consultar.{" "}
                <Button variant="ghost" onClick={() => void links.refetch()}>
                  Reintentar
                </Button>
              </p>
            ) : !links.data?.length ? (
              <p className="text-sm text-muted-foreground">
                Todavía no hay enlaces de pago.
              </p>
            ) : (
              links.data.map((link) => (
                <article
                  key={link.id}
                  className="space-y-3 rounded-xl border p-4"
                >
                  <details className="text-sm">
                    <summary className="cursor-pointer">
                      Ya pagó y todavía no aparece
                    </summary>
                    <div className="space-y-2 pt-3">
                      <Label htmlFor={`mp-payment-id-${link.id}`}>
                        ID del pago de Mercado Pago
                      </Label>
                      <Input
                        id={`mp-payment-id-${link.id}`}
                        inputMode="numeric"
                        maxLength={30}
                        value={paymentIds[link.id] || ""}
                        onChange={(e) =>
                          setPaymentIds({
                            ...paymentIds,
                            [link.id]: e.target.value.trim(),
                          })
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Copiá el número de operación del comprobante. El PMS
                        verifica ese pago con Mercado Pago antes de registrarlo.
                      </p>
                      <Button
                        variant="outline"
                        disabled={
                          refresh.isPending ||
                          !/^\d{1,30}$/.test(paymentIds[link.id] || "")
                        }
                        onClick={() =>
                          refresh.mutate({
                            linkId: link.id,
                            paymentId: paymentIds[link.id],
                          })
                        }
                      >
                        Consultar por ID del pago
                      </Button>
                    </div>
                  </details>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>
                      $
                      {Number(link.amount).toLocaleString("es-AR", {
                        minimumFractionDigits: 2,
                      })}
                    </strong>
                    <Badge
                      variant={
                        link.status === "review" ? "destructive" : "secondary"
                      }
                    >
                      {onlineStatusLabels[link.status] ?? "Consultar estado"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Vence: {formatDisplayDateTime(link.expiresAt)}
                  </p>
                  {link.message && (
                    <p role="status" className="text-sm">
                      {link.message}
                    </p>
                  )}
                  {link.checkoutUrl &&
                    ["ready", "rejected", "cancelled"].includes(
                      link.status,
                    ) && (
                      <div className="space-y-2">
                        <Label htmlFor={`mp-share-${link.id}`}>
                          Mensaje listo para compartir
                        </Label>
                        <Textarea
                          id={`mp-share-${link.id}`}
                          readOnly
                          rows={6}
                          className="bg-muted/30"
                          value={paymentShareMessage(link.checkoutUrl)}
                          onFocus={(event) => event.currentTarget.select()}
                        />
                      </div>
                    )}
                  <div className="flex flex-wrap gap-2">
                    {link.checkoutUrl &&
                      ["ready", "rejected", "cancelled"].includes(
                        link.status,
                      ) && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  paymentShareMessage(link.checkoutUrl!),
                                );
                                setCopied(link.id);
                                setError("");
                              } catch {
                                setError(
                                  "No se pudo copiar automáticamente. Seleccioná el mensaje y copialo manualmente.",
                                );
                              }
                            }}
                          >
                            <Copy className="mr-1 h-4 w-4" />
                            {copied === link.id
                              ? "Mensaje copiado"
                              : "Copiar mensaje"}
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <a
                              href={link.checkoutUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLink className="mr-1 h-4 w-4" />
                              Abrir enlace
                            </a>
                          </Button>
                        </>
                      )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={refresh.isPending || create.isPending}
                      onClick={() => refresh.mutate(link.id)}
                    >
                      <RefreshCw className="mr-1 h-4 w-4" />
                      Consultar pago
                    </Button>
                  </div>
                </article>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
