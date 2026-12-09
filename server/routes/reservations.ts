import {registerGroupAccountRoutes,groupAccountSnapshot} from '../billing/groupAccount';
import {assertIndividualGroupPayment} from '../billing/individualGroupFolio';
import {groupPersonalExtrasFactsQuery} from "../groupPersonalExtrasFacts";
import { accommodationNights } from '@shared/accommodationNights';
import { withReservationFinancialLock } from "../nightlyPricingGuard";
import { addPostCheckoutCharge } from "../postCheckoutCharges";
import { createQaStayCharge } from "../xenia-pms/stay-charge";
import type {} from "../xenia-pms/request-context";
import { checkoutReversalEligibility, reverseCheckout } from "../checkoutReversal";
import { isPostCheckoutCharge } from "@shared/postCheckout";
import { hasPermission } from "../permissions";
import { formatDisplayDate } from "../../shared/date-display";
import {preparationMoveWarning} from "../housekeepingPreparation";
import { registerGuestStayRoutes, saveStayDetails, staySelectionRequestSchema } from "../guestStayDetails";
import { guestCountAfterCompanionChange } from "@shared/reservationGuestCount";
import type { Express } from "express";
import { registerNightlyPricingRoutes } from "./nightlyPricing";
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import { assetPath } from "../utils/assetPath";
import { storage, getArgentinaToday } from "../db-storage";
import { assertFinancialSchemaReady } from "../migrate";
import { db, pool, withDatabaseTransaction } from "../db";
import type { PoolClient } from "pg";
import { reservationChangelog, reservations, guests, charges, stayNotes, rooms, guestPreferences, hospitalityAlerts, insertReservationCompanionSchema, roomTypes, groupReservationLinks, groupRoomBlocks, reservationCompanions, cashMovements } from "@shared/schema";
import { eq, sql, asc, gte, lte, and, lt, inArray } from "drizzle-orm";
import { buildComprobanteAsociado, emitirFactura } from "../billing/invoiceService";
import { generarResumenCuentaPDF } from "../billing/invoicePdf";
import { getBillingConfig } from "../billing/billingConfig";
import { requireAuth, requireRole, requirePermission } from "../auth";
import { canEditAccommodation } from "../accommodationPermissions";
import { changesAccommodation } from "@shared/accommodationPermission";
import { anularRestaurantRoomCharge } from "./restaurant-room-charge-void";
import { RESTAURANT_ROOM_CHARGE_VOID_ROLES, canVoidReservationCharge } from "@shared/reservationChargePermissions";
import { parseReservationPaymentRequest } from "../reservationPaymentRequest";
import { checkoutReservationToAccount } from "../billing/reservationAccountCheckout";
import { audit } from "../audit";
import { isReservationLocked } from "./utils";
import {
  anularManualChargeLegacy,
  manualChargeHasSourceLedger,
  registerManualChargeActionRoutes,
} from "./manual-charge-actions";
import {
  getAvailableReservationAdvancePayments,
  getAvailableReservationAdvanceTotal,
  getNetReservationInvoicedTotal,
  getReservationFinancialSummary,
  getOperationalReservationCharges,
  isReservationCreditNoteAdjustment,
  getReservationRateAuditEvent,
} from "@shared/reservationFolio";
import { sendCheckoutEmail, sendConfirmationEmail } from "../email-service";
import { assertPaymentHasNoUnresolvedCreditHold } from "../billing/reservationCreditReconciliation";
import PDFDocument from "pdfkit";
import { formatArgentinaDate, formatArgentinaDateTime } from "../utils/argentinaDateTime";
import { assertSameOriginalInvoice, canonicalInvoiceReference, canonicalPaymentLinkState } from "../billing/invoiceLinkIntegrity";
import { withInvoiceAdvisoryLock } from "../billing/invoiceAdvisoryLock";
import { classifyReservationPaymentMethod } from "../payment-method";
import { isOperationalInventoryRoom } from "@shared/room-availability";
import { getReservationRateValidationError, normalizeZeroRateNotes } from "@shared/reservationRate";
import { GROUP_BLOCK_WARNING_CODE } from "@shared/group-inventory";
import { calculateGroupPersonalExtrasCap } from "@shared/groupPersonalExtras";
export { calculateGroupPersonalExtrasCap } from "@shared/groupPersonalExtras";

async function assertGroupInventoryForReservation(input: {
  roomTypeId: string; checkInDate: string; checkOutDate: string;
  excludeReservationId?: string; contextGroupId?: string; override?: boolean;
  // The shared policy warns about unassigned group commitments. Acknowledging
  // them never replaces the physical room overlap checks.
  hasSpecificRoom?: boolean;
}) {
  const conflict = await storage.evaluateReservationInventory(input);
  if (!conflict) return;
  const isDowngradedShortage = conflict.code === GROUP_BLOCK_WARNING_CODE && conflict.hardDemand !== undefined;
  const isOverridable = conflict.code === GROUP_BLOCK_WARNING_CODE;
  if (isOverridable && input.override) return;
  let error: string;
  let warning: typeof conflict & { roomTypeName?: string } = conflict;
  if (isDowngradedShortage) {
    const roomType = await storage.getRoomType(input.roomTypeId);
    error = `La categoría ${roomType?.name || input.roomTypeId} ya está al límite de su inventario operativo, pero la habitación elegida está libre.`;
    warning = { ...conflict, roomTypeName: roomType?.name };
  } else if (conflict.code === GROUP_BLOCK_WARNING_CODE) {
    error = "La operación consume cupos de grupos pendientes de asignar. Confirmá para continuar.";
  } else {
    error = conflict.unassignedConfirmedGroupUnits
      ? `Hay ${conflict.unassignedConfirmedGroupUnits} habitación(es) comprometidas para grupos confirmados pendientes de asignar${conflict.date ? ` el ${formatDisplayDate(conflict.date)}` : ""}. El movimiento excede el inventario operativo.`
      : "La demanda confirmada excede el inventario operativo.";
  }
  throw Object.assign(new Error(error), {
    statusCode: 409,
    response: {
      error,
      code: isOverridable ? GROUP_BLOCK_WARNING_CODE : conflict.code,
      warning,
      canOverride: isOverridable,
    },
  });
}

// ─── Hotel constants (actualizar con datos reales del hotel) ─────────────────
const HOTEL_NAME    = "Maran Suites & Towers";
const HOTEL_ADDRESS = "Alameda de la Federación 698, Paraná, Entre Ríos";
const HOTEL_PHONE   = "+54 (0343) 503-8070";

const HOTEL_EMAIL   = "recepcion@maran.com.ar";
const HOTEL_CUIT    = "33-68110008-9";
const HOTEL_WEB     = "www.maran.com.ar";
const PRIMARY_COLOR = "#1a4f8a";

function fmtDatePdf(d: string | null | undefined): string {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}
function fmtMoneyPdf(v: any): string {
  const n = parseFloat(String(v ?? 0));
  return `$ ${n.toLocaleString("es-AR", { minimumFractionDigits: 2 })}`;
}
function extractPackageName(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const match = notes.match(/\[?\s*Paquete\s*:\s*([^\]\n]+?)(?:\]|$)/i);
  return match?.[1]?.trim() || null;
}
function nightCount(checkIn: string, checkOut: string): number {
  return Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000);
}
const normalizeDate = (date: string) => date;

