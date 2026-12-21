import {onboardingStatus} from './onboarding-status';
import express, {
  type RequestHandler,
  type ErrorRequestHandler,
} from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { z, ZodError } from "zod";
import type { ControlConfig } from "./config";
import { ControlStore, ControlError, type Principal } from "./store";
import { PmsBroker } from "./pms";
import { CustomerManagement } from "./customer-management";
import { assertCustomerSchema } from "./customer-schema";
import {BUILD_REVISION} from '../buildRevision';
import { centralRecoveryState,requireReadyCentral,CENTRAL_RECOVERY_LOCK } from './recovery-state';
import { offsiteStatus } from '../xenia-backup/journal';
import { XENIA_MODULE_IDS, XENIA_MODULE_LABELS } from "../../shared/xeniaModules";
import { createBaseInstallationProfile, reviewInstallationProfile } from "../../shared/xeniaInstallationProfile";
import { Supervision } from "./supervision";
import { Operations } from "./operations";
import { ControlTwoFactor } from "./two-factor";
import {XENIA_PROPERTY_ROLES,XENIA_OPERATIONAL_PROPERTY_ROLES,XENIA_PROPERTY_ROLE_CATALOG} from '../../shared/xeniaPropertyRoles';
import {PropertyRoleUnavailableError} from './property-role-schema';
import { pendingFactorPrincipal, registerControlTwoFactorRoutes, startFactorChallenge } from "./two-factor-routes";

declare module "express-session" {
  interface SessionData {
    xeniaPrincipalId?: string;
    xeniaSessionVersion?: number;
    xeniaCsrf?: string;
    xeniaPmsResume?: string;
  }
}

const name = z.string().trim().min(2).max(100).refine(value => !/[\r\n\0]/.test(value));
const uuid = z.string().uuid();
const modules = z
  .array(z.enum(XENIA_MODULE_IDS))
  .min(1)
  .max(5)
  .refine((values) => new Set(values).size === values.length);
const propertyRole = z.enum(XENIA_PROPERTY_ROLES);
const userInput = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{2,59}$/),
    name,
    password: z
      .string()
      .min(12)
      .max(72)
      .refine((value) => Buffer.byteLength(value, "utf8") <= 72),
    propertyIds: z
      .array(uuid)
      .min(1)
      .max(50)
      .refine((values) => new Set(values).size === values.length),
    role: propertyRole,
  })
  .strict();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(value + "T12:00:00Z");
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }, "Fecha inválida.");
const reservationInput = z
  .object({
    guestName: name,
    room: z.string().trim().min(1).max(40),
    checkIn: day,
    checkOut: day,
  })
  .strict()
  .refine(
    (value) => value.checkOut > value.checkIn,
    "La salida debe ser posterior al ingreso.",
  );
const route =
  (
    handler: (req: express.Request, res: express.Response) => Promise<unknown>,
  ): RequestHandler =>
  (req, res, next) => {
    void Promise.resolve(handler(req, res)).catch(next);
  };
const actor = (res: express.Response): Principal => res.locals.xeniaPrincipal;

