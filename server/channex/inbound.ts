import { channelRoomDetails, channelGuestProfile, withChannelBedNotes } from "./roomDetails";
import { resolveOtaAgencyOrigin } from './agencyOrigin';
import { guestFingerprint, syncRoomGuest } from "./roomGuestSync";
import { readBookingNotes } from "./bookingPrivate";
import {operationAllowed,workerEnvironment,PRODUCTION_URL} from './connectionPolicy';
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { db, pool, withDatabaseTransaction } from "../db";
import { storage } from "../db-storage";
import { withInvoiceAdvisoryLock } from "../billing/invoiceAdvisoryLock";
import { withLodgingInventoryMutationLock } from "../inventoryMutationLock";
import { withNightlyWriter, withReservationFinancialLocks } from "../nightlyPricingGuard";
import { amountString } from "@shared/nightlyPricing";
import { STAGING_URL } from "./ari";
import { BookingReviewError, matchesMaskedReplay, parseBookingRevision, redactBooking, revisionHash, review } from "./bookingRevision";
import { archiveBookingNotes } from "./bookingPrivate";
import { settleBooking } from "./settlement";
import { assignmentContext, assignmentFailure, assertLatestAssignableRevision, validateManualSelection, type ManualAssignment } from './manualAssignment';
import { captureInboundInventory,inboundInventoryRange } from './inboundInventory';

export function assertInboundStaging(connection: any) {
  if (!connection?.is_active || !operationAllowed(connection,"inbound")) return review("STAGING_ONLY");
}
/** Revalidate durable, unacknowledged parser failures after a release. No remote
 * re-delivery is required, and payloads/collision decisions remain immutable. */
