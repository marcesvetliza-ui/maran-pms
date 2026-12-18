import type { Request, RequestHandler } from "express";

/** A registered pattern contains parameter names, never the request's token values.
 * Do not use baseUrl here: Express expands parameters in mounted router prefixes. */
export function apiLogRoute(req: Pick<Request, "route">): string {
  const pattern: unknown = req.route?.path;
  return typeof pattern === "string" && pattern.startsWith("/")
    ? pattern.replace(/[\r\n]/g, "")
    : "/api/(unmatched)";
}

/** Record HTTP metadata only. Response bodies, query strings, headers and cookies
 * may contain enrollment secrets, recovery codes or private business records. */
export function createApiRequestLogger(writeLog: (line: string) => void): RequestHandler {
  return (req, res, next) => {
    if (!/^\/api(?:\/|$)/i.test(req.path)) return next();
    const started = Date.now();
    res.once("finish", () => {
      writeLog(`${req.method} ${apiLogRoute(req)} ${res.statusCode} in ${Math.max(0, Date.now() - started)}ms`);
    });
    next();
  };
}
