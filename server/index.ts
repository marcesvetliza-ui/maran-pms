import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStaticFiles, serveSpaFallback } from "./static";
import { createServer } from "http";
import { setupAuth } from "./auth";
import { registerDebugAssetRoutes } from "./debug-assets-routes";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import {createApiLimiter} from "./apiRateLimit";
import { apiLogRoute, createApiRequestLogger } from "./apiRequestLog";
import { installStartupReadiness } from "./startup-readiness";
import { logger } from "./logger";
import { initSentry, Sentry } from "./sentry";
import { readXeniaPmsConfig } from "./xenia-pms/config";
import { registerXeniaPmsRuntime, announceXeniaPmsReady } from "./xenia-pms/runtime";
import { assertXeniaPmsBinding } from "./xenia-pms/binding";
import { assertQaOperationsSchema } from "./xenia-pms/operations-schema";
import { assertCoreModelRuntime } from './xenia-pms/core-model-upgrade';
import { assertCommercialSchema } from './xenia-pms/commercial-schema';
import {assertOperationalModules} from './xenia-pms/operational-modules-schema';
import {assertOperationalProfiles} from './xenia-pms/operational-profiles-schema';
import { pool as xeniaPmsPool } from "./db";

const xeniaPms = readXeniaPmsConfig();

// log must be defined first — it's used in the listen callback below
export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}

// ── STEP 0: Open port IMMEDIATELY ───────────────────────────────────────────
// Cloud Run healthchecks fire within milliseconds of container start.
// We must open the port before any slow init (Sentry, session store, DB).
const app = express();
app.set("trust proxy", 1);
const httpServer = createServer(app);
const PORT = parseInt(process.env.PORT || "5000", 10);
let startupReady = false;

installStartupReadiness(app, () => startupReady);

if (process.env.NODE_ENV === "production" || xeniaPms) {
  serveStaticFiles(app); // Startup gate waits for required initialization.
}
httpServer.listen({ port: PORT, host: "0.0.0.0", reusePort: true }, () => {
  log(`serving on port ${PORT}`);
  if (process.send) process.send("ready");
});

// ── STEP 1: Slow sync init (runs while port is already open) ─────────────────
const REQUIRED_ENV_VARS = ["DATABASE_URL", "SESSION_SECRET"];
const missingVars = REQUIRED_ENV_VARS.filter((v) => !process.env[v]);
if (missingVars.length > 0) {
  console.error(
    `[ERROR DE INICIO] Variables de entorno requeridas no configuradas: ${missingVars.join(", ")}\n` +
    `El servidor no puede iniciar sin estas variables. Configurelas en el panel de Secretos de Replit.`
  );
  process.exit(1);
}

if (!xeniaPms) initSentry();

// Allow embedding /reservar in an iframe from the hotel website
app.use((req, res, next) => {
  const isPublic = req.path === "/reservar" || req.path.startsWith("/api/public/booking");
  if (isPublic) {
    res.setHeader("X-Frame-Options", "ALLOWALL");
    res.setHeader("Content-Security-Policy", "frame-ancestors *");
  }
  next();
});

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  frameguard: false, // Managed per-route above
}));

// Las respuestas de /api/* son siempre dinámicas (datos de reservas, planning,
// caja, etc.) y nunca deben quedar cacheadas — ni por el navegador ni por un
// CDN delante de la app (ej. Cloudflare). Sin este header, una respuesta
// vieja puede quedar "pegada" y mostrar datos desactualizados (habitaciones
// que siguen apareciendo bloqueadas después de desbloquearlas, etc.).
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  next();
});


const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: "Demasiados intentos de inicio de sesión" },
});
app.use("/api/auth/login", loginLimiter);
app.use("/api/auth/2fa/verify-login", loginLimiter);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use("/api/public/web-checkin", express.json({ limit: "5mb" }));
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

if (xeniaPms) {
  setupAuth(app, xeniaPms);
  registerXeniaPmsRuntime(app,xeniaPmsPool,xeniaPms);
} else {
  setupAuth(app);
}
app.use("/api", createApiLimiter(500, 60, xeniaPms ? 500 : 180));

// Diagnóstico temporal de assets — requiere sesión autenticada (antes eran
// públicas, ver server/debug-assets-routes.ts).
if (!xeniaPms) registerDebugAssetRoutes(app);

app.use(createApiRequestLogger(log));