export function registerReservationsRoutes(app: Express) {
  registerGroupAccountRoutes(app);
  // Release counters are server-owned; relinking preserves persisted values.
  app.use("/api/payments",(req,_res,next)=>{
    if(req.body&&typeof req.body==='object')for(const field of ['invoiceData','invoiceRef']){
      const value=req.body[field];
      try {const ref=typeof value==='string'?JSON.parse(value):value;if(ref&&typeof ref==='object'&&!Array.isArray(ref)){const {fundingReleases,reapplications,...safe}=ref;req.body[field]=typeof value==='string'?JSON.stringify(safe):safe;}}catch{/* Existing validation reports malformed references. */}
    }
    next();
  });

  registerNightlyPricingRoutes(app);
  registerGuestStayRoutes(app);
  registerManualChargeActionRoutes(app);

  // ── PDF confirmation download ───────────────────────────────────────────────
  app.get("/api/reservations/:id/confirmation-pdf", requireAuth, handleConfirmationPdf);

  // Reservations
  app.get("/api/reservations", async (req, res) => {
    try {
      const { dateFrom, dateTo, dateMode, dateField, search, statuses, limit } = req.query;
      const parsedStatuses = statuses
        ? String(statuses).split(",").map(s => s.trim()).filter(Boolean)
        : undefined;
      const parsedLimit = limit ? parseInt(String(limit), 10) : undefined;
      const reservationList = await storage.getReservations({
        dateFrom: dateFrom as string | undefined,
        dateTo: dateTo as string | undefined,
        dateMode: dateMode as string | undefined,
        dateField: dateField as string | undefined,
        search: search ? String(search) : undefined,
        statuses: parsedStatuses,
        limit: parsedLimit && !isNaN(parsedLimit) ? parsedLimit : undefined,
      });
      res.json(reservationList);
    } catch (error) {
      res.status(500).json({ error: "Error fetching reservations" });
    }
  });

  app.get("/api/reservations/recent", async (req, res) => {
    try {
      const reservationList = await storage.getRecentReservations(5);
      res.json(reservationList);
    } catch (error) {
      res.status(500).json({ error: "Error fetching recent reservations" });
    }
  });

  app.get("/api/reservations/check-in", async (req, res) => {
    try {
      const reservationList = await storage.getReservationsForCheckIn();
      res.json(reservationList);
    } catch (error) {
      res.status(500).json({ error: "Error fetching check-in reservations" });
    }
  });

  app.get("/api/reservations/check-ins-by-date", async (req, res) => {
    try {
      const { date } = req.query;
      if (!date || typeof date !== "string") {
        return res.status(400).json({ error: "Date parameter required" });
      }
      const reservationList = await storage.getCheckInsByDate(date);
      res.json(reservationList);
    } catch (error) {
      res.status(500).json({ error: "Error fetching check-ins by date" });
    }
  });

  app.get("/api/reservations/check-out", async (req, res) => {
    try {
      const reservationList = await storage.getReservationsForCheckOut();
      res.json(reservationList);
    } catch (error) {
      res.status(500).json({ error: "Error fetching check-out reservations" });
    }
  });

  app.get("/api/reservations/generate-code", async (req, res) => {
    try {
      const code = storage.generateReservationCode();
      res.json({ code });
    } catch (error) {
      res.status(500).json({ error: "Error generating reservation code" });
    }
  });

  // DEBE ir antes de /:id para que Express no la capture como id="check-adjacent"
  app.get("/api/reservations/check-adjacent", requireAuth, async (req, res) => {
    try {
      const { roomId, date, direction } = req.query as { roomId: string; date: string; direction: "before" | "after" };
      if (!roomId || !date || !direction) {
        return res.status(400).json({ error: "roomId, date y direction son requeridos" });
      }
      const all = await storage.getReservations();
      const found = all.find(r => {
        if (r.roomId !== roomId) return false;
        if (["cancelled", "checked_out", "no_show"].includes(r.status)) return false;
        if (direction === "before") return r.checkOutDate === date;
        return r.checkInDate === date;
      });
      res.json(found || null);
    } catch (error) {
      console.error("check-adjacent error:", error);
      res.status(500).json({ error: "Error al consultar reservas adyacentes" });
    }
  });

  // ─── No-shows: reservas confirmadas/pendientes con check-in ya pasado ─────────
  // DEBE ir antes de /:id para evitar colisión de rutas
  app.get("/api/reservations/no-shows", requireAuth, async (req, res) => {
    try {
      const today = getArgentinaToday();
      const rows = await db.execute(sql`
        SELECT
          r.*,
          row_to_json(g.*) AS guest,
          row_to_json(rm.*) AS room,
          row_to_json(rt.*) AS room_type
        FROM reservations r
        LEFT JOIN guests g ON g.id = r.guest_id
        LEFT JOIN rooms rm ON rm.id = r.room_id
        LEFT JOIN room_types rt ON rt.id = r.room_type_id
        WHERE r.status IN ('confirmed','pending','tentative')
          AND r.check_in_date < ${today}
        ORDER BY r.check_in_date ASC
      `);
      res.json(rows.rows);
    } catch (error: any) {
      console.error("[no-shows] Error:", error?.message);
      res.status(500).json({ error: "Error al obtener no-shows" });
    }
  });

  // POST /api/reservations/:id/no-show  — cierra la reserva como no-show
  // withCharge=true → el cobro ya fue gestionado por el cliente (PrefacturaDialog);
  //                    aquí solo se marca el status y se libera la habitación.
  // withCharge=false → cierre sin cobro: ídem pero además registra nota.
  app.post("/api/reservations/:id/no-show", requireAuth, async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) return res.status(404).json({ error: "Reserva no encontrada" });

      const allowedStatuses = ["confirmed", "pending", "tentative", "no_show"];
      if (!allowedStatuses.includes(reservation.status)) {
        return res.status(400).json({
          error: `La reserva no puede marcarse como no-show desde el estado '${reservation.status}'.`,
        });
      }

      const { withCharge = false } = req.body as { withCharge?: boolean };
      const operador = (req as any).user?.fullName || (req as any).user?.username || "Sistema";

      // Marcar la reserva como no_show
      await storage.updateReservation(req.params.id, { status: "no_show" } as any);

      // Liberar la habitación → dirty (estaba reservada, no se usó)
      if (reservation.roomId) {
        await storage.updateRoom(reservation.roomId, { status: "dirty" });
      }

      // Registrar en el changelog
      try {
        await db.insert(reservationChangelog).values({
          reservationId: req.params.id,
          operador,
          tipo: "estado",
          descripcion: withCharge
            ? "No-show cerrado con cobro de penalidad"
            : "No-show cerrado sin cobro",
        });
      } catch { /* non-fatal */ }

      res.json({ ok: true, withCharge });
    } catch (error: any) {
      console.error("[no-show] Error:", error?.message);
      res.status(500).json({ error: error?.message || "Error al procesar no-show" });
    }
  });

  app.get("/api/reservations/:id", async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) {
        return res.status(404).json({ error: "Reservation not found" });
      }
      res.json(reservation);
    } catch (error) {
      res.status(500).json({ error: "Error fetching reservation" });
    }
  });

  app.post("/api/reservations", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    try {
      const stayDetailsInput = req.body.stayDetailsInput;
      delete req.body.stayDetailsInput;
      delete req.body.stayDetails;
      if (stayDetailsInput !== undefined && (!staySelectionRequestSchema.safeParse(stayDetailsInput).success || stayDetailsInput.guestId !== req.body.guestId || stayDetailsInput.version !== 0)) return res.status(400).json({ error: "Revisá los familiares, vehículos y mascotas seleccionados para el titular." });
      const contextGroupId = req.body.contextGroupId as string | undefined;
      const overrideTentativeGroupWarning = req.body.overrideTentativeGroupWarning === true;
      delete req.body.contextGroupId;
      delete req.body.overrideTentativeGroupWarning;
      const numericFields = ["baseRatePerNight", "finalRatePerNight", "totalRoomAmount", "discountValue", "earlyCheckInCharge", "lateCheckOutCharge"];
      for (const field of numericFields) {
        if (req.body[field] === "") {
          req.body[field] = null;
        } else if (req.body[field] === undefined) {
          delete req.body[field];
        }
      }
      const nullableStringFields = ["ratePlanId", "companyId", "bedTypeId", "bedTypeNotes", "earlyCheckInTime", "lateCheckOutTime", "notes", "otaChannelId", "externalReservationId"];
      for (const field of nullableStringFields) {
        if (req.body[field] === "") {
          req.body[field] = null;
        }
      }

      const data = {
        ...req.body,
        reservationCode: req.body.reservationCode || storage.generateReservationCode(),
        createdAt: new Date(),
        lastModifiedBy: (req.user as any)?.id || null,
      };
      const rateError = getReservationRateValidationError(data.finalRatePerNight, data.specialRateReason);
      if (rateError) return res.status(400).json({ error: rateError });
      if (data.specialRateReason !== undefined && data.specialRateReason !== null) {
        data.specialRateReason = String(data.specialRateReason).trim();
      }
      data.notes = normalizeZeroRateNotes(data.notes, data.finalRatePerNight, data.specialRateReason);

      const selectedRoom = data.roomId ? await storage.getRoom(data.roomId) : null;
      if (!selectedRoom || selectedRoom.isActive === false) return res.status(400).json({ error: "Seleccioná una habitación existente y activa para guardar la reserva." });

      // Date integrity check — checkout must be strictly after checkin
      if (data.checkInDate && data.checkOutDate && data.checkOutDate <= data.checkInDate) {
        return res.status(400).json({ error: "La fecha de egreso debe ser posterior a la de ingreso." });
      }

      if (data.roomId && data.checkInDate && data.checkOutDate) {
        const hasConflict = await storage.checkOverbooking(
          data.roomId,
          data.checkInDate,
          data.checkOutDate
        );
        if (hasConflict) {
          const room = await storage.getRoom(data.roomId);
          return res.status(409).json({
            error: `La habitación ${room?.roomNumber || data.roomId} ya tiene una reserva en esas fechas.`,
          });
        }
      }
      if (data.roomTypeId && data.checkInDate && data.checkOutDate &&
          !["cancelled", "checked_out", "no_show"].includes(data.status)) {
        await assertGroupInventoryForReservation({
          roomTypeId: data.roomTypeId,
          checkInDate: data.checkInDate,
          checkOutDate: data.checkOutDate,
          contextGroupId,
          override: overrideTentativeGroupWarning,
          hasSpecificRoom: isOperationalInventoryRoom(selectedRoom) && selectedRoom.roomTypeId === data.roomTypeId && !["maintenance", "oos"].includes(selectedRoom.status),
        });
      }

      data._inventoryContextGroupId = contextGroupId;
      data._inventoryOverrideTentativeGroupWarning = overrideTentativeGroupWarning;
      const reservation = await storage.createReservation(data, async (reservation) => {
        if (stayDetailsInput) {
          const details = await saveStayDetails(reservation.id, stayDetailsInput);
          reservation.numberOfGuests = details.numberOfGuests;
          const { numberOfGuests: _count, companionCount: _companions, ...snapshot } = details;
          reservation.stayDetails = snapshot;
        }

        // Keep the durable reservation history as the source for rate chronology.
        // Only record an initial assignment when the create request supplied a
        // real rate; imports with no rate do not get a misleading event.
        const initialRateEvent = getReservationRateAuditEvent(
          null, data.finalRatePerNight, true,
        );
        if (initialRateEvent) {
          const operador = (req as any).user?.fullName || (req as any).user?.username || "Sistema";
          await db.insert(reservationChangelog).values({
            reservationId: reservation.id,
            operador,
            tipo: initialRateEvent.tipo,
            descripcion: initialRateEvent.descripcion,
          });

        }

        const today = new Date().toISOString().split("T")[0];
        if (data.earlyCheckIn && data.earlyCheckInCharge && parseFloat(data.earlyCheckInCharge) > 0) {
          await storage.createCharge({
            reservationId: reservation.id,
            description: `Early Check-in ${data.earlyCheckInTime || ""}`.trim(),
            amount: data.earlyCheckInCharge,
            date: today,
            category: "otros",
          });
        }
        if (data.lateCheckOut && data.lateCheckOutCharge && parseFloat(data.lateCheckOutCharge) > 0) {
          await storage.createCharge({
            reservationId: reservation.id,
            description: `Late Check-out ${data.lateCheckOutTime || ""}`.trim(),
            amount: data.lateCheckOutCharge,
            date: today,
            category: "otros",
          });
        }

      });
      // Fire confirmation email if created as "confirmed"
      if (data.status === "confirmed") {
        sendConfirmationEmail(reservation.id).catch(e => console.error("[email] create confirmation trigger:", e));
      }

      // Generar alertas de hospitalidad para reservas con check-in HOY
      if (reservation.guestId && reservation.checkInDate) {
        const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
        if (reservation.checkInDate === todayStr) {
          generateSameDayHospitalityAlerts(reservation.id, reservation.guestId, reservation.roomId ?? null).catch(
            (e) => console.error("[hospitality] same-day alert error:", e)
          );
        }
      }

      res.status(201).json(reservation);
    } catch (error: any) {
      const detail = error?.message || String(error);
      console.error("Error creating reservation:", detail);
      res.status(error?.statusCode || 500).json(error?.response || { error: detail || "Error creating reservation" });
    }
  });

  app.patch("/api/reservations/:id", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    delete req.body.stayDetails;
    delete req.body.stayDetailsInput;
    try {
      const preparationAck=req.body.acknowledgeHousekeepingPreparation;
      delete req.body.acknowledgeHousekeepingPreparation;
      delete req.body.housekeepingPreparation;
      delete req.body.housekeepingBedPreparation;
      const requestedContextGroupId = req.body.contextGroupId as string | undefined;
      const overrideTentativeGroupWarning = req.body.overrideTentativeGroupWarning === true;
      delete req.body.contextGroupId;
      delete req.body.overrideTentativeGroupWarning;
      const existing = await storage.getReservation(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: "Reservation not found" });
      }
      const preparationWarning=preparationMoveWarning(existing.housekeepingPreparation??null,existing.roomId,req.body.roomId,preparationAck);
      if (changesAccommodation(existing, req.body) && !await canEditAccommodation(req.user!)) {
        return res.status(403).json({ error: "No tenés permiso para editar tarifas y noches de alojamiento. Solicitá la habilitación individual a un administrador." });
      }
      if(preparationWarning)return res.status(409).json(preparationWarning);
      // The persisted link is authoritative. Generic reservation editors do not
      // send contextGroupId, and without it an extension is counted once inside
      // the confirmed group block and again as unrelated demand.
      const linkedGroupId = (existing as any).groupId as string | undefined;
      if (requestedContextGroupId && linkedGroupId && requestedContextGroupId !== linkedGroupId) {
        return res.status(409).json({ error: "La reserva pertenece a otro grupo." });
      }
      if (requestedContextGroupId && !linkedGroupId) {
        return res.status(409).json({ error: "La reserva no está vinculada al grupo indicado." });
      }
      const contextGroupId = linkedGroupId;
      const hasRate = Object.prototype.hasOwnProperty.call(req.body, "finalRatePerNight");
      const hasReason = Object.prototype.hasOwnProperty.call(req.body, "specialRateReason");
      const effectiveRate = hasRate ? req.body.finalRatePerNight : existing.finalRatePerNight;
      const effectiveReason = hasReason
        ? (req.body.specialRateReason == null ? "" : String(req.body.specialRateReason).trim())
        : String(existing.specialRateReason ?? "").trim();
      const rateError = hasRate && (req.body.finalRatePerNight === null || req.body.finalRatePerNight === "")
        ? "La tarifa asignada por noche no puede quedar vacía."
        : getReservationRateValidationError(effectiveRate, effectiveReason, {allowZeroWithoutReason:!!linkedGroupId});
      if (rateError) return res.status(400).json({ error: rateError });
      if (hasReason) {
        req.body.specialRateReason = effectiveReason || null;
      }
      req.body.notes = normalizeZeroRateNotes(
        req.body.notes !== undefined ? req.body.notes : existing.notes,
        effectiveRate,
        effectiveReason,
      );
      if (isReservationLocked(existing)) {
        return res.status(403).json({ error: "No se puede modificar una reserva cerrada de días anteriores" });
      }

      req.body.lastModifiedBy = (req.user as any)?.id || null;
      delete req.body.createdAt;
      delete req.body.id;

      if (!req.body.roomId || req.body.roomId === "") delete req.body.roomId;
      if (!req.body.roomTypeId || req.body.roomTypeId === "") delete req.body.roomTypeId;
      if (!req.body.guestId || req.body.guestId === "") delete req.body.guestId;
      // "cancelled" must go through POST /api/reservations/:id/cancel (requires reason + audit log)
      if (req.body.status === "cancelled") {
        return res.status(400).json({
          error: "Para anular una reserva usá el botón 'Anular Reserva'. Eso requiere un motivo y queda registrado en el historial.",
        });
      }
      const VALID_STATUSES = ["tentative", "pending", "confirmed", "checked_in", "checked_out", "no_show"];
      if (req.body.status !== undefined && !VALID_STATUSES.includes(req.body.status)) delete req.body.status;

      const numericFields = ["baseRatePerNight", "finalRatePerNight", "totalRoomAmount", "discountValue", "earlyCheckInCharge", "lateCheckOutCharge"];
      if (Object.prototype.hasOwnProperty.call(req.body, "finalRatePerNight") &&
        (req.body.finalRatePerNight === "" || req.body.finalRatePerNight === null)) {
        return res.status(400).json({ error: "La tarifa asignada por noche no puede quedar vacía." });
      }
      for (const field of numericFields) {
        if (req.body[field] === "") {
          req.body[field] = null;
        } else if (req.body[field] === undefined) {
          delete req.body[field];
        }
      }
      const nullableStringFields = ["ratePlanId", "companyId", "bedTypeId", "bedTypeNotes", "earlyCheckInTime", "lateCheckOutTime", "notes", "otaChannelId", "externalReservationId"];
      for (const field of nullableStringFields) {
        if (req.body[field] === "") {
          req.body[field] = null;
        }
      }

      // Auto-recalculate totalRoomAmount if nights change but totalRoomAmount wasn't explicitly sent
      // This fixes planning drag-and-drop which only sends roomId/checkInDate/checkOutDate/nights
      if (existing.pricingScheme !== "nightly_v1" && req.body.nights !== undefined && req.body.totalRoomAmount === undefined) {
        const newNights = Number(req.body.nights);
        const rate = parseFloat(existing.finalRatePerNight || "0");
        if (!isNaN(newNights) && newNights > 0 && rate > 0) {
          // El voucher descuenta una vez del total, no por noche — si la
          // reserva ya tiene uno aplicado, el recálculo automático (drag &
          // drop en planning) no debe hacerlo desaparecer del total.
          const existingVoucherAmount = parseFloat(existing.voucherAppliedAmount || "0");
          req.body.totalRoomAmount = Math.max(0, rate * newNights - existingVoucherAmount).toFixed(2);
        }
      }

      const finalRoomId = req.body.roomId || existing.roomId;
      const finalRoomTypeId = req.body.roomTypeId || existing.roomTypeId;
      const finalCheckIn = req.body.checkInDate || existing.checkInDate;
      const finalCheckOut = req.body.checkOutDate || existing.checkOutDate;

      // Date integrity check — checkout must be strictly after checkin
      if (finalCheckIn && finalCheckOut && finalCheckOut <= finalCheckIn) {
        return res.status(400).json({ error: "La fecha de egreso debe ser posterior a la de ingreso." });
      }

      const roomChanged = req.body.roomId && req.body.roomId !== existing.roomId;
      const roomTypeChanged = req.body.roomTypeId && req.body.roomTypeId !== existing.roomTypeId;
      const datesChanged = (req.body.checkInDate && req.body.checkInDate !== existing.checkInDate) ||
                           (req.body.checkOutDate && req.body.checkOutDate !== existing.checkOutDate);
      if (roomChanged || datesChanged) {
        const hasConflict = await storage.checkOverbooking(
          finalRoomId,
          finalCheckIn,
          finalCheckOut,
          req.params.id
        );
        if (hasConflict) {
          const room = await storage.getRoom(finalRoomId);
          return res.status(409).json({
            error: `La habitación ${room?.roomNumber || finalRoomId} ya tiene una reserva en esas fechas.`,
          });
        }
      }
      const finalStatus = req.body.status || existing.status;
      const statusChanged = req.body.status && req.body.status !== existing.status;
      if ((roomChanged || roomTypeChanged || datesChanged || statusChanged) &&
          finalRoomTypeId && finalCheckIn && finalCheckOut &&
          !["cancelled", "checked_out", "no_show"].includes(finalStatus)) {
        const inventoryRoom = finalRoomId ? await storage.getRoom(finalRoomId) : null;
        await assertGroupInventoryForReservation({
          roomTypeId: finalRoomTypeId,
          checkInDate: finalCheckIn,
          checkOutDate: finalCheckOut,
          excludeReservationId: req.params.id,
          contextGroupId,
          override: overrideTentativeGroupWarning,
          hasSpecificRoom: !!inventoryRoom && isOperationalInventoryRoom(inventoryRoom) && inventoryRoom.roomTypeId === finalRoomTypeId && !["maintenance", "oos"].includes(inventoryRoom.status),
        });
      }
      req.body._inventoryContextGroupId = contextGroupId;
      req.body._inventoryOverrideTentativeGroupWarning = overrideTentativeGroupWarning;

      // Bloqueo adicional: no permitir mover una reserva checked_in a una habitación ocupada
      if (existing.status === "checked_in" && roomChanged) {
        const destRoom = await storage.getRoom(finalRoomId);
        if (destRoom?.status === "occupied") {
          return res.status(409).json({
            error: `No se puede mover la reserva: la habitación ${destRoom.roomNumber} ya tiene un huésped alojado (ocupada).`,
          });
        }
      }

      const fmtDate = (d: string) => {
        if (!d) return d;
        const parts = d.split("T")[0].split("-");
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      };
      const statusLabels: Record<string, string> = {
        tentative: "Tentativa", pending: "Pendiente", confirmed: "Confirmada",
        checked_in: "Check-in realizado", checked_out: "Check-out realizado", cancelled: "Cancelada",
        no_show: "No show",
      };
      const cambios: { tipo: string; descripcion: string }[] = [];
      if (req.body.checkInDate && req.body.checkInDate !== existing.checkInDate) {
        cambios.push({ tipo: "fecha", descripcion: `Check-in modificado: ${fmtDate(existing.checkInDate)} → ${fmtDate(req.body.checkInDate)}` });
      }
      if (req.body.checkOutDate && req.body.checkOutDate !== existing.checkOutDate) {
        cambios.push({ tipo: "fecha", descripcion: `Check-out modificado: ${fmtDate(existing.checkOutDate)} → ${fmtDate(req.body.checkOutDate)}` });
      }
      const roomChanging = req.body.roomId && req.body.roomId !== existing.roomId;
      if (roomChanging) {
        const oldRoom = await storage.getRoom(existing.roomId);
        const newRoom = await storage.getRoom(req.body.roomId);
        cambios.push({ tipo: "habitacion", descripcion: `Habitación cambiada: ${oldRoom?.roomNumber || existing.roomId} → ${newRoom?.roomNumber || req.body.roomId}` });
        // For in-house moves (checked_in), persist the original room number atomically
        // so planning can display the "moved from" indicator.
        if (existing.status === "checked_in" && !existing.movedFromRoomNumber && oldRoom) {
          req.body.movedFromRoomNumber = oldRoom.roomNumber;
        }
      }
      if (req.body.status && req.body.status !== existing.status) {
        cambios.push({ tipo: "estado", descripcion: `Estado: ${statusLabels[existing.status] || existing.status} → ${statusLabels[req.body.status] || req.body.status}` });
      }
      // finalRatePerNight is the assigned room rate used by the folio. A
      // base-rate-only import/update is not enough evidence of a guest rate
      // change and must not create a misleading chronology entry.
      const rateWasExplicitlyChanged = req.body.finalRatePerNight !== undefined;
      if (rateWasExplicitlyChanged) {
        const rateEvent = getReservationRateAuditEvent(
          existing.finalRatePerNight,
          req.body.finalRatePerNight,
        );
        if (rateEvent) cambios.push(rateEvent);
      }
      if (req.body.guestId && req.body.guestId !== existing.guestId) {
        cambios.push({ tipo: "huesped", descripcion: `Huésped titular cambiado` });
      }
      if (req.body.notes !== undefined && req.body.notes !== existing.notes) {
        cambios.push({ tipo: "notas", descripcion: `Notas actualizadas` });
      }

      const reservation = await storage.updateReservation(req.params.id, {...req.body,_housekeepingPreparationAck:preparationAck,_housekeepingPreparationActor:req.user?.username||"Sistema"} as any);
      if (!reservation) {
        return res.status(404).json({ error: "Reservation not found" });
      }

      // Movimiento in-house: si la reserva estaba checked_in y cambió de habitación,
      // actualizar el estado de las habitaciones: vieja → dirty, nueva → occupied.
      if (roomChanging && existing.status === "checked_in") {
        try {
          if (existing.roomId) {
            await storage.updateRoom(existing.roomId, { status: "dirty" });
          }
          if (req.body.roomId) {
            await storage.updateRoom(req.body.roomId, { status: "occupied" });
          }
          console.log(`[room-move] In-house move: hab ${existing.roomId} → dirty, hab ${req.body.roomId} → occupied`);
        } catch (moveErr: any) {
          console.warn(`[room-move] Error actualizando estado de habitaciones (non-fatal): ${moveErr?.message}`);
        }
      }

      // Recalcular cargos repetitivos si cambiaron las noches
      const oldNights = Number(existing.nights);
      const newNights = Number(reservation.nights);
      if (newNights > 0 && newNights !== oldNights) {
        try {
          await withReservationFinancialLock(req.params.id, async () => {
          // Unit identities already used by a document must retain their amount and count.
          const recurringRows = await db.execute(
            sql`SELECT c.id, c.description, c.unit_amount FROM charges c WHERE c.reservation_id = ${req.params.id} AND c.is_recurring = true AND c.status = 'active' AND c.unit_amount IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM sales_invoices si WHERE si.reserva_id = c.reservation_id
                AND (COALESCE(si.source_charge_ids::text,'') LIKE ('%charge-unit:' || c.id || ':%')
                  OR COALESCE(si.source_charge_amounts::text,'') LIKE ('%charge-unit:' || c.id || ':%')))`
          );
          for (const rc of recurringRows.rows as any[]) {
            const newAmount = (parseFloat(rc.unit_amount) * newNights).toFixed(2);
            const baseDesc = (rc.description as string).replace(/\s*\(x\d+\)$/, "").trim();
            const newDesc = `${baseDesc} (x${newNights})`;
            await db.execute(sql`UPDATE charges SET amount = ${newAmount}, description = ${newDesc} WHERE id = ${rc.id}`);
          }
          });
        } catch (rcErr: any) {
          console.warn("[recurring-charges] recalculate failed (non-fatal):", rcErr?.message);
        }
      }

      if (cambios.length > 0) {
        const operador = (req as any).user?.fullName || (req as any).user?.username || "Sistema";
        for (const cambio of cambios) {
          try {
            await db.insert(reservationChangelog).values({
              reservationId: req.params.id,
              operador,
              tipo: cambio.tipo,
              descripcion: cambio.descripcion,
            });
          } catch (clErr: any) {
            console.warn("[changelog] insert failed (non-fatal):", clErr?.message);
          }
        }
      }

      const today = new Date().toISOString().split("T")[0];
      if (req.body.earlyCheckIn && req.body.earlyCheckInCharge && parseFloat(req.body.earlyCheckInCharge) > 0 && !existing.earlyCheckIn) {
        await storage.createCharge({
          reservationId: reservation.id,
          description: `Early Check-in ${req.body.earlyCheckInTime || ""}`.trim(),
          amount: req.body.earlyCheckInCharge,
          date: today,
          category: "otros",
        });
      }
      if (req.body.lateCheckOut && req.body.lateCheckOutCharge && parseFloat(req.body.lateCheckOutCharge) > 0 && !existing.lateCheckOut) {
        await storage.createCharge({
          reservationId: reservation.id,
          description: `Late Check-out ${req.body.lateCheckOutTime || ""}`.trim(),
          amount: req.body.lateCheckOutCharge,
          date: today,
          category: "otros",
        });
      }

      await audit(req, "update", "reservations",
        `Reserva ${existing.reservationCode} modificada`,
        { entityType: "reservation", entityId: req.params.id, details: cambios.length > 0 ? { cambios } : undefined }
      );
      // Fire confirmation email when status transitions to "confirmed"
      if (req.body.status === "confirmed" && existing.status !== "confirmed") {
        sendConfirmationEmail(req.params.id).catch(e => console.error("[email] confirmation trigger error:", e));
      }
      res.json(reservation);
    } catch (error: any) {
      console.error("Error updating reservation:", error?.message || error);
      res.status(error?.statusCode || 500).json(error?.response || { error: "Error updating reservation" });
    }
  });

  // Duplicate reservation endpoint
  app.post("/api/reservations/:id/duplicate", async (req, res) => {
    try {
      const original = await storage.getReservation(req.params.id);
      if (!original) {
        return res.status(404).json({ error: "Reservation not found" });
      }

      const { checkInDate, checkOutDate, roomId } = req.body;

      if (!checkInDate || !checkOutDate) {
        return res.status(400).json({ error: "Check-in and check-out dates are required" });
      }

      const normalizeDate = (dateStr: string): string => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
        const d = new Date(dateStr);
        return d.toISOString().split('T')[0];
      };

      const normalizedCheckIn = normalizeDate(checkInDate);
      const normalizedCheckOut = normalizeDate(checkOutDate);

      const checkIn = new Date(normalizedCheckIn + 'T00:00:00Z');
      const checkOut = new Date(normalizedCheckOut + 'T00:00:00Z');

      if (checkOut <= checkIn) {
        return res.status(400).json({ error: "La fecha de salida debe ser posterior a la entrada" });
      }

      const nights = Math.round(
        (checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24)
      );

      if (nights <= 0) {
        return res.status(400).json({ error: "La reserva debe tener al menos 1 noche" });
      }

      const finalRoomId = roomId || original.roomId;
      const room = await storage.getRoom(finalRoomId);

      const blockingStatuses = ["tentative", "pending", "reserved", "confirmed", "web_checkin", "checked_in"];
      const allReservations = await storage.getReservations();
      const overlapping = allReservations.filter(r => {
        if (r.id === original.id) return false;
        if (r.roomId !== finalRoomId) return false;
        if (!blockingStatuses.includes(r.status)) return false;

        const rCheckIn = new Date(normalizeDate(r.checkInDate) + 'T00:00:00Z');
        const rCheckOut = new Date(normalizeDate(r.checkOutDate) + 'T00:00:00Z');

        return !(checkOut <= rCheckIn || checkIn >= rCheckOut);
      });

      if (overlapping.length > 0) {
        return res.status(400).json({
          error: `La habitacion ${room?.roomNumber || finalRoomId} ya tiene una reserva en esas fechas`
        });
      }
      const duplicateRoomTypeId = room?.roomTypeId || original.roomTypeId;
      await assertGroupInventoryForReservation({
        roomTypeId: duplicateRoomTypeId,
        checkInDate: normalizedCheckIn,
        checkOutDate: normalizedCheckOut,
        override: req.body.overrideTentativeGroupWarning === true,
        hasSpecificRoom: !!finalRoomId,
      });

      const newCode = storage.generateReservationCode();

      const duplicated = await storage.createReservation({
        reservationCode: newCode,
        guestId: original.guestId,
        companyId: original.companyId || null,
        roomTypeId: duplicateRoomTypeId,
        roomId: finalRoomId,
        ratePlanId: original.ratePlanId,
        checkInDate: normalizedCheckIn,
        checkOutDate: normalizedCheckOut,
        nights,
        baseRatePerNight: original.baseRatePerNight,
        discountType: original.discountType,
        discountValue: original.discountValue,
        finalRatePerNight: original.finalRatePerNight,
        totalRoomAmount: (parseFloat(original.finalRatePerNight || "0") * nights).toFixed(2),
        status: "confirmed",
        source: original.source,
        otaChannelId: original.otaChannelId,
        externalReservationId: null,
        numberOfGuests: original.numberOfGuests,
        notes: `Duplicada de ${original.reservationCode}`,
        createdAt: new Date(),
        lastModifiedBy: null,
      });

      res.status(201).json(duplicated);
    } catch (error) {
      res.status(500).json({ error: "Error duplicating reservation" });
    }
  });

  app.delete("/api/reservations/:id", async (req, res) => {
    return res.status(405).json({
      error: "Las reservas no pueden eliminarse. Use POST /api/reservations/:id/cancel para anular con motivo.",
    });
  });

  // Check-in endpoint
  app.post("/api/reservations/:id/check-in", requireAuth, async (req, res) => {
    let phase = "validation";
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) {
        return res.status(404).json({ error: "Reservation not found" });
      }

      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      const checkInDate = reservation.checkInDate;
      const todayMs = new Date(today + "T12:00:00").getTime();
      const ciMs = new Date(checkInDate + "T12:00:00").getTime();
      const diffDays = Math.round((ciMs - todayMs) / (1000 * 60 * 60 * 24));

      if (diffDays > 0) {
        return res.status(400).json({ error: `No se puede hacer check-in en fecha futura. La reserva es para el ${formatDisplayDate(checkInDate)} y hoy es ${formatDisplayDate(today)}.` });
      }

      if (diffDays < 0) {
        const { motivo } = req.body || {};
        if (!motivo || String(motivo).trim() === "") {
          return res.status(400).json({
            error: "CHECK_IN_RETROACTIVO",
            message: `La fecha de check-in es ${formatDisplayDate(checkInDate)}. Para registrar con fecha pasada, ingrese un motivo.`,
            requiresMotivo: true,
          });
        }
        db.insert(reservationChangelog).values({
          reservationId: req.params.id,
          fecha: new Date(),
          operador: (req as any).user?.username || "sistema",
          tipo: "checkin_retroactivo",
          descripcion: `Check-in retroactivo registrado el ${formatDisplayDate(today)} para fecha ${formatDisplayDate(checkInDate)}. Motivo: ${String(motivo).trim()}`,
        }).catch((e) => console.warn("changelog insert failed (non-fatal):", e?.message));
      }

      const room = await storage.getRoom(reservation.roomId);
      if (!room) {
        return res.status(400).json({ error: "Habitación no encontrada" });
      }

      if (!isOperationalInventoryRoom(room)) {
        return res.status(400).json({
          code: "CHECK_IN_REQUIRES_REAL_ROOM",
          error: "Primero debe asignar la reserva a una habitación real para realizar el check-in.",
        });
      }

      // Fuera de servicio: bloquear siempre
      if (room.status === "oos") {
        return res.status(400).json({ error: "La habitación está fuera de servicio" });
      }

      // Verificar si hay OTRA reserva en checked_in actualmente para esta habitación
      // (no usar room.status === "occupied" porque puede quedar desactualizado)
      const allRes = await storage.getReservations();
      const otherCheckedIn = allRes.find(
        r => r.id !== req.params.id && r.roomId === reservation.roomId && r.status === "checked_in"
      );
      if (otherCheckedIn) {
        const guestName = (otherCheckedIn as any).guest
          ? `${(otherCheckedIn as any).guest.lastName ?? ""} ${(otherCheckedIn as any).guest.firstName ?? ""}`.trim()
          : "Huésped desconocido";
        const checkOut = (otherCheckedIn as any).checkOutDate ?? "?";

        return res.status(400).json({
          error: `La habitación ${room.roomNumber} está ocupada por otro huésped. Registrá su checkout efectivo antes de ingresar otra estadía.`,
          detail: {reservationId:otherCheckedIn.id,reservationCode:(otherCheckedIn as any).reservationCode,guest:guestName,checkOut},
        });
      }

      phase = "reservation-status";
      await storage.updateReservation(req.params.id, { status: "checked_in" });
      phase = "room-status";
      await storage.updateRoom(reservation.roomId, { status: "occupied" });

      // Registrar cargo de alojamiento en el folio al hacer check-in
      try {
        const roomNum = room.roomNumber || req.params.id;
        const totalRoomAmt = parseFloat(reservation.totalRoomAmount || "0");
        const earlyCharge = parseFloat(reservation.earlyCheckInCharge || "0");
        const lateCharge = parseFloat(reservation.lateCheckOutCharge || "0");
        const nights = reservation.nights || 1;
        if (totalRoomAmt > 0) {
          await storage.addFolioCharge(
            "reservation",
            req.params.id,
            totalRoomAmt,
            `Alojamiento Hab. ${roomNum} (${nights} noche${nights !== 1 ? "s" : ""})`,
            "room",
            req.params.id,
            (req as any).user?.username,
          );
        }
        const recordedSupplements = earlyCharge > 0 || lateCharge > 0
          ? (await db.execute(sql`SELECT DISTINCT source_type FROM folio_movements
              WHERE source_type IN ('early_checkin','late_checkout')
                AND source_id IN (SELECT id FROM charges WHERE reservation_id=${req.params.id})`)).rows.map((r: any) => r.source_type)
          : [];
        if (earlyCharge > 0 && !recordedSupplements.includes("early_checkin")) {
          await storage.addFolioCharge(
            "reservation",
            req.params.id,
            earlyCharge,
            `Early Check-in${reservation.earlyCheckInTime ? " " + reservation.earlyCheckInTime + " hs" : ""}`,
            "room",
            req.params.id,
            (req as any).user?.username,
          );
        }
        if (lateCharge > 0 && !recordedSupplements.includes("late_checkout")) {
          await storage.addFolioCharge(
            "reservation",
            req.params.id,
            lateCharge,
            `Late Check-out${reservation.lateCheckOutTime ? " " + reservation.lateCheckOutTime + " hs" : ""}`,
            "room",
            req.params.id,
            (req as any).user?.username,
          );
        }
      } catch (e) { console.error("[Folio] Error registrando cargo alojamiento:", e); }

      phase = "hospitality";
      if (reservation.guestId) {
        const preferences = await storage.getActiveGuestPreferences(reservation.guestId);
        for (const pref of preferences) {
          const areaMap: Record<string, string[]> = {
            alimentacion: ["restaurant", "reception"],
            habitacion: ["housekeeping", "reception"],
            amenities: ["housekeeping"],
            servicio: ["reception"],
            fecha_especial: ["reception"],
            motivo_viaje: ["reception"],
            nota_interna: ["reception"],
            otro: ["reception"],
          };
          const targetAreas = areaMap[pref.category] || ["reception"];
          for (const area of targetAreas) {
            await storage.createHospitalityAlert({
              reservationId: req.params.id,
              guestId: reservation.guestId,
              preferenceId: pref.id,
              alertMessage: `${pref.title}: ${pref.description || pref.title}`,
              targetArea: area,
              priority: pref.priority as any,
            });
          }
          db.insert(stayNotes).values({
            id: randomUUID(),
            reservationId: req.params.id,
            guestId: reservation.guestId,
            category: pref.category as any,
            title: pref.title,
            description: pref.description || "",
            priority: pref.priority as any,
            visibleTo: pref.visibleTo || ["all"],
            isResolved: false,
            recordedBy: "sistema (check-in automático)",
            createdAt: new Date(),
          }).catch((e) => console.warn("stayNotes insert failed (non-fatal):", e?.message));
          if (pref.priority === "critical" || pref.priority === "high") {
            await storage.createNotification({
              type: "hospitality_alert",
              title: `⚠️ Alerta de hospitalidad - Hab. ${room.roomNumber}`,
              message: `${pref.title}: ${pref.description || ""}`,
              targetArea: "all" as any,
              relatedEntityType: "reservation",
              relatedEntityId: req.params.id,
              priority: pref.priority === "critical" ? "urgent" : "high",
            });
          }
        }
      }

      phase = "audit";
      const roomForAudit = await storage.getRoom(reservation.roomId);
      await audit(req, "update", "reservations",
        `Check-in: ${reservation.reservationCode} — Hab. ${roomForAudit?.roomNumber || reservation.roomId}`,
        { entityType: "reservation", entityId: req.params.id }
      );
      res.json({ success: true });
    } catch (error: any) {
      const businessStatus = Number(error?.statusCode);
      console.error("[check-in] failed", { reservationId: req.params.id, phase,
        code: error?.response?.code || error?.code || "CHECK_IN_FAILED" });
      if (businessStatus >= 400 && businessStatus < 500 && error?.response?.error) {
        return res.status(businessStatus).json(error.response);
      }
      res.status(500).json({ code: "CHECK_IN_FAILED", error: "No se pudo completar el check-in. Revisá el estado de la estadía antes de reintentar." });
    }
  });

  // Revertir check-in: reservation → confirmed, room → clean (solo mismo día)
  app.post("/api/reservations/:id/undo-checkin", requireAuth, async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) return res.status(404).json({ error: "Reserva no encontrada" });
      if (reservation.status !== "checked_in") {
        return res.status(400).json({ error: "La reserva no está en estado check-in" });
      }
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      if (reservation.checkInDate !== today) {
        return res.status(400).json({ error: "Solo se puede revertir el check-in el mismo día del ingreso" });
      }
      await storage.updateReservation(req.params.id, { status: "confirmed" });
      if (reservation.roomId) {
        await storage.updateRoom(reservation.roomId, { status: "clean" });
      }
      await audit(req, "update", "reservations",
        `Check-in revertido: ${reservation.reservationCode} — el huésped salió temporalmente`,
        { entityType: "reservation", entityId: req.params.id }
      );
      res.json({ success: true });
    } catch (error) {
      console.error("undo-checkin error:", error);
      res.status(500).json({ error: "Error al revertir el check-in" });
    }
  });

  app.get("/api/reservations/:id/checkout-reversal", requireAuth, requirePermission("sidebar:/check-in"), async (req, res) => {
    try {
      res.json(await checkoutReversalEligibility(req.params.id));
    } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
  });
  // Retomar alojamiento real; la cuenta financiera tiene su propio acceso.
  app.post("/api/reservations/:id/undo-checkout", requireAuth, requirePermission("sidebar:/check-in"), async (req, res) => {
    try { res.json(await reverseCheckout(req.params.id, req.user!, req.body.overrideTentativeGroupWarning === true)); }
    catch (error: any) { res.status(error.statusCode || 500).json(error.response || { error: error.message }); }
  });

  // Get reservation folio (charges summary)
  app.get("/api/reservations/:id/folio", requireAuth, async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) {
        return res.status(404).json({ error: "Reservation not found" });
      }

      const [chargesList, paymentsList, invoicesResult, reservedResult] = await Promise.all([
        storage.getCharges(req.params.id),
        storage.getPayments(req.params.id),
        db.execute(sql`
          SELECT id, tipo_comprobante, punto_venta, numero, monto_total, monto_acreditado, estado
          FROM sales_invoices
          WHERE reserva_id = ${req.params.id}
            AND tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB','cierre_habitacion')
            AND estado IN ('emitida','parcial','anulada')
        `),
        db.execute(sql`
          SELECT credit_reapplication_intent
          FROM sales_invoices
          WHERE reserva_id = ${req.params.id}
            AND estado IN ('autorizacion_pendiente','emitida')
            AND reconciliation_status IN ('pendiente','error','requiere_revision')
            AND credit_reapplication_intent IS NOT NULL
        `),
      ]);
      const operationalCharges = getOperationalReservationCharges(chargesList);
      const creditNoteAdjustments = chargesList.filter(isReservationCreditNoteAdjustment);
      const totalCharges = operationalCharges.reduce((sum, c) => sum + parseFloat(c.amount), 0);
      const activePayments = paymentsList.filter((p: any) => p.status !== "anulado");
      const totalPayments = activePayments.reduce((sum, p) => sum + parseFloat(p.amount), 0);
      const savedRoomTotal = parseFloat(reservation.totalRoomAmount || "0");
      const roomTotal = savedRoomTotal > 0
        ? savedRoomTotal
        : parseFloat(reservation.finalRatePerNight || "0") * (reservation.nights || 0);
      const grandTotal = roomTotal + totalCharges;
      const balance = grandTotal - totalPayments;
      const financialSummary = getReservationFinancialSummary(
        roomTotal,
        chargesList,
        paymentsList,
        invoicesResult.rows as any[],
      );
      const reservedReleasedCredit = (reservedResult.rows as any[]).reduce((sum, row) =>
        sum + (Array.isArray(row.credit_reapplication_intent?.payments)
          ? row.credit_reapplication_intent.payments.reduce((s: number, p: any) => s + (Number(p?.amount) || 0), 0)
          : 0), 0);
      financialSummary.availableReleasedCredit = Number(Math.max(
        0, financialSummary.availableReleasedCredit - reservedReleasedCredit,
      ).toFixed(2));
      financialSummary.releasedAvailableAdvance = financialSummary.availableReleasedCredit;
      // Documentation never cancels an unpaid amount, and an unavailable
      // fiscal allocation must never turn collected cash into a second debt.
      financialSummary.newCollectionNeeded = financialSummary.operationalFolioBalance;

      res.json({
        groupId: (reservation as any).groupId || null,
        groupName: (reservation as any).groupName || null,
        reservationCode: reservation.reservationCode,
        guestName: `${reservation.guest?.firstName} ${reservation.guest?.lastName}`,
        roomNumber: reservation.room?.roomNumber,
        checkInDate: reservation.checkInDate,
        checkOutDate: reservation.checkOutDate,
        nights: reservation.nights,
        roomRate: reservation.finalRatePerNight,
        roomTotal,
        pricingScheme: reservation.pricingScheme,
        nightlyPricing: reservation.nightlyPricing,
        pricingRevision: reservation.pricingRevision,
        accommodationNights: accommodationNights({ ...reservation, roomTotal }),
        charges: operationalCharges,
        fiscalAdjustments: creditNoteAdjustments,
        totalCharges,
        payments: paymentsList,
        totalPayments,
        grandTotal,
        balance,
        financialSummary,
      });
    } catch (error) {
      res.status(500).json({ error: "Error fetching folio" });
    }
  });

  // GET /api/reservations/:id/folio/pdf — Resumen de cuenta (PDF de cortesía)
  app.get("/api/reservations/:id/folio/pdf", requireAuth, async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) return res.status(404).json({ error: "Reserva no encontrada" });

      const [chargesList, paymentsList, config, invoicesResult] = await Promise.all([
        storage.getCharges(req.params.id),
        storage.getPayments(req.params.id),
        getBillingConfig(),
        db.execute(sql`
          SELECT id, tipo_comprobante, punto_venta, numero, fecha_emision, monto_total,
                 monto_acreditado, estado, nota_credito_id, cae
          FROM sales_invoices
          WHERE reserva_id = ${req.params.id}
            AND tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB','cierre_habitacion','NCA','NCB','NCC','NCT','NCM','NCMB')
            AND estado IN ('emitida','parcial','anulada')
          ORDER BY created_at ASC
        `),
      ]);
      const emittedInvoices = (invoicesResult.rows as any[]).map((r: any) => ({
        id: Number(r.id),
        tipo_comprobante: r.tipo_comprobante as string,
        punto_venta: Number(r.punto_venta),
        numero: Number(r.numero),
        fecha_emision: r.fecha_emision as string,
        monto_total: r.monto_total,
        monto_acreditado: r.monto_acreditado,
        estado: r.estado,
        nota_credito_id: r.nota_credito_id,
        cae: r.cae ?? null,
      }));

      // Fetch void adjustments from folio_movements (written when an NC voids a payment)
      let voidAdjustments: Array<{ description: string; date: string; amount: string }> = [];
      try {
        const folioRow = await db.execute(
          sql`SELECT id FROM folios WHERE entity_type = 'reservation' AND entity_id = ${req.params.id} LIMIT 1`
        );
        const folioRec = folioRow.rows?.[0] as any;
        if (folioRec) {
          const movRows = await db.execute(
            sql`SELECT description, amount, created_at FROM folio_movements WHERE folio_id = ${folioRec.id} AND type = 'void' ORDER BY created_at ASC`
          );
          voidAdjustments = (movRows.rows as any[]).map((r) => ({
            description: r.description as string,
            date: (r.created_at instanceof Date ? r.created_at : new Date(r.created_at))
              .toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }),
            amount: String(r.amount),
          }));
        }
      } catch (adjErr: any) {
        console.warn("[folio-pdf] could not load void adjustments (non-fatal):", adjErr?.message);
      }

      const activePayments = paymentsList.filter((p) => (p as any).status !== "anulado");
      const operationalCharges = getOperationalReservationCharges(chargesList);
      const roomTotal = parseFloat(reservation.totalRoomAmount || "0");
      const totalCharges = operationalCharges.reduce((s, c) => s + parseFloat(c.amount), 0);
      const grandTotal = roomTotal + totalCharges;
      const totalPayments = activePayments.reduce((s, p) => s + parseFloat(p.amount), 0);
      const balance = grandTotal - totalPayments;
      const netInvoiced = getNetReservationInvoicedTotal(emittedInvoices);
      const availableAdvance = getAvailableReservationAdvanceTotal(activePayments, emittedInvoices);
      const financialSummary = getReservationFinancialSummary(roomTotal, chargesList, paymentsList, emittedInvoices);

      const printedAt = formatArgentinaDateTime(new Date());

      const pdfBuf = await generarResumenCuentaPDF({
        reservationCode: reservation.reservationCode,
        guestName: `${reservation.guest?.firstName ?? ""} ${reservation.guest?.lastName ?? ""}`.trim(),
        roomNumber: reservation.room?.roomNumber ?? "",
        checkInDate: reservation.checkInDate,
        checkOutDate: reservation.checkOutDate,
        nights: reservation.nights ?? 1,
        roomRate: parseFloat(reservation.finalRatePerNight || "0"),
        roomTotal,
        charges: operationalCharges.map(c => ({ description: c.description, date: c.date, amount: c.amount, category: c.category ?? undefined })),
        payments: activePayments.map(p => ({ date: p.date, method: p.method, amount: p.amount, reference: p.reference, notes: p.notes })),
        adjustments: voidAdjustments.length > 0 ? voidAdjustments : undefined,
        invoices: emittedInvoices.length > 0 ? emittedInvoices : undefined,
        grandTotal,
        totalPayments,
        balance,
        netInvoiced,
        availableAdvance,
        documentedTotal: financialSummary.documentedTotal,
        hasRoomVoucher: emittedInvoices.some(invoice => invoice.tipo_comprobante === "cierre_habitacion" && invoice.estado !== "anulada"),
        pendingBilling: financialSummary.pendingInvoicing,
        historicalPayments: financialSummary.historicalPayments,
        newCollectionNeeded: financialSummary.newCollectionNeeded,
        printedAt,
      }, config);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="Resumen_${reservation.reservationCode}.pdf"`);
      res.send(pdfBuf);
    } catch (error: any) {
      res.status(500).json({ error: error.message || "Error generando PDF" });
    }
  });

  // GET /api/reservations/:id/invoices — facturas y vouchers de cierre de la reserva
  app.get("/api/reservations/:id/invoices", requireAuth, async (req, res) => {
    try {
      const rows = await db.execute(sql`
        SELECT id, tipo_comprobante, punto_venta, numero, fecha_emision,
               cliente_razon_social, cliente_cuit, cliente_condicion_iva,
               monto_total, monto_acreditado, estado, items, cae, modo_ficticio,
               source_charge_ids, source_charge_amounts, credit_reapplication_intent, cash_forma_pago,
               COALESCE((
                 SELECT jsonb_agg(nc.source_charge_amounts)
                 FROM sales_invoices nc
                 WHERE nc.nota_credito_id = si.id
                   AND nc.tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
               ), '[]'::jsonb) AS credit_source_charge_amounts,
               COALESCE((
                 SELECT jsonb_agg(nd.source_charge_amounts)
                 FROM sales_invoices nc
                 JOIN sales_invoices nd ON nd.nota_credito_id = nc.id
                 WHERE nc.nota_credito_id = si.id
                   AND nc.tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
                   AND nd.tipo_comprobante IN ('NDA', 'NDB', 'NDC', 'NDT', 'NDM', 'NDMB')
                   AND nd.estado <> 'anulada'
               ), '[]'::jsonb) AS debit_source_charge_amounts
        FROM sales_invoices si
        WHERE si.reserva_id = ${req.params.id}
          AND tipo_comprobante IN ('FA', 'FB', 'FC', 'FT', 'FM', 'FMB', 'cierre_habitacion')
          AND estado IN ('emitida', 'parcial', 'anulada')
          AND COALESCE(monto_total::numeric, 0) > 0
        ORDER BY si.created_at DESC
      `);
      res.json(rows.rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // GET /api/reservations/:id/credit-notes — NC fiscales emitidas para una reserva
  // Kept separate from /invoices because the prefactura source-allocation logic
  // intentionally consumes only the original sales invoices.
  app.get("/api/reservations/:id/credit-notes", requireAuth, async (req, res) => {
    try {
      const rows = await db.execute(sql`
        SELECT
          nc.id,
          nc.tipo_comprobante,
          nc.punto_venta,
          nc.numero,
          nc.fecha_emision,
          nc.monto_total,
          nc.monto_acreditado AS monto_revertido,
          nc.observaciones,
          nc.estado,
          nc.items,
          nc.source_charge_ids,
          nc.source_charge_amounts,
          nc.nota_credito_id AS original_invoice_id,
          orig.tipo_comprobante AS original_tipo_comprobante,
          orig.punto_venta AS original_punto_venta,
          orig.numero AS original_numero,
          orig.monto_total AS original_monto_total,
          orig.cliente_razon_social,
          orig.cliente_cuit,
          orig.cliente_condicion_iva
        FROM sales_invoices nc
        LEFT JOIN sales_invoices orig ON orig.id = nc.nota_credito_id
        WHERE nc.reserva_id = ${req.params.id}
          AND nc.tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
          AND nc.estado IN ('emitida', 'parcial', 'anulada')
          AND (nc.reconciliation_status IS NULL OR nc.reconciliation_status = 'conciliada')
          AND COALESCE(nc.monto_total::numeric, 0) > COALESCE(nc.monto_acreditado::numeric, 0)
        ORDER BY nc.created_at ASC
      `);
      res.json(rows.rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Changelog por reserva
  app.get("/api/reservations/:id/changelog", requireAuth, async (req, res) => {
    try {
      const logs = await db
        .select()
        .from(reservationChangelog)
        .where(eq(reservationChangelog.reservationId, req.params.id))
        .orderBy(asc(reservationChangelog.fecha));
      res.json(logs);
    } catch (error) {
      res.status(500).json({ error: "Error fetching changelog" });
    }
  });

  // Changelog del día (para cierre de caja)
  app.get("/api/reservations/changelog/hoy", requireAuth, async (req, res) => {
    try {
      const argentinaOffset = -3 * 60;
      const now = new Date();
      const argNow = new Date(now.getTime() + (argentinaOffset - now.getTimezoneOffset()) * 60000);
      const inicioDia = new Date(argNow);
      inicioDia.setHours(0, 0, 0, 0);
      const finDia = new Date(argNow);
      finDia.setHours(23, 59, 59, 999);
      const utcOffset = (argentinaOffset - now.getTimezoneOffset()) * 60000;
      const inicioDiaUTC = new Date(inicioDia.getTime() - utcOffset);
      const finDiaUTC = new Date(finDia.getTime() - utcOffset);

      const logs = await db
        .select({
          id: reservationChangelog.id,
          fecha: reservationChangelog.fecha,
          operador: reservationChangelog.operador,
          tipo: reservationChangelog.tipo,
          descripcion: reservationChangelog.descripcion,
          reservationCode: reservations.reservationCode,
          guestFirstName: guests.firstName,
          guestLastName: guests.lastName,
        })
        .from(reservationChangelog)
        .innerJoin(reservations, eq(reservationChangelog.reservationId, reservations.id))
        .innerJoin(guests, eq(reservations.guestId, guests.id))
        .where(and(
          gte(reservationChangelog.fecha, inicioDiaUTC),
          lte(reservationChangelog.fecha, finDiaUTC)
        ))
        .orderBy(asc(reservationChangelog.fecha));
      res.json(logs);
    } catch (error) {
      res.status(500).json({ error: "Error fetching today changelog" });
    }
  });

  // Bulk close overdue reservations (checked_in with past checkout date, balance = 0)
  app.post("/api/reservations/bulk-checkout-overdue", requireAuth, async (req, res) => {
    try {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      const force = req.body.force === true;

      if (force) {
        const balanceSnapshot = await db.execute(sql`
          SELECT COALESCE(SUM(GREATEST(
            COALESCE(NULLIF(r.total_room_amount::numeric, 0),
              COALESCE(r.final_rate_per_night::numeric, 0) * COALESCE(r.nights, 0))
            + COALESCE((SELECT SUM(c.amount::numeric) FROM charges c
                WHERE c.reservation_id = r.id AND c.status <> 'anulado'), 0)
            - COALESCE((SELECT SUM(p.amount::numeric) FROM payments p
                WHERE p.reservation_id = r.id AND p.status <> 'anulado'), 0),
            0
          )), 0) AS unresolved
          FROM reservations r
          WHERE r.status = 'checked_in' AND r.check_out_date <= ${today}
        `);
        const unresolvedBalance = Math.round(Number((balanceSnapshot.rows[0] as any)?.unresolved || 0) * 100) / 100;
        // Bulk SQL UPDATE — close all overdue checked_in regardless of balance
        const result = await db.execute(sql`
          UPDATE reservations
          SET status = 'checked_out'
          WHERE status = 'checked_in'
            AND check_out_date <= ${today}
        `);
        const closed = (result as any).rowCount ?? 0;

        // Bulk mark rooms as dirty for those reservations
        await db.execute(sql`
          UPDATE rooms r
          SET status = 'dirty'
          FROM reservations res
          WHERE res.room_id = r.id
            AND res.status = 'checked_out'
            AND res.check_out_date <= ${today}
        `);

        await audit(req, "update", "reservations",
          `Cierre masivo forzado de vencidas: ${closed} cerradas — saldo pendiente preservado $${unresolvedBalance.toFixed(2)}`,
          { details: { unresolvedBalance, reason: String(req.body.reason || "").trim() || null } }
        );
        return res.json({ closed, skipped: 0, unresolvedBalance });
      }

      // Non-force: only close zero-balance overdue reservations
      const overdueList = await storage.getReservationsForCheckOut();
      const overdue = overdueList.filter(r => r.checkOutDate <= today);
      let closed = 0;
      let skipped = 0;
      let unresolvedBalance = 0;
      for (const r of overdue) {
        const chargesTotal = await storage.getChargesTotal(r.id);
        const paymentsTotal = await storage.getPaymentsTotal(r.id);
        const savedRoomTotal = parseFloat(r.totalRoomAmount || "0");
        const roomTotal = savedRoomTotal > 0
          ? savedRoomTotal
          : parseFloat(r.finalRatePerNight || "0") * (r.nights || 0);
        const balance = roomTotal + chargesTotal - paymentsTotal;
        if (balance > 0.01) {
          skipped++;
          unresolvedBalance += balance;
          continue;
        }
        await storage.updateReservation(r.id, { status: "checked_out" });
        if (r.roomId) await storage.updateRoom(r.roomId, { status: "dirty" });
        storage.createCheckoutCleaningTask(r.roomId).catch(() => {});
        closed++;
      }
      await audit(req, "update", "reservations",
        `Cierre masivo de vencidas: ${closed} cerradas, ${skipped} con saldo pendiente — saldo $${unresolvedBalance.toFixed(2)}`,
        { details: { unresolvedBalance: Math.round(unresolvedBalance * 100) / 100, reason: String(req.body.reason || "").trim() || null } }
      );
      res.json({ closed, skipped, unresolvedBalance: Math.round(unresolvedBalance * 100) / 100 });
    } catch (error) {
      console.error("bulk-checkout-overdue error:", error);
      res.status(500).json({ error: "Error en cierre masivo" });
    }
  });

  // Reopen today's forced checkouts (revert checked_out → checked_in for today/future dates)
  app.post("/api/reservations/reopen-todays-checkouts", requireAuth, async (req, res) => {
    try {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      const forced = await db.select().from(reservations).where(
        and(eq(reservations.status, "checked_out"), gte(reservations.checkOutDate, today))
      );
      if (forced.length === 0) return res.json({ reopened: 0, rooms: [] });
      const roomNumbers: string[] = [];
      for (const r of forced) {
        await storage.updateReservation(r.id, { status: "checked_in" });
        if (r.roomId) {
          await storage.updateRoom(r.roomId, { status: "occupied" });
          // Cancel pending checkout cleaning tasks for this room
          await db.execute(sql`
            UPDATE housekeeping_tasks
            SET status = 'cancelled'
            WHERE room_id = ${r.roomId}
              AND task_type = 'checkout_clean'
              AND status IN ('pending', 'assigned')
          `);
          const room = await storage.getRoom(r.roomId);
          if (room?.roomNumber) roomNumbers.push(room.roomNumber);
        }
      }
      await audit(req, "update", "reservations",
        `Reapertura de ${forced.length} check-out(s) forzados del día`,
        {}
      );
      res.json({ reopened: forced.length, rooms: roomNumbers });
    } catch (error) {
      console.error("reopen-todays-checkouts error:", error);
      res.status(500).json({ error: "Error al reabrir check-outs" });
    }
  });

  app.post("/api/reservations/:id/check-out-to-account", requireAuth, async (req, res) => {
    try {
      assertFinancialSchemaReady();
      const result = await checkoutReservationToAccount(req.params.id, req.body || {}, (req as any).user || {});
      if (!result.alreadyClosed) {
        storage.createCheckoutCleaningTask(result.roomId).catch(error => console.error("[checkout-cc] limpieza:", error));
        sendCheckoutEmail(req.params.id, `${req.protocol}://${req.get("host")}`).catch(error => console.error("[checkout-cc] email:", error));
      }
      res.json(result);
    } catch (error: any) {
      res.status(error.statusCode || 500).json({ error: error.message || "No se pudo trasladar el saldo y cerrar la estadía.",
        notApplied: [400, 404, 409].includes(error.statusCode) });
    }
  });

  // Check-out endpoint
  app.post("/api/reservations/:id/check-out", requireAuth, async (req, res) => {
    const run = async () => {
    const reservationLockClient = await pool.connect();
    try {
      await reservationLockClient.query("SELECT pg_advisory_lock(hashtext($1))", [`reservation-finance:${req.params.id}`]);
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) {
        return res.status(404).json({ error: "Reservation not found" });
      }
      const [groupLink] = await db.select().from(groupReservationLinks)
        .where(eq(groupReservationLinks.reservationId, req.params.id));
      const isGroupLinked = !!groupLink;
      const groupDeparture = req.body?.groupDeparture === true;
      if (groupDeparture && !isGroupLinked) {
        return res.status(400).json({ error: "groupDeparture solo se permite para una reserva vinculada a un grupo" });
      }

      const checkoutableStatuses = ["checked_in", "confirmed", "pending"];
      if (!checkoutableStatuses.includes(reservation.status)) {
        return res.status(400).json({ error: "Solo se puede hacer check-out de reservas activas" });
      }

      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      const checkOutDate = reservation.checkOutDate;
      const todayMs = new Date(today + "T12:00:00").getTime();
      const coMs = new Date(checkOutDate + "T12:00:00").getTime();
      const diffDays = Math.round((coMs - todayMs) / (1000 * 60 * 60 * 24));
      const isHistorical = diffDays < -1;

      if (diffDays > 1) {
        return res.status(400).json({ error: `No se puede hacer check-out: la fecha de salida es ${formatDisplayDate(checkOutDate)} y hoy es ${formatDisplayDate(today)}` });
      }

      const forceCheckout = req.body.forceCheckout === true || isHistorical;

      // Always compute balance (needed for both the block and the CC cargo creation)
      const operationalCharges = getOperationalReservationCharges(await storage.getCharges(req.params.id));
      const chargesTotalCents = operationalCharges.reduce((sum, charge) => sum + Math.round((Number(charge.amount) || 0) * 100), 0);
      const paymentsTotal = await storage.getPaymentsTotal(req.params.id);
      const savedRoomTotal = parseFloat(reservation.totalRoomAmount || "0");
      const roomTotal = savedRoomTotal > 0
        ? savedRoomTotal
        : parseFloat(reservation.finalRatePerNight || "0") * (reservation.nights || 0);
      const balanceCents = Math.round(roomTotal * 100) + chargesTotalCents - Math.round(paymentsTotal * 100);
      const balance = balanceCents / 100;

      // A zero-balance UI action must never fall back to forced/historical
      // departure and create a CC debt if the balance changed meanwhile.
      if (req.body?.requireSettled === true && balanceCents > 0) {
        return res.status(409).json({error:"El saldo cambió. Actualizá el folio y liquidá el importe pendiente antes de dar check-out.",balance});
      }

      if (balanceCents > 0 && !(isGroupLinked && groupDeparture) && (isGroupLinked || !forceCheckout)) {
        return res.status(400).json({
          error: "Saldo pendiente",
          message: `La reserva tiene un saldo pendiente de $${balance.toFixed(2)}. Liquide antes de hacer check-out.`,
          balance
        });
      }

      // Si se cierra con saldo pendiente y hay empresa/agencia/huésped vinculado, crear un cargo en CC
      if (forceCheckout && !isGroupLinked && balanceCents > 0) {
        const guestNameCC = reservation.guest
          ? `${reservation.guest.firstName} ${reservation.guest.lastName}`
          : "Huésped";
        const roomNumCC = reservation.room?.roomNumber || reservation.roomId;
        const dateCC = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
        const descCC = `Saldo por estadía ${reservation.reservationCode} — Hab. ${roomNumCC} (cierre con deuda)`;
        const amtCC = balance.toFixed(2);

        // Verificar si ya existe un cargo de deuda para esta reserva (evitar duplicados si se reintenta)
        const existingMov = await storage.getAccountMovementsByReservation(reservation.id);
        const legacyInvoiceCargo = await db.execute(sql`
          SELECT 1
          FROM account_movements m
          JOIN sales_invoices si
            ON m.reference = si.tipo_comprobante || '-' || lpad(si.numero::text, 8, '0')
          WHERE si.reserva_id = ${reservation.id}
            AND (m.reservation_id = ${reservation.id} OR m.reservation_id IS NULL)
            AND m.type = 'cargo'
            AND si.estado IN ('emitida','parcial')
            AND si.cash_forma_pago = 'cuenta_corriente'
          LIMIT 1
        `);
        const alreadyHasDebtCargo = legacyInvoiceCargo.rows.length > 0 || existingMov.some(
          m => m.type === "cargo" && m.description?.includes("cierre con deuda")
        );

        if (!alreadyHasDebtCargo) {
          try {
            if (reservation.companyId) {
              await storage.createAccountMovement({
                entityType: "company",
                entityId: reservation.companyId,
                date: dateCC,
                type: "cargo",
                description: descCC,
                amount: amtCC,
                reservationId: reservation.id,
                reservationCode: reservation.reservationCode,
                guestName: guestNameCC,
                area: "recepcion",
              });
            } else if (reservation.agencyId) {
              await storage.createAccountMovement({
                entityType: "agency",
                entityId: reservation.agencyId,
                date: dateCC,
                type: "cargo",
                description: descCC,
                amount: amtCC,
                reservationId: reservation.id,
                reservationCode: reservation.reservationCode,
                guestName: guestNameCC,
                area: "recepcion",
              });
            } else if (reservation.guestId) {
              await storage.createAccountMovement({
                entityType: "guest",
                entityId: reservation.guestId,
                date: dateCC,
                type: "cargo",
                description: descCC,
                amount: amtCC,
                reservationId: reservation.id,
                reservationCode: reservation.reservationCode,
                guestName: guestNameCC,
                area: "recepcion",
              });
            }
          } catch (e) {
            console.error("[checkout] Error creando cargo CC por saldo pendiente:", e);
          }
        }
      }

      // Los movimientos CC se crean al registrar el pago; al checkout solo creamos los que faltan (pagos registrados antes del fix)
      const reservationPayments = isGroupLinked ? [] : await storage.getPayments(req.params.id);
      const ccPayments = reservationPayments.filter(p => p.method === "cuenta_corriente");
      if (ccPayments.length > 0) {
        const guest = reservation.guest;
        const guestName = guest ? `${guest.firstName} ${guest.lastName}` : "Huésped";
        const roomNum = reservation.room?.roomNumber || reservation.roomId;
        // Verificar si ya existen movimientos CC para esta reserva
        const existingMovements = await storage.getAccountMovementsByReservation(reservation.id);
        const existingAmounts = existingMovements.map(m => parseFloat(m.amount).toFixed(2));
        for (const ccPayment of ccPayments) {
          const amtStr = parseFloat(ccPayment.amount).toFixed(2);
          // Solo crear si no existe un movimiento con el mismo monto para esta reserva
          if (existingAmounts.includes(amtStr)) continue;
          if (ccPayment.billingTarget === "company" && reservation.companyId) {
            await storage.createAccountMovement({
              entityType: "company",
              entityId: reservation.companyId,
              date: new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }),
              type: "cargo",
              description: `Estadía ${reservation.reservationCode} — Hab. ${roomNum}`,
              amount: amtStr,
              reservationId: reservation.id,
              reservationCode: reservation.reservationCode,
              guestName,
              area: "recepcion",
            });
          } else if (ccPayment.billingTarget === "agency" && reservation.agencyId) {
            await storage.createAccountMovement({
              entityType: "agency",
              entityId: reservation.agencyId,
              date: new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }),
              type: "cargo",
              description: `Estadía ${reservation.reservationCode} — Hab. ${roomNum}`,
              amount: amtStr,
              reservationId: reservation.id,
              reservationCode: reservation.reservationCode,
              guestName,
              area: "recepcion",
            });
          }
        }
      }

      // Reserva sin nada para facturar (tarifa $0, sin cargos): no hay pago ni
      // comprobante que registrar, pero el check-out debe quedar igual
      // visible en Caja para trazabilidad — un movimiento informativo de $0
      // que no suma a ningún total (mismo mecanismo que ya usa Cuenta
      // Corriente/voucher, ver ensureInformationalMovement).
      if (roomTotal === 0 && chargesTotalCents === 0) {
        try {
          const [existingZeroMovement] = await db.select().from(cashMovements).where(and(
            eq(cashMovements.sourceType, "reservation_checkout_no_charge"),
            eq(cashMovements.sourceId, reservation.id),
          ));
          if (!existingZeroMovement) {
            const guestNameNoCharge = reservation.guest
              ? `${reservation.guest.firstName} ${reservation.guest.lastName}`
              : "Huésped";
            const roomNumNoCharge = reservation.room?.roomNumber || reservation.roomId;
            await storage.registerCashMovement(
              "recepcion", "reservation_checkout_no_charge", reservation.id,
              `Check-out sin cargos — Hab. ${roomNumNoCharge} — ${guestNameNoCharge}`,
              "no_fiscal", "0.00", "informational", (req as any).user?.username,
            );
          }
        } catch (e) {
          console.error("[checkout] Error registrando salida no fiscal:", e);
        }
      }

      await storage.updateReservation(req.params.id, { status: "checked_out", checkedOutAt: new Date() });
      await storage.updateRoom(reservation.roomId, { status: "dirty" });
      // Fire-and-forget: si falla la tarea de limpieza no bloqueamos el check-out
      storage.createCheckoutCleaningTask(reservation.roomId).catch(e =>
        console.error("[checkout] createCheckoutCleaningTask error:", e)
      );
      const groupDepartureReason = String(req.body.groupDepartureReason || req.body.reason || "").trim().slice(0, 500);
      await audit(req, "update", "reservations",
        isGroupLinked
          ? `Check-out grupal${groupDeparture ? " autorizado" : ""}: ${reservation.reservationCode} — Hab. ${reservation.room?.roomNumber || reservation.roomId} — saldo pendiente preservado $${Math.max(0, balance).toFixed(2)}${groupDepartureReason ? ` — Motivo: ${groupDepartureReason}` : ""}`
          : `Check-out: ${reservation.reservationCode} — Hab. ${reservation.room?.roomNumber || reservation.roomId}`,
        {
          entityType: "reservation",
          entityId: req.params.id,
          ...(isGroupLinked ? { details: { unresolvedBalance: Math.max(0, balance), groupDeparture: groupDeparture && balance > 0.01, reason: groupDepartureReason || null } } : {}),
        }
      );
      // Fire post-checkout email asynchronously (don't block response)
      const baseUrl = `${req.protocol}://${req.get("host")}`;
      sendCheckoutEmail(req.params.id, baseUrl).catch(e => console.error("[email] checkout trigger error:", e));
      res.json({ success: true });
    } catch (error: any) {
      console.error("[check-out] error:", error?.message || error, error?.stack || "");
      res.status(500).json({ error: "Error processing check-out", detail: error?.message || String(error) });
    } finally {
      await reservationLockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [`reservation-finance:${req.params.id}`]).catch(() => undefined);
      reservationLockClient.release();
    }
    };
    try {
      return req.body?.requireSettled === true
        ? await withReservationFinancialLock(req.params.id, run)
        : await run();
    } catch {
      return res.status(500).json({error:"No se pudo verificar el saldo para cerrar la estadía. Actualizá el folio e intentá nuevamente."});
    }
  });

  // Informational history: uses the cancellation time, not the stay dates.
  app.get("/api/reservations/cancellations/in-shift", requireAuth, requirePermission("sidebar:/cash-register"), async (req, res) => {
    try {
      const today = req.query.today === "true";
      const shiftId = typeof req.query.shiftId === "string" ? req.query.shiftId : "";
      if (!today && !shiftId) return res.status(400).json({ error: "Indicá una caja o la consulta de hoy" });
      const result = today
        ? await db.execute(sql`SELECT l.* FROM cancelled_reservation_logs l
            WHERE (l.cancellation_date AT TIME ZONE 'UTC' AT TIME ZONE 'America/Argentina/Buenos_Aires')::date=${getArgentinaToday()}::date
            ORDER BY l.cancellation_date DESC,l.id`)
        : await db.execute(sql`SELECT l.* FROM cancelled_reservation_logs l JOIN cash_shifts s ON s.id=${shiftId}
            WHERE s.area IN ('reception','recepcion') AND l.cancellation_date>=s.opened_at
            AND l.cancellation_date<COALESCE(s.closed_at,now())
            ORDER BY l.cancellation_date DESC,l.id`);
      res.json(result.rows);
    } catch { res.status(500).json({ error: "No se pudo consultar las reservas anuladas" }); }
  });

  // Cancel reservation endpoint
  app.post("/api/reservations/:id/cancel", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    if (typeof req.body.reason !== "string" || !req.body.reason.trim()) return res.status(400).json({error:"El motivo de anulación es obligatorio"});
    try {
      const user = req.user as any;
      await storage.cancelReservationWithHistory(req.params.id, req.body.reason, {id:user?.id, name:user?.fullName || user?.username, ip:req.ip});
      res.json({success:true});
    } catch (error: any) { res.status(error.statusCode || 500).json({error:error.message || "Error al anular la reserva"}); }
  });

  app.post("/api/reservations/:id/restore", requireAuth, async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) return res.status(404).json({ error: "Reserva no encontrada" });
      if (reservation.status !== "cancelled") {
        return res.status(400).json({ error: "Solo se pueden recuperar reservas en estado cancelado" });
      }

      // Check for conflicts before restoring
      const blockingStatuses = ["tentative", "pending", "reserved", "confirmed", "web_checkin", "checked_in"];
      const allReservations = await storage.getReservations();
      const checkIn = new Date(normalizeDate(reservation.checkInDate) + "T00:00:00Z");
      const checkOut = new Date(normalizeDate(reservation.checkOutDate) + "T00:00:00Z");
      const overlapping = allReservations.filter((r) => {
        if (r.id === reservation.id) return false;
        if (r.roomId !== reservation.roomId) return false;
        if (!blockingStatuses.includes(r.status)) return false;
        const rIn  = new Date(normalizeDate(r.checkInDate) + "T00:00:00Z");
        const rOut = new Date(normalizeDate(r.checkOutDate) + "T00:00:00Z");
        return !(checkOut <= rIn || checkIn >= rOut);
      });

      if (overlapping.length > 0) {
        const codes = overlapping.map((r) => r.reservationCode).join(", ");
        return res.status(409).json({
          error: `No se puede recuperar: la habitación tiene ${overlapping.length === 1 ? "una reserva" : "reservas"} en esas fechas (${codes}). Cambiá la habitación antes de recuperar.`,
        });
      }

      await storage.updateReservation(req.params.id, { status: "confirmed" });
      await audit(req, "update", "reservations",
        `Recuperación: ${reservation.reservationCode} — por ${(req as any).user?.username || "sistema"}`,
        { entityType: "reservation", entityId: req.params.id }
      );
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: "Error al recuperar la reserva" });
    }
  });

  // Check overbooking
  app.get("/api/reservations/check-overbooking", async (req, res) => {
    try {
      const { roomId, checkInDate, checkOutDate, excludeReservationId } = req.query;
      if (!roomId || !checkInDate || !checkOutDate) {
        return res.status(400).json({ error: "Missing required parameters" });
      }
      const hasConflict = await storage.checkOverbooking(
        roomId as string,
        checkInDate as string,
        checkOutDate as string,
        excludeReservationId as string | undefined
      );
      res.json({ hasConflict });
    } catch (error) {
      res.status(500).json({ error: "Error checking overbooking" });
    }
  });

  // Cancelled reservation logs
  app.get("/api/cancelled-reservations", async (req, res) => {
    try {
      const logs = await storage.getCancelledReservationLogs();
      res.json(logs);
    } catch (error) {
      res.status(500).json({ error: "Error fetching cancelled reservation logs" });
    }
  });

  // Get reservations by guest
  app.get("/api/guests/:guestId/reservations", async (req, res) => {
    try {
      const reservationList = await storage.getReservationsByGuest(req.params.guestId);
      res.json(reservationList);
    } catch (error) {
      res.status(500).json({ error: "Error fetching guest reservations" });
    }
  });

  // Charges
  app.get("/api/reservations/:id/post-checkout/charges", requireAuth, requirePermission("sidebar:/billing"), async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.id);
      if (!reservation) return res.status(404).json({ error: "Reserva no encontrada." });
      if (reservation.status !== "checked_out") return res.status(409).json({ error: "La estadía no tiene check-out realizado." });
      res.json({ charges: (await storage.getCharges(req.params.id)).filter(charge => isPostCheckoutCharge(charge.id)) });
    } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
  });
  app.post("/api/reservations/:id/post-checkout/charges", requireAuth, requirePermission("sidebar:/billing"), async (req, res) => {
    try {
      const result = await addPostCheckoutCharge(req.params.id, req.body, req.user!);
      res.status(result.replayed ? 200 : 201).json(result.charge);
    } catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message, notApplied: [400, 404, 409].includes(error.statusCode) }); }
  });
  app.get("/api/reservations/:reservationId/charges", async (req, res) => {
    try {
      const includeAnulados = req.query.includeAnulados === "true";
      let result = includeAnulados
        ? await storage.getAllChargesIncludingAnulados(req.params.reservationId)
        : await storage.getCharges(req.params.reservationId);
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: "Error fetching charges" });
    }
  });

  app.get("/api/reservations/:reservationId/charges/total", async (req, res) => {
    try {
      const total = await storage.getChargesTotal(req.params.reservationId);
      res.json({ total });
    } catch (error) {
      res.status(500).json({ error: "Error fetching charges total" });
    }
  });

  app.post("/api/charges", async (req, res) => {
    try {
      if (req.xeniaPmsAccess?.operationsEnabled) {
        const result = await createQaStayCharge(req.body, req.user!);
        return res.status(result.replayed ? 200 : 201).json(result.charge);
      }
      if (isPostCheckoutCharge(req.body.id)) return res.status(400).json({ error: "Los consumos posteriores se registran desde Cuenta y facturación." });
      if (req.body.reservationId) {
        const reservation = await storage.getReservation(req.body.reservationId);
        if (reservation && isReservationLocked(reservation)) {
          return res.status(403).json({ error: "No se puede agregar cargos a una reserva cerrada de días anteriores" });
        }
      }
      const charge = await storage.createCharge(req.body);
      // Motor financiero: escribir al folio de la reserva
      if (charge.reservationId) {
        await storage.addFolioCharge(
          "reservation",
          charge.reservationId,
          parseFloat(charge.amount),
          charge.description || charge.category || "Cargo",
          "charge",
          charge.id,
          (req as any).user?.username,
        );
      }
      res.status(201).json(charge);
    } catch (error: any) {
      if (req.xeniaPmsAccess?.operationsEnabled && !error.statusCode)
        console.error("[xenia-qa-charge]", { code: error.cause?.code || error.code,
          message: error.cause?.message || error.message });
      res.status(error.statusCode || 500).json({ error: req.xeniaPmsAccess?.operationsEnabled
        ? (error.statusCode ? error.message : "No se pudo registrar el consumo. Actualizá el folio antes de reintentar.")
        : "Error creating charge" });
    }
  });

  app.patch("/api/charges/:id", requireAuth, requireRole(["admin", "manager", "reception"]), async (req, res) => {
    try {
      const existing = await storage.getCharge(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: "Charge not found" });
      }
      if (existing.reservationId) {
        const reservation = await storage.getReservation(existing.reservationId);
        if (reservation && isReservationLocked(reservation)) {
          return res.status(403).json({ error: "No se puede modificar cargos de una reserva cerrada de días anteriores" });
        }
      }
      if (existing.reservationId) {
        return res.status(409).json({ error: "Los cargos de reserva solo pueden editarse desde la acción segura de extras de prefactura." });
      }
      const charge = await storage.updateCharge(req.params.id, req.body);
      res.json(charge);
    } catch (error) {
      res.status(500).json({ error: "Error updating charge" });
    }
  });

  app.patch("/api/charges/:id/anular", requireAuth, requireRole([...RESTAURANT_ROOM_CHARGE_VOID_ROLES]), async (req, res) => {
    try {
      const { motivoAnulacion, anuladoPor } = req.body;
      if (typeof motivoAnulacion !== "string" || !motivoAnulacion.trim()) {
        return res.status(400).json({ error: "El motivo de anulación es requerido" });
      }
      const existing = await storage.getCharge(req.params.id);
      if (!existing) return res.status(404).json({ error: "Cargo no encontrado" });
      if (!canVoidReservationCharge(req.user?.role, existing.reservationId ? existing.category : undefined)) {
        return res.status(403).json({ error: "No tiene permisos para anular este cargo" });
      }
      if (String(existing.id).startsWith("checkout-discount:")) return res.status(409).json({ error: "El descuento está vinculado a una prefactura emitida y no puede anularse como un cargo." });
      if (existing.reservationId && existing.category === "restaurant") {
        const updated = await anularRestaurantRoomCharge(
          existing.reservationId,
          existing.id,
          {
            motivo: motivoAnulacion,
            expectedDescription: req.body.expectedDescription ?? existing.description,
            expectedAmount: req.body.expectedAmount ?? existing.amount,
          },
          {
            id: String(req.user?.id ?? ""),
            name: String(req.user?.username ?? req.user?.fullName ?? ""),
            ipAddress: String(req.ip ?? req.socket?.remoteAddress ?? ""),
          },
        );
        return res.json(updated);
      }
      if (existing.status === "anulado") return res.status(400).json({ error: "El cargo ya está anulado" });
      if (existing.reservationId) {
        const reservation = await storage.getReservation(existing.reservationId);
        if (reservation && isReservationLocked(reservation)) {
          return res.status(403).json({ error: "No se puede anular cargos de una reserva cerrada" });
        }
      }
      if (existing.reservationId) {
        // The safe mutation also proves legacy Early/Late supplements without a
        // linked source movement; an existing ledger is not a prerequisite.
        const updated = await anularManualChargeLegacy(
          existing.reservationId,
          {
            id: existing.id,
            description: req.body.expectedDescription ?? existing.description,
            amount: req.body.expectedAmount ?? existing.amount,
          },
          motivoAnulacion,
          {
            id: String((req as any).user?.id ?? ""),
            name: String((req as any).user?.username ?? (req as any).user?.fullName ?? ""),
            ipAddress: String(req.ip ?? req.socket?.remoteAddress ?? ""),
          },
        );
        return res.json(updated);
      }
      const [updated] = await db.update(charges)
        .set({ status: "anulado", anuladoPor: anuladoPor || null, motivoAnulacion, anuladoAt: new Date() })
        .where(eq(charges.id, req.params.id))
        .returning();
      res.json(updated);
    } catch (e: any) {
      res.status(e?.statusCode || 500).json({ error: e.message });
    }
  });

  // ── Charge Types (presets gestionables desde Habitaciones) ─────────────────
  app.get("/api/charge-types", requireAuth, async (_req, res) => {
    try {
      const types = await storage.getChargeTypes();
      res.json(types);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Admin endpoint — returns ALL charge types including disabled ones
  app.get("/api/charge-types/all", requireAuth, async (_req, res) => {
    try {
      const types = await storage.getChargeTypesAll();
      res.json(types);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/charge-types", requireAuth, async (req, res) => {
    try {
      const { label, description, defaultAmount, category, sortOrder, allowPriceEdit, allowRecurring } = req.body;
      if (!label || !description || !defaultAmount) return res.status(400).json({ error: "label, description y defaultAmount son requeridos" });
      const ct = await storage.createChargeType({ label, description, defaultAmount: String(defaultAmount), category: category || "otros", active: true, sortOrder: sortOrder ?? 0, allowPriceEdit: allowPriceEdit ?? false, allowRecurring: allowRecurring ?? false });
      res.status(201).json(ct);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.patch("/api/charge-types/:id", requireAuth, async (req, res) => {
    try {
      const { label, description, defaultAmount, category, sortOrder, active, allowPriceEdit, allowRecurring } = req.body;
      const updated = await storage.updateChargeType(req.params.id, {
        ...(label !== undefined && { label }),
        ...(description !== undefined && { description }),
        ...(defaultAmount !== undefined && { defaultAmount: String(defaultAmount) }),
        ...(category !== undefined && { category }),
        ...(sortOrder !== undefined && { sortOrder }),
        ...(active !== undefined && { active }),
        ...(allowPriceEdit !== undefined && { allowPriceEdit }),
        ...(allowRecurring !== undefined && { allowRecurring }),
      });
      if (!updated) return res.status(404).json({ error: "Tipo de cargo no encontrado" });
      res.json(updated);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/charge-types/:id", requireAuth, async (req, res) => {
    try {
      // Check if charge type was ever used (by description match in charges table)
      const allTypes = await storage.getChargeTypesAll();
      const ct = allTypes.find(t => t.id === req.params.id);
      if (!ct) return res.status(404).json({ error: "Tipo de cargo no encontrado" });

      const usageCheck = await db.execute(
        sql`SELECT COUNT(*) FROM charges WHERE LOWER(description) = LOWER(${ct.label}) OR LOWER(description) = LOWER(${ct.description})`
      );
      const usageCount = parseInt((usageCheck.rows[0] as any)?.count ?? "0");
      if (usageCount > 0) {
        return res.status(400).json({
          error: `Este cargo fue utilizado en ${usageCount} registro(s) y no puede eliminarse. Podés deshabilitarlo para que no aparezca en el selector.`
        });
      }

      const ok = await storage.deleteChargeType(req.params.id);
      if (!ok) return res.status(404).json({ error: "Tipo de cargo no encontrado" });
      res.status(204).send();
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/charges/:id", requireAuth, requireRole(["admin", "manager", "reception"]), async (req, res) => {
    console.warn(`[DEPRECADO] DELETE /api/charges/${req.params.id} — usar PATCH /anular`);
    try {
      const existing = await storage.getCharge(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: "Charge not found" });
      }
      if (existing.reservationId) {
        const reservation = await storage.getReservation(existing.reservationId);
        if (reservation && isReservationLocked(reservation)) {
          return res.status(403).json({ error: "No se pueden eliminar cargos de una reserva cerrada de días anteriores" });
        }
      }
      if (existing.reservationId || await manualChargeHasSourceLedger(existing.id)) {
        return res.status(409).json({ error: "No se pueden eliminar cargos con posible evidencia financiera. Usá la acción segura de anulación de extras." });
      }
      if (existing.reservationId) {
        const reservation = await storage.getReservation(existing.reservationId);
        if (reservation && isReservationLocked(reservation)) {
          return res.status(403).json({ error: "No se puede eliminar cargos de una reserva cerrada de días anteriores" });
        }
      }
      await storage.deleteCharge(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting charge" });
    }
  });

  // Transfer charge to another reservation
  app.post("/api/charges/:id/transfer", async (req, res) => {
    try {
      const { targetReservationId } = req.body;

      if (!targetReservationId || typeof targetReservationId !== "string") {
        return res.status(400).json({ error: "Target reservation ID is required" });
      }

      const charge = await storage.getCharge(req.params.id);
      if (!charge) {
        return res.status(404).json({ error: "Charge not found" });
      }
      if (charge.reservationId) {
        const sourceRes = await storage.getReservation(charge.reservationId);
        if (sourceRes && isReservationLocked(sourceRes)) {
          return res.status(403).json({ error: "No se puede transferir cargos de una reserva cerrada de días anteriores" });
        }
      }

      if (String(charge.id).startsWith("checkout-discount:")) return res.status(409).json({ error: "El descuento de prefactura no puede transferirse a otra reserva." });
      if (charge.reservationId === targetReservationId) {
        return res.status(400).json({ error: "Cannot transfer to the same reservation" });
      }

      const targetReservation = await storage.getReservation(targetReservationId);
      if (!targetReservation) {
        return res.status(404).json({ error: "Target reservation not found" });
      }

      if (targetReservation.status !== "checked_in" && targetReservation.status !== "confirmed") {
        return res.status(400).json({ error: "Target reservation must be active (checked-in or confirmed)" });
      }

      const updatedCharge = await storage.updateCharge(req.params.id, {
        reservationId: targetReservationId,
      });

      res.json(updatedCharge);
    } catch (error) {
      res.status(500).json({ error: "Error transferring charge" });
    }
  });

  // Helper: compute already-transferred amount for a source item.
  // Negative adjustment charges include [xfer:{ref}] in their description to track prior transfers.
  async function getAlreadyTransferred(sourceId: string, ref: string): Promise<number> {
    const rows = await db.execute(sql`
      SELECT COALESCE(SUM(ABS(amount::numeric)), 0) AS total
      FROM charges
      WHERE reservation_id = ${sourceId}
        AND status = 'active'
        AND amount::numeric < 0
        AND description LIKE ${`%[xfer:${ref}]%`}
    `);
    return parseFloat((rows.rows[0] as any)?.total ?? "0");
  }

  // GET remaining transferable amount for each item in a source reservation.
  // Returns { accommodation: number, charges: { [chargeId]: number } }
  app.get("/api/reservations/:id/transfer-remaining", requireAuth, async (req, res) => {
    try {
      const sourceId = req.params.id;
      const sourceRes = await storage.getReservation(sourceId);
      if (!sourceRes) return res.status(404).json({ error: "Reserva no encontrada" });
      if (isReservationLocked(sourceRes)) {
        return res.status(403).json({ error: "No se puede operar sobre una reserva cerrada o cancelada" });
      }

      const roomTotal = parseFloat(sourceRes.totalRoomAmount || "0");
      const alreadyAccommodation = await getAlreadyTransferred(sourceId, "accommodation");
      const remainingAccommodation = Math.max(0, roomTotal - alreadyAccommodation);

      const chargesList = await storage.getCharges(sourceId);
      const chargeRemaining: Record<string, number> = {};
      for (const c of chargesList) {
        if (c.status !== "active" || parseFloat(c.amount) <= 0) continue;
        const alreadyCharge = await getAlreadyTransferred(sourceId, c.id);
        chargeRemaining[c.id] = Math.max(0, parseFloat(c.amount) - alreadyCharge);
      }

      res.json({ accommodation: remainingAccommodation, charges: chargeRemaining });
    } catch (error) {
      console.error("[transfer-remaining] Error:", error);
      res.status(500).json({ error: "Error al obtener saldos transferibles" });
    }
  });

  // Transfer a single charge (partial or full) from one reservation to another.
  // Creates a negative adjustment on the source (with a [xfer:{ref}] tag for tracking)
  // and a positive charge on the destination.
  app.post("/api/reservations/:id/transfer-charge", requireAuth, async (req, res) => {
    try {
      const sourceId = req.params.id;
      const { chargeId, amount, targetReservationId, description } = req.body;
      const operator = (req as any).user?.username || "Sistema";

      if (!targetReservationId) return res.status(400).json({ error: "Se requiere reserva destino" });
      if (sourceId === targetReservationId) return res.status(400).json({ error: "Origen y destino no pueden ser iguales" });

      const transferAmount = parseFloat(amount);
      if (!transferAmount || transferAmount <= 0) return res.status(400).json({ error: "El monto debe ser mayor a 0" });

      const sourceRes = await storage.getReservation(sourceId);
      if (!sourceRes) return res.status(404).json({ error: "Reserva origen no encontrada" });
      if (isReservationLocked(sourceRes)) {
        return res.status(403).json({ error: "No se puede transferir cargos de una reserva cerrada o cancelada" });
      }

      const targetRes = await storage.getReservation(targetReservationId);
      if (!targetRes) return res.status(404).json({ error: "Reserva destino no encontrada" });

      if (targetRes.status !== "checked_in" && targetRes.status !== "confirmed") {
        return res.status(400).json({ error: "La reserva destino debe estar activa (confirmada o con check-in)" });
      }

      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      const sourceRoom = (sourceRes as any).room?.roomNumber || sourceRes.roomId || "?";
      const targetRoom = (targetRes as any).room?.roomNumber || targetRes.roomId || "?";
      const sourceGuest = (sourceRes as any).guest ? `${(sourceRes as any).guest.firstName} ${(sourceRes as any).guest.lastName}` : "Huésped";

      let sourceDescription: string;
      let targetDescription: string;
      let xferRef: string; // machine-readable ref tag embedded in the negative charge description

      if (chargeId === "accommodation") {
        const roomTotal = parseFloat(sourceRes.totalRoomAmount || "0");
        if (roomTotal <= 0) return res.status(400).json({ error: "Esta reserva no tiene monto de alojamiento" });

        // Compute remaining after prior transfers (authoritative server-side cap)
        const alreadyTransferred = await getAlreadyTransferred(sourceId, "accommodation");
        const remaining = roomTotal - alreadyTransferred;
        if (transferAmount > remaining + 0.01) {
          return res.status(400).json({
            error: `Solo quedan $${remaining.toFixed(2)} disponibles para transferir de alojamiento (ya se transfirieron $${alreadyTransferred.toFixed(2)})`,
          });
        }

        // Correlation ID links both sides so reversal can find the counterpart deterministically
        const corrId = randomUUID();
        xferRef = "accommodation";
        sourceDescription = `Transferencia salida → Hab.${targetRoom} [xfer:accommodation] [corr:${corrId}] [res:${targetReservationId}]`;
        targetDescription = `Transferencia entrada desde Hab.${sourceRoom} (${sourceGuest}) [corr:${corrId}] [res:${sourceId}]`;
      } else {
        // Validate charge belongs to this reservation
        const charge = await storage.getCharge(chargeId);
        if (!charge) return res.status(404).json({ error: "Cargo no encontrado" });
        if (charge.reservationId !== sourceId) return res.status(403).json({ error: "El cargo no pertenece a esta reserva" });
        if (charge.status !== "active") return res.status(400).json({ error: "El cargo no está activo" });

        const chargeAmount = parseFloat(charge.amount);
        if (chargeAmount <= 0) return res.status(400).json({ error: "El cargo tiene monto inválido" });

        // Compute remaining after prior transfers (authoritative server-side cap)
        const alreadyTransferred = await getAlreadyTransferred(sourceId, charge.id);
        const remaining = chargeAmount - alreadyTransferred;
        if (transferAmount > remaining + 0.01) {
          return res.status(400).json({
            error: `Solo quedan $${remaining.toFixed(2)} disponibles para transferir de este cargo (ya se transfirieron $${alreadyTransferred.toFixed(2)})`,
          });
        }

        // Correlation ID links both sides so reversal can find the counterpart deterministically
        const corrId = randomUUID();
        xferRef = charge.id;
        sourceDescription = `Transferencia salida → Hab.${targetRoom} [xfer:${charge.id}] [corr:${corrId}] [res:${targetReservationId}]`;
        targetDescription = `Transferencia entrada desde Hab.${sourceRoom} (${charge.description}) [corr:${corrId}] [res:${sourceId}]`;
      }

      // 1. Create negative charge on source (reduces source balance)
      const sourceCharge = await storage.createCharge({
        reservationId: sourceId,
        description: sourceDescription,
        amount: String(-transferAmount),
        date: today,
        category: "transfer_out",
        createdBy: operator,
        status: "active",
      });

      // 2. Create positive charge on destination
      const destCharge = await storage.createCharge({
        reservationId: targetReservationId,
        description: targetDescription,
        amount: String(transferAmount),
        date: today,
        category: "transfer_in",
        createdBy: operator,
        status: "active",
      });

      // 3. Write folio movements so the folio view and PDF show labeled transfer entries
      try {
        const sourceFolio = await storage.getOrCreateFolio("reservation", sourceId);
        await storage.addFolioAdjustment(sourceFolio.id, "transfer_out", transferAmount, sourceDescription, operator);
      } catch (e) { console.error("[transfer-charge] folio source movement:", e); }
      try {
        const targetFolio = await storage.getOrCreateFolio("reservation", targetReservationId);
        await storage.addFolioAdjustment(targetFolio.id, "transfer_in", transferAmount, targetDescription, operator);
      } catch (e) { console.error("[transfer-charge] folio target movement:", e); }

      res.json({ success: true, transferred: transferAmount, sourceRoom, targetRoom });
    } catch (error) {
      console.error("[transfer-charge] Error:", error);
      res.status(500).json({ error: "Error al transferir el cargo" });
    }
  });

  // Reverse a mistaken transfer charge on this reservation.
  // Accepts the chargeId of a transfer_out or transfer_in entry that lives on this reservation.
  // Uses [corr:UUID] embedded at transfer creation time for deterministic pairing.
  // Embeds [rev:originalChargeId] in reversal descriptions to prevent double-reversal.
  app.post("/api/reservations/:id/reverse-transfer-charge", requireAuth, async (req, res) => {
    try {
      const reservationId = req.params.id;
      const { chargeId } = req.body;
      const operator = (req as any).user?.username || "Sistema";

      if (!chargeId) return res.status(400).json({ error: "Se requiere chargeId" });

      // 1. Load the charge to reverse
      const charge = await storage.getCharge(chargeId);
      if (!charge) return res.status(404).json({ error: "Cargo no encontrado" });
      if (charge.reservationId !== reservationId) {
        return res.status(403).json({ error: "El cargo no pertenece a esta reserva" });
      }
      if (charge.category !== "transfer_out" && charge.category !== "transfer_in") {
        return res.status(400).json({ error: "Solo se pueden revertir cargos de transferencia" });
      }
      if (charge.status !== "active") {
        return res.status(400).json({ error: "El cargo ya fue revertido o cancelado" });
      }
      // Reject reversal of a reversal counter-charge
      if (
        charge.description.startsWith("Reversa de transferencia") ||
        charge.description.includes("[rev:")
      ) {
        return res.status(400).json({ error: "Este cargo ya es una reversa — no se puede revertir nuevamente" });
      }

      // 2. Server-side idempotency guard: check if this charge was already reversed
      //    A reversal embeds [rev:chargeId] in its description. Look for it on this reservation.
      const alreadyReversedRows = await db.execute(
        sql`SELECT id FROM charges
            WHERE reservation_id = ${reservationId}
              AND status = 'active'
              AND description LIKE ${"%" + `[rev:${chargeId}]` + "%"}
            LIMIT 1`
      );
      if ((alreadyReversedRows.rows as any[]).length > 0) {
        return res.status(409).json({ error: "Esta transferencia ya fue revertida anteriormente" });
      }

      const chargeAmount = parseFloat(charge.amount); // negative for transfer_out, positive for transfer_in
      const absAmount = Math.abs(chargeAmount);

      // 3. Find the paired charge using deterministic [corr:UUID] if present; fall back to heuristic.
      let pairedCharge: any = null;
      let pairedReservationId: string | null = null;

      const corrMatch = charge.description.match(/\[corr:([^\]]+)\]/);
      const corrId = corrMatch ? corrMatch[1] : null;

      if (corrId) {
        // Deterministic: find the charge with the same correlation ID across all reservations
        const corrRows = await db.execute(
          sql`SELECT id, reservation_id, amount, description, category, status
              FROM charges
              WHERE description LIKE ${"%" + `[corr:${corrId}]` + "%"}
                AND reservation_id != ${reservationId}
                AND status = 'active'
              LIMIT 5`
        );
        const corrCandidates = (corrRows.rows as any[]);
        if (corrCandidates.length === 1) {
          pairedCharge = corrCandidates[0];
          pairedReservationId = pairedCharge.reservation_id;
        } else if (corrCandidates.length > 1) {
          // Shouldn't happen (UUID is unique), but handle gracefully
          console.warn(`[reverse-transfer] Multiple charges with corr:${corrId} — skipping paired reversal`);
        }
      } else {
        // Legacy fallback: room-number + amount + category heuristic.
        // Only proceed if exactly ONE candidate is found (to avoid reversing the wrong folio).
        let otherRoomNumber: string | null = null;
        if (charge.category === "transfer_out") {
          const m = charge.description.match(/→\s*Hab\.(\S+)/);
          otherRoomNumber = m ? m[1] : null;
        } else {
          const m = charge.description.match(/desde\s+Hab\.(\S+)/);
          otherRoomNumber = m ? m[1] : null;
        }

        if (otherRoomNumber) {
          const pairedCategory = charge.category === "transfer_out" ? "transfer_in" : "transfer_out";
          // Find reservations matching the other room; search charges for exactly one matching counterpart
          const roomRows = await db.execute(
            sql`SELECT r.id FROM reservations r
                JOIN rooms rm ON rm.id = r.room_id
                WHERE rm.room_number = ${otherRoomNumber}
                  AND r.status NOT IN ('cancelled')
                ORDER BY r.created_at DESC
                LIMIT 10`
          );
          const candidateIds = (roomRows.rows as any[]).map((r: any) => r.id as string);
          const allMatches: Array<{ charge: any; reservationId: string }> = [];
          for (const candId of candidateIds) {
            const candCharges = await storage.getCharges(candId);
            for (const c of candCharges) {
              if (
                c.category === pairedCategory &&
                c.status === "active" &&
                !c.description.includes("[rev:") &&
                Math.abs(Math.abs(parseFloat(c.amount)) - absAmount) < 0.02
              ) {
                allMatches.push({ charge: c, reservationId: candId });
              }
            }
          }
          if (allMatches.length === 1) {
            // Exactly one match — safe to proceed
            pairedCharge = allMatches[0].charge;
            pairedReservationId = allMatches[0].reservationId;
          } else if (allMatches.length > 1) {
            // Ambiguous — do not auto-reverse the other side
            console.warn(`[reverse-transfer] Ambiguous paired charge (${allMatches.length} matches, no corr ID) — skipping other-side reversal`);
          }
        }
      }

      // 4. Verify the paired reservation is not locked
      if (pairedReservationId) {
        const pairedRes = await storage.getReservation(pairedReservationId);
        if (pairedRes && isReservationLocked(pairedRes)) {
          return res.status(400).json({
            error: "No se puede revertir: la reserva del otro folio ya está cerrada o cancelada",
          });
        }
      }

      // 5. Verify the current reservation is not locked
      const thisRes = await storage.getReservation(reservationId);
      if (!thisRes) return res.status(404).json({ error: "Reserva no encontrada" });
      if (isReservationLocked(thisRes)) {
        return res.status(403).json({ error: "No se puede revertir un cargo de una reserva cerrada" });
      }

      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

      // 6. Create counter-charges embedding [rev:originalChargeId] for idempotency tracking
      const thisCounterAmount = -chargeAmount;
      const cleanDesc = charge.description
        .replace(/\s*\[xfer:[^\]]+\]/g, "")
        .replace(/\s*\[corr:[^\]]+\]/g, "")
        .replace(/\s*\[res:[^\]]+\]/g, "")
        .trim();
      const thisResTag = pairedReservationId ? ` [res:${pairedReservationId}]` : "";
      const thisCounterDesc = `Reversa de transferencia (${cleanDesc}) [rev:${chargeId}]${thisResTag}`;
      const thisCounterCategory: "transfer_out" | "transfer_in" =
        charge.category === "transfer_out" ? "transfer_in" : "transfer_out";

      // Duplicate-guard: if a previous attempt created the source counter-charge
      // but then crashed, skip re-creation to avoid leaving a duplicate.
      const existingThisCharges = await storage.getCharges(reservationId);
      const thisCounterAmountStr = String(thisCounterAmount);
      const thisCounterAlreadyExists = existingThisCharges.some(
        (c: any) =>
          c.status === "active" &&
          c.description === thisCounterDesc &&
          c.amount === thisCounterAmountStr
      );

      if (thisCounterAlreadyExists) {
        console.warn(`[reverse-transfer] Duplicate source counter-charge already exists on ${reservationId} — skipping recreation`);
      } else {
        await storage.createCharge({
          reservationId,
          description: thisCounterDesc,
          amount: thisCounterAmountStr,
          date: today,
          category: thisCounterCategory,
          createdBy: operator,
          status: "active",
        });
      }

      // Record on this folio — guard against duplicates: a prior attempt may have
      // already written the adjustment even if the charge was skipped above.
      try {
        const thisFolio = await storage.getOrCreateFolio("reservation", reservationId);
        const thisFolioData = await storage.getFolioWithMovements(thisFolio.id);
        const thisFolioAdjAlreadyExists = thisFolioData?.movements?.some(
          (m: any) => m.description === thisCounterDesc
        );
        if (thisFolioAdjAlreadyExists) {
          console.warn(`[reverse-transfer] Folio adjustment already exists on folio ${thisFolio.id} — skipping`);
        } else {
          await storage.addFolioAdjustment(thisFolio.id, thisCounterCategory, absAmount, thisCounterDesc, operator);
        }
      } catch (e) { console.error("[reverse-transfer] this folio adjustment:", e); }

      // 7. Reverse the paired charge if found
      let pairedAlreadyExists = false;
      if (pairedCharge && pairedReservationId) {
        const pairedChargeId = pairedCharge.id ?? pairedCharge.id;
        const pairedCounterAmount = -parseFloat(pairedCharge.amount);
        const pairedCleanDesc = (pairedCharge.description as string)
          .replace(/\s*\[xfer:[^\]]+\]/g, "")
          .replace(/\s*\[corr:[^\]]+\]/g, "")
          .replace(/\s*\[res:[^\]]+\]/g, "")
          .trim();
        const pairedCounterDesc = `Reversa de transferencia (${pairedCleanDesc}) [rev:${pairedChargeId}] [res:${reservationId}]`;
        const pairedCounterCategory: "transfer_out" | "transfer_in" =
          pairedCharge.category === "transfer_out" ? "transfer_in" : "transfer_out";

        // Duplicate-guard: if an active charge with the same reservationId, amount, and
        // description already exists on the paired reservation (e.g. the previous reversal
        // crashed after creating this charge but before finishing), skip re-creation to
        // avoid leaving a duplicate.
        const existingPairedCharges = await storage.getCharges(pairedReservationId);
        const pairedCounterAmountStr = String(pairedCounterAmount);
        const duplicateExists = existingPairedCharges.some(
          (c: any) =>
            c.status === "active" &&
            c.description === pairedCounterDesc &&
            c.amount === pairedCounterAmountStr
        );

        if (duplicateExists) {
          pairedAlreadyExists = true;
          console.warn(`[reverse-transfer] Duplicate paired counter-charge already exists on ${pairedReservationId} — skipping recreation`);
        } else {
          await storage.createCharge({
            reservationId: pairedReservationId,
            description: pairedCounterDesc,
            amount: pairedCounterAmountStr,
            date: today,
            category: pairedCounterCategory,
            createdBy: operator,
            status: "active",
          });
        }

        // Record on the paired folio — guard against duplicates regardless of whether
        // the charge was freshly created or was already present from a prior attempt.
        try {
          const pairedFolio = await storage.getOrCreateFolio("reservation", pairedReservationId);
          const pairedFolioData = await storage.getFolioWithMovements(pairedFolio.id);
          const pairedFolioAdjAlreadyExists = pairedFolioData?.movements?.some(
            (m: any) => m.description === pairedCounterDesc
          );
          if (pairedFolioAdjAlreadyExists) {
            console.warn(`[reverse-transfer] Paired folio adjustment already exists on folio ${pairedFolio.id} — skipping`);
          } else {
            await storage.addFolioAdjustment(pairedFolio.id, pairedCounterCategory, absAmount, pairedCounterDesc, operator);
          }
        } catch (e) { console.error("[reverse-transfer] paired folio adjustment:", e); }
      }

      res.json({
        success: true,
        reversed: absAmount,
        pairedReversed: !!pairedCharge,
        alreadyExists: pairedAlreadyExists || undefined,
        otherRoom: (() => {
          if (charge.category === "transfer_out") {
            const m = charge.description.match(/→\s*Hab\.(\S+)/); return m ? m[1] : null;
          } else {
            const m = charge.description.match(/desde\s+Hab\.(\S+)/); return m ? m[1] : null;
          }
        })(),
        message: pairedCharge
          ? `Transferencia revertida: se canceló el cargo en ambos folios ($${absAmount.toFixed(2)})`
          : `Cargo revertido en este folio ($${absAmount.toFixed(2)}). No se encontró el cargo correspondiente en el otro folio — revisá manualmente.`,
      });
    } catch (error) {
      console.error("[reverse-transfer] Error:", error);
      res.status(500).json({ error: "Error al revertir la transferencia" });
    }
  });

  // Bulk transfer charges + accommodation + advances to another reservation
  app.post("/api/reservations/:id/bulk-transfer", requireAuth, async (req, res) => {
    try {
      const sourceId = req.params.id;
      const { targetReservationId, chargeIds = [], includeAccommodation = false, transferNote = "", paymentIds = [] } = req.body;
      const operator = (req as any).user?.username || "Sistema";

      if (!targetReservationId) return res.status(400).json({ error: "Se requiere reserva destino" });
      if (sourceId === targetReservationId) return res.status(400).json({ error: "Origen y destino no pueden ser iguales" });

      const sourceRes = await storage.getReservation(sourceId);
      if (!sourceRes) return res.status(404).json({ error: "Reserva origen no encontrada" });

      const targetRes = await storage.getReservation(targetReservationId);
      if (!targetRes) return res.status(404).json({ error: "Reserva destino no encontrada" });

      if (targetRes.status !== "checked_in" && targetRes.status !== "confirmed") {
        return res.status(400).json({ error: "La reserva destino debe estar activa (confirmada o con check-in)" });
      }

      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      const sourceRoom = sourceRes.room?.roomNumber || sourceRes.roomId || "?";
      const sourceGuest = sourceRes.guest ? `${sourceRes.guest.firstName} ${sourceRes.guest.lastName}` : "Huésped";
      const targetRoom = targetRes.room?.roomNumber || targetRes.roomId || "?";
      const targetGuest = targetRes.guest ? `${targetRes.guest.firstName} ${targetRes.guest.lastName}` : "Huésped";
      const noteRef = transferNote ? ` — ${transferNote}` : "";

      let chargesTransferred = 0;
      let accommodationTransferred = false;
      let paymentsTransferred = 0;

      // Move selected extra charges to target reservation
      for (const chargeId of chargeIds) {
        const charge = await storage.getCharge(chargeId);
        if (!charge || charge.reservationId !== sourceId || charge.status !== "active") continue;
        await storage.updateCharge(chargeId, {
          reservationId: targetReservationId,
          description: `${charge.description} [Transf. Hab.${sourceRoom} – ${sourceGuest}]`,
          createdBy: operator,
        });
        chargesTransferred++;
      }

      // Transfer accommodation charge (room total)
      if (includeAccommodation && parseFloat(sourceRes.totalRoomAmount || "0") > 0) {
        const roomAmount = parseFloat(sourceRes.totalRoomAmount!);

        // Create a charge in target representing the accommodation of the source
        await storage.createCharge({
          reservationId: targetReservationId,
          description: `Alojamiento Hab.${sourceRoom} – ${sourceGuest}${noteRef}`,
          amount: String(roomAmount),
          date: today,
          category: "room",
          createdBy: operator,
        });

        // Register a payment on source to zero out the room balance
        await storage.createPayment({
          reservationId: sourceId,
          amount: String(roomAmount),
          method: "transferencia",
          date: today,
          reference: `Transferido a Hab.${targetRoom} – ${targetGuest}`,
          receivedBy: operator,
          notes: `Cargo de alojamiento transferido a reserva de Hab.${targetRoom}${noteRef}`,
          billingTarget: "guest",
          status: "active",
        });

        accommodationTransferred = true;
      }

      // Transfer selected advances/payments to target reservation
      for (const paymentId of paymentIds) {
        const payResult = await db.execute(sql`SELECT * FROM payments WHERE id = ${paymentId}`);
        const pay = payResult.rows?.[0] as any;
        if (!pay || pay.reservation_id !== sourceId || pay.status !== "active") continue;
        await db.execute(sql`
          UPDATE payments
          SET reservation_id = ${targetReservationId},
              notes = COALESCE(notes, '') || ${` [Transf. desde Hab.${sourceRoom} – ${sourceGuest}${noteRef}]`}
          WHERE id = ${paymentId}
        `);
        paymentsTransferred++;
      }

      // Add note to source reservation
      const sourceNoteText = [
        includeAccommodation && accommodationTransferred ? `Alojamiento ($${sourceRes.totalRoomAmount})` : null,
        chargesTransferred > 0 ? `${chargesTransferred} cargo(s) extra` : null,
        paymentsTransferred > 0 ? `${paymentsTransferred} anticipo(s)` : null,
      ].filter(Boolean).join(" y ");

      if (sourceNoteText) {
        const existingNotes = sourceRes.notes || "";
        const newNote = `[Transf. a Hab.${targetRoom}/${targetGuest}] ${sourceNoteText} transferido(s)${noteRef}`;
        await storage.updateReservation(sourceId, {
          notes: existingNotes ? `${existingNotes}\n${newNote}` : newNote,
        });
      }

      res.json({
        success: true,
        chargesTransferred,
        accommodationTransferred,
        paymentsTransferred,
        targetReservationId,
      });
    } catch (error) {
      console.error("[bulk-transfer] Error:", error);
      res.status(500).json({ error: "Error al transferir cargos" });
    }
  });

  // Payments
  app.get("/api/reservations/:reservationId/payments", async (req, res) => {
    try {
      const includeAnulados = req.query.includeAnulados === "true";
      let result = includeAnulados
        ? await storage.getAllPaymentsIncludingAnulados(req.params.reservationId)
        : await storage.getPayments(req.params.reservationId);
      // invoice_ref used to be written only after the browser received the
      // ARCA response.  Recover the durable pre-ARCA claim here so the owner
      // screen remains actionable after a close/reload even if that PATCH
      // never reached us.
      const paymentIds = result.map((payment: any) => String(payment.id)).filter(Boolean);
      if (paymentIds.length) {
        try {
          const pending = await db.execute(sql`
            SELECT DISTINCT ON (payment_id)
              payment_id, id, tipo_comprobante, punto_venta, numero, cae, monto_total, estado
            FROM sales_invoices
            WHERE payment_id IN (${sql.join(paymentIds.map((id) => sql`${id}`), sql`, `)})
              AND estado IN ('emitida', 'autorizacion_pendiente')
            ORDER BY payment_id, created_at DESC, id DESC
          `);
          const byPayment = new Map((pending.rows as any[]).map((invoice) => [
            String(invoice.payment_id),
            {
              id: Number(invoice.id),
              tipoComprobante: invoice.tipo_comprobante,
              puntoVenta: Number(invoice.punto_venta),
              numero: Number(invoice.numero),
              cae: invoice.cae,
              montoTotal: invoice.monto_total,
              authorizationPending: invoice.estado === "autorizacion_pendiente",
            },
          ]));
          result = result.map((payment: any) => {
            const invoice = byPayment.get(String(payment.id));
            if (!invoice || payment.invoiceRef || payment.invoice_ref) return payment;
            return {
              ...payment,
              ...(invoice.authorizationPending
                ? { pendingAuthorization: invoice }
                : { pendingInvoiceLink: invoice, invoiceLinkFailed: true }),
            };
          });
        } catch (enrichmentError: any) {
          // Recovery metadata is supplementary. A missing production migration
          // must never hide real payments or block the reservation folio.
          console.error("[reservation-payments] Invoice recovery enrichment failed", {
            reservationId: req.params.reservationId,
            code: enrichmentError?.code,
            message: enrichmentError?.message,
          });
        }
      }
      res.json(result);
    } catch (error: any) {
      console.error("[reservation-payments] Failed to load payments", {
        reservationId: req.params.reservationId,
        code: error?.code,
        message: error?.message,
      });
      res.status(500).json({ error: "Error fetching payments" });
    }
  });

  app.get("/api/reservations/:reservationId/payments/total", async (req, res) => {
    try {
      const total = await storage.getPaymentsTotal(req.params.reservationId);
      res.json({ total });
    } catch (error) {
      res.status(500).json({ error: "Error fetching payments total" });
    }
  });

  app.post("/api/payments", requireAuth, async (req, res) => {
    let groupPaymentLockClient: PoolClient | undefined;
    let lockedReservationId: string | undefined;
    let groupRowTransactionOpen = false;
    let postCheckoutInvoiceId: number | undefined;
    try {
      const user = (req as any).user;
      const paymentRequest = parseReservationPaymentRequest(req.body, String(user?.id || user?.username || ""));
      delete req.body.paymentRequestId;
      delete req.body.paymentRequestFingerprint;
      if (paymentRequest) {
        const existing = await storage.getReservationPaymentRequest(paymentRequest);
        if (existing) return res.status(200).json(existing);
      }
      if (req.body.method === "cuenta_corriente") assertFinancialSchemaReady();
      // Prefactura emits the invoice before recording its payment. Persist the
      // invoice reference with the payment creation itself instead of relying
      // on a later best-effort PATCH that could leave an orphaned payment.
      if (req.body.invoiceData) {
        req.body.invoiceRef = JSON.stringify(req.body.invoiceData);
        req.body.invoiceLinkFailed = false;
        delete req.body.invoiceData;
      }
      if (req.body.reservationId) {
        const reservation = await storage.getReservation(req.body.reservationId);
        if (reservation?.status === "checked_out" && req.body.invoiceRef && !(reservation as any).groupId) {
          if (!hasPermission(String(req.user?.role || ""), "sidebar:/billing")) return res.status(403).json({ error: "No tenés permiso para gestionar la cuenta." });
          let ref: any;
          try { ref = JSON.parse(String(req.body.invoiceRef)); } catch { /* invalid identity is rejected below */ }
          if (!paymentRequest || !Number.isSafeInteger(Number(ref?.id)) || Number(ref.id) <= 0) return res.status(400).json({ error: "Seleccioná una factura vigente y una operación de cobro válida." });
          postCheckoutInvoiceId = Number(ref.id);
        }
        if (reservation && isReservationLocked(reservation) && postCheckoutInvoiceId === undefined && req.body.paymentPurpose!=='group_room_collection' && !((reservation as any).groupId&&req.body.paymentPurpose!=='personal_extras'&&req.body.invoiceRef)) {
          return res.status(403).json({ error: "No se puede agregar pagos a una reserva cerrada de días anteriores" });
        }
      }
      if (req.body.billingTarget && !["guest", "company", "agency"].includes(req.body.billingTarget)) {
        req.body.billingTarget = "guest";
      }
      if (!req.body.date) {
        const now = new Date();
        req.body.date = now.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      }
      const rawMethod = req.body.method;
      const reservationForPayment = req.body.reservationId
        ? await storage.getReservation(req.body.reservationId)
        : null;
      if (req.xeniaPmsAccess?.operationsEnabled && (!reservationForPayment ||
          !["confirmed", "pending", "checked_in"].includes(reservationForPayment.status) || reservationForPayment.groupId))
        return res.status(409).json({ error: "Este ensayo admite cobros en estadías individuales activas." });
      let groupPersonalExtras = false;
      let groupIndividualFolio = false;
      if (reservationForPayment) {
        const [groupLink] = await db.select().from(groupReservationLinks)
          .where(eq(groupReservationLinks.reservationId, reservationForPayment.id));
        const paymentPurpose = req.body.paymentPurpose;
        if(groupLink && paymentPurpose!=="personal_extras"){
          lockedReservationId=reservationForPayment.id;
          groupPaymentLockClient=await pool.connect();
          await groupPaymentLockClient.query("SELECT pg_advisory_lock(hashtext($1))",[`reservation-finance:${lockedReservationId}`]);
          await groupPaymentLockClient.query("BEGIN");groupRowTransactionOpen=true;
          if(paymentRequest){const existing=await storage.getReservationPaymentRequest(paymentRequest);if(existing)return res.status(200).json(existing);}
          await groupPaymentLockClient.query("SELECT id FROM groups WHERE id=$1 FOR UPDATE",[groupLink.groupId]);
          if(paymentPurpose==='group_room_collection'){
            if(!paymentRequest||!['efectivo','cash','transferencia','transfer','tarjeta_debito','debit_card','tarjeta_credito','credit_card','mercadopago'].includes(String(req.body.method)))return res.status(400).json({error:'El cobro necesita una clave de operación y un medio de pago directo.'});
            const account=await groupAccountSnapshot(reservationForPayment.id);
            if((account.unassigned>0.009||account.reviewReceipts.length)&&req.body.acknowledgeUnassignedAdvance!==true)return res.status(409).json({notApplied:true,error:'Hay anticipos del grupo sin asignar. Elegí aplicarlos o confirmá que este es un cobro nuevo.'});
            if(!['confirmed','checked_in','checked_out'].includes(account.status)||!Number.isFinite(Number(req.body.amount))||Number(req.body.amount)<=0||Number(req.body.amount)>account.balance+0.009)return res.status(409).json({notApplied:true,error:'El cobro supera el saldo pendiente de esta habitación.'});
            req.body.receiptType='none';delete req.body.invoiceRef;delete req.body.invoiceLinkFailed;
          }else {
            if(!req.body.invoiceRef)return res.status(409).json({error:'Para cobrar esta habitación sin emitir otra factura, usá Registrar pago sin facturar desde su folio.',code:'GROUP_PAYMENT_REQUIRED'});
            await assertIndividualGroupPayment(groupLink.groupId,reservationForPayment.id,req.body,paymentRequest?.id);
          }
          groupIndividualFolio=true;
        }
        if (groupLink && !groupIndividualFolio) {
          if (paymentPurpose !== "personal_extras") {
            return res.status(409).json({
              error: "Los pagos de alojamiento de una reserva grupal deben registrarse desde el cobro del grupo",
              code: "GROUP_PAYMENT_REQUIRED",
            });
          }
          if (!["efectivo", "cash", "tarjeta_debito", "debit_card", "tarjeta_credito", "credit_card", "transferencia", "transfer", "mercadopago"].includes(String(req.body.method || ""))) {
            return res.status(409).json({
              error: "Los extras personales de una reserva grupal requieren un medio de pago directo",
              code: "GROUP_PERSONAL_EXTRAS_CASH_ONLY",
            });
          }
          groupPersonalExtras = true;
          lockedReservationId = reservationForPayment.id;
          groupPaymentLockClient = await pool.connect();
          await groupPaymentLockClient.query(
            "SELECT pg_advisory_lock(hashtext($1))",
            [`reservation-finance:${lockedReservationId}`],
          );
          await groupPaymentLockClient.query("BEGIN");
          groupRowTransactionOpen = true;
          // A concurrent retry may have waited for the original collection.
          // Replay it before recalculating the now-reduced extras allowance.
          if (paymentRequest) {
            const existing = await storage.getReservationPaymentRequest(paymentRequest);
            if (existing) return res.status(200).json(existing);
          }
          await groupPaymentLockClient.query(
            "SELECT id FROM groups WHERE id = $1 FOR UPDATE",
            [groupLink.groupId],
          );
          const outstandingExtras = await db.execute(groupPersonalExtrasFactsQuery(lockedReservationId));
          const capRow = outstandingExtras.rows[0] as any;
          const cap = calculateGroupPersonalExtrasCap({
            config: capRow?.config,
            extras: capRow?.extras,
            directPaid: capRow?.direct_paid,
            lodging: capRow?.room_lodging,
            personalPaid: capRow?.personal_paid,
            groupFunds: capRow?.group_funds,
            groupLodging: capRow?.group_lodging,
          });
          const requestedAmount = Number(req.body.amount);
          if (capRow?.config !== "accommodation") {
            return res.status(409).json({
              error: "Los extras de esta reserva se facturan al grupo según su configuración",
              code: "GROUP_PERSONAL_EXTRAS_DISABLED",
              cap: 0,
            });
          }
          const masterFundingAboveLodging = Math.max(
            0,
            Number(capRow?.group_funds || 0) - Number(capRow?.group_lodging || 0),
          );
          if (masterFundingAboveLodging > 0.009) {
            return res.status(409).json({
              error: "No se puede atribuir el excedente del Folio Maestro a esta habitación; concilie el saldo grupal antes de cobrar extras personales",
              code: "GROUP_PERSONAL_EXTRAS_FUNDING_UNCERTAIN",
              cap: 0,
            });
          }
          if (!Number.isFinite(requestedAmount) || requestedAmount <= 0 || requestedAmount > cap + 0.009) {
            return res.status(409).json({
              error: "El pago de extras supera el saldo de extras personales verificado",
              code: "GROUP_PERSONAL_EXTRAS_CAP",
              cap,
            });
          }
        } else if(paymentPurpose==='group_room_collection'&&!groupLink){return res.status(400).json({error:'La reserva no pertenece a un grupo.'});
        } else if (paymentPurpose === "personal_extras") {
          return res.status(400).json({ error: "personal_extras solo se permite en reservas vinculadas a un grupo" });
        }
        delete req.body.paymentPurpose;
      }
      if (groupPersonalExtras) {
        req.body.notes = `[personal_extras] ${String(req.body.notes || "").trim()}`.trim();
      }
      const billingTarget = req.body.billingTarget || "guest";
      const effectiveCompanyId = billingTarget === "company"
        ? (reservationForPayment?.companyId || req.body.companyId || null)
        : null;
      const effectiveAgencyId = billingTarget === "agency"
        ? (reservationForPayment?.agencyId || req.body.agencyId || null)
        : null;
      // Persist the actual CC owner on the payment. Depending only on the
      // reservation makes historical payments change meaning if its links are
      // edited later and leaves reconciliation without a durable entity ID.
      if (billingTarget === "company") req.body.companyId = effectiveCompanyId;
      if (billingTarget === "agency") req.body.agencyId = effectiveAgencyId;
      const effectiveCompany = effectiveCompanyId
        ? ((reservationForPayment as any)?.company || await storage.getCompany(effectiveCompanyId))
        : null;
      const effectiveAgency = effectiveAgencyId
        ? ((reservationForPayment as any)?.agency || await storage.getAgency(effectiveAgencyId))
        : null;
      const effectiveGuest = billingTarget === "guest" && reservationForPayment?.guestId
        ? ((reservationForPayment as any)?.guest || await storage.getGuest(reservationForPayment.guestId))
        : null;
      if (req.body.method === "cuenta_corriente") {
        if (billingTarget === "company" && !effectiveCompany) {
          return res.status(400).json({ error: "La empresa seleccionada para Cuenta Corriente no existe" });
        }
        if (billingTarget === "agency" && !effectiveAgency) {
          return res.status(400).json({ error: "La agencia seleccionada para Cuenta Corriente no existe" });
        }
        if (billingTarget === "guest" && !effectiveGuest) {
          return res.status(400).json({ error: "La reserva no tiene un huésped válido para Cuenta Corriente" });
        }
      }
      const ccOwnerName = billingTarget === "company"
        ? (effectiveCompany?.razonSocial || effectiveCompany?.nombreFantasia || "Empresa vinculada")
        : billingTarget === "agency"
          ? (effectiveAgency?.razonSocial || effectiveAgency?.nombreFantasia || "Agencia vinculada")
          : null;
      const cashLabel = reservationForPayment
        ? [
            req.body.method === "cuenta_corriente" ? ccOwnerName : null,
            `Reserva ${reservationForPayment.reservationCode}`,
            reservationForPayment.room?.roomNumber ? `Hab. ${reservationForPayment.room.roomNumber}` : null,
            reservationForPayment.guest ? `${reservationForPayment.guest.lastName}${reservationForPayment.guest.firstName ? ", " + reservationForPayment.guest.firstName : ""}` : null,
            `Pago ${rawMethod}`,
          ].filter(Boolean).join(" — ")
        : `Pago manual - ${req.body.description || "Sin descripción"}`;
      let accountSettlement: {
        entityType: "company" | "agency" | "guest";
        entityId: string;
        description: string;
        reference?: string;
        createdBy?: string;
        invoiceId?: number;
      } | undefined;
      if (req.body.method === "cuenta_corriente" && reservationForPayment) {
        const entityId = billingTarget === "company"
          ? effectiveCompanyId
          : billingTarget === "agency"
            ? effectiveAgencyId
            : reservationForPayment.guestId;
        if (entityId) {
          let invoiceId: number | undefined;
          try {
            const parsed = JSON.parse(String(req.body.invoiceRef || ""));
            if (Number.isInteger(Number(parsed?.id))) invoiceId = Number(parsed.id);
          } catch { /* legacy/manual payments have no invoice identity */ }
          accountSettlement = {
            entityType: billingTarget as "company" | "agency" | "guest",
            entityId,
            description: `Estadía ${reservationForPayment.reservationCode} — Hab. ${reservationForPayment.room?.roomNumber || reservationForPayment.roomId}`,
            reference: req.body.invoiceRef || undefined,
            createdBy: (req as any).user?.id || null,
            invoiceId,
          };
        }
      }
      const payment = await storage.createReservationPaymentWithLedger({
        paymentRequest,
        expectedCashShift: req.xeniaPmsAccess?.cashShift,
        postCheckoutInvoiceId,
        expectedReservationStatus: reservationForPayment?.status,
        payment: req.body,
        sourceLabel: groupPersonalExtras ? `[personal_extras] ${cashLabel}` : cashLabel,
        registeredBy: (req as any).user?.username,
        receiptType: req.body.receiptType,
        accountSettlement,
      });

      if (payment.paymentRequestReplayed) return res.status(200).json(payment);
      await audit(req, "create", "payments",
        `${groupPersonalExtras ? "Pago de extras personales" : "Pago registrado"}: $${req.body.amount} (${req.body.method}) — Reserva ${req.body.reservationId || "N/A"}`,
        { entityType: "payment", entityId: payment.id }
      );
      res.status(201).json(payment);
    } catch (error) {
      res.status((error as { statusCode?: number })?.statusCode || 500).json({
        error: (error as Error)?.message || "Error creating payment",
      });
    } finally {
      if (groupPaymentLockClient && lockedReservationId) {
        if (groupRowTransactionOpen) {
          await groupPaymentLockClient.query("COMMIT").catch(async () =>
            groupPaymentLockClient!.query("ROLLBACK").catch(() => undefined),
          );
        }
        await groupPaymentLockClient.query(
          "SELECT pg_advisory_unlock(hashtext($1))",
          [`reservation-finance:${lockedReservationId}`],
        ).catch(() => undefined);
        groupPaymentLockClient.release();
      }
    }
  });

  app.patch("/api/payments/:id", requireAuth, async (req, res) => {
    try {
      if(Object.keys(req.body||{}).some(k=>!["notes","reference"].includes(k)))return res.status(409).json({error:"Los importes, medios y vínculos fiscales se modifican desde su acción de corrección o vinculación; no mediante edición directa."});
      const current = await db.execute(sql`SELECT reservation_id FROM payments WHERE id = ${req.params.id}`);
      const reservationId = String((current.rows[0] as any)?.reservation_id || "");
      const payment = await withInvoiceAdvisoryLock(
        pool,
        `folio-invoice:${reservationId}`,
        async () => {
          await assertPaymentHasNoUnresolvedCreditHold(req.params.id);
          return storage.updatePayment(req.params.id, req.body);
        },
      );
      if (!payment) {
        return res.status(404).json({ error: "Payment not found" });
      }
      res.json(payment);
    } catch (error: any) {
      res.status(error?.statusCode || 500).json({ error: error?.message || "Error updating payment" });
    }
  });

  app.patch("/api/payments/:id/anular", requireAuth, async (req, res) => {
    let creditLockClient: PoolClient | undefined;
    let creditLockKey = "";
    try {
      const { motivoAnulacion, anuladoPor } = req.body;
      if (!motivoAnulacion?.trim()) {
        return res.status(400).json({ error: "El motivo de anulación es requerido" });
      }
      const payResult = await db.execute(sql`SELECT * FROM payments WHERE id = ${req.params.id}`);
      const pay = payResult.rows?.[0] as any;
      if (!pay) return res.status(404).json({ error: "Pago no encontrado" });
      if (pay.status === "anulado") return res.status(400).json({ error: "El pago ya está anulado" });
      creditLockClient = await pool.connect();
      creditLockKey = `folio-invoice:${pay.reservation_id}`;
      await creditLockClient.query("SELECT pg_advisory_lock(hashtext($1))", [creditLockKey]);
      await assertPaymentHasNoUnresolvedCreditHold(req.params.id);

      // Solo permite anular pagos del día de hoy
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      if (pay.date !== today) {
        return res.status(400).json({ error: "Solo se pueden anular pagos registrados el día de hoy" });
      }

      if (pay.reservation_id) {
        const reservation = await storage.getReservation(pay.reservation_id);
        if (reservation && isReservationLocked(reservation)) {
          return res.status(403).json({ error: "No se puede anular pagos de una reserva cerrada" });
        }
      }

      const user = (req as any).user;
      const operator = anuladoPor || user?.username || "sistema";
      const paymentClassification = classifyReservationPaymentMethod(pay.method);
      const normalizedPaymentMethod = paymentClassification.method;
      const isNonCashSettlement = paymentClassification.informational;
      const atomicVoid = await storage.voidReservationPaymentAtomic(req.params.id, operator, motivoAnulacion);
      return res.json({ ...atomicVoid, payment: { id: pay.id, status: "anulado" } });

      const updated = await db.execute(sql`
        UPDATE payments SET status = 'anulado', anulado_por = ${operator},
        motivo_anulacion = ${motivoAnulacion}, anulado_at = NOW()
        WHERE id = ${req.params.id} RETURNING *
      `);

      // ── 1. Contraasiento en el folio de la reserva ────────────────────────
      if (pay.reservation_id) {
        try {
          const folio = await storage.getOrCreateFolio("reservation", pay.reservation_id);
          const methodLabel: Record<string, string> = {
            efectivo: "Efectivo", tarjeta_debito: "Tarj. Débito", tarjeta_credito: "Tarj. Crédito",
            transferencia: "Transferencia", mercadopago: "MercadoPago", cuenta_corriente: "Cta. Corriente",
          };
          await storage.addFolioAdjustment(
            folio.id, "void", parseFloat(pay.amount),
            `Anulación pago ${methodLabel[pay.method] || pay.method} — ${motivoAnulacion}`,
            operator, undefined, motivoAnulacion
          );
        } catch (e) { console.error("[anular-pago] folio void:", e); }

        // ── 2. Contraasiento en caja (reversal de ingreso) ────────────────
        try {
          if (isNonCashSettlement) {
            await db.execute(sql`
              UPDATE cash_movements
              SET anulado = true, motivo_anulacion = ${motivoAnulacion},
                  anulado_por = ${operator}, anulado_at = NOW()
              WHERE payment_id = ${pay.id} AND movement_type = 'informational'
                AND anulado = false
            `);
            // Current-account cargoes are reversed in the account ledger, never
            // as a Caja expense. The void payment id makes retries harmless.
            if (normalizedPaymentMethod === "cuenta_corriente" || normalizedPaymentMethod === "current_account") {
              await db.execute(sql`
                INSERT INTO account_movements
                  (entity_type, entity_id, date, type, description, amount,
                   reservation_id, reference, payment_method, created_by)
                SELECT entity_type, entity_id, CURRENT_DATE, 'ajuste',
                  ${`Anulación cargo CC — ${motivoAnulacion}`}, -amount,
                  reservation_id, ${`void:${pay.id}`}, 'current_account', ${operator}
                FROM account_movements cargo
                WHERE cargo.reservation_id = ${pay.reservation_id}
                  AND cargo.type = 'cargo'
                  AND cargo.amount::numeric = ${pay.amount}::numeric
                    AND cargo.reference IS NOT DISTINCT FROM ${pay.reference || null}
                  AND NOT EXISTS (
                    SELECT 1 FROM account_movements a
                    WHERE a.reference = ${`void:${pay.id}`}
                  )
                ORDER BY cargo.created_at DESC LIMIT 1
              `);
            }
          }
          if (!isNonCashSettlement) {
          const reservation = await storage.getReservation(pay.reservation_id);
          const label = reservation
            ? [
                `Anulación ${reservation!.reservationCode}`,
                reservation!.room?.roomNumber ? `Hab. ${reservation!.room.roomNumber}` : null,
                reservation!.guest ? `${reservation!.guest.lastName}${reservation!.guest.firstName ? ", " + reservation!.guest.firstName : ""}` : null,
                pay.method,
              ].filter(Boolean).join(" — ")
            : `Anulación pago — ${pay.method}`;
          await storage.registerCashMovement(
            "reception", "payment_void", pay.id, label,
            pay.method, String(pay.amount), "expense", operator
          );
          }
        } catch (e) { console.error("[anular-pago] cash reversal:", e); }

        // ── 3. Nota de crédito automática si el pago tenía factura ────────
        let notaCreditoGenerada = false;
        const facturaTypes: Record<string, string> = { factura_a: "FA", factura_b: "FB", factura_c: "FC" };
        if (pay.receipt_type && facturaTypes[pay.receipt_type]) {
          try {
            const tipoComprobante = facturaTypes[pay.receipt_type];
            const invRows = await db.execute(sql`
              SELECT * FROM sales_invoices
              WHERE entity_id = ${pay.reservation_id}
                AND tipo_comprobante = ${tipoComprobante}
                AND estado = 'activa'
              ORDER BY id DESC LIMIT 1
            `);
            const invoice = invRows.rows?.[0] as any;
            if (invoice) {
              const tipoNC = tipoComprobante === "FA" ? "NCA" : "NCB";
              const nc = await emitirFactura({
                tipoComprobante: tipoNC as any,
                cliente: {
                  razonSocial: invoice.cliente_razon_social,
                  cuit: invoice.cliente_cuit,
                  dni: invoice.cliente_dni,
                  condicionIva: invoice.cliente_condicion_iva,
                  domicilio: invoice.cliente_domicilio,
                },
                items: invoice.items ?? [],
                facturaOriginalId: invoice.id,
                comprobanteAsociado: buildComprobanteAsociado(invoice),
                operador: user?.fullName || user?.username,
              } as any);
              await db.execute(sql`
                UPDATE sales_invoices SET estado = 'anulada', nota_credito_id = ${nc.id}
                WHERE id = ${invoice.id}
              `);
              notaCreditoGenerada = true;
              // Informativo en Caja de Recepción para control — solo ajusta
              // el estado fiscal de la factura, no mueve plata por sí misma
              // (el reverso real de lo cobrado ya se registró arriba, como
              // "payment_void").
              try {
                const nroNC = `${nc.tipoComprobante}-${String(nc.numero).padStart(8, "0")}`;
                const nroOriginal = `${invoice.tipo_comprobante}-${String(invoice.numero).padStart(8, "0")}`;
                await storage.registerCashMovement(
                  "recepcion", "nota_credito", String(nc.id),
                  `${nroNC} s/${nroOriginal} — anulación de pago`,
                  "nc", String(parseFloat(String(nc.montoTotal || "0")).toFixed(2)), "informational",
                  user?.fullName || user?.username,
                );
              } catch (cashErr) { console.error("[anular-pago] nota-credito caja:", cashErr); }
            }
          } catch (e) { console.error("[anular-pago] nota-credito:", e); }
        }

        await audit(req, "update", "payments",
          `Pago anulado: $${pay.amount} (${pay.method}) — ${motivoAnulacion}`,
          { entityType: "payment", entityId: req.params.id }
        );

        // Flag in audit log when the payment had an AFIP invoice ref but no NC was generated
        if (pay.invoice_ref && !notaCreditoGenerada) {
          try {
            await audit(req, "update", "payments",
              `ALERTA FISCAL: pago anulado con factura electrónica vinculada sin Nota de Crédito — invoiceRef presente — ${motivoAnulacion}`,
              { entityType: "payment", entityId: req.params.id, details: { invoiceRef: pay.invoice_ref } }
            );
          } catch (e) { console.warn("[anular-pago] audit-fiscal-warning failed (non-fatal):", e); }
        }

        return res.json({ ...updated.rows[0], notaCreditoGenerada });
      }

      res.json(updated.rows[0]);
    } catch (e: any) {
      res.status(e?.statusCode || 500).json({ error: e.message });
    } finally {
      if (creditLockClient) {
        await creditLockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [creditLockKey]).catch(() => undefined);
        creditLockClient.release();
      }
    }
  });

  // Vincular resultado de factura electrónica a un pago/anticipo
  app.patch("/api/payments/:id/invoice", requireAuth, async (req, res) => {
    let creditLockClient: PoolClient | undefined;
    let creditLockKey = "";
    try {
      const { invoiceData } = req.body;
      if (!invoiceData) return res.status(400).json({ error: "invoiceData requerido" });
      const payResult = await db.execute(sql`SELECT id, reservation_id, invoice_ref, amount, status FROM payments WHERE id = ${req.params.id}`);
      if (!payResult.rows?.[0]) return res.status(404).json({ error: "Pago no encontrado" });
      const paymentBeforeLink = payResult.rows[0] as any;
      creditLockKey = `folio-invoice:${paymentBeforeLink.reservation_id}`;
      creditLockClient = await pool.connect();
      await creditLockClient.query("SELECT pg_advisory_lock(hashtext($1))", [creditLockKey]);
      await assertPaymentHasNoUnresolvedCreditHold(req.params.id);
      const lockedPaymentResult = await db.execute(sql`
        SELECT id, reservation_id, invoice_ref, amount, status FROM payments WHERE id = ${req.params.id}
      `);
      const lockedPayment = lockedPaymentResult.rows[0] as any;
      if (!lockedPayment) return res.status(404).json({ error: "Pago no encontrado" });
      if (!["active", null].includes(lockedPayment.status)) {
        return res.status(409).json({ error: "El pago no está activo" });
      }
      if (!Number.isInteger(Number(invoiceData.id)) || Number(invoiceData.id) <= 0) {
        return res.status(400).json({ error: "invoiceData.id requerido" });
      }
      const invoiceResult = await db.execute(sql`
        SELECT id, payment_id, reserva_id, estado, reconciliation_status,
               tipo_comprobante, punto_venta, numero, cae, cae_fecha_vto, monto_total
        FROM sales_invoices WHERE id = ${Number(invoiceData.id)} LIMIT 1
      `);
      const invoice = invoiceResult.rows[0] as any;
      if (!invoice || invoice.estado !== "emitida") {
        return res.status(409).json({ error: "La factura todavía no está autorizada" });
      }
      if (String(invoice.reserva_id || "") !== String(lockedPayment.reservation_id || "")) {
        return res.status(409).json({ error: "La factura no pertenece a la reserva de este pago" });
      }
      // New flows must carry the pre-ARCA claim.  A legacy invoice is accepted
      // only when it belongs to the same reservation and is not already named
      // by another payment's persisted reference.
      if (!invoice.payment_id) {
        const claimedElsewhere = await db.execute(sql`
          SELECT 1 FROM payments
          WHERE id <> ${req.params.id}
            AND invoice_ref IS NOT NULL
            AND invoice_ref::jsonb ->> 'id' = ${String(invoiceData.id)}
          LIMIT 1
        `);
        if (claimedElsewhere.rows.length) return res.status(409).json({ error: "La factura ya está vinculada a otro pago" });
      }
      const canonicalRef = canonicalInvoiceReference(invoice);
      let priorReapplications: any[] = [];
      let previousRef: any = null;
      try {
        previousRef = typeof lockedPayment.invoice_ref === "string"
          ? JSON.parse(lockedPayment.invoice_ref)
          : lockedPayment.invoice_ref;
        if (previousRef) assertSameOriginalInvoice(previousRef, canonicalRef);
        priorReapplications = Array.isArray(previousRef?.reapplications)
          ? previousRef.reapplications
          : [];
      } catch {
        throw Object.assign(new Error("El vínculo fiscal existente del pago no es válido"), { statusCode: 409 });
      }
      const preservedRef = {...canonicalRef,
        ...(priorReapplications.length?{reapplications:priorReapplications}:{}),
        ...(previousRef?.fundingReleases?{fundingReleases:previousRef.fundingReleases}:{})};
      const alreadyLinkedToTarget = Number(previousRef?.id) === Number(invoice.id);
      if (!alreadyLinkedToTarget) {
        const applied = await db.execute(sql`
          SELECT COALESCE(SUM(amount::numeric), 0) AS total
          FROM payments
          WHERE reservation_id = ${lockedPayment.reservation_id}
            AND id <> ${req.params.id}
            AND (status IS NULL OR status = 'active')
            AND invoice_ref IS NOT NULL
            AND invoice_ref::jsonb ->> 'id' = ${String(invoice.id)}
        `);
        const aggregate = Number((applied.rows[0] as any)?.total || 0) + Number(lockedPayment.amount || 0);
        if (aggregate > Number(invoice.monto_total || 0) + 0.009) {
          return res.status(409).json({ error: "Los pagos aplicados superan el total del comprobante" });
        }
      }
      const updated = await db.execute(sql`
        UPDATE payments
        SET invoice_ref = ${JSON.stringify(preservedRef)},
            invoice_link_failed = false
        WHERE id = ${req.params.id} RETURNING *
      `);
      const updatedPay = updated.rows[0] as any;
      if (invoice.payment_id && invoice.reconciliation_status === "pendiente") {
        await db.execute(sql`
          UPDATE sales_invoices
          SET reconciliation_status = 'conciliada', reconciliation_error = NULL, reconciliation_updated_at = now()
          WHERE id = ${Number(invoiceData.id)}
        `);
      }
      // Propagate invoice_ref to the associated group_payment when this payment was created
      // as part of a group payment distribution. Uses the deterministic group_payment_id FK
      // set at payment creation time — no heuristic matching.
      if (updatedPay?.group_payment_id) {
        try {
          await db.execute(sql`
            UPDATE group_payments
            SET invoice_ref = ${JSON.stringify(canonicalRef)}
            WHERE id = ${updatedPay.group_payment_id}
          `);
        } catch (propagateErr) {
          console.error("[invoice-link] Failed to propagate invoice_ref to group_payment:", propagateErr);
        }
      }
      res.json(updatedPay);
    } catch (e: any) {
      res.status(e?.statusCode || 500).json({ error: e.message });
    } finally {
      if (creditLockClient) {
        await creditLockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [creditLockKey]).catch(() => undefined);
        creditLockClient.release();
      }
    }
  });

  app.post("/api/payments/:id/resume-invoice", requireAuth, async (req, res) => {
    let lockClient: any = null;
    let lockKey = "";
    try {
      const owner = await db.execute(sql`SELECT reservation_id FROM payments WHERE id = ${req.params.id} LIMIT 1`);
      const reservationId = String((owner.rows[0] as any)?.reservation_id || "");
      if (!reservationId) return res.status(404).json({ error: "Pago no encontrado" });
      lockKey = `folio-invoice:${reservationId}`;
      lockClient = await pool.connect();
      await lockClient.query("SELECT pg_advisory_lock(hashtext($1))", [lockKey]);
      // Re-read under the exact folio lock used by issuance. Concurrent resume
      // requests serialize, and waiters return the already finalized invoice.
      const result = await db.execute(sql`
        SELECT si.* FROM sales_invoices si
        JOIN payments p ON p.id = si.payment_id
        WHERE si.payment_id = ${req.params.id}
          AND p.reservation_id = si.reserva_id
        LIMIT 1
      `);
      const draft = result.rows[0] as any;
      if (!draft) return res.status(404).json({ error: "No hay una autorización pendiente para este pago" });
      const alreadyResumed = draft.estado === "emitida";
      if (draft.estado !== "autorizacion_pendiente") {
        if (!alreadyResumed) {
          return res.status(409).json({ error: "El comprobante ya no está disponible para reanudar" });
        }
      }
      const invoice = alreadyResumed ? draft : await emitirFactura({
        tipoComprobante: draft.tipo_comprobante,
        cliente: { razonSocial: draft.cliente_razon_social, cuit: draft.cliente_cuit || undefined, dni: draft.cliente_dni || undefined, condicionIva: draft.cliente_condicion_iva, domicilio: draft.cliente_domicilio || undefined },
        items: draft.items,
        reservaId: draft.reserva_id || undefined,
        paymentId: req.params.id,
        puntoVentaOverride: Number(draft.punto_venta),
        cashFormaPago: draft.cash_forma_pago || undefined,
        sourceChargeIds: Array.isArray(draft.source_charge_ids) ? draft.source_charge_ids : undefined,
        sourceChargeAmounts: draft.source_charge_amounts || undefined,
        observaciones: draft.observaciones || undefined,
        recoveryInvoiceId: Number(draft.id),
      } as any);
      // Linking is part of recovery, not a second browser best-effort step.
      // These idempotent updates stay inside the folio advisory lock and do
      // not create payments, allocations, Caja, or Cuenta Corriente effects.
      const recoveryState = canonicalPaymentLinkState(invoice as any);
      const canonicalRef = recoveryState.invoice;
      const linked = await db.transaction(async (tx) => {
        const paymentResult = await tx.execute(sql`
          UPDATE payments
          SET invoice_ref = (COALESCE(invoice_ref::jsonb,'{}'::jsonb) || ${recoveryState.invoiceRef}::jsonb)::text, invoice_link_failed = ${recoveryState.invoiceLinkFailed}
          WHERE id = ${req.params.id}
            AND reservation_id = ${reservationId}
          RETURNING *
        `);
        const payment = paymentResult.rows[0] as any;
        if (!payment) throw Object.assign(new Error("Pago no encontrado"), { statusCode: 404 });
        await tx.execute(sql`
          UPDATE sales_invoices
          SET reconciliation_status = ${recoveryState.reconciliationStatus},
              reconciliation_error = ${recoveryState.reconciliationError},
              reconciliation_updated_at = now()
          WHERE id = ${Number((invoice as any).id)} AND payment_id = ${req.params.id}
        `);
        if (payment.group_payment_id) {
          await tx.execute(sql`
            UPDATE group_payments
            SET invoice_ref = ${JSON.stringify(canonicalRef)}
            WHERE id = ${payment.group_payment_id}
          `);
        }
        return payment;
      });
      res.json({ invoice: canonicalRef, payment: linked, linked: true, alreadyResumed });
    } catch (e: any) {
      res.status(e?.statusCode || 500).json({ error: e?.message || "No se pudo reanudar la autorización ARCA" });
    } finally {
      if (lockClient) {
        await lockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [lockKey]).catch(() => undefined);
        lockClient.release();
      }
    }
  });

  // Reutilizar el importe liberado por una NC sin reemplazar el comprobante
  // original del pago. The nested allocation is idempotent by invoice id.
  app.patch("/api/payments/:id/invoice-reapplication", requireAuth, async (req, res) => {
    try {
      return res.status(410).json({
        error: "Endpoint obsoleto. Reaplicá el crédito mediante la confirmación de la factura.",
      });
      /*
      const { invoiceData } = req.body;
      const amount = Number(req.body.amount);
      if (!invoiceData?.id || !Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ error: "invoiceData y amount positivo requeridos" });
      }
      const paymentResult = await db.execute(sql`
        SELECT * FROM payments
        WHERE id = ${req.params.id}
        FOR UPDATE
      `);
      const payment = paymentResult.rows?.[0] as any;
      if (!payment) return res.status(404).json({ error: "Pago no encontrado" });
      if (payment.status === "anulado") return res.status(409).json({ error: "El pago está anulado" });
      if (["cuenta_corriente", "current_account"].includes(String(payment.method))) {
        return res.status(409).json({ error: "Cuenta Corriente no puede reaplicarse como crédito" });
      }
      const targetResult = await db.execute(sql`
        SELECT id, reserva_id, tipo_comprobante, monto_total, monto_acreditado, estado
        FROM sales_invoices WHERE id = ${Number(invoiceData.id)}
        FOR UPDATE
      `);
      const target = targetResult.rows?.[0] as any;
      if (!target) return res.status(404).json({ error: "Factura destino no encontrada" });
      if (String(target.reserva_id) !== String(payment.reservation_id)) {
        return res.status(403).json({ error: "La factura destino no pertenece a la reserva del pago" });
      }
      if (!["FA", "FB", "FC", "FT", "FM", "FMB"].includes(String(target.tipo_comprobante)) ||
        !["emitida", "parcial"].includes(String(target.estado))) {
        return res.status(409).json({ error: "La factura destino no está activa para reaplicación" });
      }
      const entry = {
        invoiceId: target.id,
        tipoComprobante: target.tipo_comprobante,
        amount: Number(amount.toFixed(2)),
      };
      if (!payment.invoice_ref) {
        return res.status(409).json({ error: "El pago no tiene un comprobante original para conservar" });
      }
      const originalRef = JSON.parse(payment.invoice_ref);
      const previousReapplications = Array.isArray(originalRef.reapplications)
        ? originalRef.reapplications
        : [];
      if (previousReapplications.some((item: any) =>
        Number(item?.invoiceId ?? item?.id) === Number(invoiceData.id))) {
        return res.json(payment);
      }
      const invoiceIds = [
        Number(originalRef.id),
        ...previousReapplications.map((item: any) => Number(item?.invoiceId ?? item?.id)),
      ].filter((id) => Number.isInteger(id) && id > 0);
      if (invoiceIds.length === 0) {
        return res.status(409).json({ error: "No se pudo identificar el comprobante original del pago" });
      }
      const invoiceResult = await db.execute(sql`
        SELECT id, tipo_comprobante, punto_venta, numero, monto_total, monto_acreditado, estado
        FROM sales_invoices
        WHERE id IN (${sql.join(invoiceIds.map((id) => sql`${id}`), sql`, `)})
      `);
      const available = getAvailableReservationAdvancePayments(
        [payment],
        invoiceResult.rows as any[],
      )[0]?.availableAdvanceAmount || 0;
      if (amount > available + 0.009) {
        return res.status(409).json({
          error: `El pago sólo tiene $${available.toFixed(2)} disponible para reaplicar`,
        });
      }
      const updated = await db.execute(sql`
        UPDATE payments
        SET invoice_ref = jsonb_set(
          invoice_ref::jsonb,
          '{reapplications}',
          COALESCE(invoice_ref::jsonb->'reapplications', '[]'::jsonb) || ${JSON.stringify(entry)}::jsonb
        )::text
        WHERE id = ${req.params.id}
          AND invoice_ref IS NOT NULL
          AND NOT COALESCE(invoice_ref::jsonb->'reapplications', '[]'::jsonb)
            @> ${JSON.stringify([{ invoiceId: invoiceData.id }])}::jsonb
        RETURNING *
      `);
      if (updated.rows?.[0]) return res.json(updated.rows[0]);
      // A concurrent retry may have committed the same target between the
      // idempotency check and UPDATE. It is already the desired state.
      const retry = await db.execute(sql`SELECT * FROM payments WHERE id = ${req.params.id}`);
      const retryRef = retry.rows?.[0] as any;
      const retryApps = retryRef?.invoice_ref ? JSON.parse(retryRef.invoice_ref).reapplications : [];
      if (retryApps.some((item: any) => Number(item?.invoiceId) === Number(target.id))) {
        return res.json(retryRef);
      }
      return res.status(409).json({ error: "No se pudo registrar la reaplicación del pago" });
      */
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Marcar vínculo de factura como fallido (y guardar datos de la factura para reintento posterior)
  app.patch("/api/payments/:id/invoice-link-failed", requireAuth, async (req, res) => {
    let creditLockClient: PoolClient | undefined;
    let creditLockKey = "";
    try {
      const { invoiceData } = req.body;
      const payResult = await db.execute(sql`SELECT id, reservation_id FROM payments WHERE id = ${req.params.id}`);
      if (!payResult.rows?.[0]) return res.status(404).json({ error: "Pago no encontrado" });
      creditLockKey = `folio-invoice:${String((payResult.rows[0] as any).reservation_id)}`;
      creditLockClient = await pool.connect();
      await creditLockClient.query("SELECT pg_advisory_lock(hashtext($1))", [creditLockKey]);
      await assertPaymentHasNoUnresolvedCreditHold(req.params.id);
      const lockedPaymentResult = await db.execute(sql`
        SELECT invoice_ref FROM payments WHERE id = ${req.params.id}
      `);
      const lockedInvoiceRef = (lockedPaymentResult.rows[0] as any)?.invoice_ref;
      let preservedInvoiceData = invoiceData;
      if (invoiceData && lockedInvoiceRef) {
        try {
          const previousRef = typeof lockedInvoiceRef === "string"
            ? JSON.parse(lockedInvoiceRef)
            : lockedInvoiceRef;
          assertSameOriginalInvoice(previousRef, invoiceData);
          preservedInvoiceData = {
            ...previousRef,
            ...invoiceData,
            ...(previousRef.fundingReleases?{fundingReleases:previousRef.fundingReleases}:{}),
            id: previousRef.id,
            tipoComprobante: previousRef.tipoComprobante ?? previousRef.tipo_comprobante,
            puntoVenta: previousRef.puntoVenta ?? previousRef.punto_venta,
            numero: previousRef.numero,
            ...(Array.isArray(previousRef?.reapplications)
              ? { reapplications: previousRef.reapplications }
              : {}),
          };
        } catch {
          throw Object.assign(new Error("El vínculo fiscal existente del pago no es válido"), { statusCode: 409 });
        }
      }
      // Store invoice data (so the re-link action can use it later) and mark as failed
      const updated = await db.execute(sql`
        UPDATE payments
        SET invoice_link_failed = true
            ${preservedInvoiceData ? sql`, invoice_ref = ${JSON.stringify(preservedInvoiceData)}` : sql``}
        WHERE id = ${req.params.id} RETURNING *
      `);
      res.json(updated.rows[0]);
    } catch (e: any) {
      res.status(e?.statusCode || 500).json({ error: e.message });
    } finally {
      if (creditLockClient) {
        await creditLockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [creditLockKey]).catch(() => undefined);
        creditLockClient.release();
      }
    }
  });

  app.delete("/api/payments/:id", async (req, res) => {
    console.warn(`[DEPRECADO] DELETE /api/payments/${req.params.id} — usar PATCH /anular`);
    let creditLockClient: PoolClient | undefined;
    let creditLockKey = "";
    try {
      const payResult = await db.execute(sql`SELECT reservation_id FROM payments WHERE id = ${req.params.id}`);
      const payRow = payResult.rows?.[0] as any;
      if (payRow?.reservation_id) {
        creditLockKey = `folio-invoice:${payRow.reservation_id}`;
        creditLockClient = await pool.connect();
        await creditLockClient.query("SELECT pg_advisory_lock(hashtext($1))", [creditLockKey]);
        await assertPaymentHasNoUnresolvedCreditHold(req.params.id);
        const reservation = await storage.getReservation(payRow.reservation_id);
        if (reservation && isReservationLocked(reservation)) {
          return res.status(403).json({ error: "No se puede eliminar pagos de una reserva cerrada de días anteriores" });
        }
      }
      const deleted = await storage.deletePayment(req.params.id);
      if (!deleted) {
        return res.status(404).json({ error: "Payment not found" });
      }
      res.status(204).send();
    } catch (error) {
      const statusCode = (error as any)?.statusCode || 500;
      res.status(statusCode).json({ error: (error as Error)?.message || "Error deleting payment" });
    } finally {
      if (creditLockClient) {
        await creditLockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [creditLockKey]).catch(() => undefined);
        creditLockClient.release();
      }
    }
  });

  // ── Companions ──────────────────────────────────────────────────────────
  app.get("/api/reservations/:id/companions", requireAuth, async (req, res) => {
    try {
      const companions = await storage.getReservationCompanions(req.params.id);
      res.json(companions);
    } catch {
      res.status(500).json({ error: "Error fetching companions" });
    }
  });

  async function mutateStayCompanion<T>(reservationId: string, action: () => Promise<T>) {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT id FROM reservations WHERE id = ${reservationId} FOR UPDATE`);
      const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
      if (!reservation) throw Object.assign(new Error("Reserva no encontrada"), { statusCode: 404 });
      const before = await storage.getReservationCompanions(reservationId);
      const result = await action();
      const after = await storage.getReservationCompanions(reservationId);
      const details = reservation.stayDetails || { family: [], vehicles: [], pets: [], guestId: reservation.guestId, version: 0 };
      await db.update(reservations).set({ stayDetails: { ...details, version: details.version + 1 }, numberOfGuests: guestCountAfterCompanionChange(reservation.numberOfGuests, before.length, after.length) }).where(eq(reservations.id, reservationId));
      return result;
    });
  }
  app.post("/api/reservations/:id/companions", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    try {
      const body = { ...req.body, reservationId: req.params.id };
      delete body.profileMemberId;
      if (!body.dateOfBirth) delete body.dateOfBirth;
      const parsed = insertReservationCompanionSchema.safeParse(body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
      const companion = await mutateStayCompanion(req.params.id, async () => {
        const existing = await storage.getReservationCompanions(req.params.id);
        const duplicate = existing.find(row => row.profileMemberId && parsed.data.documentNumber && row.documentNumber === parsed.data.documentNumber && row.documentType.toLowerCase() === parsed.data.documentType?.toLowerCase());
        return duplicate || storage.addReservationCompanion(parsed.data);
      });
      res.status(201).json(companion);
    } catch {
      res.status(500).json({ error: "Error adding companion" });
    }
  });

  app.patch("/api/reservations/:id/companions/:companionId", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    try {
      const body = { ...req.body };
      delete body.reservationId;
      delete body.profileMemberId;
      if (!body.dateOfBirth) delete body.dateOfBirth;
      const parsed = insertReservationCompanionSchema.omit({ reservationId: true, profileMemberId: true }).partial().safeParse(body);
      if (!parsed.success) return res.status(400).json({ error: "Revisá los datos del acompañante." });
      const updated = await mutateStayCompanion(req.params.id, async () => {
        const [row] = await db.select().from(reservationCompanions).where(and(eq(reservationCompanions.id, req.params.companionId), eq(reservationCompanions.reservationId, req.params.id)));
        if (!row) throw Object.assign(new Error("Acompañante no encontrado"), { statusCode: 404 });
        return storage.updateReservationCompanion(row.id, parsed.data);
      });
      res.json(updated);
    } catch (error: any) {
      res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Error updating companion" });
    }
  });

  app.delete("/api/reservations/:id/companions/:companionId", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    try {
      await mutateStayCompanion(req.params.id, async () => {
        const [row] = await db.select().from(reservationCompanions).where(and(eq(reservationCompanions.id, req.params.companionId), eq(reservationCompanions.reservationId, req.params.id)));
        if (!row) throw Object.assign(new Error("Acompañante no encontrado"), { statusCode: 404 });
        await storage.deleteReservationCompanion(row.id);
      });
      res.json({ ok: true });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Error deleting companion" });
    }
  });

  // Promote companion → create a guest profile and link it via guestId
  app.post("/api/reservations/:id/companions/:companionId/promote", requireAuth, async (req, res) => {
    try {
      const [companion] = await db.select().from(reservationCompanions).where(eq(reservationCompanions.id, req.params.companionId));
      if (!companion) return res.status(404).json({ error: "Acompañante no encontrado" });
      if (companion.guestId) return res.status(400).json({ error: "El acompañante ya tiene perfil vinculado" });

      const docType = companion.documentType?.toLowerCase();
      const normalized = ["dni","cuit","cuil","passport","cedula","lc","le","other"].includes(docType || "") ? docType : "dni";

      const [newGuest] = await db.insert(guests).values({
        firstName: companion.firstName,
        lastName: companion.lastName,
        documentType: normalized || "dni",
        documentNumber: companion.documentNumber || "",
        nationality: companion.nationality || "Argentina",
        dateOfBirth: companion.dateOfBirth || null,
        segment: "LEISURE",
        vatCondition: "consumidor_final",
        condicionVentaPredeterminada: "contado",
      } as any).returning();

      const [updated] = await db.update(reservationCompanions)
        .set({ guestId: newGuest.id })
        .where(eq(reservationCompanions.id, req.params.companionId))
        .returning();

      res.json({ companion: updated, guest: newGuest });
    } catch (e: any) {
      res.status(500).json({ error: "Error al crear perfil: " + e.message });
    }
  });

}

// Helper: genera alertas de hospitalidad inmediatamente para reservas con check-in el mismo día
async function generateSameDayHospitalityAlerts(
  reservationId: string,
  guestId: string,
  roomId: string | null
) {
  const areaMap: Record<string, string[]> = {
    alimentacion: ["restaurant", "reception"],
    habitacion: ["housekeeping", "reception"],
    amenities: ["housekeeping"],
    servicio: ["reception"],
    fecha_especial: ["reception"],
    motivo_viaje: ["reception"],
    nota_interna: ["reception"],
    otro: ["reception"],
  };

  const activePrefs = await db
    .select()
    .from(guestPreferences)
    .where(and(eq(guestPreferences.guestId, guestId), eq(guestPreferences.isActive, true)));

  if (activePrefs.length === 0) return;

  // Obtener número de habitación si existe
  let roomNumber: string | null = null;
  if (roomId) {
    const [room] = await db.select({ roomNumber: rooms.roomNumber }).from(rooms).where(eq(rooms.id, roomId));
    roomNumber = room?.roomNumber ?? null;
  }

  // Evitar duplicados para esta reserva
  const existingAlerts = await db
    .select({ preferenceId: hospitalityAlerts.preferenceId })
    .from(hospitalityAlerts)
    .where(eq(hospitalityAlerts.reservationId, reservationId));
  const existingPrefIds = new Set(existingAlerts.map((a) => a.preferenceId));

  const roomLabel = roomNumber ? ` — Hab. ${roomNumber}` : "";

  for (const pref of activePrefs) {
    if (existingPrefIds.has(pref.id)) continue;
    const targetAreas = areaMap[pref.category] || ["reception"];
    for (const area of targetAreas) {
      await db.insert(hospitalityAlerts).values({
        id: randomUUID(),
        reservationId,
        guestId,
        preferenceId: pref.id,
        alertMessage: `[Llegada hoy${roomLabel}] ${pref.title}: ${pref.description || pref.title}`,
        targetArea: area,
        priority: pref.priority as any,
        status: "pending",
        isAcknowledged: false,
        createdAt: new Date(),
      });
    }
    existingPrefIds.add(pref.id);
  }
  console.log(`[hospitality] ${activePrefs.length} preferencias → alertas de llegada hoy generadas para reserva ${reservationId}`);
}

// ─── GET /api/reservations/:id/confirmation-pdf ───────────────────────────────
// Generates a downloadable PDF confirmation for a reservation
async function handleConfirmationPdf(req: any, res: any) {
  try {
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, req.params.id));
    if (!reservation) return res.status(404).json({ error: "Reserva no encontrada" });

    const [guest] = reservation.guestId
      ? await db.select().from(guests).where(eq(guests.id, reservation.guestId))
      : [null];
    const [room] = reservation.roomId
      ? await db.select().from(rooms).where(eq(rooms.id, reservation.roomId))
      : [null];
    const [roomType] = room?.roomTypeId
      ? await db.select().from(roomTypes).where(eq(roomTypes.id, room.roomTypeId))
      : [null];

    const guestName = guest
      ? `${guest.lastName?.toUpperCase() || ""} ${guest.firstName || ""}`.trim()
      : "Huésped";
    const nights = nightCount(reservation.checkInDate, reservation.checkOutDate);
    const totalAlojamiento = parseFloat(reservation.totalRoomAmount || "0");
    const ratePerNight = parseFloat(String(reservation.finalRatePerNight || 0));
    const packageName = extractPackageName(reservation.notes);
    const activeCharges = await storage.getCharges(reservation.id);
    const totalAdicionales = activeCharges.reduce((sum, charge) => sum + parseFloat(String(charge.amount || 0)), 0);
    const totalReserva = totalAlojamiento + totalAdicionales;
    const additionalDetails = activeCharges
      .map(charge => `${charge.description} — ${fmtMoneyPdf(charge.amount)}`)
      .join("  ·  ");

    const doc = new PDFDocument({ margin: 0, size: "A4" });
    const filename = `Confirmacion-${reservation.reservationCode || reservation.id}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    doc.pipe(res);

    const pageW = 595;
    const pageH = 842;
    const margin = 40;
    const contentW = pageW - margin * 2; // 515
    const NAVY    = "#1a3a6c";
    const ORANGE  = "#e8841a";
    const FOOTER_BG = "#8b4513";

    // ── FULL PAGE TEMPLATE BACKGROUND ─────────────────────────────────────
    // The template image includes the skyline header, orange stripe, white content
    // area, and footer with the white Maran logo. We use it as a full-page background
    // so all branding elements appear correctly without needing to draw them manually.
    const headerH = 165;
    const headerImgPath = assetPath("confirmacion-header.jpg");
    if (fs.existsSync(headerImgPath)) {
      doc.image(headerImgPath, 0, 0, { width: pageW, height: pageH });
    } else {
      doc.rect(0, 0, pageW, headerH).fill(NAVY);
      doc.rect(0, headerH - 6, pageW, 6).fill(ORANGE);
      doc.rect(0, pageH - 90, pageW, 90).fill(FOOTER_BG);
    }

    let y = headerH + 16;

    // ── TITLE ROW ─────────────────────────────────────────────────────────
    // Left: label + hotel name + subtitle
    doc.fillColor("#888888").fontSize(7).font("Helvetica")
      .text("CONFIRMACIÓN DE RESERVA", margin, y, { characterSpacing: 2 });
    y += 11;
    doc.fillColor("#1a1a1a").fontSize(17).font("Helvetica-Bold")
      .text(HOTEL_NAME, margin, y, { width: 300 });
    y += 22;
    doc.fillColor("#666666").fontSize(8.5).font("Helvetica")
      .text("Hotel & Spa · Paraná, Entre Ríos", margin, y);

    // Right: reservation code box (includes status badge inside)
    const codeBoxW = 138;
    const codeBoxX = pageW - margin - codeBoxW;
    const codeBoxY = headerH + 16;
    doc.roundedRect(codeBoxX, codeBoxY, codeBoxW, 60, 5)
      .fillAndStroke("#f8f4ef", ORANGE);
    doc.fillColor("#888888").fontSize(7).font("Helvetica")
      .text("N° DE RESERVA", codeBoxX, codeBoxY + 7, { width: codeBoxW, align: "center", characterSpacing: 0.5 });
    doc.fillColor("#333333").fontSize(11).font("Helvetica-Bold")
      .text(reservation.reservationCode || reservation.id, codeBoxX, codeBoxY + 18, { width: codeBoxW, align: "center" });
    // Status badge — inside the box
    const badgeX = codeBoxX + 20;
    const badgeW = codeBoxW - 40;
    doc.roundedRect(badgeX, codeBoxY + 33, badgeW, 13, 6)
      .fillAndStroke("#e8f5e9", "#a5d6a7");
    doc.fillColor("#2e7d32").fontSize(6.5).font("Helvetica-Bold")
      .text("CONFIRMADA", badgeX, codeBoxY + 36, { width: badgeW, align: "center", characterSpacing: 0.5 });
    doc.fillColor("#aaaaaa").fontSize(7).font("Helvetica")
      .text(`Emitida: ${formatArgentinaDate(new Date())}`, codeBoxX, codeBoxY + 49, { width: codeBoxW, align: "center" });

    y += 20;

    // ── SEPARATOR (stops before the code box) ─────────────────────────────
    doc.moveTo(margin, y).lineTo(codeBoxX - 10, y)
      .strokeColor("#e0e0e0").lineWidth(0.5).stroke();
    y += 12;

    // ── DATES GRID (4 cells) ──────────────────────────────────────────────
    const gridH = 46;
    const cellW = contentW / 4;
    const gridCells = [
      { label: "CHECK-IN",   value: fmtDatePdf(reservation.checkInDate) },
      { label: "CHECK-OUT",  value: fmtDatePdf(reservation.checkOutDate) },
      { label: "NOCHES",     value: String(nights) },
      { label: "HUÉSPEDES",  value: String(reservation.numberOfGuests || 1) },
    ];
    doc.roundedRect(margin, y, contentW, gridH, 6)
      .fillAndStroke("#ffffff", "#dddddd");
    gridCells.forEach((cell, i) => {
      const cx = margin + i * cellW;
      if (i > 0) {
        doc.moveTo(cx, y + 7).lineTo(cx, y + gridH - 7)
          .strokeColor("#dddddd").lineWidth(0.5).stroke();
      }
      doc.fillColor("#999999").fontSize(7).font("Helvetica-Bold")
        .text(cell.label, cx + 4, y + 9, { width: cellW - 8, align: "center", characterSpacing: 0.3 });
      doc.fillColor(NAVY).fontSize(12).font("Helvetica-Bold")
        .text(cell.value, cx + 4, y + 24, { width: cellW - 8, align: "center" });
    });
    y += gridH + 12;

    // ── TWO COLUMNS: GUEST + ROOM ─────────────────────────────────────────
    const colGap = 12;
    const colW = (contentW - colGap) / 2;
    const col2X = margin + colW + colGap;
    const boxH = 90;

    const drawColBox = (bx: number, by: number, bw: number, bh: number, title: string) => {
      doc.roundedRect(bx, by, bw, bh, 6).fillAndStroke("#f8f9fa", "#eeeeee");
      doc.fillColor("#888888").fontSize(7).font("Helvetica-Bold")
        .text(title, bx + 12, by + 10, { characterSpacing: 1 });
      doc.moveTo(bx + 12, by + 21).lineTo(bx + 12 + title.length * 5.2, by + 21)
        .strokeColor(ORANGE).lineWidth(2).stroke();
    };

    // Guest box
    drawColBox(margin, y, colW, boxH, "HUÉSPED PRINCIPAL");
    doc.fillColor("#111111").fontSize(12).font("Helvetica-Bold")
      .text(guestName, margin + 12, y + 27, { width: colW - 24 });
    let guestInfoY = y + 43;
    if (guest?.documentNumber) {
      doc.fillColor("#555555").fontSize(8.5).font("Helvetica")
        .text(`DNI: ${guest.documentNumber}`, margin + 12, guestInfoY);
      guestInfoY += 12;
    }
    if (guest?.email) {
      doc.fillColor("#555555").fontSize(8.5).font("Helvetica")
        .text(guest.email, margin + 12, guestInfoY, { width: colW - 24 });
      guestInfoY += 12;
    }
    if (guest?.phone) {
      doc.fillColor("#555555").fontSize(8.5).font("Helvetica")
        .text(guest.phone, margin + 12, guestInfoY, { width: colW - 24 });
    }

    // Room box
    drawColBox(col2X, y, colW, boxH, "TIPO DE HABITACIÓN");
    doc.fillColor("#111111").fontSize(12).font("Helvetica-Bold")
      .text(roomType?.name || "—", col2X + 12, y + 27, { width: colW - 24 });

    // Rate per night
    doc.fillColor("#555555").fontSize(9).font("Helvetica")
      .text("Tarifa por noche", col2X + 12, y + 50);
    doc.fillColor("#333333").fontSize(9).font("Helvetica-Bold")
      .text(fmtMoneyPdf(ratePerNight), col2X + 12, y + 50, { width: colW - 24, align: "right" });

    // Divider + total
    doc.moveTo(col2X + 12, y + 64).lineTo(col2X + colW - 12, y + 64)
      .strokeColor("#dddddd").lineWidth(0.5).stroke();
    doc.fillColor(NAVY).fontSize(9).font("Helvetica-Bold")
      .text(`Total (${nights} noche${nights !== 1 ? "s" : ""})`, col2X + 12, y + 68);
    doc.fillColor(NAVY).fontSize(9).font("Helvetica-Bold")
      .text(fmtMoneyPdf(totalAlojamiento), col2X + 12, y + 68, { width: colW - 24, align: "right" });

    // Early / Late extras
    const extras: string[] = [];
    if (reservation.earlyCheckIn && reservation.earlyCheckInTime)
      extras.push(`Early Check-in ${reservation.earlyCheckInTime} hs (+${fmtMoneyPdf(reservation.earlyCheckInCharge)})`);
    if (reservation.lateCheckOut && reservation.lateCheckOutTime)
      extras.push(`Late Check-out ${reservation.lateCheckOutTime} hs (+${fmtMoneyPdf(reservation.lateCheckOutCharge)})`);
    if (extras.length > 0) {
      doc.fillColor("#888888").fontSize(7.5).font("Helvetica")
        .text(extras.join("  ·  "), col2X + 12, y + 81, { width: colW - 24 });
    }

    y += boxH + 12;

    // ── RESERVATION DETAILS / EXTRAS ────────────────────────────────────────
    // Keep reservation-specific information separate from the general terms.
    // The two-column layout keeps this block short even when the reservation
    // has several extras, helping the confirmation remain on one page.
    if (packageName || activeCharges.length > 0) {
      const detailLeft = [
        packageName ? `Paquete: ${packageName}` : null,
        additionalDetails ? `Adicionales: ${additionalDetails}` : null,
      ].filter(Boolean).join("\n");
      const detailsLeftW = contentW * 0.62;
      const detailTextH = doc.heightOfString(detailLeft, { width: detailsLeftW - 24 });
      const detailBodyH = Math.max(44, detailTextH + 14);
      const detailHeaderH = 20;
      const detailBoxH = detailHeaderH + detailBodyH;

      doc.roundedRect(margin, y, contentW, detailBoxH, 6)
        .fillAndStroke("#f5f8fb", "#dfe5eb");
      doc.roundedRect(margin, y, contentW, detailHeaderH, 6).fill("#eaf0f6");
      doc.rect(margin, y + 10, contentW, 10).fill("#eaf0f6");
      doc.fillColor(NAVY).fontSize(7.5).font("Helvetica-Bold")
        .text("DETALLE DE LA RESERVA", margin + 12, y + 7, { characterSpacing: 1.2 });

      const detailsY = y + detailHeaderH + 7;
      if (detailLeft) {
        doc.fillColor("#444444").fontSize(8.5).font("Helvetica")
          .text(detailLeft, margin + 12, detailsY, { width: detailsLeftW - 24, lineGap: 2 });
      }

      const totalsX = margin + detailsLeftW;
      const totalsW = contentW - detailsLeftW;
      doc.fillColor("#666666").fontSize(7.5).font("Helvetica")
        .text("Total alojamiento", totalsX, detailsY, { width: totalsW - 12 });
      doc.fillColor("#444444").fontSize(8).font("Helvetica-Bold")
        .text(fmtMoneyPdf(totalAlojamiento), totalsX, detailsY, { width: totalsW - 12, align: "right" });
      doc.fillColor("#666666").fontSize(7.5).font("Helvetica")
        .text("Total adicionales", totalsX, detailsY + 12, { width: totalsW - 12 });
      doc.fillColor("#444444").fontSize(8).font("Helvetica-Bold")
        .text(fmtMoneyPdf(totalAdicionales), totalsX, detailsY + 12, { width: totalsW - 12, align: "right" });
      doc.moveTo(totalsX, detailsY + 25).lineTo(margin + contentW - 12, detailsY + 25)
        .strokeColor("#d5dde5").lineWidth(0.5).stroke();
      doc.fillColor(NAVY).fontSize(8.5).font("Helvetica-Bold")
        .text("TOTAL A PAGAR", totalsX, detailsY + 29, { width: totalsW - 12 });
      doc.fillColor(NAVY).fontSize(10).font("Helvetica-Bold")
        .text(fmtMoneyPdf(totalReserva), totalsX, detailsY + 28, { width: totalsW - 12, align: "right" });

      y += detailBoxH + 10;
    }

    // ── TÉRMINOS Y CONDICIONES ────────────────────────────────────────────
    const DEFAULT_TERMINOS = [
      "La tarifa incluye desayuno buffet y gimnasio con turno previo.",
      "La cochera tiene costo adicional. El mismo se encuentra detallado en la parte superior.",
      "Nuestro horario de Check-in es a partir de las 15:00 hs y el Check-out es hasta las 10:00 hs.",
      "Early Check-in o Late Check-out tienen costo adicional del 50% del valor de una noche.",
      "Importante: En el momento de ingreso, deberá acreditar su identidad con su respectivo DNI / PASAPORTE / CÉDULA DE IDENTIDAD. En el caso de viajar con menores de edad deberá presentar su correspondiente identificación.",
      "La entrega de la habitación queda condicionada al pago total del alojamiento al momento del check-in. Los comprobantes, constancias de transferencia, capturas de pantalla o avisos de pago no constituyen pago válido hasta la efectiva acreditación del importe en los medios de cobro habilitados por el hotel. Ante la falta de acreditación, el hotel podrá exigir el pago por otro medio aceptado y suspender el ingreso a la habitación hasta la regularización total del saldo correspondiente.",
    ];
    let terminos = DEFAULT_TERMINOS;
    try {
      const termSetting = await storage.getSystemSetting("confirmation_terms");
      if (termSetting?.value) {
        const lines = termSetting.value.split("\n").map(l => l.trim()).filter(l => l.length > 0);
        if (lines.length > 0) terminos = lines;
      }
    } catch (_) {
      // fallback to default
    }

    // Pre-calculate T&C body height using the same font, width and numbered
    // text that will be rendered below. This keeps the border tight around
    // the terms instead of extending into the greeting area.
    const termTextWidth = contentW - 28;
    doc.font("Helvetica").fontSize(8);
    let tcBodyH = 10;
    for (const [i, t] of terminos.entries()) {
      const termLine = `${i + 1}.  ${t}`;
      tcBodyH += doc.heightOfString(termLine, { width: termTextWidth }) + 6;
    }
    const tcH = 22 + tcBodyH + 8;

    // Box border
    doc.roundedRect(margin, y, contentW, tcH, 6).stroke("#e0e0e0");
    // Navy header band
    doc.roundedRect(margin, y, contentW, 22, 6).fill(NAVY);
    doc.rect(margin, y + 12, contentW, 10).fill(NAVY); // fill bottom corners of header
    doc.fillColor("#ffffff").fontSize(7.5).font("Helvetica-Bold")
      .text("TÉRMINOS Y CONDICIONES", margin + 14, y + 8, { characterSpacing: 1.5, width: contentW - 28 });

    let ty = y + 26;
    terminos.forEach((t, i) => {
      const termLine = `${i + 1}.  ${t}`;
      doc.fillColor("#333333").fontSize(8).font("Helvetica")
        .text(termLine, margin + 14, ty, { width: termTextWidth });
      ty += doc.heightOfString(termLine, { width: termTextWidth }) + 6;
    });
    // Deja un renglón de aire entre el borde inferior del recuadro de
    // Términos y el saludo — sin esto ambos quedan pegados (ver reporte de
    // usuario: el texto "choca" contra el recuadro de arriba).
    y = ty + 14 + 14;

    // ── GREETING ─────────────────────────────────────────────────────────
    if (y < pageH - 88) {
      const greetingText = `Estimado/a ${guestName}, gracias por elegirnos. Le esperamos con mucho gusto en nuestro establecimiento.\nAnte cualquier consulta no dude en contactarnos.`;
      doc.fillColor("#666666").fontSize(9).font("Helvetica")
        .text(greetingText, margin, y, { width: contentW, align: "center" });
      const greetingH = doc.heightOfString(greetingText, { width: contentW });
      doc.fillColor("#8a8a8a").fontSize(7.5).font("Helvetica-Oblique")
        .text(
          "Recomendamos no imprimir esta información por políticas de sustentabilidad.",
          margin, y + greetingH + 6, { width: contentW, align: "center" }
        );
    }
    const _confTs = formatArgentinaDate(new Date());
    doc.fontSize(6).font("Helvetica").fillColor("#aaaaaa")
      .text(`Generado el ${_confTs} | Maran Suites & Towers`, margin, pageH - 20, { align: "center", width: contentW });

    doc.end();
  } catch (e: any) {
    console.error("[confirmation-pdf]", e);
    res.status(500).json({ error: "Error generando PDF", detail: e?.message });
  }
}
