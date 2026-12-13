import {hospitalityChargeFacts,hospitalityChargeUnitPrice,hospitalityChargeEditUnits} from "../roomChargeHospitalityActions";
import {recurringDescription} from '../recurringRoomCharges';
import { randomUUID } from "node:crypto";
import { invoiceSourceConflict } from "../billing/chargeFiscalHistory";
import type { Express } from "express";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { requireAuth, requireRole } from "../auth";
import { RESERVATION_CHARGE_VOID_ROLES } from "@shared/reservationChargePermissions";

const MANUAL_CHARGE_ROLES = ["admin", "manager", "reception"] as const;
const MANUAL_CHARGE_EDIT_ROLES = [...MANUAL_CHARGE_ROLES, "jefe_recepcion", "comercial"] as const;
const MOTIVE_LIMIT = 500;
const DESCRIPTION_LIMIT = 500;
const MONEY_LIMIT_CENTS = 9_999_999_999n;
const MANUAL_CHARGE_CATEGORIES = new Set(["otros", "minibar"]);

type ChargeRow = {
  id: string;
  reservation_id: string;
  description: string;
  amount: string;
  date: string;
  category: string;
  status: string;
  created_by: string | null;
  is_recurring: boolean;
  unit_amount: string | null;
  hospitality_units?: number | null;
  anulado_por: string | null;
  motivo_anulacion: string | null;
  anulado_at: Date | null;
};

type ManualActionError = Error & { statusCode: number; code?: string };

function actionError(statusCode: number, message: string, code?: string): ManualActionError {
  return Object.assign(new Error(message), { statusCode, code });
}

// Existing Restaurant imputations can legitimately be zero. New amounts still
// require positive money unless the caller explicitly reads a stored snapshot.
function cents(value: unknown, allowZero = false): bigint | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const result = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  return result >= (allowZero ? 0n : 1n) && result <= MONEY_LIMIT_CENTS ? result : null;
}

function money(centsValue: bigint): string {
  const negative = centsValue < 0n;
  const absolute = negative ? -centsValue : centsValue;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

function assertAllowedBody(body: unknown, operation: "edit" | "void"): asserts body is Record<string, unknown> {
  const allowed = operation === "edit"
    ? new Set(["description", "amount", "motivo", "expectedDescription", "expectedAmount","quantity","expectedQuantity"])
    : new Set(["motivo", "expectedDescription", "expectedAmount"]);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw actionError(400, "El cuerpo de la solicitud no es válido.");
  }
  const unknownFields = Object.keys(body).filter((key) => !allowed.has(key));
  if (unknownFields.length) {
    throw actionError(400, "La solicitud contiene campos no permitidos.");
  }
}

function parseReason(body: any): string {
  if (typeof body?.motivo !== "string") {
    throw actionError(400, "El motivo es requerido.");
  }
  const reason = body.motivo.trim();
  if (!reason) throw actionError(400, "El motivo es requerido.");
  if (reason.length > MOTIVE_LIMIT) {
    throw actionError(400, `El motivo no puede superar ${MOTIVE_LIMIT} caracteres.`);
  }
  return reason;
}

function parseExpected(body: any): { description: string; amount: bigint } {
  if (typeof body?.expectedDescription !== "string" || !body.expectedDescription.trim()) {
    throw actionError(400, "La descripción esperada es requerida.");
  }
  const amount = cents(body?.expectedAmount, true);
  if (amount === null) throw actionError(400, "El importe esperado no es válido.");
  return { description: body.expectedDescription, amount };
}

function publicCharge(row: ChargeRow) {
  return {
    id: row.id,
    reservationId: row.reservation_id,
    description: row.description,
    amount: row.amount,
    date: row.date,
    category: row.category,
    status: row.status,
    createdBy: row.created_by,
    isRecurring: row.is_recurring,
    unitAmount: row.unit_amount,
    hospitalityUnits: row.hospitality_units??null,
    anuladoPor: row.anulado_por,
    motivoAnulacion: row.motivo_anulacion,
    anuladoAt: row.anulado_at,
  };
}

