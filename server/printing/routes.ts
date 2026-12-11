import type { Express, Request, Response, NextFunction } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";
import { requireAuth, requireRole, requirePermission } from "../auth";
import { printerDestinations } from "@shared/printer-tests";
import {
  PRINT_PERMISSION,
  printRequest,
  printReason,
  renderRestaurantTicket,
} from "@shared/restaurantPrinting";
import {
  kitchenPrintingKey,
  type KitchenPrintingSettings,
} from "@shared/kitchen-printing";
import {
  rows,
  printLock,
  printingEnabled,
  orderSnapshot,
  itemSnapshots,
  enqueuePrint,
  queueBarDocument,
} from "./queue";
const root = "/api/kitchen-printing",
  agentRoot = root + "/agent";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
async function activeDevice(id: string) {
  if (
    !(
      await rows(
        sql`SELECT id FROM kitchen_print_agents WHERE id=${id}::uuid AND revoked_at IS NULL`,
      )
    ).length
  )
    fail("Conector desvinculado", 401);
}
const fail = (message: string, statusCode = 409) => {
  throw Object.assign(Error(message), { statusCode });
};
const handler =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    let body: unknown,
      mode: "json" | "send" = "json",
      code = 200;
    const staged: Response = new Proxy(res, {
      get(target, key) {
        if (key === "status")
          return (n: number) => {
            code = n;
            return staged;
          };
        if (key === "json" || key === "send")
          return (value: unknown) => {
            body = value;
            mode = key;
            return staged;
          };
        const value = Reflect.get(target, key, target);
        return typeof value === "function"
          ? (...args: unknown[]) => {
              const result = value.apply(target, args);
              return result === target ? staged : result;
            }
          : value;
      },
    });
    try {
      res.set("Cache-Control", "no-store");
      await withDatabaseTransaction(() => fn(req, staged));
      res.status(code)[mode](body);
    } catch (e: any) {
      res.status(e.statusCode || (e instanceof z.ZodError ? 400 : 500)).json({
        error: e.statusCode
          ? e.message
          : e instanceof z.ZodError
            ? "Revisá los datos enviados"
            : "No se pudo completar la operación de impresión.",
      });
    }
  };
