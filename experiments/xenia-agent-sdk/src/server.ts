import express from "express";
import pg from "pg";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { createService } from "../../../services/programming-assistant/service";
import { officialRuntime } from "./runtime";
import { fixtureProvider } from "./fixture-provider";
import { LabBudget } from "./budget";

export async function startPrototype(options: {
  databaseUrl: string;
  sourceRoot: string;
  baselineModule: string;
  port?: number;
  installation?: string;
}) {
  const parsed = new URL(options.databaseUrl);
  if (
    parsed.hostname !== "localhost" ||
    !parsed.pathname.startsWith("/xenia_agent_test") ||
    !parsed.searchParams.get("host")?.startsWith("/tmp/")
  )
    throw Error("Sólo se admite PostgreSQL propio de prueba por socket Unix.");
  const version = "6563a3d93dede3594a4cc9c68d9a32eb6c90213f",
    installation = options.installation || "hotel_a";
  const admin = new pg.Pool({ connectionString: options.databaseUrl });
  const budget = new LabBudget(
    admin,
    "prototype_fixture_v1",
    10_000_000,
    "fixture",
  );
  await budget.initialize();
  const services = new Map<
    string,
    {
      service: Awaited<ReturnType<typeof createService>>;
      base: string;
      server: ReturnType<ReturnType<typeof express>["listen"]>;
      schema: string;
      secret: string;
    }
  >();
  const baseline = await import(pathToFileURL(options.baselineModule).href);
  for (const candidate of ["A", "B"]) {
    const schema =
      "prototype_" +
      createHash("sha256")
        .update(installation + candidate)
        .digest("hex")
        .slice(0, 16);
    await admin.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    const dbUrl = new URL(options.databaseUrl);
    dbUrl.searchParams.set("options", `-c search_path=${schema}`);
    const fixture = fixtureProvider(),
      secret = "synthetic-loopback-" + randomUUID() + randomUUID();
    let service: Awaited<ReturnType<typeof createService>>;
    const config = {
      databaseUrl: dbUrl.toString(),
      secret,
      version,
      sourceRoot: options.sourceRoot,
      apiKey: "synthetic-no-key",
      model: "gpt-5.3-codex",
      engine: "codex" as const,
      codexTransport: "responses" as const,
      codexPaidEnabled: true,
      conversational: true,
    };
    if (candidate === "B")
      service = await createService({
        ...config,
        chatRuntime: officialRuntime({
          installationId: installation,
          propertyName: "Hotel de prueba",
          budget,
          fetch: fixture.fetch,
          apiKey: "synthetic-no-key",
          mode: "fixture",
        }),
      });
    else
      service = await baseline.createService({
        ...config,
        chatProvider: {
          responses: {
            inputTokens: {
              count: async (body: any) => {
                const r = await fixture.fetch(
                  "https://api.openai.com/v1/responses/input_tokens",
                  { method: "POST", body: JSON.stringify(body) },
                );
                return r.json();
              },
            },
            create: async (body: any, opts: any) => {
              const reservation = opts.headers?.["X-Client-Request-Id"];
              const call = (
                await service.pool.query(
                  "SELECT c.case_id,s.data FROM support_provider_calls c JOIN support_cases s ON s.id=c.case_id WHERE c.id=$1",
                  [reservation],
                )
              ).rows[0];
              if (!call) throw Error("Falta la reserva del candidato A.");
              const counted = await fixture.fetch(
                "https://api.openai.com/v1/responses/input_tokens",
                { method: "POST", body: JSON.stringify(body) },
              );
              const input = (await counted.json()).input_tokens;
              const labId = await budget.reserve(
                installation,
                "A",
                call.case_id,
                call.data.queuedRunId,
                500000,
                input,
                body.max_output_tokens,
              );
              try {
                const r = await fixture.fetch(
                    "https://api.openai.com/v1/responses",
                    { method: "POST", body: JSON.stringify(body) },
                  ),
                  result = await r.json(),
                  u = result.usage;
                if (!u) throw Error("Consumo de fixture no informado.");
                await budget.settle(
                  labId,
                  {
                    input: u.input_tokens,
                    output: u.output_tokens,
                    cached: u.input_tokens_details.cached_tokens,
                  },
                  result.id,
                );
                return result;
              } catch (error) {
                await budget.unknown(labId);
                throw error;
              }
            },
          },
        },
      });
    const server = service.app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    services.set(candidate, {
      service,
      server,
      schema,
      secret,
      base: `http://127.0.0.1:${(server.address() as any).port}`,
    });
  }
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  const publicPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "public",
  );
  app.get("/lab-info", (_req, res) =>
    res.json({
      mode: "fixture",
      realModelCalls: 0,
      sourceRevision: version,
      installation,
      candidates: ["A", "B"],
      model: "gpt-5.3-codex",
    }),
  );
  app.get("/lab-budget", async (_req, res) => res.json(await budget.summary()));
  app.use("/api/programming-support", async (req, res) => {
    if (req.get("Origin") && req.get("Origin") !== `http://${req.get("Host")}`)
      return res.sendStatus(403);
    const candidate = req.get("X-Lab-Candidate") || "B",
      target = services.get(candidate);
    if (!target)
      return res.status(400).json({ error: "Candidato desconocido." });
    try {
      const forwarded = await fetch(target.base + req.url, {
        method: req.method,
        headers: {
          Authorization: "Bearer " + target.secret,
          "Content-Type": "application/json",
          "X-Support-User": "operador_lab",
          "X-Support-Installation": installation,
          "X-Support-Version": version,
          "X-Support-Mode": "codex",
          "X-Support-View-All": "false",
          "X-Support-Reviewer": "false",
        },
        body: ["GET", "HEAD"].includes(req.method)
          ? undefined
          : JSON.stringify(req.body),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      res
        .status(forwarded.status)
        .type("json")
        .send(await forwarded.text());
    } catch {
      res
        .status(503)
        .json({ error: "No se pudo consultar el soporte aislado." });
    }
  });
  app.use("/assets", express.static(publicPath));
  app.get(["/", "/programming-support"], (_req, res) =>
    res.send(
      `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Xenia · comparación aislada</title><link rel="stylesheet" href="/assets/app.css"><div id="root"></div><script type="module" src="/assets/app.js"></script></html>`,
    ),
  );
  const server = app.listen(options.port || 0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  let running = true;
  const timer = setInterval(() => {
    if (running)
      for (const target of services.values())
        void target.service.tick().catch(() => {});
  }, 100);
  timer.unref();
  return {
    server,
    services,
    budget,
    base: `http://127.0.0.1:${(server.address() as any).port}`,
    async stop() {
      running = false;
      clearInterval(timer);
      await new Promise<void>((r) => server.close(() => r()));
      for (const target of services.values()) {
        await new Promise<void>((r) => target.server.close(() => r()));
        await target.service.stop();
      }
      await admin.end();
    },
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const databaseUrl = process.env.XENIA_AGENT_TEST_DATABASE_URL,
    sourceRoot = process.env.XENIA_AGENT_SOURCE_ROOT,
    baselineModule = process.env.XENIA_AGENT_BASELINE_MODULE;
  if (!databaseUrl || !sourceRoot || !baselineModule)
    throw Error(
      "Usá el ejecutor aislado; no se lee DATABASE_URL ni credenciales del PMS.",
    );
  const host = await startPrototype({
    databaseUrl,
    sourceRoot,
    baselineModule,
    port: Number(process.env.XENIA_AGENT_LOCAL_PORT || 0),
  });
  console.log(
    JSON.stringify({
      mode: "fixture",
      url: host.base + "/programming-support",
      realModelCalls: 0,
    }),
  );
  for (const sig of ["SIGTERM", "SIGINT"])
    process.on(sig, () => void host.stop().then(() => process.exit(0)));
}
