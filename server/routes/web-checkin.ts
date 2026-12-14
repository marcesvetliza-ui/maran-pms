import { roomTypes, webCheckins } from "@shared/schema";
import { randomUUID } from "node:crypto";
import { getGuestStayProfile } from "@shared/guestStayProfile";
import { webCheckinGuestDetailsSchema, webCheckinGuestPatch } from "@shared/webCheckinGuestDetails";
import { WEB_CHECKIN_TERMS_LIMIT, type WebCheckinStaySnapshot } from "@shared/webCheckin";
import { requirePermission } from "../auth";
import { latestWebCheckinTerms, saveWebCheckinTerms } from "../lib/webCheckinTerms";
import { webCheckinInbox } from "../lib/webCheckinRecords";
import { renderWebCheckinPdf } from "../webCheckinPdf";
import type { Express } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";
import { storage } from "../db-storage";
import { withLodgingInventoryMutationLock } from "../inventoryMutationLock";
import { getOrCreateWebCheckin, getPublicWebCheckin, publicHotelBaseUrl, WebCheckinAccessError } from "../lib/webCheckinAccess";

async function staySnapshot(
  reservation: NonNullable<Awaited<ReturnType<typeof storage.getReservation>>>,
  companions: WebCheckinStaySnapshot["companions"],
): Promise<WebCheckinStaySnapshot> {
  const [reservedType] = await db.select({ name: roomTypes.name }).from(roomTypes)
    .where(eq(roomTypes.id, reservation.roomTypeId)).limit(1);
  return {
    code: reservation.reservationCode,
    checkInDate: reservation.checkInDate,
    checkOutDate: reservation.checkOutDate,
    roomType: reservedType?.name ?? reservation.room?.roomType?.name ?? null,
    roomNumber: reservation.room?.roomNumber ?? null,
    companions,
  };
}