(async () => {
  // ── 1. Register API routes ───────────────────────────────────────────────
  //    Port is already open (listen called at top of file). Just register routes.
  const { beginFinancialSchemaCheck, runMigrations } = await import("./migrate");
  if (!xeniaPms) beginFinancialSchemaCheck();
  await registerRoutes(httpServer, app);

  // ── 2. Global error handler ──────────────────────────────────────────────
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";
    if (status >= 500) {
      logger.error("Unhandled API error", err, { method: req.method, path: apiLogRoute(req), status });
      if (process.env.SENTRY_DSN) {
        Sentry.withScope((scope) => {
          scope.setExtras({ method: req.method, path: apiLogRoute(req), status });
          const user = req.user as any;
          if (user) scope.setUser({ id: user.id, username: user.username, role: user.role });
          Sentry.captureException(err);
        });
      }
    }
    res.status(status).json({ message });
  });

  // ── 3. SPA catch-all / Vite dev ─────────────────────────────────────────
  //    Must come AFTER all API routes so /api/* routes are matched first.
  if (process.env.NODE_ENV === "production" || xeniaPms) {
    serveSpaFallback(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  if (xeniaPms) {
    const {pool}=await import("./db");
    await assertXeniaPmsBinding(pool,xeniaPms);
    await assertCoreModelRuntime(pool);
    if(xeniaPms.commercialModulesEnabled)await assertCommercialSchema(pool);
    await assertOperationalModules(pool,xeniaPms);
    await assertOperationalProfiles(pool,xeniaPms);
    if(xeniaPms.housekeepingEnabled)(await import("./housekeepingServiceDay")).setupHousekeepingServiceDayScheduler();
    if (xeniaPms.operationsEnabled) await assertQaOperationsSchema(pool);
    const {loadRolePermissionsCache}=await import("./permissions");
    await loadRolePermissionsCache();
    startupReady=true;
    announceXeniaPmsReady(pool, xeniaPms);
    log(xeniaPms.mode === 'commercial_setup' ? 'PMS de Xenia en preparación comercial: habitaciones y tarifas, sin operaciones ni datos ficticios.' : `PMS de Xenia listo con ${xeniaPms.operationsEnabled ? "Estadías y Caja" : "Alojamiento"} y datos ficticios; integraciones externas desactivadas.`,"xenia-pms");
    return;
  }

  // ── 5. Background startup tasks (DB migrations, seed, schedulers) ────────
  //    These run AFTER the port is open so Railway never times out.
  (async () => {
    // helper: per-step timeout so a hung DDL lock never blocks forever
    async function mig(label: string, fn: () => Promise<unknown>) {
      try {
        await Promise.race([
          fn(),
          new Promise<never>((_, rej) =>
            setTimeout(() => rej(new Error("TIMEOUT 30s")), 30_000)
          ),
        ]);
      } catch (err: any) {
        logger.warn(`[startup] ${label}: ${err?.message}`);
      }
    }

    try {
      await runMigrations();
      const { ensureBookingEngineSchema } = await import("./bookingEngineSchema");
      await ensureBookingEngineSchema();
      const { ensureGroupReservationsSchema } = await import("./groupReservationsSchema");
      await ensureGroupReservationsSchema();
      const { ensureSupplierExpenseSchema } = await import("./accounting/supplierExpenseSchema");
      await ensureSupplierExpenseSchema();
      const { ensureRoomPreventiveSchema } = await import("./maintenance/roomPreventiveSchema");
      await ensureRoomPreventiveSchema();
      await (await import("./receptionHandoverSchema")).ensureReceptionHandoverSchema();
      await (await import("./board/schema")).ensureBoardItemsSchema();
      await (await import("./commercialFollowupSchema")).ensureCommercialFollowupSchema();
      await (await import("./costingSchema")).ensureCostingSchema();
      await (await import("./bankReconciliationSchema")).ensureBankReconciliationSchema();
      await (await import("./monthlyFinancialCloseSchema")).ensureMonthlyFinancialCloseSchema();
      await (await import("./printing/schema")).ensureRestaurantPrintingSchema();
      await (await import("./maintenance/equipmentSchema")).ensureMaintenanceEquipmentSchema();
      const { loadRolePermissionsCache } = await import("./permissions");
      await loadRolePermissionsCache();
    } catch (err: any) {
      // Un error acá (migraciones, esquema de gastos de proveedor, esquema
      // preventivo de habitaciones, o cache de permisos) nunca debe tumbar
      // el proceso entero — eso deja TODO el hotel sin sistema por una falla
      // que, en la práctica, suele afectar a una sola función puntual. Se
      // loguea y la app sigue levantando con lo que sí pudo inicializarse.
      logger.error("[startup] Falló un paso de inicialización — la aplicación sigue levantando igual.", err);
      return;
    }
    startupReady = true;
    try {
      const { startBookingCommunicationWorker } = await import('./bookingCommunications');
      httpServer.once('close', startBookingCommunicationWorker());
    } catch { logger.warn('[booking] No se pudo iniciar la cola de correo del motor'); }
    try {
      const {startRestaurantInvoiceReconciliation}=await import('./billing/restaurantInvoiceReconciliation');
      httpServer.once('close',startRestaurantInvoiceReconciliation());
    } catch { logger.warn('[Restaurant] No se pudo iniciar la conciliación administrativa automática; las operaciones continúan disponibles.'); }
    try {
      const {ensureReviewsSchema}=await import('./reviews/schema');await ensureReviewsSchema();
      await (await import('./permissions')).loadRolePermissionsCache();
      const {backfillSurveyReviews}=await import('./reviews/service');await backfillSurveyReviews();
      const {startSurveyScheduler}=await import('./reviews/dispatch');httpServer.once('close',startSurveyScheduler());
      log('Reseñas y encuestas posestadía preparadas; cola automática iniciada');
    } catch(error:any){logger.warn('[reviews] No se pudo preparar encuestas: '+error?.message);}

    try {
      const {pool}=await import('./db');
      const {ensureChannexAccessSchema}=await import('./channex/access');
      await ensureChannexAccessSchema();
      const {ensureChannexAriSchema}=await import('./channex/ariSchema');
      await ensureChannexAriSchema(pool);
      const {ensureChannexInboundSchema}=await import('./channex/inboundSchema');
      await ensureChannexInboundSchema(pool);
      const {ensureUsdConversionSchema}=await import('./channex/usdConversion');
      await ensureUsdConversionSchema(pool);
      const {startChannexAriWorker}=await import('./channex/ariWorker');
      const {startInboundWorker}=await import('./channex/inboundWorker');
      httpServer.once('close',startChannexAriWorker(pool));
      httpServer.once('close',startInboundWorker(pool));
      const {setChannexPrepared}=await import('./channex/runtimeState');
      setChannexPrepared();
    } catch (error:any) { logger.warn('[channex] Integración inactiva: '+(error?.message||'No se pudo preparar su configuración.')); }
    try {
      const { onlinePaymentsAvailable } = await import("./onlinePayments/routes");
      if (onlinePaymentsAvailable()) {
        await (await import("./onlinePayments/schema")).ensureOnlinePaymentsSchema();
        httpServer.once("close", (await import("./onlinePayments/service")).startOnlinePaymentWorker());
      }
    } catch { logger.warn("[online-payments] No se pudo preparar Mercado Pago. La operatoria habitual sigue disponible."); }


    const { seedDatabase, refreshRealData } = await import("./seed");
    await mig("seedDatabase", seedDatabase);
    await mig("refreshRealData", refreshRealData);

    try {
      const { storage } = await import("./db-storage");
      await mig("initCashShifts", () => storage.initCashShifts());
    } catch (err) {
      logger.warn("[startup] initCashShifts: " + String(err));
    }

    const { db: iDb } = await import("./db");
    const { sql: iSql } = await import("drizzle-orm");

    await mig("accounting_accounts seed", () => iDb.execute(iSql`
      INSERT INTO accounting_accounts (codigo, nombre, tipo) VALUES
        ('1.1.1.01', 'Caja', 'activo'),
        ('1.1.1.02', 'Banco Macro', 'activo'),
        ('2.1.1.01', 'Proveedores a Pagar', 'pasivo')
      ON CONFLICT (codigo) DO NOTHING
    `));
    await mig("package_room_prices.extra_amount", () => iDb.execute(iSql`
      ALTER TABLE package_room_prices ADD COLUMN IF NOT EXISTS extra_amount DECIMAL(12,2) DEFAULT 0
    `));
    await mig("accounting_suppliers.cuenta_contable_id", () => iDb.execute(iSql`
      ALTER TABLE accounting_suppliers
        ADD COLUMN IF NOT EXISTS cuenta_contable_id INTEGER REFERENCES accounting_accounts(id)
    `));
    await mig("cost_centers table", () => iDb.execute(iSql`
      CREATE TABLE IF NOT EXISTS cost_centers (
        id SERIAL PRIMARY KEY,
        nombre TEXT NOT NULL UNIQUE,
        activo BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `));
    await mig("cost_centers seed", () => iDb.execute(iSql`
      INSERT INTO cost_centers (nombre) VALUES
        ('Hotel'), ('Restaurant'), ('Spa'), ('Eventos'), ('Administración'),
        ('Mantenimiento'), ('Housekeeping'), ('Marketing'), ('RRHH'), ('Lavadero')
      ON CONFLICT (nombre) DO NOTHING
    `));
    await mig("email_config SMTP columns", () => iDb.execute(iSql`
      ALTER TABLE email_config
        ADD COLUMN IF NOT EXISTS smtp_host TEXT DEFAULT 'smtp.gmail.com',
        ADD COLUMN IF NOT EXISTS smtp_port INTEGER DEFAULT 587,
        ADD COLUMN IF NOT EXISTS smtp_user TEXT,
        ADD COLUMN IF NOT EXISTS smtp_pass TEXT,
        ADD COLUMN IF NOT EXISTS smtp_secure BOOLEAN DEFAULT false
    `));
    await mig("email_config row seed", () => iDb.execute(iSql`
      INSERT INTO email_config (
        id, global_enabled, provider, from_email, from_name,
        confirmation_enabled, confirmation_subject, confirmation_body,
        reminder_enabled, reminder_subject, reminder_body,
        checkout_enabled, checkout_subject, checkout_body
      ) VALUES (
        1, false, 'resend', 'reservas@maransuites.com', 'Maran Suites & Towers',
        true, 'Confirmación de tu reserva — Maran Suites & Towers',
        'Hola {nombre_huesped},\n\nTu reserva ha sido confirmada.',
        true, 'Recordatorio de tu llegada — Maran Suites & Towers',
        'Hola {nombre_huesped}, te recordamos que tu check-in es mañana {fecha_checkin}.',
        true, 'Gracias por tu estadía — Maran Suites & Towers',
        'Hola {nombre_huesped},\n\nGracias por elegirnos.'
      ) ON CONFLICT (id) DO NOTHING
    `));
    await mig("groups.master_folio_config", () => iDb.execute(iSql`
      ALTER TABLE groups ADD COLUMN IF NOT EXISTS master_folio_config TEXT DEFAULT 'accommodation'
    `));
    await mig("backup_logs create", () => iDb.execute(iSql`
      CREATE TABLE IF NOT EXISTS backup_logs (
        id SERIAL PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL,
        destination TEXT, file_size_bytes INTEGER, duration_ms INTEGER,
        error_message TEXT, created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `));

    // Sincronizar secuencias serial — siempre, para evitar duplicate key errors
    await mig("sync sequences", () => iDb.execute(iSql`
      SELECT
        setval('admin_cash_movements_id_seq', COALESCE((SELECT MAX(id) FROM admin_cash_movements), 0) + 1, false),
        setval('admin_cash_arqueos_id_seq', COALESCE((SELECT MAX(id) FROM admin_cash_arqueos), 0) + 1, false),
        setval('payment_orders_id_seq', COALESCE((SELECT MAX(id) FROM payment_orders), 0) + 1, false),
        setval('purchase_invoices_id_seq', COALESCE((SELECT MAX(id) FROM purchase_invoices), 0) + 1, false),
        setval('iibb_retentions_id_seq', COALESCE((SELECT MAX(id) FROM iibb_retentions), 0) + 1, false)
    `));

    // Liberar mesas "occupied" sin pedido activo que hayan quedado de sesiones anteriores.
    // Corre después de las migraciones para garantizar que las columnas existen.
    try {
      const { storage: st } = await import("./db-storage");
      const freed = await st.closeStaleOrders();
      if (freed > 0) log(`[startup] closeStaleOrders: ${freed} órdenes antiguas cerradas y mesas liberadas`);
    } catch (err: any) {
      logger.warn("[startup] closeStaleOrders: " + err?.message);
    }

    const { setupBirthdayEmailQueue } = await import("./hospitalitySpecialDates");
    setupBirthdayEmailQueue();

    const {setupHospitalityNotificationScheduler}=await import('./hospitalityNotifications');
    httpServer.once('close',setupHospitalityNotificationScheduler());

    const { setupHousekeepingServiceDayScheduler } = await import("./housekeepingServiceDay");
    setupHousekeepingServiceDayScheduler();

    try {
      const { setupNightAuditScheduler } = await import("./night-audit");
      setupNightAuditScheduler();
      log("Night Audit scheduler iniciado");
    } catch (err: any) {
      logger.warn("[startup] Night Audit scheduler: " + err.message);
    }
    try {
      const { setupBackupScheduler } = await import("./backup");
      setupBackupScheduler();
      log("Backup scheduler iniciado (03:00 ARG)");
    } catch (err: any) {
      logger.warn("[startup] Backup scheduler: " + err.message);
    }
    try {
      const { setupHrBackupScheduler } = await import("./hr/backup");
      httpServer.once("close", setupHrBackupScheduler());
    } catch {
      logger.warn("[startup] Respaldo privado de RRHH no disponible; los demás módulos continúan operativos.");
    }
    try {
      const { startMaranBackupScheduler } = await import("./maran-offsite/scheduler.mjs");
      httpServer.once("close", startMaranBackupScheduler(process.env, entry => log(JSON.stringify(entry))));
    } catch {
      logger.warn("[startup] Programación de respaldos externos no disponible; revisar configuración.");
    }
  })().catch((err) => logger.error("Background startup error", err));
})();
