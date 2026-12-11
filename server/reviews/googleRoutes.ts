import type { Express, Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { requireAuth, requirePermission } from "../auth";
import {
  GoogleReviewError,
  accountName,
  locationName,
  pageToken,
} from "./googleProvider";
import {
  googleStatus,
  beginGoogleConnection,
  finishGoogleConnection,
  listGoogleAccounts,
  listGoogleLocations,
  selectGoogleLocation,
  listGoogleReviews,
  disconnectGoogle,
} from "./googleService";

const wrap =
  (action: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, _next: NextFunction) => {
    res.setHeader("Cache-Control", "private, no-store");
    void action(req, res).catch((error) => {
      if (error instanceof z.ZodError)
        return res.status(400).json({
          error: "Revisá la cuenta, el perfil o la página seleccionados.",
        });
      // No provider bodies, codes, credentials or review content in logs.
      res.status(error instanceof GoogleReviewError ? error.status : 503).json({
        error:
          error instanceof GoogleReviewError
            ? error.message
            : "No se pudo consultar la conexión con Google. Reintentá más tarde.",
      });
    });
  };
const read = [requireAuth, requirePermission("sidebar:/reviews")];
const configure = [...read, requirePermission("api:reviews:configure")];
// Non-simple request header prevents browser cross-origin form/fetch writes.
const csrf = (req: Request, res: Response, next: NextFunction) => {
  if (req.get("X-Maran-Google") !== "1") return res.sendStatus(403);
  if (req.get("Sec-Fetch-Site") === "cross-site") return res.sendStatus(403);
  next();
};
export function registerGoogleReviewRoutes(app: Express) {
  const limit = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Esperá un momento antes de volver a consultar Google." },
  });
  app.get(
    "/api/reviews/google/status",
    ...read,
    wrap(async (_req, res) => res.json(await googleStatus())),
  );
  app.post(
    "/api/reviews/google/connect",
    ...configure,
    csrf,
    limit,
    wrap(async (req, res) =>
      res.json(await beginGoogleConnection(req.sessionID)),
    ),
  );
  app.get("/api/reviews/google/callback", ...configure, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    // Fixed local destination; OAuth query strings never enter the application URL.
    try {
      if (req.query.error) throw Error();
      const state = z
        .string()
        .regex(/^[\w-]{43}$/)
        .parse(req.query.state);
      const code = z.string().min(1).max(4096).parse(req.query.code);
      await finishGoogleConnection(
        req.sessionID,
        state,
        code,
        req.user?.username || "operador",
      );
      res.redirect("/reviews?google=connected");
    } catch {
      res.redirect("/reviews?google=authorization_failed");
    }
  });
  app.get(
    "/api/reviews/google/accounts",
    ...configure,
    limit,
    wrap(async (req, res) =>
      res.json(await listGoogleAccounts(pageToken.parse(req.query.pageToken))),
    ),
  );
  app.get(
    "/api/reviews/google/locations",
    ...configure,
    limit,
    wrap(async (req, res) =>
      res.json(
        await listGoogleLocations(
          accountName.parse(req.query.account),
          pageToken.parse(req.query.pageToken),
        ),
      ),
    ),
  );
  app.post(
    "/api/reviews/google/location",
    ...configure,
    csrf,
    limit,
    wrap(async (req, res) => {
      const body = z
        .object({ account: accountName, location: locationName, pageToken })
        .parse(req.body);
      await selectGoogleLocation(body.account, body.location, body.pageToken);
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/reviews/google/opinions",
    ...read,
    limit,
    wrap(async (req, res) =>
      res.json(await listGoogleReviews(pageToken.parse(req.query.pageToken))),
    ),
  );
  app.post(
    "/api/reviews/google/disconnect",
    ...configure,
    csrf,
    wrap(async (_req, res) => {
      await disconnectGoogle();
      res.json({ ok: true });
    }),
  );
}