async function withReservationInvoiceLock<T>(
  reservationId: string,
  action: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let groupKey:string|undefined, roomLocked=false;
  try {
    const links=await client.query('SELECT group_id FROM group_reservation_links WHERE reservation_id=$1',[reservationId]);
    if(links.rows.length>1)throw actionError(409,'La reserva tiene más de un vínculo grupal; requiere revisión.');
    if(links.rows[0]?.group_id){groupKey=`group-invoice:${links.rows[0].group_id}`;await client.query('SELECT pg_advisory_lock(hashtext($1))',[groupKey]);}
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [`folio-invoice:${reservationId}`]);roomLocked=true;
    return await action(client);
  } finally {
    if(roomLocked)await client.query("SELECT pg_advisory_unlock(hashtext($1))", [`folio-invoice:${reservationId}`]).catch(() => undefined);
    if(groupKey)await client.query('SELECT pg_advisory_unlock(hashtext($1))',[groupKey]).catch(()=>undefined);
    client.release();
  }
}

async function getReservation(client: PoolClient, reservationId: string) {
  // Group receipts take the group row before room/folio rows. Use that order too.
  await client.query('SELECT g.id FROM groups g JOIN group_reservation_links gl ON gl.group_id=g.id WHERE gl.reservation_id=$1 ORDER BY g.id FOR UPDATE OF g',[reservationId]);

  const result = await client.query(
    `SELECT r.id, r.status, r.nights, f.status AS folio_status, f.closed_at AS folio_closed_at,
            EXISTS(SELECT 1 FROM group_reservation_links gl JOIN groups g ON g.id=gl.group_id WHERE gl.reservation_id=r.id) AS group_linked
       FROM reservations r
       LEFT JOIN folios f ON f.entity_type = 'reservation' AND f.entity_id = r.id
      WHERE r.id = $1
      FOR UPDATE OF r`,
    [reservationId],
  );
  return result.rows[0] as { id: string; status: string; nights:number; folio_status: string | null; folio_closed_at: Date | null; group_linked: boolean } | undefined;
}

function assertChargeEditScope(reservation: {group_linked: boolean}, role?: string) {
  if (role === "comercial" && !reservation.group_linked)
    throw actionError(403, "Comercial puede editar cargos de reservas vinculadas a un grupo.");
}

function reservationIsClosed(reservation: { status: string; folio_status?: string | null; folio_closed_at?: Date | null }) {
  return ["checked_out", "cancelled", "no_show"].includes(reservation.status) ||
    reservation.folio_status === "closed" ||
    reservation.folio_status === "invoiced" ||
    reservation.folio_closed_at != null;
}

async function getCharge(client: PoolClient, reservationId: string, chargeId: string) {
  const result = await client.query(
    `SELECT id, reservation_id, description, amount::text, date::text, category, status,
            created_by, is_recurring, unit_amount::text,hospitality_units, anulado_por, motivo_anulacion, anulado_at
       FROM charges
      WHERE id = $1 AND reservation_id = $2
      FOR UPDATE`,
    [chargeId, reservationId],
  );
  return result.rows[0] as ChargeRow | undefined;
}