export async function recoverStoredInboundRevisions(target: Pool) {
  const environment=workerEnvironment("inbound")??"demo",baseUrl=environment==="real"?PRODUCTION_URL:STAGING_URL;
  const rows = (await target.query(`SELECT r.connection_id,r.payload FROM channex_inbound_revisions r
    JOIN channex_connections c ON c.id=r.connection_id
    JOIN channex_inbound_settings i ON i.connection_id=c.id
    JOIN channex_ari_settings a ON a.connection_id=c.id
    WHERE r.status='review' AND r.review_code='INVALID_REVISION' AND r.acked_at IS NULL
      AND i.enabled AND a.enabled AND c.is_active AND c.environment='${environment}' AND c.base_url=$1
    ORDER BY r.created_at`, [baseUrl])).rows;
  for (const row of rows) await persistInboundRevision(target, row.connection_id, row.payload, false);
}
/** Immutable durable inbox. ACK is a separate post-commit action. */
export async function persistInboundRevision(target: Pool, connectionId: string, input: unknown, sourceCaptured = true) {
  const payload = redactBooking(input);
  if (!payload || typeof payload.id !== "string" || payload.id.length > 160 || !payload.id.length) return review("INVALID_REVISION_ID");
  if (Buffer.byteLength(JSON.stringify(payload)) > 1024 * 1024) return review("REVISION_TOO_LARGE");
  const c = await target.connect();
  try {
    await c.query("BEGIN");
    const connection = (await c.query("SELECT * FROM channex_connections WHERE id=$1 FOR SHARE", [connectionId])).rows[0];
    assertInboundStaging(connection);
    let booking: ReturnType<typeof parseBookingRevision> | undefined, code: string | null = null;
    try { booking = parseBookingRevision(payload, connection.channex_property_id); }
    catch (error) { if (!(error instanceof BookingReviewError)) throw error; code = error.code; }
    // Serialize receipt with manual/automatic application of this booking so a
    // newer revision cannot arrive between the latest-revision check and commit.
    const lockBooking = booking?.bookingId || payload.attributes?.booking_id;
    if (typeof lockBooking === 'string') await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`channex-booking:${connectionId}:${lockBooking}`]);
    const trustedHead = code && !["INVALID_REVISION", "WRONG_PROPERTY"].includes(code);
    const previous=typeof lockBooking==='string'?(await c.query(`SELECT payload FROM channex_inbound_revisions WHERE connection_id=$1 AND booking_id=$2
      ORDER BY (status='stale'),COALESCE(inserted_at,created_at) DESC,created_at DESC,revision_id DESC LIMIT 1`,[connectionId,lockBooking])).rows[0]?.payload:null;
    const hash = revisionHash(payload);
    const privateNotes = archiveBookingNotes(input, connectionId, payload.id);
    const inserted = await c.query(`INSERT INTO channex_inbound_revisions(connection_id,revision_id,payload,payload_hash,booking_id,inserted_at,status,review_code,private_notes_encrypted,source_captured)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING revision_id`,
      [connectionId, payload.id, payload, hash, booking?.bookingId || (trustedHead ? payload.attributes.booking_id : null), booking?.insertedAt || (trustedHead ? payload.attributes.inserted_at : null), code ? "review" : "pending", code, privateNotes, sourceCaptured]);
    let inventoryChanged=!!inserted.rowCount;
    if (!inserted.rowCount) {
      const existing = (await c.query("SELECT payload_hash,payload,acked_at FROM channex_inbound_revisions WHERE connection_id=$1 AND revision_id=$2 FOR UPDATE", [connectionId, payload.id])).rows[0];
      if (existing.payload_hash !== hash && !(existing.acked_at && matchesMaskedReplay(existing.payload, payload))) {
        await c.query("UPDATE channex_inbound_revisions SET status='review',review_code='REVISION_ID_COLLISION' WHERE connection_id=$1 AND revision_id=$2", [connectionId, payload.id]);
      } else if (booking) {
        // Historical unacknowledged inbox rows must be fetched again to capture
        // notes before the upcoming upstream masking. Never erase an archive.
        await c.query(`UPDATE channex_inbound_revisions SET source_captured=source_captured OR $4,
          private_notes_encrypted=COALESCE(private_notes_encrypted,$3)
          WHERE connection_id=$1 AND revision_id=$2 AND acked_at IS NULL`, [connectionId,payload.id,privateNotes,sourceCaptured]);
        // Re-fetching an identical unacknowledged revision after a parser fix
        // can recover it. Keep the immutable payload/hash and all other review
        // decisions; normal application still checks scope, mapping and money.
        const recovered=await c.query(`UPDATE channex_inbound_revisions SET status='pending',review_code=NULL,booking_id=$3,inserted_at=$4
          WHERE connection_id=$1 AND revision_id=$2 AND status='review' AND review_code='INVALID_REVISION' AND acked_at IS NULL`,
          [connectionId, payload.id, booking.bookingId, booking.insertedAt]);
        inventoryChanged ||= !!recovered.rowCount;
      }
    }
    if(inventoryChanged)await captureInboundInventory(c,connection,payload,previous);
    await c.query("COMMIT");
    return payload.id as string;
  } catch (error) { await c.query("ROLLBACK"); throw error; } finally { c.release(); }
}
function localFingerprint(r: any) {
  return revisionHash({
    guest: r.guestId, room: r.roomId, type: r.roomTypeId, plan: r.ratePlanId,
    arrival: r.checkInDate, departure: r.checkOutDate, status: r.status, nights: r.nightlyPricing, total: r.totalRoomAmount, occupancy: r.numberOfGuests
  });
}
function sourceRoomDetails(source:any,key:string){
 let details=channelRoomDetails(source.payload,key);
 if(!details.bedRequest&&source.private_notes_encrypted){try{
  details=channelRoomDetails(source.payload,key,readBookingNotes(source.private_notes_encrypted,source.connection_id,source.revision_id).notes);
 }catch{/* Notes are optional; an unavailable archive must not prevent a valid booking. */}}
 return details;
}
/** Canonical storage owns overlap checks, pricing guards, audit and the ARI
 * triggers. The entire multi-room booking and revision cursor commit together. */
