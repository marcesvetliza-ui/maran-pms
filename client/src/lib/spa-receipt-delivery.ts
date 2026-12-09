import { z } from "zod";
import type { FundingOperation } from "./paymentFunding";
import { printSpaComanda, type SpaComandaInput } from "./spa-comanda";

const invoiceSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  spa_account_id: z.string(),
  estado: z.literal("emitida"),
  tipo_comprobante: z.enum(["FA", "FB", "cierre_spa"]),
  punto_venta: z.number().int(),
  numero: z.number().int().positive(),
  monto_total: z.union([z.string(), z.number()]).transform(String),
});
async function read(path: string) {
  const response = await fetch(path, {
    credentials: "include",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok)
    throw new Error(
      "No se pudieron recuperar los datos para entregar el comprobante.",
    );
  return response.json();
}
export function appliedSpaInvoice(
  operation: FundingOperation,
  accountId: string,
): string | undefined {
  if (
    operation.status !== "applied" ||
    operation.scope.kind !== "spa" ||
    operation.scope.id !== accountId
  )
    return;
  const parsed = z
    .object({
      invoiceId: z.union([z.string().min(1), z.number().int().positive()]),
    })
    .safeParse(operation.invoice);
  return parsed.success ? String(parsed.data.invoiceId) : undefined;
}
export type SpaDeliveryResult = {
  invoiceId: string;
  fiscal?: boolean;
  errors: string[];
  retry?: { pdf: boolean; print: boolean };
};

/** Document delivery is read-only: retries never invoke issuance or collection endpoints. */
export class SpaReceiptDelivery {
  private printWindow: Window | null = null;
  private attempted = new Set<string>();
  private failures = new Map<string, { pdf?: string; print?: string }>();
  constructor(readonly accountId: string) {}
  begin() {
    if (this.printWindow && !this.printWindow.closed) return;
    this.printWindow = window.open("", "_blank");
    if (this.printWindow) {
      this.printWindow.document.title = "Comanda SPA";
      this.printWindow.document.body.textContent =
        "Preparando entrega. La comanda se abrirá cuando la emisión esté confirmada.";
    }
  }
  closeUnused() {
    this.printWindow?.close();
    this.printWindow = null;
  }
  async deliver(
    invoiceId: string,
    options = { pdf: true, print: true },
    retry = false,
  ): Promise<SpaDeliveryResult | undefined> {
    if (!retry && this.attempted.has(invoiceId)) {
      this.closeUnused();
      return;
    }
    this.attempted.add(invoiceId);
    const target = this.printWindow;
    this.printWindow = null;
    const result: SpaDeliveryResult = { invoiceId, errors: [] };
    try {
      const invoice = invoiceSchema.parse(
        await read(`/api/billing/invoices/${encodeURIComponent(invoiceId)}`),
      );
      if (invoice.id !== invoiceId || invoice.spa_account_id !== this.accountId)
        throw new Error("El comprobante no pertenece al turno SPA.");
      result.fiscal = invoice.tipo_comprobante !== "cierre_spa";
      const outcomes = await Promise.allSettled([
        options.pdf
          ? this.download(invoiceId, result.fiscal)
          : Promise.resolve(),
        options.print ? this.print(invoice, target) : Promise.resolve(),
      ]);
      const failures = this.failures.get(invoiceId) ?? {};
      (["pdf", "print"] as const).forEach((kind, index) => {
        if (!options[kind]) return;
        if (outcomes[index].status === "rejected")
          failures[kind] =
            kind === "pdf"
              ? "No se pudo descargar el PDF."
              : "No se pudo abrir la impresión de la comanda.";
        else delete failures[kind];
      });
      this.failures.set(invoiceId, failures);
      result.errors = [failures.pdf, failures.print].filter(
        (value): value is string => !!value,
      );
      if (result.errors.length)
        result.retry = { pdf: !!failures.pdf, print: !!failures.print };
      if (!options.print) target?.close();
    } catch {
      result.errors.push(
        "No se pudo preparar la entrega del comprobante confirmado.",
      );
      target?.close();
    }
    return result;
  }
  private async download(invoiceId: string, fiscal: boolean) {
    const response = await fetch(
      `/api/billing/invoices/${encodeURIComponent(invoiceId)}/pdf`,
      { credentials: "include", signal: AbortSignal.timeout(20_000) },
    );
    if (
      !response.ok ||
      !response.headers.get("content-type")?.includes("application/pdf")
    )
      throw new Error("PDF no disponible");
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${fiscal ? "Factura" : "Voucher"}_SPA_${invoiceId}.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  private async print(
    invoice: z.infer<typeof invoiceSchema>,
    target: Window | null,
  ) {
    try {
      if (!target || target.closed) throw new Error("Ventana bloqueada");
      const account = await read(
        `/api/spa/accounts/${encodeURIComponent(this.accountId)}`,
      );
      if (!account.appointmentId) throw new Error("Turno no disponible");
      const [apt, treatments, cabins, professionals] = await Promise.all([
        read(
          `/api/spa/appointments/${encodeURIComponent(account.appointmentId)}`,
        ),
        read("/api/spa/treatments"),
        read("/api/spa/cabins"),
        read("/api/spa/professionals"),
      ]);
      if (apt.id !== account.appointmentId) throw new Error("Turno incorrecto");
      const input: SpaComandaInput = {
        apt,
        treatments,
        cabins,
        professionals,
        printWindow: target,
        delivery: {
          invoiceId: invoice.id,
          fiscal: invoice.tipo_comprobante !== "cierre_spa",
          total: invoice.monto_total,
          reference: `${invoice.tipo_comprobante} ${String(invoice.punto_venta).padStart(4, "0")}-${String(invoice.numero).padStart(8, "0")}`,
        },
      };
      printSpaComanda(input);
    } catch (error) {
      target?.close();
      throw error;
    }
  }
}
