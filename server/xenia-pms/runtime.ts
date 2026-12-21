import {assistantRoute,registerXeniaAssistant,assistantConfiguration} from './assistant';
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Express, Request, Response, NextFunction } from "express";
import type pg from "pg";
import { z } from "zod";
import type { XeniaPmsConfig } from "./config";
import { pmsInstallationMode } from './config';
import { assertXeniaPmsBinding } from "./binding";
import {
  xeniaPmsLocalRole,
  XENIA_PREPARATION_CONFIGURE,
  type XeniaPmsIdentity,
} from "../../shared/xeniaPms";
import { BUILD_REVISION } from "../buildRevision";
import { qaOperationReadPath, qaOperationWritePath, validateQaOperation } from "./operations";
import type {} from "./request-context";
import { assertQaOperationsSchema } from "./operations-schema";
import { assertCoreModelRuntime } from './core-model-upgrade';
import { hasPermission } from '../permissions';
import { commercialCatalogReadPath, commercialCatalogWritePath, validateCommercialCatalog, registerReceptionPreparation } from './preparation';
import { assertValidationCashSchema, registerValidationCash, validationCashReadPath } from './validation-cash';
import { requireReadyInstance, recoveryState } from './recovery-state';
import {offsiteStatus} from '../xenia-backup/journal';
import { assertCommercialSchema } from './commercial-schema';
import { authorizeCommercialRequest, CommercialAccessError } from './commercial-access';
import {assertDailyReportSchema} from './daily-report-schema';
import {assertOperationalModules,assertOperationalModuleConfig} from './operational-modules-schema';
import {authorizeOperationalModuleRequest,OperationalModuleAccessError} from './operational-modules-access';
import {dailyReportRequest,XENIA_DAILY_REPORT_RESOURCE} from '../../shared/xeniaDailyReport';
import {XENIA_PMS_ROLES,isOperationalPropertyRole,xeniaProfileHome} from '../../shared/xeniaPropertyRoles';
import {supportedOperationalProfiles} from '../../shared/xeniaOperationalProfiles';
import {assertOperationalProfiles,assertOperationalProfileConfig} from './operational-profiles-schema';
import {operationalProfileRequestAllowed,registerOperationalProfileReadViews} from './operational-profiles-access';
import {assertCommercialReports,assertCommercialReportsConfig} from './commercial-reports-schema';
import {commercialReportRequestAllowed} from './commercial-reports-access';
import {commercialReportResource} from '../../shared/xeniaCommercialReports';
import {XENIA_FOLLOWUP_ROOT} from '../../shared/commercialFollowup';
import {commercialFollowupRequestAllowed} from './commercial-followup-access';
import {assertCommercialFollowup,assertFollowupConfig} from './commercial-followup-schema';

type PmsSession = {
  identity: XeniaPmsIdentity;
  leaseToken: string;
  expiresAt: string;
  localUserId: string;
};
declare module "express-session" {
  interface SessionData {
    xeniaPms?: PmsSession;
  }
}
const token = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const identitySchema = z
  .object({
    principalId: z.string().uuid(),
    username: z.string().max(100),
    name: z.string().max(100),
    propertyId: z.string().uuid(),
    propertyName: z.string().max(100),
    clientId: z.string().uuid(),
    role: z.enum(XENIA_PMS_ROLES),
  })
  .strict();
