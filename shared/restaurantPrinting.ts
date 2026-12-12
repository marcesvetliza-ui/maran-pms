import { z } from "zod";
export const PRINT_PERMISSION = "api:restaurant:printing";
export const printRequest = z.object({ requestId: z.string().uuid() }).strict();
export const printReason = printRequest.extend({
  reason: z.string().trim().min(3).max(500),
});
export type PrintDestination = "cold" | "hot" | "bar";
export type PrintKind =
  | "order"
  | "addition"
  | "cancel"
  | "change"
  | "sale"
  | "bill"
  | "payment"
  | "test";
export type TicketLine = {
  id: string;
  name: string;
  quantity: number;
  notes?: string | null;
  course?: number | null;
  amount?: string | null;
  isBeverage?: boolean;
  categoryName?: string;
};
export type TicketSnapshot = {
  number: string;
  table: string;
  area: string;
  waiter: string;
  at: string;
  lines: TicketLine[];
  reason?: string;
  total?: string;
  reference?: string;
  preparationSent?: boolean;
  settlement?: {
    scope: string;
    document: string;
    methods: { method: string; amount: string; roomNumber?: string }[];
    subtotal: string;
    discount?: string;
    advance?: string;
    comments?: string;
    customer?: string;
  };
};
export function printableText(value: unknown, max = 500) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
export function renderRestaurantTicket(
  id: string,
  destination: PrintDestination,
  kind: PrintKind,
  s: TicketSnapshot,
  copyOf?: string | null,
) {
  // Reserve one column on either side of the 40-column printable area.
  const width = 38,
    wrap = (v: string) => {
      const words = printableText(v, 1500).split(" "),
        lines: string[] = [];
      let line = "";
      for (const w of words) {
        if (line.length + w.length + 1 > width) {
          if (line) lines.push(line);
          line = "";
        }
        let word = w;
        while (word.length > width) {
          lines.push(word.slice(0, width));
          word = word.slice(width);
        }
        line += (line ? " " : "") + word;
      }
      if (line) lines.push(line);
      return lines;
    };
  const titles = {
    order: "COMANDA",
    addition: "AGREGADO",
    cancel: "ANULACION - NO PREPARAR",
    change: "CAMBIO DE COMANDA",
    sale: "SALE",
    bill: "PRECUENTA - NO FISCAL",
    payment: "COMPROBANTE DE PAGO - NO FISCAL",
    test: "PRUEBA - NO PREPARAR",
  };
  const when = new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    dateStyle: "short",
    timeStyle: "short",
    hourCycle: "h23",
  }).format(new Date(s.at));
  const rows = [
    "MARAN - " +
      { cold: "COCINA FRIA", hot: "COCINA CALIENTE", bar: "BARRA JUSTO" }[
        destination
      ],
    s.settlement ? "COMPROBANTE DE CIERRE - NO FISCAL" : titles[kind],
    ...(copyOf
      ? ["*** COPIA ***", "Original: " + ticketReference(copyOf)]
      : []),
    "Comanda: " + s.number,
    "Mesa: " + s.table,
    "Sector: " + s.area,
    "Mozo: " + s.waiter,
    "Hora: " + when,
    "-".repeat(width),
  ];
  if (s.settlement) {
    rows.push(
      ...wrap(s.settlement.scope),
      ...wrap("Tipo de cierre: " + s.settlement.document),
    );
    if (s.settlement.customer)
      rows.push(...wrap("Cliente: " + s.settlement.customer));
  }
  for (const line of s.lines) {
    rows.push(
      ...wrap(
        `${line.quantity} x ${line.name}${line.course ? " / Paso " + line.course : ""}`,
      ),
    );
    if (line.notes) rows.push(...wrap("  OBS: " + line.notes));
    if (line.amount)
      rows.push(
        ...wrap(
          "  Importe: $ " +
            new Intl.NumberFormat("es-AR", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(Number(line.amount)),
        ),
      );
  }
  if (s.reason) rows.push("-".repeat(width), ...wrap("Motivo: " + s.reason));
  const money = (value: string) =>
    new Intl.NumberFormat("es-AR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(value));
  if (s.settlement) {
    rows.push(
      "-".repeat(width),
      "Subtotal detalle: $ " + money(s.settlement.subtotal),
    );
    if (s.settlement.discount && Number(s.settlement.discount))
      rows.push("Descuento: $ " + money(s.settlement.discount));
    if (s.settlement.advance && Number(s.settlement.advance))
      rows.push("Anticipos aplicados: $ " + money(s.settlement.advance));
  }
  if (s.total)
    rows.push(
      (s.settlement ? "TOTAL DE ESTA OPERACION: $ " : "TOTAL: $ ") +
        new Intl.NumberFormat("es-AR", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(Number(s.total)),
    );
  if (s.settlement) {
    for (const method of s.settlement.methods) {
      rows.push(...wrap(method.method + ": $ " + money(method.amount)));
      if (method.roomNumber)
        rows.push(...wrap("Habitacion de cargo: " + method.roomNumber));
    }
    if (s.settlement.comments)
      rows.push(...wrap("Observaciones: " + s.settlement.comments));
    rows.push(
      ...wrap("NO VALIDO COMO FACTURA. No reemplaza el comprobante fiscal."),
    );
  }
  if (s.reference) rows.push(...wrap(s.reference));
  rows.push("-".repeat(width), "Ref: " + ticketReference(id));
  const text = rows
    .flatMap(wrap)
    .map((line) => " " + line)
    .join("\n");
  // Present the footer on manual-tear models too, then feed to the cutter
  // before cutting. Three trailing line feeds did not clear the TM-U220 edge.
  // All control bytes are constant; user text is normalized by wrap().
  return "\x1b@\x1ba\x00\x1b!\x00" + text + "\n\x1bd\x06\x1dVB\x00";
}
function ticketReference(value: string) {
  return printableText(value, 100).replace(/-/g, "").slice(0, 12);
}
