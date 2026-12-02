import { sql } from "drizzle-orm";
import { db } from "../db";
import { companies, guests } from "@shared/schema";
import {
  occasionalRecipientError,
  recipientDigits,
  recipientName,
  recipientVat,
  type OccasionalRecipientSave,
} from "@shared/occasionalRecipient";
import { hasPermission } from "../permissions";
import { operationSnapshot, payloadHash } from "./operationJournal";
import { fiscalRecipientError } from "./preflight";

const fail = (message: string, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode });

export function validateOccasionalRecipient(body: any) {
  if (!body.recipientOccasional && body.saveOccasionalRecipient === undefined)
    return;
  if (
    body.recipientOccasional !== true ||
    body.recipientMode !== "centro_comprobantes" ||
    !["FA", "FB", "FM", "FMB"].includes(body.tipoComprobante) ||
    body.recipientConsumerFinal ||
    [
      "reservaId",
      "paymentId",
      "groupId",
      "groupPaymentId",
      "spaAccountId",
      "restaurantOrderId",
      "folioId",
      "ccEntityId",
      "ccEntityType",
      "folioContext",
      "creditOperationId",
    ].some((key) => body[key] != null)
  ) {
    throw fail(
      "Cliente ocasional sólo está disponible para una venta directa desde Emitir Comprobante.",
    );
  }
  if (body.recipientEntity && !body.saveOccasionalRecipient)
    throw fail("Elegí una ficha guardada o un cliente ocasional.");
  if (
    body.saveOccasionalRecipient !== undefined &&
    (!body.saveOccasionalRecipient ||
      typeof body.saveOccasionalRecipient !== "object" ||
      Array.isArray(body.saveOccasionalRecipient))
  )
    throw fail("La opción de guardar al cliente no es válida.");
  const error = occasionalRecipientError(
    body.cliente,
    body.saveOccasionalRecipient,
  ) || {
    message: fiscalRecipientError(body.tipoComprobante, body.cliente || {}),
  };
  if (error.message) throw fail(error.message);
  // Saving a profile does not make CC an implicit payment option.
  if (
    body.cashFormaPago === "cuenta_corriente" ||
    (Array.isArray(body.cashFormaPagoDetalle) &&
      body.cashFormaPagoDetalle.some(
        (row: any) => row?.method === "cuenta_corriente",
      ))
  )
    throw fail(
      "Para Cuenta Corriente seleccioná una ficha guardada como receptor.",
    );
}

/** Resolve before freezing the fiscal request, without ever updating existing profiles. */
export async function saveOccasionalRecipient(
  body: any,
  role: string,
): Promise<{ type: "company" | "guest"; id: string; created: boolean }> {
  const save = body.saveOccasionalRecipient as OccasionalRecipientSave;
  if (
    !hasPermission(
      role,
      save.type === "company" ? "sidebar:/companies" : "sidebar:/guests",
    )
  )
    throw fail(
      "No tenés permiso para guardar este tipo de cliente. Podés emitirlo sin guardar su ficha.",
      403,
    );
  if (
    typeof body.operationId !== "string" ||
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
      body.operationId,
    )
  )
    throw fail("La emisión necesita un identificador de operación válido.");
  const client = body.cliente,
    cuit = recipientDigits(client.cuit),
    dni = recipientDigits(client.dni);
  const id = `billing-recipient-${body.operationId}`;
  return db.transaction(async (tx) => {
    // Serialize one operation and all documents it may use to find a profile.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`occasional-operation:${body.operationId}`},0))`,
    );
    for (const document of [cuit && `cuit:${cuit}`, dni && `dni:${dni}`]
      .filter(Boolean)
      .sort()) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`occasional-recipient:${save.type}:${document}`},0))`,
      );
    }
    const operation = (
      await tx.execute(
        sql`SELECT payload_hash, request_snapshot FROM billing_operations WHERE operation_id=${body.operationId}`,
      )
    ).rows[0] as any;
    if (operation) {
      const recorded = operation.request_snapshot?.recipientEntity;
      if (
        !recorded ||
        recorded.type !== save.type ||
        (body.recipientEntity &&
          payloadHash(body.recipientEntity) !== payloadHash(recorded)) ||
        payloadHash(
          operationSnapshot({ ...body, recipientEntity: recorded }),
        ) !== operation.payload_hash
      )
        throw fail(
          "El intento original conserva otros datos. Recuperá esa misma operación antes de preparar otra.",
          409,
        );
      return { ...recorded, created: false };
    }
    if (body.recipientEntity)
      throw fail(
        "La ficha de un cliente ocasional debe resolverse desde la emisión original.",
        409,
      );
    const previous = (
      await tx.execute(
        sql`SELECT id FROM companies WHERE id=${id} UNION ALL SELECT id FROM guests WHERE id=${id}`,
      )
    ).rows;
    const records =
      save.type === "company"
        ? (
            await tx.execute(
              sql`SELECT id, razon_social AS name, cuil_cuit AS cuit, NULL::text AS dni, condicion_iva AS iva, is_active='true' AS active FROM companies WHERE id=${id} OR regexp_replace(cuil_cuit,'[^0-9]','','g')=${cuit}`,
            )
          ).rows
        : (
            await tx.execute(
              sql`SELECT id, first_name || ' ' || last_name AS name, cuil_cuit AS cuit, document_number AS dni, vat_condition AS iva, active FROM guests WHERE id=${id} OR (${cuit}<>'' AND regexp_replace(cuil_cuit,'[^0-9]','','g')=${cuit}) OR (${dni}<>'' AND (document_type IS NULL OR document_type ILIKE 'DNI') AND regexp_replace(document_number,'[^0-9]','','g')=${dni})`,
            )
          ).rows;
    const record = records[0] as any;
    if (
      records.length > 1 ||
      (previous.length && !records.some((r: any) => r.id === id)) ||
      (record &&
        (!record.active ||
          recipientName(record.name) !== recipientName(client.razonSocial) ||
          recipientDigits(record.cuit) !== cuit ||
          (save.type === "guest" && recipientDigits(record.dni) !== dni) ||
          recipientVat(record.iva) !== recipientVat(client.condicionIva)))
    )
      throw fail(
        "Ya hay una ficha con ese documento o ese intento y otros datos. Buscala y revisala antes de emitir; no se creó ni modificó ninguna ficha.",
        409,
      );
    if (record)
      return { type: save.type, id: String(record.id), created: false };
    if (save.type === "company")
      await tx
        .insert(companies)
        .values({
          id,
          razonSocial: client.razonSocial.trim(),
          cuilCuit: cuit,
          condicionIva: recipientVat(client.condicionIva) as any,
          direccion: client.domicilio || null,
          createdAt: new Date(),
        });
    else
      await tx
        .insert(guests)
        .values({
          id,
          firstName: save.firstName.trim(),
          lastName: save.lastName.trim(),
          cuilCuit: cuit || null,
          documentType: dni ? "DNI" : null,
          documentNumber: dni || null,
          vatCondition: recipientVat(client.condicionIva),
          direccion: client.domicilio || null,
          fechaAlta: new Date(),
        });
    return { type: save.type, id, created: true };
  });
}