const accessSchema = z.object({
  identity: identitySchema,
  expiresAt: z.string().datetime(),
});
const exchangeSchema = accessSchema.extend({ leaseToken: token });
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const opaque = () => randomBytes(32).toString("base64url");
class PmsAccessError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function controlRequest(
  config: XeniaPmsConfig,
  path: string,
  body: unknown,
  runtimeId?: string,
) {
  let response: globalThis.Response;
  try {
    response = await fetch(new URL(path, config.controlOrigin), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        'X-Xenia-PMS-Mode': pmsInstallationMode(config),
        'X-Xenia-PMS-Revision': BUILD_REVISION,
        ...(runtimeId ? {'X-Xenia-PMS-Instance':runtimeId} : {}),
        Authorization:
          "Basic " +
          Buffer.from(config.clientId + ":" + config.clientSecret).toString(
            "base64",
          ),
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new PmsAccessError(
      503,
      "No se pudo verificar el acceso con Xenia. Reintentá cuando vuelva la conexión.",
    );
  }
  if (!response.ok)
    throw new PmsAccessError(
      response.status >= 500 || response.status === 429 ? 503 : 401,
      response.status >= 500 || response.status === 429
        ? "Xenia no pudo verificar el acceso en este momento."
        : "El acceso al establecimiento venció o fue revocado. Ingresá desde Xenia.",
    );
  return response.json();
}
function verifyIdentity(config: XeniaPmsConfig, identity: XeniaPmsIdentity) {
  if(isOperationalPropertyRole(identity.role)&&!supportedOperationalProfiles(config).includes(identity.role))throw new PmsAccessError(403,'Este perfil todavía no está preparado en el establecimiento.');
  if (
    identity.propertyId !== config.propertyId ||
    identity.clientId !== config.clientId
  )
    throw new PmsAccessError(401, "El acceso corresponde a otra instalación.");
}
function readFlow(req: Request, name: string) {
  const pair = (req.get("Cookie") ?? "")
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(name + "="));
  return pair?.slice(name.length + 1) ?? "";
}
async function localPrincipal(
  pool: pg.Pool,
  identity: XeniaPmsIdentity,
): Promise<Express.User> {
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    await connection.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,87934241))",
      [identity.principalId],
    );
    let row = (
      await connection.query(
        "SELECT u.* FROM xenia_pms.principal_links l JOIN system_users u ON u.id=l.user_id WHERE l.principal_id=$1 FOR UPDATE",
        [identity.principalId],
      )
    ).rows[0];
    if (row && (row.is_active !== "true" || row.lock_permanent === "true"))
      throw new PmsAccessError(
        401,
        "La cuenta local de esta instalación está desactivada.",
      );
    if (!row) {
      const id = randomUUID();
      row = (
        await connection.query(
          `INSERT INTO system_users(id,username,email,full_name,role,is_active,created_at,password)
        VALUES($1,$2,$3,$4,$5,'true',now(),NULL) RETURNING *`,
          [
            id,
            "xenia." + identity.principalId,
            identity.principalId + "@users.xenia.invalid",
            identity.name,
            xeniaPmsLocalRole(identity.role),
          ],
        )
      ).rows[0];
      await connection.query(
        "INSERT INTO xenia_pms.principal_links(principal_id,user_id) VALUES($1,$2)",
        [identity.principalId, id],
      );
    } else {
      row = (
        await connection.query(
          "UPDATE system_users SET full_name=$1,role=$2,last_login=now() WHERE id=$3 RETURNING *",
          [identity.name, xeniaPmsLocalRole(identity.role), row.id],
        )
      ).rows[0];
    }
    await connection.query("COMMIT");
    return {
      id: row.id,
      username: row.username,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      department: row.department,
      phone: row.phone,
      isActive: row.is_active,
      totpEnabled: "false",
    };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}

const readPaths = [
  "/api/auth/me",
  "/api/xenia/backup/status",
  "/api/permissions/mine",
  "/api/reservation-edit-permission",
  "/api/pos-configs",
  "/api/rooms",
  "/api/room-types",
  "/api/rate-plans",
  "/api/rate-calendar",
  "/api/bed-types",
  "/api/guests",
  "/api/companies",
  "/api/agencies",
  "/api/planning",
  "/api/reservations",
  "/api/cancelled-reservations",
  "/api/maintenance-blocks",
  "/api/maintenance/blocks",
  "/api/groups",
  "/api/notifications",
  "/api/dashboard",
  "/api/packages",
  "/api/system-settings",
  "/api/countries",
  "/api/nationalities",
  "/api/pricing",
  "/api/reservation-changelog",
];
const writePath =
  /^(?:\/api\/guests(?:\/[^/]+)?|\/api\/reservations(?:\/[^/]+(?:\/(?:cancel|restore))?)?|\/api\/rooms(?:\/[^/]+)?|\/api\/room-types(?:\/[^/]+)?|\/api\/rate-plans(?:\/[^/]+)?)$/;