async function printAudit(
  actor: string,
  action: string,
  id: string,
  detail: unknown,
) {
  await db.execute(
    sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)VALUES(${actor},${actor},${action},'restaurant_printing','print_job',${id},'Control de impresión de Restaurant',${JSON.stringify(detail)},now())`,
  );
}
export async function updatePrintingControls(
  settings: KitchenPrintingSettings,
  actor: string,
) {
  return withDatabaseTransaction(async () => {
    await printLock();
    const [before] = await rows(
      sql`SELECT enabled FROM kitchen_print_control WHERE id=true FOR UPDATE`,
    );
    if (settings.restaurant && !before?.enabled) {
      const [agent] = await rows(
        sql`SELECT id FROM kitchen_print_agents WHERE revoked_at IS NULL AND last_seen>now()-interval '45 seconds' AND printers ?& ARRAY[${sql.join(
          printerDestinations.map((d) => sql`${d.windowsName}`),
          sql`,`,
        )}]`,
      );
      if (!agent)
        fail(
          "Vinculá la PC de Restaurant y comprobá que el conector reconozca las tres impresoras antes de activar.",
        );
      await db.execute(
        sql`UPDATE kitchen_print_control SET enabled=true,enabled_at=now() WHERE id=true`,
      );
    }
    if (!settings.restaurant) {
      await db.execute(
        sql`UPDATE kitchen_print_control SET enabled=false WHERE id=true`,
      );
      await db.execute(
        sql`UPDATE kitchen_print_jobs SET status='cancelled',finished_at=clock_timestamp(),detail='Impresión desactivada antes del envío' WHERE status IN('queued','claimed') AND kind<>'test'`,
      );
    }
    await db.execute(
      sql`INSERT INTO system_settings(key,value,category,updated_by,updated_at)VALUES(${kitchenPrintingKey},${JSON.stringify(settings)},'printing',${actor},now())ON CONFLICT(key)DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,updated_at=EXCLUDED.updated_at`,
    );
    await printAudit(actor, "update", "settings", settings);
    return settings;
  });
}
/** These routes are registered before the session gate and accept only scoped device credentials. */
export function registerPrintAgentRoutes(app: Express) {
  app.use(
    agentRoot,
    rateLimit({
      windowMs: 60000,
      limit: 240,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  app.use(agentRoot, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.post(
    agentRoot + "/pair",
    rateLimit({
      windowMs: 60000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    handler(async (req, res) => {
      const input = z
        .object({
          code: z.string().regex(/^[A-F0-9]{16}$/),
          name: z.string().trim().min(1).max(80),
        })
        .strict()
        .parse(req.body);
      await withDatabaseTransaction(async () => {
        await printLock();
        const [pair] = await rows(
          sql`SELECT * FROM kitchen_print_pairings WHERE code_hash=${hash(input.code)} AND used_at IS NULL AND expires_at>now() FOR UPDATE`,
        );
        if (!pair) fail("El código venció o ya fue utilizado.", 401);
        if (
          (
            await rows(
              sql`SELECT id FROM kitchen_print_agents WHERE revoked_at IS NULL`,
            )
          ).length
        )
          fail(
            "Ya hay una PC vinculada. Desvinculala desde Configuración antes de reemplazarla.",
          );
        const id = randomUUID(),
          token = randomBytes(32).toString("hex");
        await db.execute(
          sql`INSERT INTO kitchen_print_agents(id,name,token_hash,created_by)VALUES(${id},${input.name},${hash(token)},${pair.created_by})`,
        );
        await db.execute(
          sql`UPDATE kitchen_print_pairings SET used_at=now() WHERE code_hash=${pair.code_hash}`,
        );
        await printAudit(pair.created_by, "create", id, { agent: input.name });
        res.json({ id, token });
      });
    }),
  );
  app.use(agentRoot, handlerAuth);
  async function handlerAuth(req: Request, res: Response, next: NextFunction) {
    try {
      const token = req
        .get("authorization")
        ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if (!token)
        return res.status(401).json({ error: "Conector no autorizado" });
      const [agent] = await rows(
        sql`SELECT id FROM kitchen_print_agents WHERE token_hash=${hash(token)} AND revoked_at IS NULL`,
      );
      if (!agent)
        return res.status(401).json({ error: "Conector desvinculado" });
      res.locals.printAgent = agent.id;
      next();
    } catch {
      res.status(503).json({ error: "No se pudo verificar el conector" });
    }
  }
  app.post(
    agentRoot + "/claim",
    handler(async (req, res) => {
      const input = z
          .object({
            requestId: z.string().uuid(),
            printers: z.array(z.string().max(250)).max(100),
          })
          .strict()
          .parse(req.body),
        agent = res.locals.printAgent;
      await withDatabaseTransaction(async () => {
        await printLock();
        await activeDevice(agent);
        await db.execute(
          sql`UPDATE kitchen_print_agents SET last_seen=clock_timestamp(),printers=${JSON.stringify(input.printers)}::jsonb WHERE id=${agent}`,
        );
        await db.execute(
          sql`UPDATE kitchen_print_jobs SET status='uncertain',detail='Envío sin confirmar. Revisar papel antes de repetir.',finished_at=clock_timestamp() WHERE status IN('claimed','sending') AND claimed_at<now()-interval '2 minutes'`,
        );
        await db.execute(
          sql`UPDATE kitchen_print_jobs SET status='uncertain',detail='Pedido pendiente por más de 10 minutos; requiere revisión antes de imprimir.',finished_at=clock_timestamp() WHERE status='queued' AND created_at<now()-interval '10 minutes'`,
        );
        const [retry] = await rows(
          sql`SELECT * FROM kitchen_print_jobs WHERE claim_id=${input.requestId}::uuid AND agent_id=${agent}::uuid`,
        );
        let job = retry;
        if (!job) {
          const enabled = await printingEnabled();
          await db.execute(
            sql`UPDATE kitchen_print_jobs j SET status='cancelled',detail='La comanda ya no está abierta',finished_at=clock_timestamp() WHERE j.status='queued' AND j.kind IN('order','addition','sale') AND NOT EXISTS(SELECT 1 FROM restaurant_orders o WHERE o.id=j.order_id AND o.status NOT IN('closed','cancelled'))`,
          );
          const available = printerDestinations
            .filter((d) => input.printers.includes(d.windowsName))
            .map((d) => d.id);
          if (!available.length) {
            res.json({ job: null });
            return;
          }
          // One unresolved claim per agent; there is never an automatic second dispatch.
          const busy = await rows(
            sql`SELECT id FROM kitchen_print_jobs WHERE agent_id=${agent}::uuid AND status IN('claimed','sending')`,
          );
          if (busy.length) {
            res.json({ job: null });
            return;
          }
          [job] = await rows(
            sql`SELECT * FROM kitchen_print_jobs WHERE status='queued' AND destination IN(${sql.join(
              available.map((d) => sql`${d}`),
              sql`,`,
            )}) AND (${enabled} OR kind='test') ORDER BY sequence LIMIT 1 FOR UPDATE`,
          );
          if (job) {
            const d = printerDestinations.find(
              (d) => d.id === job.destination,
            )!;
            if (!input.printers.includes(d.windowsName)) {
              res.json({ job: null });
              return;
            }
            await db.execute(
              sql`UPDATE kitchen_print_jobs SET status='claimed',agent_id=${agent}::uuid,claim_id=${input.requestId}::uuid,claimed_at=clock_timestamp() WHERE id=${job.id}::uuid`,
            );
            job.status = "claimed";
          }
        }
        if (!job || job.status !== "claimed") {
          res.json({ job: null });
          return;
        }
        res.json({
          job: {
            id: job.id,
            destination: job.destination,
            printer: printerDestinations.find((d) => d.id === job.destination)!
              .windowsName,
            ticket: renderRestaurantTicket(
              job.id,
              job.destination,
              job.kind,
              job.snapshot,
              job.copy_of,
            ),
            claimId: input.requestId,
          },
        });
      });
    }),
  );
  app.post(
    agentRoot + "/jobs/:id/begin",
    handler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id),
        input = printRequest.parse(req.body),
        agent = res.locals.printAgent;
      await withDatabaseTransaction(async () => {
        await printLock();
        await activeDevice(agent);
        const enabled = await printingEnabled();
        const result = await rows(
          sql`UPDATE kitchen_print_jobs SET status='sending',started_at=clock_timestamp() WHERE id=${id}::uuid AND claim_id=${input.requestId}::uuid AND agent_id=${agent}::uuid AND status='claimed' AND claimed_at>now()-interval '2 minutes' AND (${enabled} OR kind='test') AND (kind NOT IN('order','addition','sale') OR EXISTS(SELECT 1 FROM restaurant_orders o WHERE o.id=kitchen_print_jobs.order_id AND o.status NOT IN('closed','cancelled'))) RETURNING id`,
        );
        if (!result.length)
          fail(
            "El envío ya comenzó, venció o fue detenido. No volver a imprimir.",
          );
        res.json({ ok: true });
      });
    }),
  );
  app.post(
    agentRoot + "/jobs/:id/result",
    handler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id),
        input = z
          .object({
            requestId: z.string().uuid(),
            status: z.enum(["spooled", "uncertain"]),
            spoolId: z.number().int().min(0).max(2147483647),
            detail: z.string().max(500),
          })
          .strict()
          .parse(req.body),
        agent = res.locals.printAgent;
      await withDatabaseTransaction(async () => {
        await printLock();
        await activeDevice(agent);
        const [job] = await rows(
          sql`SELECT * FROM kitchen_print_jobs WHERE id=${id}::uuid AND agent_id=${agent}::uuid AND claim_id=${input.requestId}::uuid FOR UPDATE`,
        );
        if (!job) fail("Trabajo no encontrado", 404);
        if (
          ["sending", "uncertain"].includes(job.status) ||
          (job.status === "claimed" && input.status === "uncertain")
        ) {
          await db.execute(
            sql`UPDATE kitchen_print_jobs SET status=${input.status},finished_at=clock_timestamp(),spool_id=${input.spoolId},detail=${input.detail} WHERE id=${id}::uuid`,
          );
        } else if (
          !["confirmed", "cancelled"].includes(job.status) &&
          job.status !== input.status
        )
          fail("El estado cambió. Revisar el historial.");
        res.json({ ok: true });
      });
    }),
  );
  // Unknown agent paths stop here: a device token never reaches PMS business APIs.
  app.use(agentRoot, (_req, res) =>
    res.status(404).json({ error: "Ruta del conector no encontrada" }),
  );
}
export function registerPrintManagementRoutes(app: Express) {
  const admin = [requireAuth, requireRole(["admin"])],
    staff = [requireAuth, requirePermission(PRINT_PERMISSION)];
  app.get(
    root + "/status",
    ...staff,
    handler(async (req, res) => {
      const orderId = z
        .string()
        .min(1)
        .max(200)
        .optional()
        .parse(req.query.orderId);
      const filter = orderId ? sql`order_id=${orderId}` : sql`true`;
      const [counts] = await rows(
        sql`SELECT count(*) FILTER(WHERE status IN('queued','claimed','sending'))::int AS pending,count(*) FILTER(WHERE status='uncertain')::int AS uncertain FROM kitchen_print_jobs WHERE status IN('queued','claimed','sending','uncertain') AND ${filter}`,
      );
      const agents = await rows(
        sql`SELECT id,name,last_seen,printers,created_at,(last_seen>clock_timestamp()-interval '45 seconds') AS online FROM kitchen_print_agents WHERE revoked_at IS NULL`,
      );
      res.json({
        enabled: await printingEnabled(),
        agents,
        counts,
        jobs: await rows(
          sql`SELECT id,order_id AS "orderId",destination,kind,status,snapshot,created_at AS "createdAt",claimed_at AS "claimedAt",detail,copy_of AS "copyOf",spool_id AS "spoolId" FROM kitchen_print_jobs WHERE ${filter} ORDER BY CASE WHEN status IN('queued','claimed','sending','uncertain')THEN 0 ELSE 1 END,sequence DESC LIMIT 60`,
        ),
      });
    }),
  );
  app.post(
    root + "/pairing",
    ...admin,
    handler(async (req, res) => {
      const code = randomBytes(8).toString("hex").toUpperCase();
      await withDatabaseTransaction(async () => {
        await printLock();
        await db.execute(
          sql`DELETE FROM kitchen_print_pairings WHERE used_at IS NULL`,
        );
        await db.execute(
          sql`INSERT INTO kitchen_print_pairings(code_hash,created_by,expires_at)VALUES(${hash(code)},${req.user!.id},now()+interval '10 minutes')`,
        );
      });
      res.json({ code, expiresInMinutes: 10 });
    }),
  );
  app.post(
    root + "/agents/:id/revoke",
    ...admin,
    handler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      await withDatabaseTransaction(async () => {
        await printLock();
        await db.execute(
          sql`UPDATE kitchen_print_agents SET revoked_at=now() WHERE id=${id}::uuid`,
        );
        await db.execute(
          sql`UPDATE kitchen_print_control SET enabled=false WHERE id=true`,
        );
        await db.execute(
          sql`UPDATE kitchen_print_jobs SET status=CASE WHEN status='queued' THEN 'cancelled' ELSE 'uncertain' END,detail='Conector desvinculado; revisar papel',finished_at=clock_timestamp() WHERE status IN('queued','claimed','sending')`,
        );
        await printAudit(req.user!.id, "update", id, { revoked: true });
      });
      res.json({ ok: true });
    }),
  );
  app.get(
    root + "/connector.zip",
    ...admin,
    handler(async (_req, res) => {
      const zip = new JSZip();
      for (const file of [
        "Instalar.cmd",
        "Actualizar.cmd",
        "Actualizar.ps1",
        "Conector.ps1",
        "LEEME.txt",
      ])
        zip.file(
          file,
          await readFile(
            path.resolve(
              process.cwd(),
              process.env.NODE_ENV === "production"
                ? "dist/server/assets/printing"
                : "server/assets/printing",
              file,
            ),
          ),
        );
      res
        .type("application/zip")
        .attachment("Maran-Conector-Impresoras.zip")
        .send(await zip.generateAsync({ type: "nodebuffer" }));
    }),
  );
  app.post(
    root + "/test",
    ...admin,
    handler(async (req, res) => {
      const input = printRequest
        .extend({ destination: z.enum(["cold", "hot", "bar"]) })
        .parse(req.body);
      const ids = await withDatabaseTransaction(async () => {
        await printLock();
        return enqueuePrint(
          "test",
          "test:" + input.requestId,
          "test",
          {
            number: "PRUEBA",
            table: "SIN PEDIDO REAL",
            area: "Restaurant",
            waiter: req.user!.fullName || req.user!.username,
            at: new Date().toISOString(),
            lines: [
              {
                id: "test",
                name: "NO PREPARAR - PRUEBA DE CONECTOR",
                quantity: 1,
              },
            ],
          },
          req.user!.id,
          [input.destination],
        );
      });
      res.json({ ids });
    }),
  );
  app.post(
    root + "/jobs/:id/copy",
    ...staff,
    handler(async (req, res) => {
      const input = printReason.parse(req.body),
        id = z.string().uuid().parse(req.params.id);
      await withDatabaseTransaction(async () => {
        await printLock();
        const [job] = await rows(
          sql`SELECT * FROM kitchen_print_jobs WHERE id=${id}::uuid FOR UPDATE`,
        );
        if (!job || !["spooled", "uncertain", "confirmed"].includes(job.status))
          fail(
            "Solo se puede repetir un envío anterior después de revisar el papel.",
          );
        const [order] = await rows(
          sql`SELECT status FROM restaurant_orders WHERE id=${job.order_id}`,
        );
        if (
          ["order", "addition", "sale"].includes(job.kind) &&
          (!order || ["closed", "cancelled"].includes(order.status))
        )
          fail("La comanda ya está cerrada o anulada. No se envía a preparar.");
        const ids = await enqueuePrint(
          job.order_id,
          "copy:" + input.requestId,
          job.kind,
          {
            ...job.snapshot,
            reason: input.reason,
            at: new Date().toISOString(),
          },
          req.user!.id,
          [job.destination],
          id,
        );
        await printAudit(req.user!.id, "create", id, {
          copies: ids,
          reason: input.reason,
        });
        res.json({ ids });
      });
    }),
  );
  app.post(
    root + "/jobs/:id/confirm-paper",
    ...staff,
    handler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      await withDatabaseTransaction(async () => {
        await printLock();
        const result = await rows(
          sql`UPDATE kitchen_print_jobs SET status='confirmed',detail='Salida en papel confirmada por el operador' WHERE id=${id}::uuid AND status IN('spooled','uncertain') RETURNING id`,
        );
        if (!result.length) fail("Actualizá el estado antes de confirmar.");
        await printAudit(req.user!.id, "update", id, { paperConfirmed: true });
      });
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/restaurant/orders/:id/sale",
    ...staff,
    handler(async (req, res) => {
      const id = z.string().min(1).parse(req.params.id),
        input = printRequest.parse(req.body);
      await withDatabaseTransaction(async () => {
        const [order] = await rows(
          sql`SELECT status FROM restaurant_orders WHERE id=${id} FOR UPDATE`,
        );
        if (!order || ["closed", "cancelled"].includes(order.status))
          fail("La comanda no está abierta.");
        await printLock();
        const snapshot = await orderSnapshot(id);
        delete snapshot.total;
        const sent = await rows(
          sql`SELECT DISTINCT jsonb_array_elements_text(item_ids) AS id FROM kitchen_print_jobs WHERE order_id=${id} AND kind IN('order','addition','change') AND status IN('claimed','sending','spooled','uncertain','confirmed')`,
        );
        const ids = sent.map((r) => r.id);
        if (!ids.length) fail("Primero enviá la comanda a cocina.");
        const [count] = await rows(
          sql`SELECT count(*)::int AS n FROM kitchen_print_jobs WHERE order_id=${id} AND kind='sale'`,
        );
        snapshot.reference = "Aviso SALE #" + (Number(count.n) + 1);
        snapshot.lines = (await itemSnapshots(id, ids)).map(
          ({ amount, ...line }) => line,
        );
        const jobs = await enqueuePrint(
          id,
          "sale:" + input.requestId,
          "sale",
          snapshot,
          req.user!.id,
          ["hot"],
        );
        res.json({ jobs });
      });
    }),
  );
  app.post(
    "/api/restaurant/orders/:id/print-bill",
    ...staff,
    handler(async (req, res) => {
      const input = printRequest.parse(req.body),
        id = req.params.id;
      const ids = await withDatabaseTransaction(async () => {
        await db.execute(
          sql`SELECT id FROM restaurant_orders WHERE id=${id} FOR UPDATE`,
        );
        return queueBarDocument(
          id,
          "bill:" + input.requestId,
          "bill",
          req.user!.id,
        );
      });
      res.json({ ids });
    }),
  );
}