export function registerWebCheckinRoutes(app: Express) {
  const configPermission = requirePermission("sidebar:/administration");
  const checkinPermission = requirePermission("sidebar:/check-in");

  app.get("/api/web-checkin/terms", configPermission, async (_req, res) => {
    try {
      res.set("Cache-Control", "private, no-store").json(await latestWebCheckinTerms());
    } catch {
      res.status(500).json({ error: "No se pudieron consultar los términos." });
    }
  });

  app.post("/api/web-checkin/terms", configPermission, async (req, res) => {
    const text = req.body?.text;
    if (typeof text !== "string" || !text.trim() || text.length > WEB_CHECKIN_TERMS_LIMIT) {
      return res.status(400).json({ error: "Ingresá un texto de hasta 20.000 caracteres." });
    }
    try {
      res.status(201).json(await saveWebCheckinTerms(text, req.user!));
    } catch {
      res.status(500).json({ error: "No se pudo guardar la nueva versión." });
    }
  });

  app.get("/api/web-checkin/list", checkinPermission, async (_req, res) => {
    try {
      res.set("Cache-Control", "private, no-store").json(await webCheckinInbox());
    } catch {
      res.status(500).json({ error: "No se pudo cargar la bandeja de web check-in." });
    }
  });

  app.post("/api/web-checkin/generate/:reservationId", checkinPermission, async (req, res) => {
    try {
      const reservation = await storage.getReservation(req.params.reservationId);
      if (!reservation) return res.status(404).json({ error: "Reserva no encontrada." });

      const webCheckin = await getOrCreateWebCheckin(req.params.reservationId);
      if (webCheckin.status === "completed") return res.status(409).json({ error: "El web check-in ya está completado." });
      const link = `${publicHotelBaseUrl(`${req.protocol}://${req.get("host")}`)}/web-checkin/${webCheckin.token}`;
      res.set("Cache-Control", "private, no-store").json({
        token: webCheckin.token, link,
        contact: { firstName: reservation.guest?.firstName ?? "", phone: reservation.guest?.phone ?? null },
      });
    } catch (error) {
      if (error instanceof WebCheckinAccessError) return res.status(error.status).json({ error: error.message });
      res.status(500).json({ error: "No se pudo generar el enlace." });
    }
  });

  app.get("/api/web-checkin/:reservationId/status", checkinPermission, requirePermission("sidebar:/reservations"), async (req, res) => {
    try {
      const record = await storage.getWebCheckinByReservation(req.params.reservationId);
      res.set("Cache-Control", "private, no-store").json(record ?? { status: "not_generated" });
    } catch {
      res.status(500).json({ error: "No se pudo consultar el estado de web check-in." });
    }
  });

  app.get("/api/web-checkin/:reservationId/ficha.pdf", checkinPermission, requirePermission("sidebar:/reservations"), async (req, res) => {
    try {
      const formId = typeof req.query.form === "string" ? req.query.form : undefined;
      const [form] = await db.select().from(webCheckins).where(and(
        eq(webCheckins.reservationId, req.params.reservationId), eq(webCheckins.status, "completed"),
        formId ? eq(webCheckins.id, formId) : undefined,
      )).orderBy(sql`${webCheckins.completedAt} DESC NULLS LAST`, sql`${webCheckins.createdAt} DESC NULLS LAST`, desc(webCheckins.id)).limit(1);
      if (!form) return res.status(404).json({ error: "No hay una ficha completada para esta reserva." });
      const reservation = await storage.getReservation(form.reservationId);
      if (!reservation) return res.status(404).json({ error: "Reserva no encontrada." });
      const stay = form.staySnapshot ?? await staySnapshot(reservation, await storage.getReservationCompanions(form.reservationId));
      const pdf = await renderWebCheckinPdf(form, stay);
      const code = stay.code.replace(/[^a-z0-9_-]/gi, "-");
      const filename = `Ficha-WebCheckin-${code || "reserva"}.pdf`;
      res.set({
        "Cache-Control": "private, no-store",
        "Content-Type": "application/pdf",
        "X-Frame-Options": "SAMEORIGIN",
        "Content-Security-Policy": "frame-ancestors 'self'",
        "Content-Disposition": `${req.query.download === "1" ? "attachment" : "inline"}; filename="${filename}"`,
      }).send(pdf);
    } catch {
      res.status(500).json({ error: "No se pudo preparar la ficha de preingreso." });
    }
  });

  // Public endpoints (no auth required)
  // Lookup público: busca la reserva por código + apellido y devuelve el token del web check-in
  app.get("/api/public/reservation-lookup", async (req, res) => {
    try {
      const { code, lastName } = req.query as { code?: string; lastName?: string };
      if (!code?.trim() || !lastName?.trim()) {
        return res.status(400).json({ error: "Código de reserva y apellido son requeridos" });
      }
      const normalizedCode = code.trim().toUpperCase();
      const normalizedLast = lastName.trim().toLowerCase();

      const result = await db.execute(sql`
        SELECT r.id, r.reservation_code, r.status, r.check_in_date, r.check_out_date,
               g.last_name as guest_last_name
        FROM reservations r
        INNER JOIN guests g ON g.id = r.guest_id
        WHERE UPPER(r.reservation_code) = ${normalizedCode}
        LIMIT 1
      `);

      const reservation = result.rows[0];
      if (!reservation) {
        return res.status(404).json({ error: "Reserva no encontrada. Verificá el código ingresado." });
      }

      const resRow = reservation as any;
      if ((resRow.guest_last_name || "").toLowerCase() !== normalizedLast) {
        return res.status(403).json({ error: "Los datos no coinciden con los registros de la reserva." });
      }

      const webCheckin = await getOrCreateWebCheckin(resRow.id);

      res.json({ token: webCheckin.token });
    } catch (error) {
      if (error instanceof WebCheckinAccessError) return res.status(error.status).json({ error: error.message });
      console.error("reservation-lookup error:", error);
      res.status(500).json({ error: "Error interno" });
    }
  });

  app.get("/api/public/web-checkin/:token", async (req, res) => {
    try {
      const webCheckin = await getPublicWebCheckin(req.params.token);

      const reservation = await storage.getReservation(webCheckin.reservationId);
      const existingCompanions = await storage.getReservationCompanions(webCheckin.reservationId);
      const { version, text } = await latestWebCheckinTerms();

      res.set("Cache-Control", "private, no-store").json({
        terms: { version, text },
        webCheckin: {
          id: webCheckin.id,
          status: webCheckin.status,
          confirmedFirstName: webCheckin.confirmedFirstName,
          confirmedLastName: webCheckin.confirmedLastName,
          confirmedDocumentType: webCheckin.confirmedDocumentType,
          confirmedDocumentNumber: webCheckin.confirmedDocumentNumber,
          confirmedNationality: webCheckin.confirmedNationality,
          confirmedPhone: webCheckin.confirmedPhone,
          confirmedEmail: webCheckin.confirmedEmail,
        },
        guest: reservation?.guest ? {
          firstName: reservation.guest.firstName,
          lastName: reservation.guest.lastName,
          documentType: reservation.guest.documentType,
          documentNumber: reservation.guest.documentNumber,
          nationality: reservation.guest.nationality,
          phone: reservation.guest.phone,
          email: reservation.guest.email,
          dateOfBirth: reservation.guest.fechaNacimiento,
          vehicle: getGuestStayProfile(reservation.guest).vehicles[0] ?? null,
        } : null,
        reservation: reservation ? {
          checkInDate: reservation.checkInDate,
          checkOutDate: reservation.checkOutDate,
          roomType: reservation.room?.roomType?.name,
          nights: reservation.nights,
          numberOfGuests: reservation.numberOfGuests,
        } : null,
        existingCompanions: existingCompanions.map(c => ({
          firstName: c.firstName,
          lastName: c.lastName,
          documentType: c.documentType,
          documentNumber: c.documentNumber,
          nationality: c.nationality,
        })),
        hotel: {
          name: "Maran Suites & Towers",
          address: "Alameda de la Federación 497, Paraná, Entre Ríos",
          phone: "+54 343 423-5444",
        },
      });
    } catch (error) {
      if (error instanceof WebCheckinAccessError) return res.status(error.status).json({ error: error.message });
      res.status(500).json({ error: "Error loading web check-in" });
    }
  });

  app.post("/api/public/web-checkin/:token", async (req, res) => {
    try {
      const result = await withLodgingInventoryMutationLock(() => withDatabaseTransaction(async () => {
        const webCheckin = await getPublicWebCheckin(req.params.token);

        const {
          confirmedFirstName, confirmedLastName,
          confirmedDocumentType, confirmedDocumentNumber,
          confirmedNationality, confirmedPhone, confirmedEmail,
          documentPhotoUrl, signatureImage, estimatedArrivalTime,
          requestEarlyCheckIn, earlyCheckInTime,
          termsAccepted, termsVersion, requestFacturaA,
          companions,
        } = req.body;

        const guestDetails = webCheckinGuestDetailsSchema.safeParse({ dateOfBirth: req.body.dateOfBirth, vehicle: req.body.vehicle });
        if (!guestDetails.success) return res.status(400).json({ error: guestDetails.error.issues[0].message });

        if (termsAccepted !== true) {
          return res.status(400).json({ error: "Debe aceptar los términos y condiciones" });
        }

        if (!confirmedFirstName?.trim() || !confirmedLastName?.trim()) {
          return res.status(400).json({ error: "Nombre y apellido son obligatorios" });
        }

        if (documentPhotoUrl && typeof documentPhotoUrl === "string" && documentPhotoUrl.length > 5 * 1024 * 1024) {
          return res.status(400).json({ error: "La imagen del documento es demasiado grande" });
        }
        if (signatureImage && typeof signatureImage === "string" && signatureImage.length > 2 * 1024 * 1024) {
          return res.status(400).json({ error: "La imagen de firma es demasiado grande" });
        }

        await db.execute(sql`LOCK TABLE web_checkin_terms IN SHARE MODE`);
        const { version, text } = await latestWebCheckinTerms();
        if (termsVersion !== version) {
          return res.status(409).json({
            code: "web_checkin_terms_changed",
            error: "Los términos cambiaron. Revisalos y volvé a aceptar para continuar.",
            terms: { version, text },
          });
        }
        const reservation = await storage.getReservation(webCheckin.reservationId);
        if (!reservation) return res.status(404).json({ error: "Reserva no encontrada." });
        let rememberedDetails: ReturnType<typeof webCheckinGuestPatch> = {};
        if (reservation.guest) {
          await db.execute(sql`SELECT id FROM guests WHERE id = ${reservation.guest.id} FOR UPDATE`);
          const guest = await storage.getGuest(reservation.guest.id);
          try {
            rememberedDetails = webCheckinGuestPatch(guest, guestDetails.data, randomUUID());
          } catch {
            return res.status(400).json({ error: "No se pudo guardar otro vehículo en la ficha del huésped. Consultá a Recepción o dejá los datos del vehículo vacíos." });
          }
        }
        const validCompanions = Array.isArray(companions)
          ? companions.filter((c: any) => c?.firstName?.trim() && c?.lastName?.trim())
          : [];
        const declaredCompanions: WebCheckinStaySnapshot["companions"] = validCompanions.map((comp: any) => ({
          firstName: comp.firstName.trim(),
          lastName: comp.lastName.trim(),
          documentType: comp.documentType || null,
          documentNumber: comp.documentNumber?.trim() || null,
          nationality: comp.nationality?.trim() || null,
        }));
        const completedAt = new Date();

        const ipAddress = req.headers["x-forwarded-for"] as string || req.socket.remoteAddress || "";

        await storage.updateWebCheckin(webCheckin.id, {
          status: "completed",
          confirmedFirstName,
          confirmedLastName,
          confirmedDocumentType: confirmedDocumentType ?? null,
          confirmedDocumentNumber: confirmedDocumentNumber ?? null,
          confirmedNationality: confirmedNationality ?? null,
          confirmedPhone: confirmedPhone ?? null,
          confirmedEmail: confirmedEmail ?? null,
          documentPhotoUrl: documentPhotoUrl ?? null,
          signatureImage: signatureImage || null,
          estimatedArrivalTime: estimatedArrivalTime ?? null,
          requestEarlyCheckIn: requestEarlyCheckIn || false,
          earlyCheckInTime: earlyCheckInTime || null,
          termsAccepted: true,
          termsAcceptedAt: completedAt,
          termsVersion: version,
          termsText: text,
          staySnapshot: { ...await staySnapshot(reservation, declaredCompanions), guestDetails: guestDetails.data },
          requestFacturaA: requestFacturaA || false,
          ipAddress,
          completedAt,
        });

        if (reservation.guest) {
          await storage.updateGuest(reservation.guest.id, {
            ...rememberedDetails,
            firstName: confirmedFirstName || reservation.guest.firstName,
            lastName: confirmedLastName || reservation.guest.lastName,
            documentType: confirmedDocumentType || reservation.guest.documentType,
            documentNumber: confirmedDocumentNumber || reservation.guest.documentNumber,
            nationality: confirmedNationality || reservation.guest.nationality,
            phone: confirmedPhone || reservation.guest.phone,
            email: confirmedEmail || reservation.guest.email,
          });
        }

        // Actualizar status de la reserva a "web_checkin" (Pre Check-In confirmado)
        if (reservation.status !== "checked_in" && reservation.status !== "checked_out") {
          await storage.updateReservation(webCheckin.reservationId, {
            status: "web_checkin",
          } as any);
        }

        if (requestEarlyCheckIn) {
          await storage.updateReservation(webCheckin.reservationId, {
            earlyCheckIn: true,
            earlyCheckInTime: earlyCheckInTime || null,
          } as any);
        }

        // Política preexistente: una lista no vacía reemplaza los acompañantes de la reserva.
        if (Array.isArray(companions) && companions.length > 0) {
          const prevCompanions = await storage.getReservationCompanions(webCheckin.reservationId);
          for (const prev of prevCompanions) {
            await storage.deleteReservationCompanion(prev.id);
          }
          for (const comp of declaredCompanions) {
            await storage.addReservationCompanion({
              ...comp,
              reservationId: webCheckin.reservationId,
              documentType: comp.documentType || "DNI",
              dateOfBirth: null,
            });
          }
        }

        // Notificación existente para conserjería/recepción.
        const companionSummary = validCompanions.length > 0
          ? `\nAcompañantes registrados: ${validCompanions.map((c: any) => `${c.firstName} ${c.lastName} (${c.documentType} ${c.documentNumber})`).join("; ")}`
          : "\nSin acompañantes registrados en el pre-ingreso.";
        const termsLine = `\nT&C aceptados: ${new Date().toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })} · IP: ${req.headers["x-forwarded-for"] as string || req.socket.remoteAddress || "desconocida"}`;

        await storage.createNotification({
          type: "web_checkin",
          title: `Pre-Ingreso completado — ${confirmedFirstName} ${confirmedLastName}`,
          message: `El huésped completó el Pre-Ingreso online.\nLlegada estimada: ${estimatedArrivalTime || "No especificada"}${requestEarlyCheckIn ? `\n⚡ Solicita EARLY CHECK-IN: ${earlyCheckInTime || "sin hora"}` : ""}${companionSummary}${termsLine}`,
          targetArea: "reception",
          relatedEntityType: "reservation",
          relatedEntityId: webCheckin.reservationId,
          priority: requestEarlyCheckIn ? "high" : "normal",
        });

        return { success: true, companionsSaved: validCompanions.length };
      }));
      if (!res.headersSent) res.json(result);
    } catch (error) {
      if (error instanceof WebCheckinAccessError) return res.status(error.status).json({ error: error.message });
      res.status(500).json({ error: "Error processing web check-in" });
    }
  });

}
