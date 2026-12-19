import type express from "express";
import rateLimit from "express-rate-limit";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ControlError, type Principal, type ControlStore } from "./store";
import { ControlTwoFactor, type PendingEnrollment } from "./two-factor";

export type FactorChallenge = { principalId: string; version: number; expiresAt: number };
declare module "express-session" {
  interface SessionData {
    xeniaMfaChallenge?: FactorChallenge;
    xeniaPendingTotp?: PendingEnrollment;
  }
}
type FinishLogin = (req: express.Request, res: express.Response, principal: Principal, extra?: { backupCodes?: string[] }) => Promise<void>;
const route = (handler: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
  (req, res, next) => { void handler(req, res).catch(next); };
const password = z.string().min(1).max(72).refine(v => Buffer.byteLength(v, "utf8") <= 72);
const proof = z.string().trim().min(6).max(40);
const save = (req: express.Request) => new Promise<void>((resolve, reject) => req.session.save(e => e ? reject(e) : resolve()));

export async function pendingFactorPrincipal(req: express.Request, store: ControlStore, factors: ControlTwoFactor, now = Date.now()) {
  const pending = req.session.xeniaMfaChallenge;
  if (!pending) return;
  const principal = await store.principal(pending.principalId);
  if (pending.expiresAt <= now || !principal || principal.sessionVersion !== pending.version || !await factors.enabled(principal.id)) {
    delete req.session.xeniaMfaChallenge;
    delete req.session.xeniaPrincipalId;
    delete req.session.xeniaSessionVersion;
    delete req.session.xeniaCsrf;
    return;
  }
  return principal;
}
export async function startFactorChallenge(req: express.Request, res: express.Response, principal: Principal,
  logoutPrevious: (id: string) => Promise<unknown>, now = Date.now()) {
  const redirectTo = req.session.xeniaPmsResume, previous = req.session.xeniaPrincipalId;
  if (previous && previous !== principal.id) await logoutPrevious(previous);
  await new Promise<void>((resolve, reject) => req.session.regenerate(e => e ? reject(e) : resolve()));
  req.session.xeniaPmsResume = redirectTo;
  req.session.xeniaCsrf = randomBytes(32).toString("hex");
  req.session.xeniaMfaChallenge = { principalId: principal.id, version: principal.sessionVersion, expiresAt: now + 5 * 60_000 };
  await save(req);
  // No principal, roles or SSO grant is issued before the second factor succeeds.
  res.status(202).json({ user: null, requiresTwoFactor: true, csrfToken: req.session.xeniaCsrf });
}
export function registerControlTwoFactorRoutes(app: express.Express, options: {
  store: ControlStore; factors: ControlTwoFactor; authorize: express.RequestHandler; finishLogin: FinishLogin;
  now?: () => number;
}) {
  const { store, factors, authorize, finishLogin } = options;
  const limit = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false,
    message: { message: "Hubo varios intentos de verificación. Reintentá en unos minutos." } });
  app.post("/api/mfa/verify", limit, route(async (req, res) => {
    const { code } = z.object({ code: proof }).strict().parse(req.body);
    const principal = await pendingFactorPrincipal(req, store, factors, options.now?.());
    if (!principal) throw new ControlError(401, "El ingreso venció. Volvé a ingresar tu usuario y contraseña.");
    const verified = await factors.verifyLogin(principal, code);
    await finishLogin(req, res, verified);
  }));
  app.post("/api/mfa/cancel", route(async (req, res) => {
    if (!req.session.xeniaMfaChallenge) throw new ControlError(400, "No hay un ingreso pendiente de verificación.");
    const resume = req.session.xeniaPmsResume;
    await new Promise<void>((resolve, reject) => req.session.regenerate(e => e ? reject(e) : resolve()));
    if (resume) { req.session.xeniaPmsResume = resume; await save(req); }
    res.json({ ok: true });
  }));
  app.get("/api/security/2fa", authorize, route(async (_req, res) => {
    res.json(await factors.status(res.locals.xeniaPrincipal));
  }));
  app.post("/api/security/2fa/setup", authorize, limit, route(async (req, res) => {
    const body = z.object({ password }).strict().parse(req.body);
    const enrollment = await factors.setup(res.locals.xeniaPrincipal, body.password);
    req.session.xeniaPendingTotp = enrollment.pending;
    await save(req);
    res.json({ secret: enrollment.secret, qrCodeDataUrl: enrollment.qrCodeDataUrl });
  }));
  app.post("/api/security/2fa/cancel", authorize, route(async (req, res) => {
    delete req.session.xeniaPendingTotp;
    res.json({ ok: true });
  }));
  app.post("/api/security/2fa/confirm", authorize, limit, route(async (req, res) => {
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).strict().parse(req.body);
    const result = await factors.confirm(res.locals.xeniaPrincipal, req.session.xeniaPendingTotp, code);
    delete req.session.xeniaPendingTotp;
    await finishLogin(req, res, result.principal, { backupCodes: result.backupCodes });
  }));
  for (const operation of ["disable", "regenerate"] as const) {
    app.post("/api/security/2fa/" + operation, authorize, limit, route(async (req, res) => {
      const { password: plain, code } = z.object({ password, code: proof }).strict().parse(req.body);
      const result = await factors.change(res.locals.xeniaPrincipal, plain, code, operation);
      delete req.session.xeniaPendingTotp;
      await finishLogin(req, res, result.principal, { ...(result.backupCodes ? { backupCodes: result.backupCodes } : {}) });
    }));
  }
}