async function inspectManualSource(
  client: PoolClient,
  reservationId: string,
  charge: ChargeRow,
  operation: "edit" | "void" = "edit",
): Promise<{ eligible: boolean; reason?: string; movementId?: string; movementSnapshot?: Record<string, unknown>; supplement?: "early_checkin" | "late_checkout"; legacySupplement?: boolean; lateExtension?: boolean }> {
  const hospitality=await hospitalityChargeFacts(client,charge.id);
  if ((!MANUAL_CHARGE_CATEGORIES.has(charge.category) && !hospitality) || (operation === "edit" && charge.unit_amount != null && !charge.is_recurring && !hospitality)) {
    return { eligible: false, reason: "El origen del cargo no corresponde a un extra manual editable." };
  }
  if(operation==='edit' && charge.is_recurring){
    const nights=(await client.query('SELECT nights FROM reservations WHERE id=$1',[reservationId])).rows[0]?.nights;
    if(!cents(charge.unit_amount)||!Number.isInteger(nights)||nights<1)return {eligible:false,reason:'El cargo por noche no conserva un precio o una estadía válidos.'};
  }
  if (!charge.description.trim() || !cents(charge.amount)) {
    return { eligible: false, reason: "El extra debe tener descripción e importe positivo válido." };
  }

  const movementResult = await client.query(
    `SELECT fm.id, fm.folio_id, fm.type, fm.amount::text, fm.description,
            fm.source_type, fm.source_id, f.entity_type, f.entity_id
       FROM folio_movements fm
       JOIN folios f ON f.id = fm.folio_id
      WHERE fm.source_type IN ('charge','early_checkin','late_checkout','late_checkout_extension') AND fm.source_id = $1 AND fm.type = 'charge'
      FOR UPDATE OF fm`,
    [charge.id],
  );
  let supplement: "early_checkin" | "late_checkout" | undefined;
  let legacySupplement = false;
  let movement = movementResult.rows[0];
  if (movementResult.rows.length === 0 && /^(Early Check-in|Late Check-out)(?: \d{2}:\d{2})?$/.test(charge.description)) {
    // Old automatic supplements were saved before their folio source was linked.
    // Accept only a unique row matching the actual reservation's enabled amount/time.
    const r = (await client.query(`SELECT early_check_in,early_check_in_time,early_check_in_charge::text,
      late_check_out,late_check_out_time,late_check_out_charge::text FROM reservations WHERE id=$1`, [reservationId])).rows[0];
    const early = charge.description.startsWith('Early');
    const enabled = early ? r?.early_check_in : r?.late_check_out;
    const amount = early ? r?.early_check_in_charge : r?.late_check_out_charge;
    const label = `${early ? 'Early Check-in' : 'Late Check-out'} ${early ? r?.early_check_in_time || '' : r?.late_check_out_time || ''}`.trim();
    const duplicates = (await client.query(`SELECT id FROM charges WHERE reservation_id=$1 AND description=$2 AND amount::numeric=$3::numeric AND status='active'`, [reservationId, label, charge.amount])).rows;
    if (enabled && cents(amount) === cents(charge.amount) && label === charge.description && duplicates.length === 1) {
      supplement = early ? 'early_checkin' : 'late_checkout';
      const old = await client.query(`SELECT fm.*,f.entity_type,f.entity_id FROM folio_movements fm JOIN folios f ON f.id=fm.folio_id
        WHERE f.entity_type='reservation' AND f.entity_id=$1 AND fm.type='charge' AND fm.source_type='room' AND fm.source_id=$1
        AND fm.amount::numeric=$2::numeric AND fm.description IN ($3,$4) FOR UPDATE OF fm`, [reservationId,charge.amount,label,label+' hs']);
      if (old.rows.length > 1) return { eligible:false,reason:'El recargo tiene movimientos duplicados; requiere revisión.' };
      movement = old.rows[0] || { id:undefined,entity_type:'reservation',entity_id:reservationId,amount:charge.amount,description:charge.description,source_type:supplement,source_id:charge.id };
      legacySupplement = true;
    }
  }
  if (movementResult.rows.length > 1 || !movement) {
    return { eligible: false, reason: "No se pudo comprobar un origen manual único en el folio." };
  }
  if (['early_checkin','late_checkout'].includes(movement.source_type)) supplement = movement.source_type;
  if (
    movement.entity_type !== "reservation" ||
    movement.entity_id !== reservationId ||
    movement.amount !== charge.amount ||
    (movement.description !== charge.description && !(legacySupplement && movement.description === charge.description + " hs"))
  ) {
    return { eligible: false, reason: "El cargo y su movimiento de folio no coinciden; requiere revisión." };
  }

  const transferHistory = await client.query(
    `SELECT 1 FROM charges
      WHERE id <> $1 AND description LIKE $2
      LIMIT 1`,
    [charge.id, `%[xfer:${charge.id}]%`],
  );
  if (transferHistory.rows.length) {
    return { eligible: false, reason: "El cargo tiene historial de transferencia." };
  }

  const linkedMovementHistory = await client.query(
    `SELECT 1 FROM folio_movements
      WHERE (source_id = $1 AND NOT (source_type IN ('charge','early_checkin','late_checkout','late_checkout_extension') AND id = $2))
         OR voided_movement_id = $3
      LIMIT 1`,
    [charge.id, movement.id, movement.id],
  );
  if (linkedMovementHistory.rows.length) {
    return { eligible: false, reason: "El cargo tiene otros movimientos financieros vinculados." };
  }

  const groupId=hospitality?(await client.query('SELECT group_id FROM group_reservation_links WHERE reservation_id=$1',[reservationId])).rows[0]?.group_id:undefined;
  const fiscalConflict = await invoiceSourceConflict(client, reservationId, charge.id, undefined, operation === 'edit',groupId);
  if (fiscalConflict) return { eligible: false, reason: fiscalConflict };

  if (charge.status !== "active") {
    return { eligible: false, reason: "Solo se pueden modificar extras activos." };
  }
  return {
    eligible: true,
    movementId: movement.id,
    supplement, legacySupplement, lateExtension: movement.source_type === 'late_checkout_extension',
    movementSnapshot: {
      id: movement.id,
      folioId: movement.folio_id,
      type: movement.type,
      amount: movement.amount,
      description: movement.description,
      sourceType: movement.source_type,
      sourceId: movement.source_id,
    },
  };
}