export async function applyInboundRevision(connectionId: string, revisionId: string, manual?: ManualAssignment) {
  const initial = (await db.execute(sql`SELECT booking_id,status FROM channex_inbound_revisions WHERE connection_id=${connectionId} AND revision_id=${revisionId}`)).rows[0] as any;
  if (!initial || !initial.booking_id) { if (manual) throw assignmentFailure('Reserva recibida no encontrada.'); return; }
  if (!manual && initial.status !== 'pending') return;
  return withInvoiceAdvisoryLock(pool, `channex-booking:${connectionId}:${initial.booking_id}`, async () => {
    const priorLinks = (await db.execute(sql`SELECT reservation_id FROM channex_inbound_rooms WHERE connection_id=${connectionId} AND booking_id=${initial.booking_id}`)).rows as any[];
    try {
      return await withReservationFinancialLocks(priorLinks.map(row => row.reservation_id), () => withLodgingInventoryMutationLock(() => withDatabaseTransaction(async () => {
        const source = (await db.execute(sql`SELECT * FROM channex_inbound_revisions WHERE connection_id=${connectionId} AND revision_id=${revisionId} FOR UPDATE`)).rows[0] as any;
        if (manual) {
          await assertLatestAssignableRevision(connectionId, source);
          if (source.payload_hash !== manual.expectedPayloadHash) throw assignmentFailure('La revisión cambió. Actualizá la bandeja.');
          if (source.status === 'applied') {
            if (!(await db.execute(sql`SELECT 1 FROM audit_logs WHERE entity_type='channex_manual_assignment' AND entity_id=${revisionId} AND details::jsonb->>'connectionId'=${connectionId} LIMIT 1`)).rows.length) throw assignmentFailure('La reserva ya fue aplicada al PMS.');
            const replay = (await db.execute(sql`SELECT l.remote_room_id,r.id,r.room_id FROM channex_inbound_rooms l JOIN reservations r ON r.id=l.reservation_id
              WHERE l.connection_id=${connectionId} AND l.booking_id=${source.booking_id}`)).rows as any[];
            if (replay.length !== Object.keys(manual.assignments).length || replay.some(r => manual.assignments[r.remote_room_id] !== r.room_id))
              throw assignmentFailure('La reserva ya fue asignada. Actualizá la bandeja para abrirla.');
            return { applied: true, replayed: true, reservationIds: replay.map(r => r.id) };
          }
        } else if (source.status !== 'pending') return;
        const config = (await db.execute(sql`SELECT c.*,s.enabled,s.floor,s.room_ids,s.currency,i.settlement_exchange_rate FROM channex_connections c
          JOIN channex_ari_settings s ON s.connection_id=c.id JOIN channex_inbound_settings i ON i.connection_id=c.id
          WHERE c.id=${connectionId} AND i.enabled FOR SHARE OF c,s,i`)).rows[0] as any;
        if (!config || !config.enabled) { if (manual) throw assignmentFailure('La recepción está pausada.'); return; }
        assertInboundStaging(config);
        const proposal = manual ? await assignmentContext(connectionId, revisionId, manual.canOverrideScope) : null;
        const selected = manual && proposal ? validateManualSelection(proposal.options, manual) : null;
        const booking = parseBookingRevision(source.payload, config.channex_property_id);
        await db.execute(sql`INSERT INTO channex_inbound_bookings(connection_id,booking_id) VALUES(${connectionId},${booking.bookingId}) ON CONFLICT DO NOTHING`);
        const cursor = (await db.execute(sql`SELECT * FROM channex_inbound_bookings WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId} FOR UPDATE`)).rows[0] as any;
        if (cursor.last_inserted_at && new Date(booking.insertedAt).getTime() <= new Date(cursor.last_inserted_at).getTime()) {
          if (new Date(booking.insertedAt).getTime() === new Date(cursor.last_inserted_at).getTime() && cursor.last_revision_id !== revisionId) return review("REVISION_ORDER_AMBIGUOUS");
          await db.execute(sql`UPDATE channex_inbound_revisions SET status='stale',applied_at=now(),review_code=NULL WHERE connection_id=${connectionId} AND revision_id=${revisionId}`);
          return;
        }
        if (!manual && cursor.manual_scope_override && booking.status !== 'cancelled') return review('MANUAL_ASSIGNMENT_REQUIRES_REVIEW');
        const links = (await db.execute(sql`SELECT * FROM channex_inbound_rooms WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId} ORDER BY remote_room_id FOR UPDATE`)).rows as any[];
        if (manual && links.length) throw assignmentFailure('Esta reserva ya está vinculada al PMS.');
        if (!links.length) {
          const duplicate = await db.execute(sql`SELECT 1 FROM reservations WHERE external_reservation_id=${booking.bookingId} LIMIT 1`);
          if (duplicate.rows.length) return review("UNLINKED_EXTERNAL_RESERVATION");
        }
        if(!manual&&!links.length&&booking.status!=='cancelled')return review('MANUAL_ASSIGNMENT_REQUIRED');
        const existing = new Map<string, any>();
        for (const link of links) {
          // Lock before inspecting local history. Payment/charge FK inserts
          // must finish before this check or wait until the update commits.
          await db.execute(sql`SELECT id FROM reservations WHERE id=${link.reservation_id} FOR UPDATE`);
          const r = await storage.getReservation(link.reservation_id);
          if (!r || !["confirmed", "pending", "tentative", "cancelled"].includes(r.status)) return review("LOCAL_STAY_REQUIRES_REVIEW");
          if (link.local_hash && link.local_hash !== localFingerprint(r)) return review("LOCAL_RESERVATION_CHANGED");
          const money = await db.execute(sql`SELECT 1 FROM payments WHERE reservation_id=${r.id} AND status IS DISTINCT FROM 'anulado'
            UNION ALL SELECT 1 FROM sales_invoices WHERE reserva_id=${r.id} AND estado<>'descartada'
            UNION ALL SELECT 1 FROM charges WHERE reservation_id=${r.id} AND status IS DISTINCT FROM 'anulado'
            UNION ALL SELECT 1 FROM group_reservation_links WHERE reservation_id=${r.id} LIMIT 1`);
          if (money.rows.length) return review("LOCAL_FINANCIAL_HISTORY");
          existing.set(link.remote_room_id, r);
        }
        if (booking.status !== "cancelled" && !["ARS", "USD"].includes(booking.currency!)) return review("UNSUPPORTED_CURRENCY");
        const priorCurrency = cursor.source_currency || (cursor.last_revision_id && !cursor.cancelled ? "ARS" : null);
        if (booking.status !== "cancelled" && priorCurrency && priorCurrency !== booking.currency) return review("SOURCE_CURRENCY_CHANGED");
        // A booking keeps its original conversion for all revisions. An
        // operator's later quote changes affect only newly received bookings.
        const settlementRate = booking.currency === "USD" ? cursor.settlement_exchange_rate || config.settlement_exchange_rate : "1.000000";
        const settledRooms = booking.status === "cancelled" ? [] : settleBooking(booking, settlementRate);
        if (booking.status !== "cancelled" && cursor.cancelled) return review("CANCELLED_BOOKING_REOPEN");
        // CRS can regenerate room UUIDs even for a booking-level edit. Only
        // remap when the last accepted revision proves a unique category/plan
        // continuation for every removed room. Never pair by array position.
        const active = [...existing.entries()].filter(([, r]) => r.status !== "cancelled");
        const incoming = new Set(booking.rooms.map(room => room.key));
        const removed = active.filter(([key]) => !incoming.has(key));
        const added = booking.rooms.filter(room => !existing.has(room.key));
        if (booking.status !== "cancelled" && removed.length && added.length) {
          const prior = (await db.execute(sql`SELECT payload FROM channex_inbound_revisions
            WHERE connection_id=${connectionId} AND revision_id=${cursor.last_revision_id}`)).rows[0] as any;
          const previous = prior ? parseBookingRevision(prior.payload, config.channex_property_id) : null;
          if (removed.length !== added.length || !previous) return review("ROOM_IDENTITY_REQUIRES_REVIEW");
          const pairs = removed.map(([oldKey, stay]) => {
            const before = previous.rooms.find(room => room.key === oldKey);
            const matches = before ? added.filter(room => room.remoteType === before.remoteType && room.remotePlan === before.remotePlan) : [];
            if (matches.length !== 1) return review("ROOM_IDENTITY_REQUIRES_REVIEW");
            return { oldKey, stay, after: matches[0] };
          });
          if (new Set(pairs.map(pair => pair.after.key)).size !== pairs.length)
            return review("ROOM_IDENTITY_REQUIRES_REVIEW");
          for (const { oldKey, stay, after } of pairs) {
            // Includes historical cancelled links: never reuse an owned key.
            if (existing.has(after.key)) return review("ROOM_IDENTITY_REQUIRES_REVIEW");
            await db.execute(sql`UPDATE channex_inbound_rooms SET remote_room_id=${after.key}
              WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId} AND remote_room_id=${oldKey}`);
            existing.delete(oldKey); existing.set(after.key, stay);
          }
        }
        const wanted = new Set(booking.rooms.map(room => room.key));
        for (const [key, r] of existing) {
          if (booking.status === "cancelled" || !wanted.has(key)) {
            if (r.status !== "cancelled") {
              await storage.updateReservation(r.id, { status: "cancelled", lastModifiedBy: "Channex" });
              await db.execute(sql`INSERT INTO reservation_changelog(reservation_id,operador,tipo,descripcion)
                VALUES(${r.id},'Channex','channex',${`Cancelación recibida de Channex. Revisión ${revisionId}.`})`);
            }
            const saved = await storage.getReservation(r.id);
            await db.execute(sql`UPDATE channex_inbound_rooms SET local_hash=${localFingerprint(saved)} WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId} AND remote_room_id=${key}`);
          }
        }
        let guestHash = cursor.guest_hash;
        if (booking.status !== "cancelled") {
          const agencyOrigin = await resolveOtaAgencyOrigin(connectionId, source.payload?.attributes?.ota_name);
          const guestCache = new Map<string,string>();
          guestHash = guestFingerprint(channelGuestProfile(booking.customer!, []));
          for (const room of settledRooms) {
            const maps = (await db.execute(sql`SELECT rm.room_type_id,rm.room_ids,rp.rate_plan_id,rt.max_occupancy,p.currency,p.room_type_id AS plan_room_type
              FROM channex_room_type_mappings rm JOIN channex_rate_plan_mappings rp ON rp.connection_id=rm.connection_id AND rp.channex_room_type_id=rm.channex_room_type_id
              JOIN room_types rt ON rt.id=rm.room_type_id JOIN rate_plans p ON p.id=rp.rate_plan_id
              WHERE rm.connection_id=${connectionId} AND rm.channex_room_type_id=${room.remoteType} AND rp.channex_rate_plan_id=${room.remotePlan} AND rp.remote_present FOR SHARE OF rm,rp,rt,p`)).rows as any[];
            if (!manual && (maps.length !== 1 || maps[0].room_type_id !== maps[0].plan_room_type || maps[0].currency !== config.currency)) return review("INVALID_ROOM_MAPPING");
            const choice = selected?.get(room.key);
            const map = choice ? { room_type_id: choice.categoryId, room_ids: null, max_occupancy: choice.capacity,
              currency: maps.length === 1 ? maps[0].currency : null,
              rate_plan_id: maps.length === 1 && maps[0].room_type_id === choice.categoryId && maps[0].plan_room_type === choice.categoryId && maps[0].currency === config.currency ? maps[0].rate_plan_id : null } : maps[0];
            const old = existing.get(room.key);
            if(!manual&&!old)return review('MANUAL_ASSIGNMENT_REQUIRES_REVIEW');
            if (map.room_ids === null && room.occupancy > map.max_occupancy) return review("OCCUPANCY_EXCEEDS_CAPACITY");
            const candidates = (await db.execute(sql`SELECT r.id FROM rooms r WHERE r.floor IS DISTINCT FROM 99
              AND (${!!manual} OR ${config.floor}::int IS NULL OR r.floor=${config.floor}) AND r.room_type_id=${map.room_type_id}
              AND (${!!manual} OR ${sql.param(config.room_ids)}::text[] IS NULL OR r.id=ANY(${sql.param(config.room_ids)}::text[]))
              AND (${!manual} OR r.id=${choice?.id || ''})
              AND (${!!manual} OR r.id=${old?.roomId || ''})
              AND (${sql.param(map.room_ids)}::text[] IS NULL OR r.id=ANY(${sql.param(map.room_ids)}::text[]))
              AND r.is_active AND NOT COALESCE(r.is_virtual,false) AND r.room_number<>'REUB' AND r.status NOT IN ('maintenance','oos') AND COALESCE(r.max_occupancy,${map.max_occupancy})>=${room.occupancy}
              AND NOT EXISTS(SELECT 1 FROM maintenance_blocks m WHERE m.room_id=r.id AND m.block_from<${booking.departure}::date AND m.block_to>=${booking.arrival}::date)
              AND NOT EXISTS(SELECT 1 FROM reservations x WHERE x.room_id=r.id AND x.id<>${old?.id || ""} AND x.status NOT IN ('cancelled','checked_out','no_show')
                AND x.check_in_date<${booking.departure}::date AND x.check_out_date>${booking.arrival}::date)
              ORDER BY (r.id=${old?.roomId || ""}) DESC,r.room_number::text FOR UPDATE OF r`)).rows as any[];
            if (!candidates.length) return review("NO_PILOT_ROOM_AVAILABLE");
            const linked = links.find(link => link.remote_room_id === room.key) || links.find(link => link.reservation_id === old?.id);
            const guest = await syncRoomGuest({connectionId,bookingId:booking.bookingId,oldGuestId:old?.guestId,oldReservationId:old?.id,
              expectedHash:linked?.guest_hash || cursor.guest_hash,profile:channelGuestProfile(booking.customer!,room.guests),cache:guestCache});
            const details = sourceRoomDetails(source,room.key);
            const bedPatch = withChannelBedNotes(details,old);
            if (old?.otaRoomDetails?.agencyOrigin || agencyOrigin) bedPatch.otaRoomDetails.agencyOrigin = old?.otaRoomDetails?.agencyOrigin ?? agencyOrigin;
            const average = amountString(Math.round(room.totalCents / room.nights.length));
            const patch = {
              // Keep channel amounts as received/settled. A USD selling plan must
              // never become a peso repricing default, even for an ARS booking.
              ...bedPatch, guestId: guest.id, roomId: candidates[0].id, roomTypeId: map.room_type_id, ratePlanId: booking.currency === "ARS" && map.currency === "ARS" ? map.rate_plan_id : null,
              checkInDate: booking.arrival!, checkOutDate: booking.departure!, nights: room.nights.length,
              totalRoomAmount: amountString(room.totalCents), baseRatePerNight: average, finalRatePerNight: average,
              discountType: "none" as const, discountValue: "0", status: "confirmed" as const, numberOfGuests: room.occupancy, lastModifiedBy: "Channex"
            };
            let saved = old;
            if (old) {
              if (old.status === "cancelled") return review("CANCELLED_ROOM_REOPEN");
              saved = await withNightlyWriter(old.pricingRevision, () => storage.updateReservation(old.id, {
                ...patch,
                nightlyPricing: room.nights, pricingScheme: "nightly_v1", pricingRevision: old.pricingRevision + 1
              }));
            } else {
              const code = `CHX-${randomUUID()}`;
              saved = await storage.createReservation({
                ...patch, reservationCode: code, createdAt: new Date(), source: "ota",
                externalReservationId: booking.bookingId,
                ...(manual ? { _inventoryOverrideTentativeGroupWarning: manual.overrideTentativeGroupWarning === true } : {})
              });
              saved = await withNightlyWriter(saved.pricingRevision, () => storage.updateReservation(saved.id, {
                nightlyPricing: room.nights, pricingScheme: "nightly_v1", pricingRevision: saved.pricingRevision + 1
              }));
            }
            await db.execute(sql`INSERT INTO reservation_changelog(reservation_id,operador,tipo,descripcion)
              VALUES(${saved.id},${manual?.actor.name || 'Channex'},'channex',${manual
                ? `Asignación manual desde Channex. Categoría original: ${proposal!.options.rooms.find(r => r.key === room.key)!.mappedCategory || proposal!.options.rooms.find(r => r.key === room.key)!.category}. Destino: ${choice!.category}, habitación ${choice!.number}. Motivo: ${manual.reason}. Revisión ${revisionId}.`
                : `${old ? "Modificación" : "Alta"} recibida de Channex. Estadía ${booking.arrival} → ${booking.departure}. Revisión ${revisionId}.`})`);
            await db.execute(sql`INSERT INTO channex_inbound_rooms(connection_id,booking_id,remote_room_id,reservation_id,local_hash,guest_hash)
              VALUES(${connectionId},${booking.bookingId},${room.key},${saved.id},${localFingerprint(saved)},${guest.hash})
              ON CONFLICT(connection_id,booking_id,remote_room_id) DO UPDATE SET local_hash=EXCLUDED.local_hash,guest_hash=EXCLUDED.guest_hash`);
            const original = booking.rooms.find(sourceRoom => sourceRoom.key === room.key)!;
            await db.execute(sql`INSERT INTO channex_inbound_settlements(connection_id,revision_id,remote_room_id,reservation_id,source_currency,source_total,source_nights,source_rate_plan_id,exchange_rate,settlement_total,settlement_nights)
              VALUES(${connectionId},${revisionId},${room.key},${saved.id},${booking.currency},${amountString(original.totalCents)},${JSON.stringify(original.nights)}::jsonb,${original.remotePlan},${settlementRate},${amountString(room.totalCents)},${JSON.stringify(room.nights)}::jsonb)`);
          }
        }
        await db.execute(sql`UPDATE channex_inbound_bookings SET last_revision_id=${revisionId},last_inserted_at=${booking.insertedAt}::timestamptz,guest_hash=${guestHash},cancelled=${booking.status === "cancelled"} WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId}`);
        if (booking.status !== "cancelled") await db.execute(sql`UPDATE channex_inbound_bookings SET source_currency=${booking.currency},settlement_exchange_rate=${settlementRate}
          WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId}`);
        if (manual && proposal && selected) {
          const changes = proposal.options.rooms.map(remote => ({ remoteRoomId: remote.key, sourceCategory: remote.category,
            ...(remote.sourceRoundingAmount ? { sourceRoundingAmount: remote.sourceRoundingAmount } : {}),
            mappedCategory: remote.mappedCategory, selected: selected.get(remote.key) }));
          await db.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp)
            VALUES(${manual.actor.id},${manual.actor.name},'create','ota','channex_manual_assignment',${revisionId},'Asignación manual de reserva OTA al PMS',
            ${JSON.stringify({connectionId,bookingId:booking.bookingId,reason:manual.reason,changes,payloadHash:source.payload_hash,
              currency:booking.currency,sourceTotal:proposal.options.amount,exchangeRate:settlementRate,settlementTotal:proposal.options.settlementTotal,
              categoryChangeConfirmed:manual.confirmCategoryChange,scopeChangeConfirmed:manual.confirmScopeChange,tentativeGroupWarningConfirmed:manual.overrideTentativeGroupWarning === true})},${manual.actor.ip || null},now())`);
          await db.execute(sql`UPDATE channex_inbound_bookings SET manual_scope_override=${changes.some(c => c.selected?.scopeOverride)}
            WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId}`);
        }
        await db.execute(sql`UPDATE channex_inbound_revisions SET status='applied',applied_at=now(),review_code=NULL WHERE connection_id=${connectionId} AND revision_id=${revisionId}`);
        if(manual){
          const today=(await db.execute(sql`SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day`)).rows[0].day as string;
          const {from,to}=inboundInventoryRange(source.payload,null,today);
          if(to>=from)await db.execute(sql`INSERT INTO channex_ari_outbox(connection_id,kind,date_from,date_to,reason)
            SELECT s.connection_id,'availability',${from}::date,${to}::date,'channex_inbound:assignment'
            FROM channex_ari_settings s JOIN channex_connections c ON c.id=s.connection_id
            WHERE s.capture_started_at IS NOT NULL AND c.is_active AND c.environment=${config.environment} AND c.base_url=${config.base_url}`);
        }
        if (manual) return { applied: true, replayed: false, reservationIds: (await db.execute(sql`SELECT reservation_id FROM channex_inbound_rooms WHERE connection_id=${connectionId} AND booking_id=${booking.bookingId}`)).rows.map((r: any) => r.reservation_id) };
      })));
    } catch (error) {
      if (manual) throw error;
      // This runs after the canonical transaction rolled back. Never expose
      // raw SQL/provider errors, guest data or credentials in status/logs.
      const code = error instanceof BookingReviewError ? error.code : "PMS_APPLY_REQUIRES_REVIEW";
      await db.execute(sql`UPDATE channex_inbound_revisions SET status='review',review_code=${code} WHERE connection_id=${connectionId} AND revision_id=${revisionId} AND status='pending'`);
    }
  });
}

/** Metadata-only catch-up for already accepted, unarrived channel bookings.
 * It never replays their financial/stay import or changes assigned rooms. */
export async function recoverStoredRoomDetails(target:Pool){
 const environment=workerEnvironment('inbound');if(!environment)return;
 const baseUrl=environment==='real'?PRODUCTION_URL:STAGING_URL;
 let updated=0,afterConnection='',afterBooking='';
 for(;;){
 const candidates=(await target.query(`SELECT DISTINCT l.connection_id,l.booking_id FROM channex_inbound_rooms l
  JOIN reservations r ON r.id=l.reservation_id JOIN channex_connections c ON c.id=l.connection_id
  JOIN channex_inbound_settings i ON i.connection_id=c.id
  WHERE r.ota_room_details IS NULL AND r.status IN('confirmed','pending','tentative')
   AND r.check_out_date>(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
   AND c.environment=$1 AND c.base_url=$2 AND c.is_active AND i.enabled AND (l.connection_id,l.booking_id)>($3::varchar,$4::text)
  ORDER BY l.connection_id,l.booking_id LIMIT 50`,[environment,baseUrl,afterConnection,afterBooking])).rows;
 if(!candidates.length)break;
 afterConnection=candidates.at(-1).connection_id;afterBooking=candidates.at(-1).booking_id;
 for(const candidate of candidates){
  let recovered=0;
  try{await withInvoiceAdvisoryLock(pool,`channex-booking:${candidate.connection_id}:${candidate.booking_id}`,async()=>{
   const prior=(await db.execute(sql`SELECT reservation_id FROM channex_inbound_rooms WHERE connection_id=${candidate.connection_id} AND booking_id=${candidate.booking_id}`)).rows as any[];
   await withReservationFinancialLocks(prior.map(x=>x.reservation_id),()=>withLodgingInventoryMutationLock(()=>withDatabaseTransaction(async()=>{
    const cursor=(await db.execute(sql`SELECT b.*,c.channex_property_id FROM channex_inbound_bookings b JOIN channex_connections c ON c.id=b.connection_id
     JOIN channex_inbound_settings i ON i.connection_id=c.id WHERE b.connection_id=${candidate.connection_id} AND b.booking_id=${candidate.booking_id}
      AND c.is_active AND c.environment=${environment} AND c.base_url=${baseUrl} AND i.enabled FOR UPDATE OF b FOR SHARE OF c,i`)).rows[0] as any;
    if(!cursor?.last_revision_id||cursor.cancelled)return;
    const source=(await db.execute(sql`SELECT * FROM channex_inbound_revisions WHERE connection_id=${candidate.connection_id} AND revision_id=${cursor.last_revision_id} AND status='applied' FOR SHARE`)).rows[0] as any;
    if(!source)return;
    const booking=parseBookingRevision(source.payload,cursor.channex_property_id);
    if(booking.status==='cancelled')return;
    const links=(await db.execute(sql`SELECT * FROM channex_inbound_rooms WHERE connection_id=${candidate.connection_id} AND booking_id=${candidate.booking_id} ORDER BY remote_room_id FOR UPDATE`)).rows as any[];
    const cache=new Map<string,string>();
    for(const link of links){
     await db.execute(sql`SELECT id FROM reservations WHERE id=${link.reservation_id} FOR UPDATE`);
     const old=await storage.getReservation(link.reservation_id),room=booking.rooms.find(r=>r.key===link.remote_room_id);
     if(!old||old.otaRoomDetails||!room||!['confirmed','pending','tentative'].includes(old.status))continue;
     const details=sourceRoomDetails(source,room.key);
     await db.execute(sql`SELECT id FROM guests WHERE id=${old.guestId} FOR UPDATE`);
     const current=await storage.getGuest(old.guestId),expected=link.guest_hash||cursor.guest_hash;
     const foreign=(await db.execute(sql`SELECT 1 FROM reservations r WHERE r.guest_id=${old.guestId}
      AND NOT EXISTS(SELECT 1 FROM channex_inbound_rooms l WHERE l.connection_id=${candidate.connection_id} AND l.booking_id=${candidate.booking_id} AND l.reservation_id=r.id) LIMIT 1`)).rows.length;
     const money=(await db.execute(sql`SELECT 1 FROM payments WHERE reservation_id=${old.id} AND status IS DISTINCT FROM 'anulado'
      UNION ALL SELECT 1 FROM sales_invoices WHERE reserva_id=${old.id} AND estado<>'descartada'
      UNION ALL SELECT 1 FROM charges WHERE reservation_id=${old.id} AND status IS DISTINCT FROM 'anulado'
      UNION ALL SELECT 1 FROM group_reservation_links WHERE reservation_id=${old.id} LIMIT 1`)).rows.length;
     const companions=(await db.execute(sql`SELECT 1 FROM reservation_companions WHERE reservation_id=${old.id} LIMIT 1`)).rows.length;
     const pristine=!current?.documentNumber&&!old.stayDetails&&!companions&&!!link.local_hash&&link.local_hash===localFingerprint(old)&&!!current&&!!expected&&guestFingerprint(current)===expected&&!foreign&&!money;
     let guest={id:old.guestId,hash:expected};
     if(pristine)guest=await syncRoomGuest({connectionId:candidate.connection_id,bookingId:candidate.booking_id,oldGuestId:old.guestId,oldReservationId:old.id,expectedHash:expected,profile:channelGuestProfile(booking.customer!,room.guests),cache});
     else if(!current||guestFingerprint(current)!==guestFingerprint(channelGuestProfile(booking.customer!,room.guests)))details.guestStatus='preserved_local';
     const bed=withChannelBedNotes(details,old);
     // Use the canonical writer for field validation and history; the patch
     // intentionally contains only guest and operational bed information.
     const saved=await storage.updateReservation(old.id,{...bed,...(pristine?{guestId:guest.id}:{}),lastModifiedBy:'Channex'});
     if(pristine)await db.execute(sql`UPDATE channex_inbound_rooms SET local_hash=${localFingerprint(saved)},guest_hash=${guest.hash}
      WHERE connection_id=${candidate.connection_id} AND booking_id=${candidate.booking_id} AND remote_room_id=${room.key}`);
     await db.execute(sql`INSERT INTO reservation_changelog(reservation_id,operador,tipo,descripcion) VALUES(${old.id},'Channex','channex',${pristine?'Datos de huésped por habitación y pedido de camas recuperados del canal. Importes y estadía conservados.':'Pedido del canal recuperado. Se conservaron los datos locales del huésped; recepción debe revisar las diferencias.'})`);
     recovered++;
    }
   })));
  });updated+=recovered;}catch{/* A failed booking rolls back; other bookings and the normal receiver continue. */}
 }
 }
 return {updated};
}
