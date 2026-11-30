import { sql } from "drizzle-orm";
import { db } from "./db";
import { editPurchaseRemitoStock } from "./purchase-remito-stock-edit";
import { reverseInventorySource } from "./inventorySourceReversal";

type Executor = Omit<typeof db, "$client">;
const fail = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });
const reference = (invoice: any) =>
  `${invoice.tipo_comprobante} ${invoice.numero_comprobante_ext || invoice.numero_comprobante} — ${invoice.proveedor_nombre || "Proveedor"} (#${invoice.id})`;
const actorName = (actor: { id?: string; name?: string }) =>
  actor.name || actor.id || "Sistema";

function checkCorrection(invoice: any, input: any) {
  if (
    typeof input.reason !== "string" ||
    input.reason.trim().length < 5 ||
    input.reason.length > 1000
  )
    throw fail(
      "Indicá el motivo de la corrección o anulación (al menos 5 caracteres).",
      400,
    );
  if (
    typeof input.expectedPurchaseVersion !== "string" ||
    input.expectedPurchaseVersion !== invoice.metadata_version
  )
    throw fail(
      "El comprobante cambió. Cerrá y volvé a abrirlo antes de confirmar.",
    );
}

/** The caller has locked this invoice and checked the specific stock permission. */
export async function correctPurchaseInvoiceStock(
  tx: Executor,
  invoice: any,
  input: any,
  actor: { id?: string; name?: string },
) {
  checkCorrection(invoice, input);
  if (
    !/^FACT-[ABCM]$/.test(invoice.tipo_comprobante) ||
    invoice.estado === "anulado"
  )
    throw fail(
      "La corrección de artículos requiere una factura de compra vigente.",
    );
  if (!["keep", "adjust"].includes(input.stockAction))
    throw fail("Elegí si conservás el stock o ajustás la diferencia.", 400);
  const reversed =
    (
      await tx.execute(
        sql`SELECT id FROM inventory_source_reversals WHERE source_type='purchase_invoice' AND source_id=${String(invoice.id)} AND completed_at IS NOT NULL`,
      )
    ).rows.length > 0;
  if (reversed && input.stockAction === "adjust")
    throw fail(
      "El ingreso de esta factura ya fue revertido. Podés corregir el detalle conservando el stock actual.",
    );
  const result = await editPurchaseRemitoStock(
    tx,
    invoice.id,
    input.stockItems,
    actor.id,
    {
      action: input.stockAction,
      detached: !!invoice.special_details?.purchaseStockDetached,
      reference: `Corrección de factura de compra ${reference(invoice)}. Motivo: ${input.reason.trim()}`,
    },
  );
  await tx.execute(
    sql`UPDATE purchase_invoices SET special_details=COALESCE(special_details,'{}'::jsonb) || ${JSON.stringify({ purchaseStockDetached: input.stockAction === "keep" })}::jsonb WHERE id=${invoice.id}`,
  );
  await tx.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
    VALUES(${actor.id || null},${actorName(actor)},'update','purchase_invoices','purchase_invoice',${String(invoice.id)},
      ${`Corrección de artículos: ${input.stockAction === "keep" ? "stock conservado" : "diferencia de stock aplicada"}`},
      ${JSON.stringify({ reason: input.reason.trim(), stockAction: input.stockAction, ...result })},now())`);
  return result;
}

export async function annulPurchaseInvoice(
  tx: Executor,
  id: number,
  input: any,
  actor: { id?: string; name?: string },
  canCorrectStock: boolean,
) {
  const invoice = (
    await tx.execute(
      sql`SELECT *,updated_at::text AS metadata_version FROM purchase_invoices WHERE id=${id} FOR UPDATE`,
    )
  ).rows[0] as any;
  if (!invoice) throw fail("Comprobante no encontrado", 404);
  if (invoice.estado === "anulado") return { ok: true, alreadyAnnulled: true };
  const movements = (
    await tx.execute(
      sql`SELECT id FROM stock_movements WHERE source_type='purchase_invoice' AND source_id=${String(id)} LIMIT 1`,
    )
  ).rows;
  const reversed =
    (
      await tx.execute(
        sql`SELECT id FROM inventory_source_reversals WHERE source_type='purchase_invoice' AND source_id=${String(id)} AND completed_at IS NOT NULL`,
      )
    ).rows.length > 0;
  const hasStock = movements.length > 0 && !reversed;
  if (hasStock) {
    if (!canCorrectStock)
      throw fail(
        "Necesitás el permiso de Administración para anular compras con stock.",
        403,
      );
    if (!["keep", "reverse"].includes(input.stockAction))
      throw fail(
        "Elegí si conservás el stock ingresado o si revertís ese ingreso.",
      );
    checkCorrection(invoice, input);
  }
  // Never silently lose an applied settlement or create an invisible supplier credit.
  const payments = (
    await tx.execute(
      sql`SELECT id FROM payment_order_items WHERE invoice_id=${id} LIMIT 1`,
    )
  ).rows;
  if (payments.length || ["pagado", "parcial"].includes(invoice.estado))
    throw fail(
      "El comprobante tiene pagos o compensaciones vinculados. Se conservan: revisá primero su aplicación antes de anularlo. Podés editar la factura sin perder esos pagos.",
    );
  if (hasStock && input.stockAction === "reverse") {
    await reverseInventorySource(
      "purchase_invoice",
      String(id),
      `Reversión por eliminación de factura de compra ${reference(invoice)}. Motivo: ${input.reason.trim()}`,
      actor.id || "Sistema",
      tx,
    );
  }
  if (invoice.asiento_id) {
    const reversedEntry = (
      await tx.execute(sql`INSERT INTO accounting_entries(numero_minuta,fecha,periodo,concepto,tipo_origen,origen_id,origen_tipo)
      SELECT (SELECT COALESCE(MAX(numero_minuta),0)+1 FROM accounting_entries WHERE periodo=e.periodo),e.fecha,e.periodo,
        ${`Anulación de compra ${reference(invoice)}`},'factura',${id},'purchase_invoice_annulment'
      FROM accounting_entries e WHERE e.id=${invoice.asiento_id} AND e.origen_id=${id} AND e.origen_tipo='purchase_invoice' RETURNING id`)
    ).rows[0];
    if (!reversedEntry)
      throw fail(
        "No se encontró el asiento de la compra. No se guardó la anulación.",
      );
    await tx.execute(sql`INSERT INTO accounting_entry_lines(entry_id,account_id,debe,haber,comprobante_tipo,comprobante_numero,proveedor_nombre)
      SELECT ${reversedEntry.id},account_id,haber,debe,comprobante_tipo,comprobante_numero,proveedor_nombre FROM accounting_entry_lines WHERE entry_id=${invoice.asiento_id}`);
  }
  await tx.execute(sql`UPDATE purchase_invoices SET estado='anulado',updated_at=now(),special_details=COALESCE(special_details,'{}'::jsonb) ||
    ${JSON.stringify({ purchaseCancellation: { stockAction: hasStock ? input.stockAction : reversed ? "previously_reversed" : "none", reason: input.reason?.trim() || "Anulación de comprobante", actor: actor.id || null } })}::jsonb WHERE id=${id}`);
  await tx.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
    VALUES(${actor.id || null},${actorName(actor)},'update','purchase_invoices','purchase_invoice',${String(id)},'Anulación de compra conservando historial y movimientos originales',
      ${JSON.stringify({ before: invoice, reason: input.reason, stockAction: hasStock ? input.stockAction : "none" })},now())`);
  return { ok: true };
}