async function recalculateFolio(client: PoolClient, folioId: string) {
  await client.query(
    `UPDATE folios f SET
       total_charges = COALESCE((
         SELECT SUM(amount::numeric) FROM folio_movements
          WHERE folio_id = f.id AND type IN ('charge', 'transfer_in')
       ), 0),
       total_payments = COALESCE((
         SELECT SUM(amount::numeric) FROM folio_movements
          WHERE folio_id = f.id AND type IN ('payment', 'advance', 'discount', 'transfer_out', 'void')
       ), 0)
     WHERE f.id = $1`,
    [folioId],
  );
  await client.query("UPDATE folios SET balance = total_charges::numeric - total_payments::numeric WHERE id = $1", [folioId]);
}

async function writeAudit(
  client: PoolClient,
  input: {
    actorId: string;
    actorName: string;
    ipAddress: string;
    action: "update" | "delete";
    reservationId: string;
    chargeId: string;
    entityType?: "reservation_manual_extra" | "reservation_room_charge";
    description: string;
    before: unknown;
    after: unknown;
    motivo: string;
  },
) {
  await client.query(
    `INSERT INTO audit_logs
       (user_id, user_name, action, module, entity_type, entity_id, description, details, ip_address, timestamp)
     VALUES ($1, $2, $3, 'charges', $8, $4, $5, $6, $7, NOW())`,
    [
      input.actorId,
      input.actorName,
      input.action,
      input.chargeId,
      input.description,
      JSON.stringify({
        reservationId: input.reservationId,
        chargeId: input.chargeId,
        motivo: input.motivo,
        before: input.before,
        after: input.after,
      }),
      input.ipAddress,
      input.entityType ?? "reservation_manual_extra",
    ],
  );
}

