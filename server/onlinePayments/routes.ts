import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireAuth, requirePermission, requireRole } from "../auth";
import { audit } from "../audit";
import { ONLINE_PAYMENT_PERMISSION } from "@shared/onlinePayments";
import {
  configurePayments,
  createPaymentLink,
  inspectPaymentAccount,
  lookupPaymentForLink,
  paymentSettings,
  paymentStatus,
  queuePaymentNotification,
  readPaymentLinks,
  refreshPaymentLink,
  webhookConfig,
} from "./service";
import { OnlinePaymentError, verifyPaymentSignature } from "./provider";
import { onlinePaymentsAvailable } from "./runtime";
import {
  ONLINE_PAYMENT_INBOX_PERMISSION,
  onlineMovementFilters,
} from "@shared/onlinePaymentMovements";
import { readOnlinePaymentMovements } from "./movements";
export { onlinePaymentsAvailable } from "./runtime";
const enabled = (_req: Request, res: Response, next: () => void) =>
  onlinePaymentsAvailable() ? next() : res.sendStatus(404);
const failure = (res: Response, error: unknown) =>
  res
    .status(
      error instanceof z.ZodError
        ? 400
        : error instanceof OnlinePaymentError
          ? error.status
          : 503,
    )
    .json({
      error:
        error instanceof z.ZodError
          ? "Revisá el importe, la reserva y el vencimiento."
          : error instanceof OnlinePaymentError
            ? error.message
            : "No se pudo completar la consulta. El intento quedó conservado para reintentar.",
      ...((error as any)?.notCreated === true ? { notCreated: true } : {}),
    });
const uuid = z.string().uuid();
const settingsInput = z
  .object({
    accessToken: z.string().trim().min(20).max(1000),
    webhookSecret: z.string().trim().min(16).max(1000),
  })
  .strict();

/** Public transport signals are signed; callbacks never register money from
 * browser redirects or a payment status supplied by the caller. */
export function registerOnlinePaymentWebhook(app: Express) {
  app.post(
    "/api/public/online-payments/mercadopago/:config?",
    enabled,
    rateLimit({
      windowMs: 60000,
      limit: 240,
      standardHeaders: true,
      legacyHeaders: false,
    }),
    async (req, res) => {
      try {
        if (req.params.config && !uuid.safeParse(req.params.config).success)
          return res.sendStatus(400);
        const ids = new URL(
          req.originalUrl,
          "https://local.invalid",
        ).searchParams.getAll("data.id");
        if (ids.length !== 1 || !/^\d{1,30}$/.test(ids[0]))
          return res.sendStatus(400);
        const config = await webhookConfig(req.params.config);
        if (
          !verifyPaymentSignature(
            req.headers["x-signature"],
            req.headers["x-request-id"],
            ids[0],
            config.secret,
          )
        )
          return res.sendStatus(401);
        if (
          req.body?.type !== "payment" ||
          String(req.body?.data?.id) !== ids[0] ||
          (typeof req.body?.data?.id === "number" &&
            !Number.isSafeInteger(req.body.data.id))
        )
          return res.sendStatus(400);
        await queuePaymentNotification(config.id, ids[0]);
        res.sendStatus(200);
      } catch {
        res.sendStatus(503);
      }
    },
  );
  app.get("/api/public/online-payments/result", enabled, (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("html")
      .send(
        `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pago con Mercado Pago</title><body style="font-family:system-ui;max-width:600px;margin:60px auto;padding:24px"><h1>Consulta de pago</h1><p>El estado del pago se verifica directamente con Mercado Pago. Volver a esta pantalla no confirma un cobro.</p><p>Podés cerrar esta ventana. El equipo puede consultar el resultado desde la reserva.</p></body></html>`,
      );
  });
}
export function registerOnlinePayments(app: Express) {
  const base = "/api/online-payments";
  app.use(base, enabled, requireAuth, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  app.get(
    base + "/movements",
    requirePermission(ONLINE_PAYMENT_INBOX_PERMISSION),
    async (req, res) => {
      const filters = onlineMovementFilters.safeParse(req.query);
      if (!filters.success)
        return res
          .status(400)
          .json({ error: "Revisá los filtros y el rango de fechas." });
      try {
        res.json(await readOnlinePaymentMovements(filters.data));
      } catch {
        res
          .status(503)
          .json({
            error:
              "No se pudieron consultar los movimientos. Reintentá la consulta.",
          });
      }
    },
  );
  app.get(
    base + "/status",
    requirePermission(ONLINE_PAYMENT_PERMISSION),
    async (_req, res) => {
      try {
        res.json(await paymentStatus());
      } catch (error) {
        failure(res, error);
      }
    },
  );
  app.get(base + "/settings", requireRole(["admin"]), async (_req, res) => {
    try {
      res.json(await paymentSettings());
    } catch (error) {
      failure(res, error);
    }
  });
  app.post(
    base + "/settings/inspect",
    requireRole(["admin"]),
    async (_req, res) => {
      // Read-only provider query using the stored credential. No preference,
      // payment, settings update, or posting is performed by this diagnostic.
      try {
        res.json(await inspectPaymentAccount());
      } catch (error) {
        failure(res, error);
      }
    },
  );
  app.put(base + "/settings", requireRole(["admin"]), async (req, res) => {
    try {
      const values = settingsInput.parse(req.body);
      const settings = await configurePayments(
        values.accessToken,
        values.webhookSecret,
        req.user!.id,
      );
      await audit(
        req,
        "update",
        "online-payments",
        "Cuenta de Mercado Pago configurada",
        {
          entityType: "online_payment_config",
          details: { collectorId: settings.collectorId, mode: "production" },
        },
      );
      res.json(settings);
    } catch (error) {
      failure(res, error);
    }
  });
  app.get(
    base + "/links",
    requirePermission(ONLINE_PAYMENT_PERMISSION),
    async (req, res) => {
      try {
        const id = z.string().min(1).max(160).parse(req.query.reservationId);
        res.json(await readPaymentLinks(id));
      } catch (error) {
        failure(res, error);
      }
    },
  );
  app.post(
    base + "/links",
    requirePermission(ONLINE_PAYMENT_PERMISSION),
    async (req, res) => {
      try {
        res.status(201).json(await createPaymentLink(req.body, req.user!.id));
      } catch (error) {
        failure(res, error);
      }
    },
  );
  app.post(
    base + "/links/:id/payment",
    requirePermission(ONLINE_PAYMENT_PERMISSION),
    async (req, res) => {
      try {
        const id = uuid.parse(req.params.id);
        const input = z
          .object({ paymentId: z.string().regex(/^\d{1,30}$/) })
          .strict()
          .parse(req.body);
        res.json(await lookupPaymentForLink(id, input.paymentId));
      } catch (error) {
        failure(res, error);
      }
    },
  );
  app.post(
    base + "/links/:id/refresh",
    requirePermission(ONLINE_PAYMENT_PERMISSION),
    async (req, res) => {
      try {
        res.json(await refreshPaymentLink(uuid.parse(req.params.id)));
      } catch (error) {
        failure(res, error);
      }
    },
  );
}
