import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { createService } from "../../../services/programming-assistant/service";
import { officialRuntime } from "./runtime";
import { LabBudget } from "./budget";
import { fixtureProvider } from "./fixture-provider";

const reference = process.env.XENIA_AGENT_SOURCE_ROOT;
const database = process.env.XENIA_AGENT_TEST_DATABASE_URL;
if (!reference || !database)
  throw Error(
    "La prueba requiere el ejecutor de PostgreSQL propio y el código congelado.",
  );
const version = "6563a3d93dede3594a4cc9c68d9a32eb6c90213f",
  secret = "synthetic-local-prototype-secret-".repeat(3);
let admin: pg.Pool;
before(async () => {
  admin = new pg.Pool({ connectionString: database });
});
after(async () => {
  await admin?.end();
});
async function setup(installation = "hotel_a", globalLimit = 10_000_000) {
  const schema = "agent_lab_" + randomUUID().replaceAll("-", "");
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(database!);
  url.searchParams.set("options", `-c search_path=${schema}`);
  const budget = new LabBudget(
    admin,
    "lab_" + randomUUID().replaceAll("-", ""),
    globalLimit,
    "fixture",
  );
  await budget.initialize();
  const provider = fixtureProvider();
  const makeRuntime = (maxOutput = 2500) =>
    officialRuntime({
      installationId: installation,
      propertyName: "Hotel ficticio",
      budget,
      fetch: provider.fetch,
      apiKey: "synthetic-no-key",
      mode: "fixture",
      maxOutput,
    });
  let runtime = makeRuntime();
  const config = {
    databaseUrl: url.toString(),
    secret,
    version,
    sourceRoot: reference!,
    apiKey: "synthetic-no-key",
    model: "gpt-5.3-codex",
    engine: "codex" as const,
    codexTransport: "responses" as const,
    codexPaidEnabled: true,
    conversational: true,
  };
  let service = await createService({ ...config, chatRuntime: runtime });
  let server = service.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  let base = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = async (
    path: string,
    body?: unknown,
    owner = "alice",
    inst = installation,
  ) => {
    const r = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + secret,
        "Content-Type": "application/json",
        "X-Support-User": owner,
        "X-Support-Installation": inst,
        "X-Support-Mode": "codex",
        "X-Support-Version": version,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  return {
    get service() {
      return service;
    },
    provider,
    budget,
    get runtime() {
      return runtime;
    },
    request,
    schema,
    async restart(maxOutput = 2500) {
      await new Promise<void>((r) => server.close(() => r()));
      await service.stop();
      runtime = makeRuntime(maxOutput);
      service = await createService({ ...config, chatRuntime: runtime });
      server = service.app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server.once("listening", r));
      base = `http://127.0.0.1:${(server.address() as any).port}`;
    },
    async close() {
      await new Promise<void>((r) => server.close(() => r()));
      await service.stop();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    },
  };
}