async function loadActions(client: PoolClient, reservationId: string, role?: string) {
  const reservation = await getReservation(client, reservationId);
  if (!reservation) throw actionError(404, "Reserva no encontrada.");
  assertChargeEditScope(reservation, role);
  const result = await client.query(
    `SELECT id, reservation_id, description, amount::text, date::text, category, status,
            created_by, is_recurring, unit_amount::text,hospitality_units, anulado_por, motivo_anulacion, anulado_at
       FROM charges
      WHERE reservation_id = $1
      ORDER BY date DESC, id
      FOR UPDATE`,
    [reservationId],
  );
  const charges = [];
  for (const row of result.rows as ChargeRow[]) {
    let proof: {eligible:boolean;reason?:string};
    if(row.category==='restaurant'){
      try {const {inspectRestaurantRoomCharge}=await import('./restaurant-room-charge-void');await inspectRestaurantRoomCharge(client,reservationId,row,true);proof={eligible:true};}
      catch(error:any){if(!error.statusCode)throw error;proof={eligible:false,reason:error.message};}
    }else proof = await inspectManualSource(client, reservationId, row);
    let reason = proof.reason;
    if (reservationIsClosed(reservation)) reason = "La reserva o su folio está cerrado o cancelado.";
    charges.push({
      id: row.id,
      roomOnly: row.category==='restaurant',
      hospitalityUnits:row.hospitality_units??null,isRecurring:row.is_recurring,unitAmount:row.unit_amount,stayNights:reservation.nights,
      eligible: proof.eligible && !reservationIsClosed(reservation),
      ...(reason ? { reason } : {}),
      description: row.description,
      amount: row.amount,
      status: row.status,
    });
  }
  return { charges };
}