const nightlyWritePath =
  /^\/api\/reservations\/[^/]+\/nightly-pricing\/(?:preview|apply)$/;
const preparationWritePath = /^\/api\/(?:rooms|room-types|rate-plans)(?:\/[^/]+)?$/;

export function registerXeniaPmsRuntime(
  app: Express,
  pool: pg.Pool,
  config: XeniaPmsConfig,
) {
  if(config.assistantEnabled&&!assistantConfiguration(process.env))throw Error('Falta configurar el asistente privado.');
  assertOperationalModuleConfig(config);
  assertOperationalProfileConfig(config);
  assertCommercialReportsConfig(config);assertFollowupConfig(config);
  const preparationOnly = pmsInstallationMode(config) === 'commercial_setup';
  const validationOnly = pmsInstallationMode(config) === 'commercial_validation';
  const catalogConfiguration = preparationOnly || validationOnly;
  const ready = async () => {
    const state=await recoveryState(pool);
    if(state.state!=='ready') throw new PmsAccessError(503,'El establecimiento está en mantenimiento por recuperación. Reintentá cuando se habilite desde Xenia.');
    return state;
  };
  const channel = async(path:string,body:unknown) => {
    const state = await ready();
    return controlRequest(config,path,body,config.template==='custom'?state.runtime_id:undefined);
  };
  if (preparationOnly && (config.template !== 'custom' || config.operationsEnabled))
    throw Error('La preparación comercial requiere custom sin operaciones.');
  if (validationOnly && (config.template !== 'custom' || !config.operationsEnabled)) throw Error('La validación comercial requiere custom y su circuito de pruebas.');
  if(config.dailyReportEnabled&&(pmsInstallationMode(config)!=='commercial_validation'||config.template!=='custom'||!config.operationsEnabled))
    throw Error('La planilla diaria requiere una instalación custom de validación con operaciones habilitadas.');
  const flowCookie = "xenia-pms-flow-" + config.clientId;
  const cookieOptions = {
    httpOnly: true,
    secure: config.production,
    sameSite: "lax" as const,
    path: "/xenia",
    maxAge: 120_000,
  };
  const reject = (error: unknown, res: Response) => {
    const status = error instanceof PmsAccessError ? error.status : 500;
    res
      .status(status)
      .set("Cache-Control", "no-store")
      .json({
        message:
          error instanceof PmsAccessError
            ? error.message
            : "No se pudo completar el acceso a esta instalación. Reintentá desde Xenia.",
      });
  };
  app.get("/healthz", (_req, res) => {
    void assertXeniaPmsBinding(pool, config)
      .then(async () => { const state=await requireReadyInstance(pool); await assertCoreModelRuntime(pool); if (config.operationsEnabled) await assertQaOperationsSchema(pool); if (validationOnly) await assertValidationCashSchema(pool); if(config.commercialModulesEnabled)await assertCommercialSchema(pool); if(config.dailyReportEnabled)await assertDailyReportSchema(pool); await assertOperationalModules(pool,config); await assertOperationalProfiles(pool,config); await assertCommercialReports(pool,config);await assertCommercialFollowup(pool,config); return state; })
      .then(state =>
        res.json({
          status: "ok",
          runtimeId:state.runtime_id,
          mode: pmsInstallationMode(config),
          readyForProduction: false,
          revision: BUILD_REVISION,
          propertyId: config.propertyId,
          clientId: config.clientId,
          operationsEnabled: config.operationsEnabled,
          template: config.template,
          propertyName: config.propertyName,
          capabilities:{commercialAccounts:!!config.commercialModulesEnabled,commercialReports:!!config.commercialReportsEnabled,housekeepingDailyReport:!!config.dailyReportEnabled,housekeeping:!!config.housekeepingEnabled,maintenance:!!config.maintenanceEnabled,...(config.operationalProfilesEnabled?{operationalProfiles:true}:{}),...(config.assistantEnabled?{assistant:true}:{}),...(config.commercialFollowupEnabled?{commercialFollowup:true}:{})},
          ...(config.operationalProfilesEnabled?{operationalRoles:supportedOperationalProfiles(config)}:{}),
        }),
      )
      .catch(() => res.status(503).json({ status: "unavailable" }));
  });
  app.get("/api/xenia/installation", (_req, res) =>
    res.set("Cache-Control", "no-store").json({
      mode: pmsInstallationMode(config),
      readyForProduction: false,
      propertyId: config.propertyId,
      name: config.propertyName,
      controlOrigin: config.controlOrigin,
      startPath: "/xenia/start",
      operationsEnabled: config.operationsEnabled,
      capabilities:{commercialAccounts:!!config.commercialModulesEnabled,commercialReports:!!config.commercialReportsEnabled,housekeepingDailyReport:!!config.dailyReportEnabled,housekeeping:!!config.housekeepingEnabled,maintenance:!!config.maintenanceEnabled,...(config.operationalProfilesEnabled?{operationalProfiles:true}:{}),...(config.assistantEnabled?{assistant:true}:{}),...(config.commercialFollowupEnabled?{commercialFollowup:true}:{})},
      ...(config.operationalProfilesEnabled?{operationalRoles:supportedOperationalProfiles(config)}:{}),
    }),
  );
  app.get("/descargar-colobig-pdf", (_req, res) =>
    res
      .status(404)
      .json({ message: "Recurso no disponible en esta instalación." }),
  );
  app.get("/xenia/start", (req, res) => {
    void (async () => {
      await ready();
      const previous = readFlow(req, flowCookie);
      const flow = token.safeParse(previous).success ? previous : opaque();
      const state = opaque(),
        verifier = opaque();
      await pool.query(
        "DELETE FROM xenia_pms.login_requests WHERE expires_at<now()",
      );
      await pool.query(
        "INSERT INTO xenia_pms.login_requests(state_hash,flow_hash,verifier,expires_at) VALUES($1,$2,$3,now()+interval '2 minutes')",
        [hash(state), hash(flow), verifier],
      );
      const target = new URL("/pms/authorize", config.controlOrigin);
      target.searchParams.set("client_id", config.clientId);
      target.searchParams.set("state", state);
      target.searchParams.set(
        "code_challenge",
        createHash("sha256").update(verifier).digest("base64url"),
      );
      res
        .set("Cache-Control", "no-store")
        .set("Referrer-Policy", "no-referrer")
        .cookie(flowCookie, flow, cookieOptions)
        .redirect(303, target.toString());
    })().catch((error) => reject(error, res));
  });
  app.get("/xenia/callback", (req, res) => {
    void (async () => {
      res
        .set("Cache-Control", "no-store")
        .set("Referrer-Policy", "no-referrer");
      const parsed = z
        .object({ code: token, state: token })
        .strict()
        .safeParse(req.query);
      const flow = readFlow(req, flowCookie);
      if (!parsed.success || !token.safeParse(flow).success)
        throw new PmsAccessError(
          401,
          "La solicitud de ingreso no pudo validarse. Ingresá desde Xenia.",
        );
      const pending = (
        await pool.query(
          "DELETE FROM xenia_pms.login_requests WHERE state_hash=$1 AND flow_hash=$2 AND expires_at>now() RETURNING verifier",
          [hash(parsed.data.state), hash(flow)],
        )
      ).rows[0];
      if (!pending)
        throw new PmsAccessError(
          401,
          "La solicitud de ingreso venció o ya fue utilizada.",
        );
      const exchanged = exchangeSchema.parse(
        await channel("/api/pms/exchange", {
          code: parsed.data.code,
          verifier: pending.verifier,
        }),
      );
      verifyIdentity(config, exchanged.identity);
      const user = await localPrincipal(pool, exchanged.identity);
      await new Promise<void>((resolve, reject) =>
        req.logIn(user, (error) => (error ? reject(error) : resolve())),
      );
      req.session.xeniaPms = { ...exchanged, localUserId: user.id };
      req.session.pending2FA = false;
      await new Promise<void>((resolve, reject) =>
        req.session.save((error) => (error ? reject(error) : resolve())),
      );
      const nonce = randomBytes(18).toString("base64");
      res
        .set(
          "Content-Security-Policy",
          `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
        )
        .type("html")
        .send(
          `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Ingresando al PMS</title></head><body><p>Ingresando al establecimiento…</p><script nonce="${nonce}">sessionStorage.setItem("maranTabActive","1");try{const c=new BroadcastChannel("maran-auth");c.postMessage({type:"login"});c.close()}catch{}location.replace("${preparationOnly ? '/rooms' : xeniaProfileHome(exchanged.identity.role,!!config.housekeepingEnabled)}");</script></body></html>`,
        );
    })().catch((error) => reject(error, res));
  });
  app.post("/api/auth/logout", (req, res) => {
    void (async () => {
      if (req.get("Origin") !== config.origin)
        throw new PmsAccessError(403, "La solicitud no pudo validarse.");
      const current = req.session.xeniaPms;
      if (current)
        await channel("/api/pms/revoke", {
          leaseToken: current.leaseToken,
        }).catch(() => {});
      const flow = readFlow(req, flowCookie);
      if (token.safeParse(flow).success)
        await pool.query(
          "DELETE FROM xenia_pms.login_requests WHERE flow_hash=$1",
          [hash(flow)],
        );
      await new Promise<void>((resolve, reject) =>
        req.session.destroy((error) => (error ? reject(error) : resolve())),
      );
      res
        .clearCookie(flowCookie, cookieOptions)
        .clearCookie(
          config.production
            ? "__Host-xenia-pms-" + config.clientId
            : "xenia-pms-" + config.clientId,
          {
            path: "/",
            secure: config.production,
            httpOnly: true,
            sameSite: "lax",
          },
        )
        .json({ message: "Sesión cerrada" });
    })().catch((error) => reject(error, res));
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith("/api/")) return next();
    void (async () => {
      res.set("Cache-Control", "no-store");
      if (req.path === "/api/auth/login" || req.path === "/api/auth/setup")
        throw new PmsAccessError(
          403,
          "Ingresá a esta instalación desde el panel de Xenia.",
        );
      const current = req.session.xeniaPms;
      if (
        !current ||
        !req.user ||
        req.user.id !== current.localUserId ||
        req.user.isActive !== "true"
      )
        throw new PmsAccessError(
          401,
          "Ingresá a esta instalación desde Xenia.",
        );
      const checked = accessSchema.parse(
        await channel("/api/pms/introspect", {
          leaseToken: current.leaseToken,
        }),
      );
      verifyIdentity(config, checked.identity);
      if (preparationOnly && !['owner','customer_admin'].includes(checked.identity.role))
        throw new PmsAccessError(403, 'La preparación del establecimiento requiere su administrador de cliente o la administración de Xenia.');
      if (
        checked.identity.principalId !== current.identity.principalId ||
        checked.identity.role !== current.identity.role ||
        req.user.role !== xeniaPmsLocalRole(checked.identity.role)
      )
        throw new PmsAccessError(
          401,
          "La identidad o los permisos cambiaron. Ingresá desde Xenia.",
        );
      const read = ["GET", "HEAD"].includes(req.method);
      if(req.path==='/api/xenia/backup/status'&&!['owner','customer_admin'].includes(checked.identity.role))
        throw new PmsAccessError(403,'El estado de los respaldos requiere la administración de este establecimiento.');
      req.xeniaPmsAccess = {
        principalId: checked.identity.principalId,
        propertyId: checked.identity.propertyId,
        role: checked.identity.role,
        operationsEnabled: config.operationsEnabled,
      };
      if(req.path==='/api/xenia/assistant'||req.path.startsWith('/api/xenia/assistant/')) {
        if(!config.assistantEnabled)throw new PmsAccessError(404,'Asistente no habilitado.');
        if(checked.identity.role==='viewer'||!assistantRoute(req.method,req.path))throw new PmsAccessError(403,'Tu perfil no permite esta acción del asistente.');
        if(!read&&req.get('Origin')!==config.origin)throw new PmsAccessError(403,'Solicitud no validada.');
        return next();
      }
      const followupPath=req.path===XENIA_FOLLOWUP_ROOT||req.path.startsWith(XENIA_FOLLOWUP_ROOT+'/');
      if(followupPath&&!config.commercialFollowupEnabled)throw new PmsAccessError(404,'Seguimiento no habilitado.');
      const followupRequest=followupPath&&commercialFollowupRequestAllowed(req,config);
      if(followupPath&&!followupRequest)throw new PmsAccessError(403,'Tu acceso no permite este seguimiento.');
      if(!operationalProfileRequestAllowed(req,config))throw new PmsAccessError(403,'Tu perfil no permite esta operación en el establecimiento.');
      if (!read) {
        if (req.get("Origin") !== config.origin)
          throw new PmsAccessError(403, "La solicitud no pudo validarse.");
        if (checked.identity.role === "viewer")
          throw new PmsAccessError(
            403,
            "Tu acceso a este establecimiento es de consulta.",
          );
      }
      const commercialReportRequest=commercialReportRequestAllowed(req,config);
      if(commercialReportResource(req.method,req.path)&&!commercialReportRequest)
        throw new PmsAccessError(403,'Tu acceso no permite consultar estos informes en el establecimiento.');
      const reportRequest=!!config.dailyReportEnabled && dailyReportRequest(req.method,req.path);
      if(reportRequest&&!hasPermission(req.user.role,XENIA_DAILY_REPORT_RESOURCE))
        throw new PmsAccessError(403,'Tu perfil no permite consultar la planilla diaria de Housekeeping.');
      let operationalRequest:boolean;
      try{operationalRequest=authorizeOperationalModuleRequest(req,config);}catch(error){
        if(error instanceof OperationalModuleAccessError)throw new PmsAccessError(error.status,error.message);
        throw error;
      }
      let commercialRequest: boolean;
      try { commercialRequest=await authorizeCommercialRequest(req,pool,config); }
      catch(error){
        if(error instanceof CommercialAccessError)throw new PmsAccessError(error.status,error.message);
        throw error;
      }
      if (!read) {
        const catalogWrite = catalogConfiguration && commercialCatalogWritePath(req.method, req.path);
        if (preparationOnly && !preparationWritePath.test(req.path) && !catalogWrite)
          throw new PmsAccessError(403, 'El establecimiento está en preparación comercial. Podés configurar habitaciones, tarifas, Caja de recepción y conceptos; las operaciones todavía no están habilitadas.');
        if (catalogWrite) {
          if (!hasPermission(req.user.role, XENIA_PREPARATION_CONFIGURE))
            throw new PmsAccessError(403, 'Tu perfil no permite preparar la recepción.');
          try { validateCommercialCatalog(req, validationOnly); }
          catch (error) {
            if (error instanceof z.ZodError) throw new PmsAccessError(400, 'Revisá el nombre, importe y opciones de la configuración. No se aplicó el cambio.');
            throw error;
          }
        }
        if (catalogConfiguration && /^\/api\/rooms(?:\/[^/]+)?$/.test(req.path) && req.body?.status !== undefined && req.body.status !== 'available')
          throw new PmsAccessError(403, 'En esta etapa las habitaciones se configuran libres; los cambios de estado operativo todavía no están habilitados.');
        if (validationOnly && req.method==='PATCH' && /^\/api\/rooms\/[^/]+$/.test(req.path) && req.body?.status !== undefined) {
          const room=(await pool.query('SELECT status FROM rooms WHERE id=$1',[req.path.split('/')[3]])).rows[0];
          if(room && room.status!==req.body.status)throw new PmsAccessError(403,'Usá el ingreso o la salida de la estadía para cambiar la ocupación.');
        }
        if (
          (!["POST", "PATCH", "DELETE"].includes(req.method)&&!operationalRequest) ||
          !followupRequest && !commercialRequest && !operationalRequest && !(
            writePath.test(req.path) ||
            catalogWrite ||
            (req.method === "POST" && nightlyWritePath.test(req.path)) ||
            (config.operationsEnabled && qaOperationWritePath(req.method, req.path))
          )
        )
          throw new PmsAccessError(
            403,
            "Esta operación todavía no está habilitada en la prueba de Alojamiento.",
          );
        if (/^\/api\/reservations(?:\/[^/]+)?$/.test(req.path) &&
            req.body?.status !== undefined && !["confirmed", "pending", "tentative"].includes(req.body.status))
          throw new PmsAccessError(403, "Usá la acción de ingreso, salida o anulación para cambiar el estado de la estadía.");
        if (config.operationsEnabled && qaOperationWritePath(req.method, req.path)) {
          try { await validateQaOperation(req, pool, validationOnly); }
          catch (error: any) {
            if (error instanceof z.ZodError)
              throw new PmsAccessError(400, "Revisá los datos de la operación de prueba. No se aplicó el cambio.");
            if ([400, 403, 404, 409].includes(error?.status)) throw new PmsAccessError(error.status, error.message);
            throw error;
          }
        }
      } else if (!followupRequest && !commercialRequest && !commercialReportRequest && !reportRequest && !operationalRequest &&
        !readPaths.some(
          (path) => req.path === path || req.path.startsWith(path + "/"),
        ) && !(config.operationsEnabled && qaOperationReadPath(req.path)) && !(catalogConfiguration && commercialCatalogReadPath(req.path)) && !(validationOnly && validationCashReadPath(req.path))
      )
        throw new PmsAccessError(
          403,
          "Este módulo todavía no está habilitado en la prueba de Alojamiento.",
        );
      next();
    })().catch((error) => reject(error, res));
  });
  registerXeniaAssistant(app,config);
  if (catalogConfiguration) registerReceptionPreparation(app, pool);
  registerOperationalProfileReadViews(app);
  app.get('/api/xenia/backup/status',(_req,res)=>{
    void recoveryState(pool).then(s=>offsiteStatus(pool,'xenia_pms',s.runtime_id)).then(result=>res.json(result)).catch(error=>reject(error,res));
  });
  if (validationOnly) registerValidationCash(app, pool);
}

/** A newly prepared custom PMS confirms its own identity after startup. This
 * authenticated back-channel never accepts a browser's readiness assertion. */
export function announceXeniaPmsReady(pool: pg.Pool, config: XeniaPmsConfig) {
  if (config.template !== "custom") return;
  const attempt = async () => {
    try {
      await assertXeniaPmsBinding(pool, config);
      // Frozen sources and restored copies never announce themselves active.
      // The explicit recovery command performs the fenced handoff instead.
      const state = await requireReadyInstance(pool);
      if (config.operationsEnabled) await assertQaOperationsSchema(pool);
      if (pmsInstallationMode(config) === 'commercial_validation') await assertValidationCashSchema(pool);
      if(config.commercialModulesEnabled)await assertCommercialSchema(pool); if(config.dailyReportEnabled)await assertDailyReportSchema(pool); await assertOperationalModules(pool,config);await assertOperationalProfiles(pool,config); await assertCommercialReports(pool,config);await assertCommercialFollowup(pool,config);
      const instance = (await pool.query("SELECT database_instance_id FROM xenia_pms.installation WHERE singleton=true")).rows[0];
      await controlRequest(config, "/api/pms/ready", { databaseId: instance.database_instance_id, propertyId: config.propertyId, revision: BUILD_REVISION,
        template: "custom", mode: pmsInstallationMode(config), operationsEnabled: config.operationsEnabled, runtimeId:state.runtime_id,operationalRoles:supportedOperationalProfiles(config) },state.runtime_id);
    } catch {
      console.warn("[xenia-pms] Falta confirmar la preparación con Xenia; se reintentará sin modificar datos operativos.");
      setTimeout(() => { void attempt(); }, 15000).unref();
    }
  };
  void attempt();
}
