import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient, parseApiError } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ClosedCorrectionCompanySearch } from "./closed-correction-company-search";
import type { Company } from "@shared/schema";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  correctionCashMethods,
  type CorrectionPaymentChoice,
} from "@shared/closedCorrectionPayment";
const label = (i: any) =>
  `${i.tipo_comprobante} ${String(i.punto_venta || 0).padStart(4, "0")}-${String(i.numero || 0).padStart(8, "0")}`;
export function ClosedReservationCorrection({
  reservationId,
  open,
  onOpenChange,
  initialInvoiceId,
}: {
  reservationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialInvoiceId?: number;
}) {
  const setOpen = onOpenChange;
  const [selected, setSelected] = useState<number | null>(null),
    [reason, setReason] = useState(""),
    [cliente, setCliente] = useState<any>({}),
    [tipo, setTipo] = useState("FB"),
    [error, setError] = useState("");
  const query = useQuery<any>({
    queryKey: ["closed-billing-corrections", reservationId],
    enabled: open,
    staleTime: 0,
    queryFn: async () => {
      const r = await fetch(
        `/api/reservations/${reservationId}/billing-corrections`,
        { credentials: "include" },
      );
      if (!r.ok) {
        const b = await r.json();
        throw Error(
          b.error ||
            "No se pudieron consultar las facturas o no tenés permiso fiscal.",
        );
      }
      return r.json();
    },
  });
  const proof = query.data?.invoices?.find(
    (p: any) => Number(p.original.id) === selected,
  );
  const [paymentChoice, setPaymentChoice] = useState<CorrectionPaymentChoice>({
    condition: "original",
  });
  const wantsAccount =
    paymentChoice.condition === "cuenta_corriente" ||
    (paymentChoice.condition === "original" && !!proof?.account);
  const accountAmount =
    paymentChoice.condition === "cuenta_corriente"
      ? Number(proof?.totalCents || 0) / 100
      : Number(proof?.account?.amount || 0);
  const [accountTarget, setAccountTarget] = useState({
      entityType: "company",
      entityId: "",
    }),
    [confirmAccount, setConfirmAccount] = useState(false);
  const companies = useQuery<any[]>({
    queryKey: ["/api/companies"],
    enabled: open && wantsAccount && accountTarget.entityType === "company",
  });
  const agencies = useQuery<any[]>({
    queryKey: ["/api/agencies"],
    enabled: open && wantsAccount && accountTarget.entityType === "agency",
  });
  const accountError =
    accountTarget.entityType === "company"
      ? companies.isError
      : accountTarget.entityType === "agency"
        ? agencies.isError
        : false;
  const listedAccounts =
    accountTarget.entityType === "company"
      ? companies.data || []
      : accountTarget.entityType === "agency"
        ? agencies.data || []
        : proof?.account?.entityType === "guest"
          ? [{ id: proof.account.entityId, name: proof.account.name }]
          : [];

  const accountOptions =
    proof?.account?.entityType === accountTarget.entityType &&
    !listedAccounts.some((a: any) => String(a.id) === proof.account.entityId)
      ? [
          { id: proof.account.entityId, name: proof.account.name },
          ...listedAccounts,
        ]
      : listedAccounts;

  const selectFiscalCompany = (company: Company) => {
    const vat = String(company.condicionIva || "").trim();
    const condition = ({
      responsable_inscripto: "Responsable Inscripto",
      monotributo: "Monotributista",
      monotributista: "Monotributista",
      exento: "Exento",
      consumidor_final: "Consumidor Final",
      no_responsable: "No Responsable",
    } as Record<string, string>)[vat.toLowerCase().replace(/[\s-]+/g, "_")] || vat || "Consumidor Final";
    setCliente({
      razonSocial: company.razonSocial || company.nombreFantasia || "",
      cuit: String(company.cuilCuit || "").replace(/\D/g, ""),
      dni: "",
      condicionIva: condition,
      domicilio: company.direccion || "",
    });
    setTipo(condition === "Responsable Inscripto" ? "FA" : "FB");
    setConfirmAccount(false);
  };

  const choose = (p: any) => {
    const source = p.stage === "pending" ? p.replacement : p.original;
    const detail = source.cash_forma_pago_detalle;
    const method =
      Array.isArray(detail) && detail.length === 1
        ? detail[0].method
        : source.cash_forma_pago;
    const savedChoice =
      p.stage === "pending"
        ? source.credit_reapplication_intent?.correctionPaymentChoice
        : null;
    setPaymentChoice(
      savedChoice ||
        ((!Array.isArray(detail) || detail.length <= 1) &&
        correctionCashMethods.some(([key]) => key === method)
          ? { condition: "contado", method }
          : p.account && Number(p.account.amount) * 100 === p.totalCents
            ? { condition: "cuenta_corriente" }
            : { condition: "original" }),
    );
    setAccountTarget({
      entityType:
        p.replacement?.credit_reapplication_intent?.settlement?.ccEntityType ||
        p.account?.entityType ||
        "company",
      entityId:
        p.replacement?.credit_reapplication_intent?.settlement?.ccEntityId ||
        p.account?.entityId ||
        "",
    });
    setConfirmAccount(false);
    setSelected(Number(p.original.id));
    setReason("");
    setError("");
    setTipo(
      ["FA", "FB", "FC"].includes(source.tipo_comprobante)
        ? source.tipo_comprobante
        : "FB",
    );
    setCliente({
      razonSocial: source.cliente_razon_social || "",
      cuit: source.cliente_cuit || "",
      dni: source.cliente_dni || "",
      condicionIva: source.cliente_condicion_iva || "Consumidor Final",
      domicilio: source.cliente_domicilio || "",
    });
  };
  useEffect(() => {
    if (selected === null && initialInvoiceId) {
      const candidate = query.data?.invoices?.find(
        (p: any) => Number(p.original.id) === initialInvoiceId,
      );
      if (candidate) choose(candidate);
    }
  }, [query.data, initialInvoiceId, selected]);
  const action = useMutation({
    mutationFn: async () => {
      if (["credit", "pending_credit"].includes(proof.stage))
        return (
          await apiRequest(
            "POST",
            `/api/billing/invoices/${proof.original.id}/nota-credito`,
            {
              closedReservationCorrection: reservationId,
              motivo: reason.trim(),
              items: proof.sourceIds.map((sourceId: string) => ({
                sourceId,
                amount: Number(proof.sourceAmounts[sourceId]),
              })),
            },
          )
        ).json();
      return (
        await apiRequest(
          "POST",
          `/api/reservations/${reservationId}/billing-corrections/${proof.original.id}/reissue`,
          {
            cliente,
            tipoComprobante: tipo,
            reason: reason.trim(),
            paymentChoice,
            accountTarget,
            confirmAccountTarget: confirmAccount,
          },
        )
      ).json();
    },
    onSuccess: async () => {
      setError("");
      setReason("");
      await query.refetch();
      for (const key of [
        "/api/billing/invoices",
        "/api/reservations",
        "/api/planning",
        "/api/folios",
      ])
        queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: async (e) => {
      setError(
        parseApiError(e) ||
          "La operación no se completó. Actualizá el estado antes de reintentar.",
      );
      await query.refetch();
    },
  });
  const blocked = action.isPending || query.isFetching;
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!action.isPending) setOpen(v);
        }}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Corregir facturación de reserva cerrada</DialogTitle>
            <DialogDescription>
              La reserva conserva su cierre, fechas y cobros. Elegí una factura
              para emitir una NC total y después su reemplazo. La NC no devuelve
              dinero automáticamente.
            </DialogDescription>
          </DialogHeader>
          {query.isLoading && <p role="status">Consultando comprobantes…</p>}
          {query.isError && <p role="alert">{query.error.message}</p>}
          <div className="space-y-2">
            {query.data?.invoices?.map((p: any) => (
              <div
                key={p.original.id}
                className="rounded border p-3 text-sm min-w-0 break-words"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0">
                    {label(p.original)} · {p.original.cliente_razon_social} · $
                    {Number(p.original.monto_total).toLocaleString("es-AR", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={blocked || !!p.blocked}
                    onClick={() => choose(p)}
                  >
                    Elegir
                  </Button>
                </div>
                <a
                  className="block underline"
                  target="_blank"
                  rel="noreferrer"
                  href={`/api/billing/invoices/${p.original.id}/pdf`}
                >
                  Ver factura original
                </a>
                {p.blocked && (
                  <p className="text-muted-foreground mt-1">{p.blocked}</p>
                )}
                {p.nc && (
                  <a
                    className="block underline"
                    target="_blank"
                    rel="noreferrer"
                    href={`/api/billing/invoices/${p.nc.id}/pdf`}
                  >
                    NC: {label(p.nc)}
                  </a>
                )}
                {p.replacement && (
                  <a
                    className="block underline"
                    target="_blank"
                    rel="noreferrer"
                    href={`/api/billing/invoices/${p.replacement.id}/pdf`}
                  >
                    Reemplazo: {label(p.replacement)} ·{" "}
                    {p.replacement.cliente_razon_social} ·{" "}
                    {p.replacement.estado}
                  </a>
                )}
              </div>
            ))}
          </div>
          {query.data?.invoices?.length === 0 && (
            <p>No hay facturas fiscales vinculadas a esta reserva.</p>
          )}
          {proof && !proof.blocked && (
            <div className="min-w-0 space-y-3 rounded border p-4">
              <h3 className="font-medium">{label(proof.original)}</h3>
              {proof.stage === "completed" ? (
                <>
                  <p role="status">
                    Esta factura ya tiene un reemplazo registrado.
                  </p>
                  {query.data?.invoices?.some(
                    (p: any) =>
                      p.original.id === proof.replacement?.id && !p.blocked,
                  ) && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={blocked}
                      onClick={() =>
                        choose(
                          query.data.invoices.find(
                            (p: any) => p.original.id === proof.replacement.id,
                          ),
                        )
                      }
                    >
                      Continuar desde el reemplazo
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <p>
                    {["credit", "pending_credit"].includes(proof.stage)
                      ? "Se acreditará el total de esta factura, conservando los conceptos originales."
                      : "La NC total está autorizada y conciliada. Revisá el receptor y elegí la condición de venta de la nueva factura."}
                  </p>
                  {["reissue", "pending"].includes(proof.stage) && (
                    <ClosedCorrectionCompanySearch
                      key={proof.original.id}
                      disabled={blocked || proof.stage === "pending"}
                      onSelect={selectFiscalCompany}
                    />
                  )}
                  {["reissue", "pending"].includes(proof.stage) && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {[
                        ["razonSocial", "Razón social"],
                        ["cuit", "CUIT"],
                        ["dni", "DNI"],
                        ["domicilio", "Domicilio"],
                      ].map(([key, name]) => (
                        <label key={key} className="min-w-0 grid gap-1 text-sm">
                          {name}
                          <input
                            className="min-w-0 w-full rounded border p-2 bg-background"
                            aria-label={name}
                            value={cliente[key] || ""}
                            disabled={blocked || proof.stage === "pending"}
                            onChange={(e) => {
                              setCliente({ ...cliente, [key]: e.target.value });
                              setConfirmAccount(false);
                            }}
                          />
                        </label>
                      ))}
                      <label className="min-w-0 grid gap-1 text-sm">
                        Condición IVA
                        <select
                          aria-label="Condición IVA"
                          className="min-w-0 w-full rounded border p-2 bg-background"
                          disabled={blocked || proof.stage === "pending"}
                          value={cliente.condicionIva}
                          onChange={(e) => {
                            setCliente({
                              ...cliente,
                              condicionIva: e.target.value,
                            });
                            setConfirmAccount(false);
                          }}
                        >
                          {[
                            "Consumidor Final",
                            "Responsable Inscripto",
                            "Monotributista",
                            "Exento",
                            "No Responsable",
                          ].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </label>
                      <label className="min-w-0 grid gap-1 text-sm">
                        Nueva factura
                        <select
                          aria-label="Tipo de factura"
                          className="min-w-0 w-full rounded border p-2 bg-background"
                          value={tipo}
                          disabled={blocked || proof.stage === "pending"}
                          onChange={(e) => setTipo(e.target.value)}
                        >
                          {["FA", "FB", "FC"].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  {["reissue", "pending"].includes(proof.stage) && (
                    <div className="space-y-3 rounded border p-3 text-sm min-w-0 break-words">
                      <h4 className="font-medium">
                        Condición de la nueva factura
                      </h4>
                      <label className="min-w-0 grid gap-1">
                        Condición de venta
                        <select
                          aria-label="Condición de venta"
                          className="min-w-0 w-full rounded border p-2 bg-background"
                          value={paymentChoice.condition}
                          disabled={blocked || proof.stage === "pending"}
                          onChange={(e) => {
                            setConfirmAccount(false);
                            setPaymentChoice(
                              e.target.value === "contado"
                                ? { condition: "contado", method: "efectivo" }
                                : {
                                    condition: e.target.value as
                                      "original" | "cuenta_corriente",
                                  },
                            );
                          }}
                        >
                          <option value="original">
                            Conservar distribución anterior
                          </option>
                          <option value="contado">Contado</option>
                          <option value="cuenta_corriente">
                            Cuenta corriente
                          </option>
                        </select>
                      </label>
                      {paymentChoice.condition === "contado" && (
                        <label className="min-w-0 grid gap-1">
                          Forma de pago del comprobante
                          <select
                            aria-label="Forma de pago del comprobante"
                            className="min-w-0 w-full rounded border p-2 bg-background"
                            value={paymentChoice.method}
                            disabled={blocked || proof.stage === "pending"}
                            onChange={(e) =>
                              setPaymentChoice({
                                condition: "contado",
                                method: e.target.value,
                              })
                            }
                          >
                            {correctionCashMethods.map(([key, name]) => (
                              <option key={key} value={key}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <p className="text-muted-foreground">
                        Esta elección cambia la forma de pago de la nueva factura;
                        no cambia el cobro ya registrado en Caja ni crea otro ingreso.
                        Si el medio original estaba mal cargado, corregilo desde
                        Facturación → Editar forma de pago. Un importe parcial de
                        un turno cerrado requiere rectificación administrativa.
                      </p>
                      {wantsAccount && (
                        <>
                          <label className="min-w-0 grid gap-1">
                            Destino de la nueva deuda
                            <select
                              aria-label="Tipo de cuenta corriente"
                              className="min-w-0 w-full rounded border p-2 bg-background"
                              value={accountTarget.entityType}
                              disabled={blocked || proof.stage === "pending"}
                              onChange={(e) => {
                                setAccountTarget({
                                  entityType: e.target.value,
                                  entityId: "",
                                });
                                setConfirmAccount(false);
                              }}
                            >
                              <option value="company">Empresa</option>
                              <option value="agency">Agencia</option>
                              {proof.account?.entityType === "guest" && (
                                <option value="guest">Huésped original</option>
                              )}
                            </select>
                          </label>
                          <label className="min-w-0 grid gap-1">
                            Cuenta corriente destinataria
                            <select
                              aria-label="Cuenta corriente destinataria"
                              className="min-w-0 w-full rounded border p-2 bg-background"
                              value={accountTarget.entityId}
                              disabled={blocked || proof.stage === "pending"}
                              onChange={(e) => {
                                setAccountTarget({
                                  ...accountTarget,
                                  entityId: e.target.value,
                                });
                                setConfirmAccount(false);
                              }}
                            >
                              <option value="">Seleccionar cuenta</option>
                              {accountOptions.map((a: any) => (
                                <option key={a.id} value={a.id}>
                                  {a.razonSocial || a.nombreFantasia || a.name}{" "}
                                  {a.cuilCuit || a.cuit || ""}
                                </option>
                              ))}
                            </select>
                          </label>
                          {accountError ? (
                            <p role="alert">
                              No se pudieron cargar las cuentas. Actualizá el
                              estado antes de emitir.
                            </p>
                          ) : null}
                          <p>
                            El CUIT o DNI del receptor debe coincidir con la
                            cuenta seleccionada. Importe a cargar: $
                            {accountAmount.toLocaleString("es-AR", {
                              minimumFractionDigits: 2,
                            })}
                            .
                          </p>
                          <label className="flex gap-2">
                            <Checkbox
                              checked={confirmAccount}
                              disabled={blocked || proof.stage === "pending"}
                              onCheckedChange={(value) =>
                                setConfirmAccount(value === true)
                              }
                            />
                            Confirmo la cuenta corriente destinataria de la
                            nueva factura.
                          </label>
                        </>
                      )}
                    </div>
                  )}
                  {proof.account && (
                    <p className="text-sm">
                      La NC acredita $
                      {Number(proof.account.amount).toLocaleString("es-AR", {
                        minimumFractionDigits: 2,
                      })}{" "}
                      en la cuenta de {proof.account.name}. No devuelve dinero
                      ni modifica cobros.
                    </p>
                  )}
                  <ul className="text-sm">
                    {proof.items.map((i: any) => (
                      <li key={i.sourceId}>
                        {i.descripcion}: $
                        {i.precioUnitario.toLocaleString("es-AR", {
                          minimumFractionDigits: 2,
                        })}
                      </li>
                    ))}
                  </ul>
                  <label className="min-w-0 grid gap-1 text-sm">
                    Motivo obligatorio
                    <textarea
                      aria-label="Motivo de corrección"
                      className="min-w-0 w-full rounded border p-2 bg-background"
                      maxLength={1000}
                      value={reason}
                      disabled={blocked}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <Button
                    type="button"
                    disabled={
                      blocked ||
                      reason.trim().length < 3 ||
                      (wantsAccount &&
                        proof.stage === "reissue" &&
                        (!accountTarget.entityId ||
                          !confirmAccount ||
                          companies.isError ||
                          agencies.isError))
                    }
                    onClick={() => action.mutate()}
                  >
                    {action.isPending
                      ? "Procesando…"
                      : proof.stage === "credit"
                        ? "Confirmar NC total"
                        : proof.stage === "pending_credit"
                          ? "Reintentar la misma NC"
                          : proof.stage === "pending"
                            ? "Reanudar la misma factura"
                            : "Confirmar nueva factura"}
                  </Button>
                </>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={action.isPending}
              onClick={() => query.refetch()}
            >
              Actualizar estado
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={action.isPending}
              onClick={() => setOpen(false)}
            >
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