async function mutateManualCharge(
  reservationId: string,
  chargeId: string,
  operation: "edit" | "void",
  body: any,
  actor: { id: string; name: string; ipAddress: string; role?: string },
) {
  assertAllowedBody(body, operation);
  const motivo = parseReason(body);
  const expected = parseExpected(body);
  let nextDescription: string | undefined;
  let nextAmount: bigint | undefined;

  if (operation === "edit") {
    if (typeof body?.description !== "string" || !body.description.trim()) {
      throw actionError(400, "La descripción es requerida.");
    }
    const description = body.description.trim();
    if (description.length > DESCRIPTION_LIMIT) {
      throw actionError(400, `La descripción no puede superar ${DESCRIPTION_LIMIT} caracteres.`);
    }
    nextDescription = description;
    nextAmount = cents(body?.amount) ?? undefined;
    if (!nextAmount) {
      throw actionError(400, "El importe debe ser mayor a cero y tener como máximo dos decimales.");
    }
  }

  return withReservationInvoiceLock(reservationId, async (client) => {
    await client.query("BEGIN");
    try {
      const reservation = await getReservation(client, reservationId);
      if (!reservation) throw actionError(404, "Reserva no encontrada.");
      if (operation === "edit") assertChargeEditScope(reservation, actor.role);
      if (reservationIsClosed(reservation)) {
        throw actionError(403, "No se pueden modificar extras de una reserva cerrada o cancelada.");
      }

      const charge = await getCharge(client, reservationId, chargeId);
      if (!charge) throw actionError(404, "Cargo no encontrado en esta reserva.");
      if (charge.description !== expected.description || cents(charge.amount, true) !== expected.amount) {
        throw actionError(409, "El extra cambió desde que se abrió. Actualizá la pantalla e intentá nuevamente.", "stale_snapshot");
      }

      if(await hospitalityChargeFacts(client,chargeId))await client.query("SELECT set_config('hospitality.actor_id',$1,true),set_config('hospitality.actor_name',$2,true)",[actor.id,actor.name]);
      const proof = await inspectManualSource(client, reservationId, charge, operation);
      if (!proof.movementId && !proof.legacySupplement) {
        throw actionError(409, proof.reason ?? "No se pudo comprobar el origen manual del cargo.", "source_conflict");
      }
      if (!proof.eligible) {
        throw actionError(409, proof.reason ?? "El cargo no está disponible para esta acción.", "source_conflict");
      }

      const before = {
        charge: publicCharge(charge),
        folioMovement: proof.movementSnapshot,
      };
      if (proof.legacySupplement) {
        if (proof.movementId) {
          await client.query("UPDATE folio_movements SET source_type=$1,source_id=$2 WHERE id=$3", [proof.supplement,chargeId,proof.movementId]);
        } else {
          let folio = (await client.query("SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=$1 FOR UPDATE",[reservationId])).rows[0];
          if (!folio) {
            const sequence = (await client.query("SELECT nextval('folio_seq_reservation') AS seq")).rows[0].seq;
            const codigo = `RS-${String(sequence).padStart(6,'0')}`;
            folio = (await client.query("INSERT INTO folios(id,codigo,entity_type,entity_id) VALUES($1,$2,'reservation',$3) ON CONFLICT(entity_type,entity_id) DO NOTHING RETURNING id",[randomUUID(),codigo,reservationId])).rows[0]
              || (await client.query("SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=$1 FOR UPDATE",[reservationId])).rows[0];
            if (!folio) throw actionError(409,'No se pudo recuperar el folio de la reserva.');
          }
          proof.movementId = randomUUID();
          await client.query(`INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id,registered_by)
            VALUES($1,$2,'charge',$3,$4,$5,$6,$7)`,[proof.movementId,folio.id,charge.amount,charge.description,proof.supplement,chargeId,actor.name]);
        }
      }
      let result: ChargeRow;
      let afterMovement: unknown;
      if (operation === "edit") {
        let hospitalityUnitPrice=charge.is_recurring?null:await hospitalityChargeUnitPrice(client,chargeId,nextAmount!,actor);
        let hospitalityUnits=await hospitalityChargeEditUnits(client,chargeId,body);
        if(charge.is_recurring){
          const nights=BigInt(reservation.nights||0);
          if(nights<1n || nextAmount!%nights!==0n)throw actionError(400,'El importe total debe corresponder a las noches de la estadía y a un precio por noche con dos decimales.');
          hospitalityUnitPrice=money(nextAmount!/nights);
          if(charge.hospitality_units!=null)hospitalityUnits=reservation.nights;
          nextDescription=recurringDescription(nextDescription!,reservation.nights);
        }
        const updateCharge = await client.query(
          `UPDATE charges
              SET description = $1, amount = $2, unit_amount=coalesce($7::numeric,unit_amount),hospitality_units=coalesce($8::integer,hospitality_units)
            WHERE id = $3 AND reservation_id = $4
              AND description = $5 AND amount::numeric = $6::numeric
              AND status = 'active'
          RETURNING id, reservation_id, description, amount::text, date::text, category, status,
                    created_by, is_recurring, unit_amount::text,hospitality_units, anulado_por, motivo_anulacion, anulado_at`,
          [nextDescription, money(nextAmount!), chargeId, reservationId, expected.description, money(expected.amount),hospitalityUnitPrice,hospitalityUnits],
        );
        if (!updateCharge.rows[0]) {
          throw actionError(409, "El extra cambió desde que se abrió. Actualizá la pantalla e intentá nuevamente.", "stale_snapshot");
        }
        const movementUpdate = await client.query(
          `UPDATE folio_movements
              SET description = $1, amount = $2
            WHERE id = $3 AND type = 'charge' AND source_type IN ('charge','early_checkin','late_checkout','late_checkout_extension') AND source_id = $4
          RETURNING folio_id`,
          [nextDescription, money(nextAmount!), proof.movementId, chargeId],
        );
        if (movementUpdate.rows.length !== 1) {
          throw actionError(409, "El movimiento del folio cambió; no se aplicó la edición.", "source_conflict");
        }
        await recalculateFolio(client, movementUpdate.rows[0].folio_id);
        const updatedMovement = await client.query("SELECT * FROM folio_movements WHERE id = $1", [proof.movementId]);
        afterMovement = updatedMovement.rows[0];
        if (proof.supplement === 'late_checkout' || proof.lateExtension) {
          // A late may now consist of its original fee and later additions.
          // Editing one unbilled component changes the agreement by its delta.
          await client.query(`UPDATE reservations SET late_check_out_charge=GREATEST(COALESCE(late_check_out_charge,0),$2::numeric)+$1::numeric WHERE id=$3`,
            [money(nextAmount! - cents(charge.amount)!),charge.amount,reservationId]);
        } else if (proof.supplement) {
          const column = proof.supplement === 'early_checkin' ? 'early_check_in_charge' : 'late_check_out_charge';
          await client.query(`UPDATE reservations SET ${column}=$1 WHERE id=$2`,[money(nextAmount!),reservationId]);
        }
        result = updateCharge.rows[0] as ChargeRow;
      } else {
        const updateCharge = await client.query(
          `UPDATE charges
              SET status = 'anulado', anulado_por = $1, motivo_anulacion = $2, anulado_at = NOW()
            WHERE id = $3 AND reservation_id = $4
              AND description = $5 AND amount::numeric = $6::numeric
              AND status = 'active'
          RETURNING id, reservation_id, description, amount::text, date::text, category, status,
                    created_by, is_recurring, unit_amount::text,hospitality_units, anulado_por, motivo_anulacion, anulado_at`,
          [actor.name, motivo, chargeId, reservationId, expected.description, money(expected.amount)],
        );
        if (!updateCharge.rows[0]) {
          throw actionError(409, "El extra cambió desde que se abrió. Actualizá la pantalla e intentá nuevamente.", "stale_snapshot");
        }
        const folio = await client.query(
          `SELECT folio_id FROM folio_movements
            WHERE id = $1 AND type = 'charge' AND source_type IN ('charge','early_checkin','late_checkout','late_checkout_extension') AND source_id = $2`,
          [proof.movementId, chargeId],
        );
        if (folio.rows.length !== 1) {
          throw actionError(409, "El movimiento del folio cambió; no se anuló el extra.", "source_conflict");
        }
        const reversal = await client.query(
          `INSERT INTO folio_movements
             (folio_id, type, amount, description, source_type, source_id, voided_movement_id, void_reason, registered_by)
           VALUES ($1, 'charge', $2, $3, 'manual_charge_void', $4, $5, $6, $7)
           RETURNING *`,
          [
            folio.rows[0].folio_id,
            money(-expected.amount),
            `Anulación de extra: ${charge.description}`,
            chargeId,
            proof.movementId,
            motivo,
            actor.name,
          ],
        );
        afterMovement = {
          original: proof.movementSnapshot,
          reversal: reversal.rows[0] ?? {
            folioId: folio.rows[0].folio_id,
            type: "charge",
            amount: money(-expected.amount),
            description: `Anulación de extra: ${charge.description}`,
            sourceType: "manual_charge_void",
            sourceId: chargeId,
            voidedMovementId: proof.movementId,
            voidReason: motivo,
            registeredBy: actor.name,
          },
        };
        await recalculateFolio(client, folio.rows[0].folio_id);
        result = updateCharge.rows[0] as ChargeRow;
      }
      await writeAudit(client, {
        actorId: actor.id,
        actorName: actor.name,
        ipAddress: actor.ipAddress,
        action: operation === "edit" ? "update" : "delete",
        reservationId,
        chargeId,
        description: operation === "edit" ? "Edición manual de extra de prefactura" : "Anulación manual de extra de prefactura",
        before,
        after: { charge: publicCharge(result), folioMovement: afterMovement },
        motivo,
      });
      await client.query("COMMIT");
      return publicCharge(result);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
}

export async function anularManualChargeLegacy(
  reservationId: string,
  charge: { id: string; description: string; amount: string },
  motivoAnulacion: unknown,
  actor: { id: string; name: string; ipAddress: string },
) {
  return mutateManualCharge(
    reservationId,
    charge.id,
    "void",
    {
      motivo: motivoAnulacion,
      expectedDescription: charge.description,
      expectedAmount: charge.amount,
    },
    actor,
  );
}

function requestActor(req: any) {
  const user = req.user;
  return {
    id: String(user?.id ?? ""),
    name: String(user?.username ?? user?.fullName ?? ""),
    ipAddress: String(req.ip ?? req.socket?.remoteAddress ?? ""),
    role: user?.role,
  };
}

function sendActionError(res: any, error: any) {
  const statusCode = Number(error?.statusCode);
  if (statusCode >= 400 && statusCode < 600) {
    return res.status(statusCode).json({
      error: error.message || "No se pudo completar la acción sobre el extra.",
      ...(error.code ? { code: error.code } : {}),
    });
  }
  console.error("[manual-charge-actions] Error:", error);
  return res.status(500).json({ error: "No se pudo completar la acción sobre el extra." });
}

export function registerManualChargeActionRoutes(app: Express) {
  app.get(
    "/api/reservations/:reservationId/manual-charge-actions",
    requireAuth,
    requireRole([...MANUAL_CHARGE_EDIT_ROLES]),
    async (req, res) => {
      try {
        const result = await withReservationInvoiceLock(req.params.reservationId, async (client) => {
          await client.query("BEGIN");
          try {
            const actions = await loadActions(client, req.params.reservationId, req.user?.role);
            await client.query("COMMIT");
            return actions;
          } catch (error) {
            await client.query("ROLLBACK").catch(() => undefined);
            throw error;
          }
        });
        const canEdit = MANUAL_CHARGE_EDIT_ROLES.some(role => role === req.user?.role);
        res.json({
          ...result,
          charges: result.charges.map(charge => ({ ...charge, canEdit: charge.eligible && canEdit })),
        });
      } catch (error) {
        sendActionError(res, error);
      }
    },
  );

  app.patch(
    "/api/reservations/:reservationId/manual-charges/:chargeId",
    requireAuth,
    requireRole([...MANUAL_CHARGE_EDIT_ROLES]),
    async (req, res) => {
      try {
        assertAllowedBody(req.body,'edit');parseReason(req.body);parseExpected(req.body);
        const charge=(await pool.query('SELECT category FROM charges WHERE id=$1 AND reservation_id=$2',[req.params.chargeId,req.params.reservationId])).rows[0];
        const result = charge?.category==='restaurant'
          ? await (await import('./restaurant-room-charge-void')).editRestaurantRoomCharge(req.params.reservationId,req.params.chargeId,req.body,requestActor(req))
          : await mutateManualCharge(req.params.reservationId,req.params.chargeId,'edit',req.body,requestActor(req));
        res.json(result);
      } catch (error) {
        sendActionError(res, error);
      }
    },
  );

  app.post(
    "/api/reservations/:reservationId/manual-charges/:chargeId/anular",
    requireAuth,
    requireRole([...RESERVATION_CHARGE_VOID_ROLES]),
    async (req, res) => {
      try {
        const result = await mutateManualCharge(
          req.params.reservationId,
          req.params.chargeId,
          "void",
          req.body,
          requestActor(req),
        );
        res.json(result);
      } catch (error) {
        sendActionError(res, error);
      }
    },
  );
}

export async function manualChargeHasSourceLedger(chargeId: string): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM folio_movements WHERE source_type IN ('charge','early_checkin','late_checkout','late_checkout_extension') AND source_id = $1 LIMIT 1",
    [chargeId],
  );
  return Number(result.rowCount) > 0;
}

/** Shared transaction/fiscal primitives; this does not broaden manual eligibility. */
export const roomChargeActionSupport = {
  actionError, parseReason, parseExpected, cents, money, publicCharge,
  validateEditBody: (body: unknown): void => { assertAllowedBody(body, "edit"); },
  validateVoidBody: (body: unknown): void => { assertAllowedBody(body, "void"); },
  withReservationInvoiceLock, getReservation, reservationIsClosed, getCharge, assertChargeEditScope,
  invoiceSourceConflict, recalculateFolio, writeAudit,
};