test("official SDK converses through the existing support API, preserves follow-up and deduplicates", async () => {
  const f = await setup();
  try {
    const payload = {
      requestId: randomUUID(),
      text: "ACLARACION: necesito ayuda.",
      images: [],
    };
    const created = await f.request("/chat", payload);
    assert.equal(created.status, 201);
    await f.service.tick();
    let saved = (await f.request("/cases")).data[0];
    assert.equal(saved.messages.at(-1).kind, "clarification");
    assert.match(saved.messages.at(-1).text, /mensaje/);
    assert.equal(f.provider.generations.length, 1);
    assert.equal(saved.chatRuntime.turns, 1);
    assert.equal((await f.request("/chat", payload)).data.id, created.data.id);
    await f.service.tick();
    assert.equal(f.provider.generations.length, 1);
    const follow = {
      requestId: randomUUID(),
      text: "El mensaje era mesa no disponible.",
      images: [],
    };
    await f.request(`/cases/${saved.id}/chat`, follow);
    await f.service.tick();
    saved = (await f.request("/cases")).data[0];
    assert.equal(saved.messages.length, 4);
    assert.match(saved.messages.at(-1).text, /Conservé/);
    assert.match(JSON.stringify(f.provider.generations[1].input), /ACLARACION/);
    assert.match(
      JSON.stringify(f.provider.generations[1].input),
      /mesa no disponible/,
    );
    assert.equal((await f.request("/usage")).data.investigationsUsed, 0);
  } finally {
    await f.close();
  }
});
test("SDK calls a real authorized source tool and runs a separate reviewed diagnosis", async () => {
  const f = await setup();
  try {
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "LEER_CODIGO: revisá la definición del contrato de recomendaciones.",
      images: [],
    });
    await f.service.tick();
    const saved = (await f.request("/cases")).data[0];
    assert.equal(
      saved.report?.validationStatus,
      "complete",
      JSON.stringify(saved),
    );
    assert.equal(saved.chatRuntime.tools, 1);
    assert.equal(saved.chatRuntime.turns, 3);
    assert.equal(f.provider.generations.length, 3);
    const toolOutput = f.provider.generations[1].input.find(
      (i: any) => i.type === "function_call_output",
    );
    assert.match(
      JSON.stringify(toolOutput),
      /shared\/support-recommendation.ts/,
    );
    assert.match(JSON.stringify(toolOutput), /1:/);
    assert.equal((await f.request("/usage")).data.investigationsUsed, 1);
    const rows = (
      await f.service.pool.query("SELECT status FROM support_provider_calls")
    ).rows;
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => r.status === "settled"));
    const counted = f.provider.counts.find((body) =>
      body.tools?.some((tool: any) => tool.name === "read_code"),
    );
    assert.ok(counted?.text?.format?.schema);
    assert.equal(counted.tools.length, 7);
    assert.ok(
      f.provider.generations.every(
        (body) => body.store === false && body.service_tier === "default",
      ),
    );
  } finally {
    await f.close();
  }
});
test("wrong installation or user cannot read a case", async () => {
  const f = await setup();
  try {
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "Una consulta sintética",
      images: [],
    });
    await f.service.tick();
    assert.equal((await f.request("/cases", undefined, "bob")).data.length, 0);
    assert.equal(
      (await f.request("/cases", undefined, "alice", "hotel_b")).status,
      403,
    );
  } finally {
    await f.close();
  }
});
test("incomplete output keeps known cost and never retries or publishes a partial answer", async () => {
  const f = await setup();
  try {
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "LIMITE_SALIDA",
      images: [],
    });
    await f.service.tick();
    const saved = (await f.request("/cases")).data[0];
    assert.equal(saved.status, "failed");
    assert.equal(saved.report, null);
    assert.equal(saved.chatRuntime.errorCode, "output_limit");
    assert.equal(saved.chatRuntime.outputTokens, 2500);
    assert.equal(
      (
        await f.service.pool.query(
          "SELECT count(*)::int AS n FROM support_provider_calls WHERE status='settled'",
        )
      ).rows[0].n,
      1,
    );
    await f.service.tick();
    assert.equal(f.provider.generations.length, 1);
  } finally {
    await f.close();
  }
});
test("unknown consumption pauses the shared experiment", async () => {
  const f = await setup();
  try {
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "USO_INCIERTO",
      images: [],
    });
    await f.service.tick();
    assert.equal((await f.request("/usage")).data.reason, "unreconciled");
    const summary = await f.budget.summary();
    assert.ok(summary.rows.some((r) => r.status === "unknown"));
    assert.equal(f.provider.generations.length, 1);
  } finally {
    await f.close();
  }
});
test("insufficient experiment budget blocks generation before a provider call", async () => {
  const f = await setup("hotel_a", 1);
  try {
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "Una consulta sintética",
      images: [],
    });
    await f.service.tick();
    assert.equal(f.provider.generations.length, 0);
    assert.equal((await f.request("/cases")).data[0].status, "failed");
  } finally {
    await f.close();
  }
});
test("conversation survives service restart and does not mix two cases", async () => {
  const f = await setup();
  try {
    const first = await f.request("/chat", {
      requestId: randomUUID(),
      text: "ACLARACION: consulta privada uno.",
      images: [],
    });
    await f.service.tick();
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "Consulta privada dos.",
      images: [],
    });
    await f.service.tick();
    await f.restart();
    await f.request(`/cases/${first.data.id}/chat`, {
      requestId: randomUUID(),
      text: "El mensaje era mesa no disponible.",
      images: [],
    });
    await f.service.tick();
    const last = f.provider.generations.at(-1);
    assert.match(JSON.stringify(last.input), /consulta privada uno/);
    assert.doesNotMatch(JSON.stringify(last.input), /Consulta privada dos/);
    const cases = (await f.request("/cases")).data;
    assert.equal(cases.length, 2);
    assert.equal(
      cases.find((c: any) => c.id === first.data.id).messages.length,
      4,
    );
    assert.equal(f.provider.generations.length, 3);
  } finally {
    await f.close();
  }
});
test("runtime configuration cannot change underneath queued work", async () => {
  const f = await setup();
  try {
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "Consulta todavía en la cola.",
      images: [],
    });
    await f.restart(4200);
    await f.service.tick();
    const saved = (await f.request("/cases")).data[0];
    assert.equal(saved.status, "failed");
    assert.match(saved.lastError, /configuración/);
    assert.equal(f.provider.generations.length, 0);
  } finally {
    await f.close();
  }
});
test("concurrent reservations share one global ceiling and unknown usage holds it", async () => {
  const budget = new LabBudget(
    admin,
    "concurrent_" + randomUUID().replaceAll("-", ""),
    40000,
    "fixture",
  );
  await budget.initialize();
  const reserve = () =>
    budget.reserve(
      "hotel_a",
      "B",
      randomUUID(),
      randomUUID(),
      40000,
      100,
      2500,
    );
  const results = await Promise.allSettled([reserve(), reserve()]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  const held = results.find((r) => r.status === "fulfilled");
  assert.ok(held && held.status === "fulfilled");
  await budget.unknown(held.value);
  await assert.rejects(reserve(), /pendiente/);
});
test("a second installation cannot resume the first installation history", async () => {
  const a = await setup("hotel_a"),
    b = await setup("hotel_b");
  try {
    const first = await a.request("/chat", {
      requestId: randomUUID(),
      text: "Mensaje privado de A.",
      images: [],
    });
    await a.service.tick();
    assert.equal((await b.request("/cases")).data.length, 0);
    assert.equal(
      (
        await b.request(`/cases/${first.data.id}/chat`, {
          requestId: randomUUID(),
          text: "Continuar.",
          images: [],
        })
      ).status,
      404,
    );
    assert.equal(b.provider.generations.length, 0);
  } finally {
    await a.close();
    await b.close();
  }
});
test("a model tool request cannot escape the frozen source catalog", async () => {
  const f = await setup();
  try {
    await f.request("/chat", {
      requestId: randomUUID(),
      text: "ARCHIVO_NO_AUTORIZADO",
      images: [],
    });
    await f.service.tick();
    const saved = (await f.request("/cases")).data[0];
    assert.equal(saved.status, "failed");
    assert.equal(saved.report, null);
    assert.equal(f.provider.generations.length, 1);
    assert.equal(
      f.provider.generations[0].tools.some(
        (tool: any) => tool.type !== "function",
      ),
      false,
    );
    assert.equal(
      (
        await f.service.pool.query(
          "SELECT count(*)::int AS n FROM support_provider_calls WHERE status='settled'",
        )
      ).rows[0].n,
      1,
    );
    assert.doesNotMatch(
      JSON.stringify(saved),
      /sk-[A-Za-z0-9]{16}|BEGIN PRIVATE KEY/,
    );
  } finally {
    await f.close();
  }
});