export async function createControlApp(config: ControlConfig, options: { now?: () => number } = {}) {
  const store = new ControlStore(config);
  const pms = new PmsBroker(store);
  const customers = new CustomerManagement(store);
  const supervision = new Supervision(store);
  const operations = new Operations(store, config.operationsSecrets);
  const factors = new ControlTwoFactor(store, options.now);
  // Startup checks presence only. All schema/provisioning changes belong to the explicit setup command.
  try {
    await store.central.query(
      "SELECT id FROM xenia_control.principals LIMIT 1",
    );
    await assertCustomerSchema(store.central);
    await centralRecoveryState(store.central);
    await factors.assertConfiguration();
  } catch (error) {
    await store.close();
    throw error;
  }
  const app = express();
  app.disable("x-powered-by");
  if (config.production) app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: config.production ? [] : null,
        },
      },
    }),
  );
  app.use(express.json({ limit: "24kb" }));
  app.use((req,res,next)=>{
    if(!req.path.startsWith('/api/')&&!req.path.startsWith('/pms/'))return next();
    res.set('Cache-Control','no-store');
    void requireReadyCentral(store.central).then(()=>next()).catch(()=>next(new ControlError(503,'El panel está en mantenimiento por recuperación. Reintentá cuando se habilite el reemplazo.')));
  });
  // Back-channel endpoints authenticate the installation, never a browser
  // cookie. Register before browser sessions and their Origin/CSRF middleware.
  const operationsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false });
  const operationsClient: RequestHandler = (req, res, next) => {
    try {
      const identity = operations.authenticate(req.params.source, req.get("Authorization"), req.get("Origin"));
      res.locals.operationsIdentity = identity;
      next();
    } catch (error) { next(error); }
  };
  app.get("/api/operations/:source/challenge", operationsLimit, operationsClient, route(async (_req, res) => {
    res.json(await operations.challenge());
  }));
  app.post("/api/operations/:source", operationsLimit, operationsClient, route(async (req, res) => {
    if (!req.is("application/json")) throw new ControlError(400, "La señal requiere JSON.");
    const identity = res.locals.operationsIdentity;
    res.json(await operations.record(identity.source, identity.credentialHash, req.body));
  }));
  const pmsLimit = rateLimit({
    windowMs: 60_000,
    limit: 1200,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  });
  const pmsClient: RequestHandler = (req, res, next) => {
    void (async () => {
      res.set("Cache-Control", "no-store");
      const raw = req.get("Authorization") ?? "";
      if (
        !raw.startsWith("Basic ") ||
        raw.length > 512 ||
        !req.is("application/json")
      )
        throw new ControlError(401, "La instalación debe autenticarse.");
      const decoded = Buffer.from(raw.slice(6), "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      const clientId = uuid.parse(decoded.slice(0, separator));
      const secret = decoded.slice(separator + 1);
      if (separator < 0 || !/^[a-zA-Z0-9_-]{43,128}$/.test(secret))
        throw new ControlError(401, "La instalación debe autenticarse.");
      const installation = await pms.authenticate(clientId, secret);
      if (req.path !== '/api/pms/ready' && installation.activeRuntimeId && req.get('X-Xenia-PMS-Instance') !== installation.activeRuntimeId)
        throw new ControlError(403, 'Esta copia del PMS no es la instancia activa.');
      if (req.get("Origin") && req.get("Origin") !== installation.origin)
        throw new ControlError(403, "Origen del PMS inválido.");
      res.locals.pmsClientId = installation.clientId;
      if (installation.mode !== 'qa') {
        const revision = req.get('X-Xenia-PMS-Revision');
        if (req.get('X-Xenia-PMS-Mode') !== installation.mode || !/^[a-f0-9]{40}$/.test(revision || '') ||
            (req.path === '/api/pms/ready' ? revision !== req.body?.revision : revision !== installation.verifiedRevision))
          throw new ControlError(403, 'La revisión o el modo del PMS no corresponde a esta preparación comercial.');
      }
      res.locals.pmsCredentialVersion = installation.credentialVersion;
      next();
    })().catch(next);
  };
  app.post("/api/pms/ready", pmsLimit, pmsClient, route(async (req, res) => {
    const input = z.object({ databaseId: uuid, propertyId: uuid, revision: z.string().regex(/^[a-f0-9]{40}$/),
      template: z.literal("custom"), mode: z.enum(['qa','commercial_setup','commercial_validation']), operationsEnabled: z.boolean(),
      runtimeId: uuid.optional(), recoveryPointId: uuid.optional(), archiveDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      operationalRoles:z.array(z.enum(XENIA_OPERATIONAL_PROPERTY_ROLES)).max(XENIA_OPERATIONAL_PROPERTY_ROLES.length).refine(values=>new Set(values).size===values.length).default([]) }).strict().parse(req.body);
    if (input.runtimeId && req.get('X-Xenia-PMS-Instance') !== input.runtimeId) throw new ControlError(403,'La instancia no corresponde a la confirmación.');
    res.json(await pms.ready(res.locals.pmsClientId, res.locals.pmsCredentialVersion, input));
  }));
  app.post('/api/pms/recovery-point',pmsLimit,pmsClient,route(async(req,res)=>{
    const input=z.object({pointId:uuid,databaseId:uuid,sourceRuntimeId:uuid,archiveDigest:z.string().regex(/^[a-f0-9]{64}$/),
      revision:z.string().regex(/^[a-f0-9]{40}$/),cancel:z.boolean().optional()}).strict().parse(req.body);
    if(req.get('X-Xenia-PMS-Instance')!==input.sourceRuntimeId) throw new ControlError(403,'La instancia no corresponde al respaldo.');
    res.json(await pms.recoveryPoint(res.locals.pmsClientId,res.locals.pmsCredentialVersion,input));
  }));
  const opaqueToken = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
  app.post("/api/pms/supervision", pmsLimit, pmsClient, route(async (req, res) => {
    if (req.get("X-Xenia-PMS-Instance") !== req.body?.runtimeId)
      throw new ControlError(403, "La instancia no corresponde a la señal.");
    res.json(await supervision.record(res.locals.pmsClientId, res.locals.pmsCredentialVersion, req.body));
  }));
  app.post(
    "/api/pms/exchange",
    pmsLimit,
    pmsClient,
    route(async (req, res) => {
      const input = z
        .object({
          code: opaqueToken,
          verifier: z.string().regex(/^[a-zA-Z0-9._~-]{43,128}$/),
        })
        .strict()
        .parse(req.body);
      res.json(
        await pms.exchange(res.locals.pmsClientId, input.code, input.verifier),
      );
    }),
  );
  app.post(
    "/api/pms/introspect",
    pmsLimit,
    pmsClient,
    route(async (req, res) => {
      const input = z
        .object({ leaseToken: opaqueToken })
        .strict()
        .parse(req.body);
      res.json(await pms.introspect(res.locals.pmsClientId, input.leaseToken));
    }),
  );
  app.post(
    "/api/pms/revoke",
    pmsLimit,
    pmsClient,
    route(async (req, res) => {
      const input = z
        .object({ leaseToken: opaqueToken })
        .strict()
        .parse(req.body);
      await pms.revoke(res.locals.pmsClientId, input.leaseToken);
      res.json({ ok: true });
    }),
  );
  app.get("/healthz", (_req, res) => {
    void requireReadyCentral(store.central)
      .then(state => res.json({ status: "ok", controlId:state.control_id,runtimeId:state.runtime_id,...(/^[a-f0-9]{40}$/.test(BUILD_REVISION) ? {revision:BUILD_REVISION} : {}) }))
      .catch(() => res.status(503).json({ status: "unavailable" }));
  });
  const PgSession = connectPgSimple(session);
  const sessionStore = new PgSession({
    pool: store.central,
    schemaName: "xenia_control",
    tableName: "sessions",
    createTableIfMissing: false,
    pruneSessionInterval: config.demo ? false : 900,
  });
  app.use(
    session({
      name: config.production ? "__Host-xenia-control" : "xenia-control",
      secret: config.sessionSecret,
      store: sessionStore,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        secure: config.production,
        sameSite: "lax",
        maxAge: 12 * 60 * 60 * 1000,
        path: "/",
      },
      rolling: false,
    }),
  );
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    // Login is protected by an exact Origin and JSON-only requests. Anonymous reads
    // must not create competing session cookies in separate browser tabs.
    const signingIn = req.path === "/login" || req.path === "/demo-login";
    if (
      req.get("Origin") !== config.origin ||
      (signingIn && !req.is("application/json"))
    )
      return res.status(403).json({
        message:
          "La solicitud no pudo validarse. Recargá la página antes de reintentar.",
      });
    if (signingIn) return next();
    const supplied = req.get("X-CSRF-Token") ?? "";
    const expected = req.session.xeniaCsrf ?? "";
    if (
      req.get("Origin") !== config.origin ||
      !/^[a-f0-9]{64}$/.test(supplied) ||
      supplied.length !== expected.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
    ) {
      return res.status(403).json({
        message:
          "La solicitud no pudo validarse. Recargá la página antes de reintentar.",
      });
    }
    next();
  });
  const authorize: RequestHandler = (req, res, next) => {
    void (async () => {
      const principal = req.session.xeniaPrincipalId
        ? await store.principal(req.session.xeniaPrincipalId)
        : undefined;
      if (
        !principal ||
        req.session.xeniaMfaChallenge ||
        req.session.xeniaSessionVersion !== principal.sessionVersion
      )
        throw new ControlError(401, "Ingresá nuevamente a Xenia.");
      res.locals.xeniaPrincipal = principal;
      next();
    })().catch(next);
  };
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      message:
        "Hubo varios intentos de ingreso. Esperá unos minutos antes de reintentar.",
    },
  });
  const login = async (
    req: express.Request,
    res: express.Response,
    principal: Principal,
    extra?: { backupCodes?: string[] },
  ) => {
    const redirectTo = req.session.xeniaPmsResume;
    const previousPrincipal = req.session.xeniaPrincipalId;
    if (previousPrincipal && previousPrincipal !== principal.id)
      await pms.logoutPrincipal(previousPrincipal);
    await new Promise<void>((resolve, reject) =>
      req.session.regenerate((error) => (error ? reject(error) : resolve())),
    );
    req.session.xeniaPrincipalId = principal.id;
    req.session.xeniaSessionVersion = principal.sessionVersion;
    req.session.xeniaCsrf = randomBytes(32).toString("hex");
    await new Promise<void>((resolve, reject) =>
      req.session.save((error) => (error ? reject(error) : resolve())),
    );
    res.json({
      user: principal,
      csrfToken: req.session.xeniaCsrf,
      demo: config.demo,
      recoveryReviewRequired:principal.platformAdmin&&(await centralRecoveryState(store.central)).review_required,
      ...(redirectTo ? { redirectTo } : {}),
      ...extra,
    });
  };
  const beginLogin = async (req: express.Request, res: express.Response, principal: Principal) => {
    if (await factors.enabled(principal.id))
      await startFactorChallenge(req, res, principal, id => pms.logoutPrincipal(id), options.now?.());
    else await login(req, res, principal);
  };
  registerControlTwoFactorRoutes(app, { store, factors, authorize, finishLogin: login, now: options.now });
  app.get(
    "/pms/authorize",
    route(async (req, res) => {
      res
        .set("Cache-Control", "no-store")
        .set("Referrer-Policy", "no-referrer");
      const input = z
        .object({
          client_id: uuid,
          state: opaqueToken,
          code_challenge: opaqueToken,
        })
        .strict()
        .parse(req.query);
      const principal = req.session.xeniaPrincipalId
        ? await store.principal(req.session.xeniaPrincipalId)
        : undefined;
      if (
        !principal ||
        req.session.xeniaMfaChallenge ||
        principal.sessionVersion !== req.session.xeniaSessionVersion
      ) {
        req.session.xeniaPmsResume =
          "/pms/authorize?" + new URLSearchParams(input).toString();
        await new Promise<void>((resolve, reject) =>
          req.session.save((error) => (error ? reject(error) : resolve())),
        );
        return res.redirect(303, "/");
      }
      const grant = await pms.grant(
        principal,
        input.client_id,
        input.code_challenge,
      );
      const callback = new URL("/xenia/callback", grant.origin);
      callback.searchParams.set("code", grant.code);
      callback.searchParams.set("state", input.state);
      res.redirect(303, callback.toString());
    }),
  );
  app.get(
    "/api/session",
    route(async (req, res) => {
      if (await pendingFactorPrincipal(req, store, factors, options.now?.())) {
        return res.json({ user: null, requiresTwoFactor: true, csrfToken: req.session.xeniaCsrf, demo: config.demo });
      }
      const principal = req.session.xeniaPrincipalId
        ? await store.principal(req.session.xeniaPrincipalId)
        : undefined;
      const user =
        principal &&
        principal.sessionVersion === req.session.xeniaSessionVersion
          ? principal
          : null;
      if (!user) {
        delete req.session.xeniaPrincipalId;
        delete req.session.xeniaSessionVersion;
        delete req.session.xeniaCsrf;
      } else req.session.xeniaCsrf ??= randomBytes(32).toString("hex");
      res.json({
        user,
        csrfToken: user ? req.session.xeniaCsrf : null,
        demo: config.demo,
        recoveryReviewRequired:!!user?.platformAdmin&&(await centralRecoveryState(store.central)).review_required,
      });
    }),
  );
  // A real password comparison is performed even for unknown usernames.
  const dummyHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12);
  app.post(
    "/api/login",
    loginLimiter,
    route(async (req, res) => {
      const input = z
        .object({
          username: z.string().trim().toLowerCase().max(100),
          password: z
            .string()
            .max(72)
            .refine((value) => Buffer.byteLength(value, "utf8") <= 72),
        })
        .strict()
        .parse(req.body);
      const principal = await store.credentials(input.username);
      const valid = await bcrypt.compare(
        input.password,
        principal?.passwordHash ?? dummyHash,
      );
      if (!principal || !valid)
        throw new ControlError(401, "Usuario o contraseña incorrectos.");
      const { passwordHash: _hash, ...safe } = principal;
      await beginLogin(req, res, safe);
    }),
  );
  if (config.demo)
    app.post(
      "/api/demo-login",
      loginLimiter,
      route(async (req, res) => {
        const { persona } = z
          .object({
            persona: z.enum(["owner", "manager", "reception", "viewer"]),
          })
          .strict()
          .parse(req.body);
        const principal = await store.credentials(
          {
            owner: "admin.demo",
            manager: "responsable.demo",
            reception: "recepcion.aurora",
            viewer: "consulta.brisa",
          }[persona],
        );
        if (!principal)
          throw new ControlError(
            409,
            "La demostración todavía no está preparada.",
          );
        const { passwordHash: _hash, ...safe } = principal;
        await beginLogin(req, res, safe);
      }),
    );
  app.post(
    "/api/logout",
    route(async (req, res) => {
      if (req.session.xeniaPrincipalId)
        await pms.logoutPrincipal(req.session.xeniaPrincipalId);
      await new Promise<void>((resolve, reject) =>
        req.session.destroy((error) => (error ? reject(error) : resolve())),
      );
      res
        .clearCookie(
          config.production ? "__Host-xenia-control" : "xenia-control",
          {
            path: "/",
            secure: config.production,
            httpOnly: true,
            sameSite: "lax",
          },
        )
        .json({ ok: true });
    }),
  );
  app.get(
    "/api/properties",
    authorize,
    route(async (_req, res) => res.json(await store.properties(actor(res)))),
  );
  app.get("/api/properties/:propertyId/onboarding",authorize,route(async(req,res)=>res.json(await onboardingStatus(store,actor(res),z.string().uuid().parse(req.params.propertyId)))));
  app.get(
    "/api/pms/installations",
    authorize,
    route(async (_req, res) => res.json(await pms.links(actor(res)))),
  );
  app.post(
    "/api/admin/properties/:propertyId/pms",
    authorize,
    route(async (req, res) => {
      const input = z
        .object({
          origin: z.string().max(250),
          template: z.enum(["aurora", "brisa", "custom"]).optional(),
          mode: z.enum(['qa','commercial_setup','commercial_validation']).default('qa'),
        })
        .strict()
        .parse(req.body);
      res
        .status(201)
        .json(
          await pms.configure(
            actor(res),
            uuid.parse(req.params.propertyId),
            input.origin,
            input.template,
            input.mode,
          ),
        );
    }),
  );
  const accountInput = userInput.omit({ propertyIds: true, role: true }).extend({ requestId: uuid }).strict();
  app.get("/api/admin/installation-profile", authorize, route(async (_req, res) => {
    store.requireAdmin(actor(res));
    res.set("Cache-Control", "no-store").json({
      profile: createBaseInstallationProfile(config.origin.startsWith("https://") ? config.origin : null),
      modules: XENIA_MODULE_IDS.map(id => ({ id, label: XENIA_MODULE_LABELS[id] })),
    });
  }));
  app.post('/api/admin/recovery/reviewed',authorize,route(async(req,res)=>{
    store.requireAdmin(actor(res));z.object({confirmed:z.literal(true)}).strict().parse(req.body);
    const c=await store.central.connect();
    try{
      await c.query('BEGIN');await c.query(`SELECT pg_advisory_xact_lock_shared(${CENTRAL_RECOVERY_LOCK})`);
      const state=await requireReadyCentral(c);
      if(state.review_required){
        await c.query('UPDATE xenia_control.recovery_state SET review_required=false WHERE singleton');
        await c.query("INSERT INTO xenia_control.audit(actor_id,action) VALUES($1,'central_recovery_accesses_reviewed')",[actor(res).id]);
      }
      await c.query('COMMIT');res.json({reviewRequired:false});
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }));
  app.get('/api/admin/backup-status',authorize,route(async(_req,res)=>{
    store.requireAdmin(actor(res));const s=await centralRecoveryState(store.central);res.json(await offsiteStatus(store.central,'xenia_control',s.runtime_id));
  }));
  app.get("/api/admin/supervision", authorize, route(async (req, res) => {
    res.json({ ...await supervision.list(actor(res), req.query), core: await operations.list(actor(res)) });
  }));
  app.post("/api/admin/installation-profile/review", authorize, route(async (req, res) => {
    store.requireAdmin(actor(res));
    res.set("Cache-Control", "no-store").json(reviewInstallationProfile(req.body));
  }));
  const staffInput = userInput.extend({ requestId: uuid }).strict();
  app.get("/api/organizations", authorize, route(async (_req, res) => res.json(await customers.organizations(actor(res)))));
  app.get("/api/admin/organizations/:organizationId/administrators", authorize, route(async (req, res) =>
    res.json(await customers.administrators(actor(res), uuid.parse(req.params.organizationId)))));
  app.post("/api/admin/organizations/:organizationId/administrators", authorize, route(async (req, res) => {
    const result = await customers.createAdministrator(actor(res), uuid.parse(req.params.organizationId), accountInput.parse(req.body));
    res.status(result.replayed ? 200 : 201).json(result);
  }));
  app.delete("/api/admin/organizations/:organizationId/administrators/:principalId", authorize, route(async (req, res) =>
    res.json(await customers.revokeAdministrator(actor(res), uuid.parse(req.params.organizationId), uuid.parse(req.params.principalId)))));
  app.get("/api/organizations/:organizationId/properties", authorize, route(async (req, res) =>
    res.json(await customers.properties(actor(res), uuid.parse(req.params.organizationId)))));
  app.get("/api/organizations/:organizationId/users", authorize, route(async (req, res) =>
    res.json(await customers.users(actor(res), uuid.parse(req.params.organizationId)))));
  app.post("/api/organizations/:organizationId/users", authorize, route(async (req, res) => {
    const result = await customers.createStaff(actor(res), uuid.parse(req.params.organizationId), staffInput.parse(req.body));
    res.status(result.replayed ? 200 : 201).json(result);
  }));
  app.patch("/api/organizations/:organizationId/users/:principalId", authorize, route(async (req, res) =>
    res.json(await customers.setActive(actor(res), uuid.parse(req.params.organizationId), uuid.parse(req.params.principalId),
      z.object({ active: z.boolean() }).strict().parse(req.body).active))));
  app.put("/api/organizations/:organizationId/users/:principalId/properties/:propertyId", authorize, route(async (req, res) =>
    res.json(await customers.assign(actor(res), uuid.parse(req.params.organizationId), uuid.parse(req.params.principalId),
      uuid.parse(req.params.propertyId), z.object({ role: propertyRole }).strict().parse(req.body).role))));
  app.delete("/api/organizations/:organizationId/users/:principalId/properties/:propertyId", authorize, route(async (req, res) =>
    res.json(await customers.revoke(actor(res), uuid.parse(req.params.organizationId), uuid.parse(req.params.principalId), uuid.parse(req.params.propertyId)))));
  app.get(
    "/api/admin/organizations",
    authorize,
    route(async (_req, res) => {
      store.requireAdmin(actor(res));
      res.json(await store.organizations());
    }),
  );
  app.post(
    "/api/admin/organizations",
    authorize,
    route(async (req, res) =>
      res
        .status(201)
        .json(
          await store.createOrganization(
            actor(res),
            z.object({ name }).strict().parse(req.body).name,
          ),
        ),
    ),
  );
  app.post(
    "/api/admin/properties",
    authorize,
    route(async (req, res) => {
      const input = z
        .object({
          name,
          slug: z
            .string()
            .trim()
            .toLowerCase()
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
            .max(60),
          organizationId: uuid,
          modules,
          storageKind: z.enum(["demo", "pms"]).optional(),
          requestId: uuid.optional(),
        })
        .strict()
        .refine(value => value.storageKind !== "pms" || (!!value.requestId && value.modules.includes("lodging")), "El PMS requiere Alojamiento y el identificador de alta.")
        .parse(req.body);
      const property = await store.createProperty(actor(res), input);
      res.status("replayed" in property && property.replayed ? 200 : 201).json(property);
    }),
  );
  app.post(
    "/api/admin/properties/:propertyId/activate",
    authorize,
    route(async (req, res) =>
      res.json(
        await store.activateProperty(
          actor(res),
          uuid.parse(req.params.propertyId),
        ),
      ),
    ),
  );
  app.get(
    "/api/admin/users",
    authorize,
    route(async (_req, res) => res.json(await store.users(actor(res)))),
  );
  app.post(
    "/api/admin/users",
    authorize,
    route(async (req, res) =>
      res
        .status(201)
        .json(await store.createUser(actor(res), userInput.parse(req.body))),
    ),
  );
  app.get(
    "/api/properties/:propertyId/memberships",
    authorize,
    route(async (req, res) =>
      res.json(
        await store.memberships(actor(res), uuid.parse(req.params.propertyId)),
      ),
    ),
  );
  app.put(
    "/api/properties/:propertyId/memberships/:principalId",
    authorize,
    route(async (req, res) => {
      await store.assign(
        actor(res),
        uuid.parse(req.params.propertyId),
        uuid.parse(req.params.principalId),
        z.object({ role: propertyRole }).strict().parse(req.body).role,
      );
      res.json({ ok: true });
    }),
  );
  app.delete(
    "/api/properties/:propertyId/memberships/:principalId",
    authorize,
    route(async (req, res) => {
      await store.revoke(
        actor(res),
        uuid.parse(req.params.propertyId),
        uuid.parse(req.params.principalId),
      );
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/properties/:propertyId/reservations",
    authorize,
    route(async (req, res) =>
      res.json(
        await store.reservations(actor(res), uuid.parse(req.params.propertyId)),
      ),
    ),
  );
  app.get(
    "/api/properties/:propertyId/reservations/:id",
    authorize,
    route(async (req, res) =>
      res.json(
        await store.reservation(
          actor(res),
          uuid.parse(req.params.propertyId),
          uuid.parse(req.params.id),
        ),
      ),
    ),
  );
  app.post(
    "/api/properties/:propertyId/reservations",
    authorize,
    route(async (req, res) =>
      res
        .status(201)
        .json(
          await store.createReservation(
            actor(res),
            uuid.parse(req.params.propertyId),
            reservationInput.parse(req.body),
          ),
        ),
    ),
  );
  app.post(
    "/api/properties/:propertyId/reservations/:id/cancel",
    authorize,
    route(async (req, res) =>
      res.json(
        await store.cancelReservation(
          actor(res),
          uuid.parse(req.params.propertyId),
          uuid.parse(req.params.id),
        ),
      ),
    ),
  );
  app.get('/role-catalog.js',(_req,res)=>res.type('application/javascript').set('Cache-Control','no-cache').send('window.XENIA_PROPERTY_ROLE_CATALOG='+JSON.stringify(XENIA_PROPERTY_ROLE_CATALOG)+';'));
  app.use("/api", (_req, res) =>
    res.status(404).json({ message: "Recurso no disponible." }),
  );
  app.use(
    express.static(join(dirname(fileURLToPath(import.meta.url)), "public"), {
      index: "index.html",
      etag: true,
      maxAge: 0,
    }),
  );
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ControlError || error instanceof PropertyRoleUnavailableError)
      return void res.status(error.status).json({ message: error.message });
    if (error instanceof ZodError)
      return void res.status(400).json({
        message: "Revisá los datos ingresados.",
        fields: error.issues.map((issue) => issue.path.join(".")),
      });
    if (error?.code === "23505")
      return void res
        .status(409)
        .json({ message: "Ya existe un registro con esos datos." });
    if (error?.type === "entity.parse.failed")
      return void res
        .status(400)
        .json({ message: "Datos de solicitud inválidos." });
    console.error(
      "[xenia-control] Operación interrumpida",
      error?.code ?? "internal",
    );
    res.status(500).json({
      message:
        "No se pudo completar la operación. Tus datos anteriores se conservaron.",
    });
  };
  app.use(errors);
  return {
    app,
    store,
    pms,
    customers,
    close: async () => {
      await sessionStore.close();
      await store.close();
    },
  };
}
