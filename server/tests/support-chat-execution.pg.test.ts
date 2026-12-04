import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../../services/programming-assistant/codex-investigator", () => ({ investigateWithCodex: vi.fn() }));
import { investigateWithCodex } from "../../services/programming-assistant/codex-investigator";
import { createService } from "../../services/programming-assistant/service";

// The dedicated runner supplies its own Unix-socket cluster. The general
// repository suite also discovers this file; it must not use that suite's URL.
const ownedDisposableDatabase = (() => {
  try {
    const url = new URL(process.env.DATABASE_URL || "");
    return url.hostname === "localhost" && /^\/tmp\/assistant-pilot-test-[^/]+\/socket$/.test(url.searchParams.get("host") || "");
  } catch { return false; }
})();
const suite = ownedDisposableDatabase ? describe : describe.skip;
suite("technical execution records in the conversational service", () => {
  let root: pg.Client, schema: string, service: Awaited<ReturnType<typeof createService>>;
  let server: ReturnType<typeof service.app.listen>, origin: string, provider: any;
  const revision = "a".repeat(40);
  const model = { engine: "codex" as const, requestedModel: "gpt-5.3-codex", effectiveModel: "gpt-5.3-codex", providerTurns: 3, inputTokens: 70, cachedInputTokens: 10, outputTokens: 30 };
  const result = () => ({
    report: { summary: "Defecto sintético", certainty: "sustentado_en_codigo" as const, recommendedAction: "verification" as const, validationStatus: "complete" as const, cause: "Hallazgo de prueba", proposal: "", proposedTests: [], questions: [], limitations: ["Proveedor simulado"], dataRepair: "", evidence: [] },
    tokens: 100, calls: 2, semanticAudits: 1, researchClosure: "token_reserve" as const, readFiles: [], searches: [], investigator: model,
    stages: [{ stage: "validation" as const, outcome: "invalid" as const, tokens: 0, totalTokens: 80, elapsedMs: 0, validationCode: "unread_citation" as const, providerMessage: "provider-private" },{ stage: "audit" as const, outcome: "approved" as const, tokens: 20, totalTokens: 100, elapsedMs: 5, providerMessage: "provider-private" }],
  });
  beforeEach(async () => {
    vi.mocked(investigateWithCodex).mockReset();
    const url = new URL(process.env.DATABASE_URL!);
    if (url.hostname !== "localhost" || !/^\/tmp\/assistant-pilot-test-[^/]+\/socket$/.test(url.searchParams.get("host") || "")) throw Error("Owned disposable PostgreSQL required");
    root = new pg.Client({ connectionString: url.toString() }); await root.connect();
    schema = "chat_execution_" + randomUUID().replaceAll("-", ""); await root.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set("options", `-c search_path=${schema}`);
    provider = { responses: {
      inputTokens: { count: vi.fn(async () => ({ input_tokens: 1000 })) },
      create: vi.fn(async () => ({ id: "synthetic-" + randomUUID(), model: "gpt-5.3-codex", status: "completed", output: [{ type: "message" }],
        output_text: JSON.stringify({ action: "investigate", reply: "Revisaré el código", observations: "" }),
        usage: { input_tokens: 100, output_tokens: 40, input_tokens_details: { cached_tokens: 0 } } })),
    } };
    service = await createService({ databaseUrl: url.toString(), secret: "synthetic-execution-secret-".repeat(3), version: revision, sourceRoot: process.cwd(), apiKey: "synthetic-key", model: "gpt-5.3-codex", engine: "codex", codexTransport: "responses", codexPaidEnabled: true, conversational: true, dailyLimit: 1, chatProvider: provider });
    server = service.app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server.once("listening", resolve));
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  afterEach(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (service) await service.stop();
    if (root) { await root.query(`DROP SCHEMA ${schema} CASCADE`); await root.end(); }
  });
  const request = async (path: string, body?: unknown, owner = "owner") => {
    const response = await fetch(origin + path, { method: body === undefined ? "GET" : "POST", headers: {
      Authorization: "Bearer " + "synthetic-execution-secret-".repeat(3), "X-Support-User": owner, "X-Support-Version": revision, "X-Support-Mode": "codex", "Content-Type": "application/json",
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const run = async () => {
    const created = await request("/chat", { requestId: randomUUID(), text: "Caso sintético de soporte", images: [] });
    expect(created.status).toBe(201); await service.tick();
    return (await request("/cases")).data.find((value: any) => value.id === created.data.id);
  };
  it("persists a completed investigation and reloads it without provider calls or cross-user access", async () => {
    vi.mocked(investigateWithCodex).mockResolvedValueOnce(result());
    const current = await run();
    expect(current.execution).toMatchObject({ revision, outcome: "complete", tokens: 100, calls: 2, semanticAudits: 1, researchClosure: "token_reserve" });
    expect(current.execution.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(current.execution.finishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(current.investigator).toEqual(model);
    expect(JSON.stringify(current.execution)).not.toContain("provider-private");
    expect(current.execution.stages[0].validationCode).toBe("unread_citation");
    const stored = (await root.query(`SELECT data FROM ${schema}.support_cases WHERE id=$1`, [current.id])).rows[0].data;
    expect(stored.execution).toEqual(current.execution);
    await request("/cases"); await service.tick();
    expect(provider.responses.create).toHaveBeenCalledTimes(1);
    expect(investigateWithCodex).toHaveBeenCalledTimes(1);
    expect((await request("/cases", undefined, "another-user")).data).toEqual([]);
  });
  it("records a clarification as a clarification instead of a completed diagnosis", async () => {
    vi.mocked(investigateWithCodex).mockResolvedValueOnce({ ...result(), clarification: { questions: ["¿Qué mensaje viste?"], missing: ["actual"] } } as any);
    const current = await run();
    expect(current.status).toBe("needs_info");
    expect(current.execution).toMatchObject({ revision, outcome: "clarification", tokens: 100 });
    expect(current.report).toBeNull();
  });
  it("records partial usage and a safe failure reason without exposing provider text", async () => {
    vi.mocked(investigateWithCodex).mockRejectedValueOnce(Object.assign(Error("provider-private"), { code: "codex_budget", tokens: 90, calls: 2, semanticAudits: 0, usageIncomplete: true, researchClosure: "token_reserve", investigator: model, stages: result().stages, investigation: { phase: "research", rounds: 3, tokens: 90, calls: 2 } }));
    const current = await run();
    expect(current.status).toBe("failed");
    expect(current.execution).toMatchObject({ revision, outcome: "failed", failureCode: "codex_budget", tokens: 90, calls: 2, usageIncomplete: true, researchClosure: "token_reserve" });
    expect(current.execution.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(current.investigator).toEqual(model);
    expect(JSON.stringify(current)).not.toContain("provider-private");
  });
  it("does not invent a technical run when research is denied by the daily count", async () => {
    // Fill the separately enforced research count using a prior synthetic run.
    await root.query(`INSERT INTO ${schema}.support_runs(id,owner,request_id,case_id,kind) VALUES($1,$2,$3,$4,'research')`, [randomUUID(), "owner", randomUUID(), null]);
    const current = await run();
    expect(current.status).toBe("received");
    expect(current.messages.at(-1).text).toContain("cupo diario");
    expect(current.execution).toBeUndefined();
    expect(investigateWithCodex).not.toHaveBeenCalled();
  });

  it("persists a failed provider reply with known usage and a safe reason without creating a diagnosis", async () => {
    const observed = {...model,providerTurns:1,inputTokens:4500,cachedInputTokens:1000,outputTokens:2500};
    vi.mocked(investigateWithCodex).mockRejectedValueOnce(Object.assign(Error('provider-private'),{
      code:'codex_protocol',tokens:7000,calls:0,semanticAudits:0,usageIncomplete:false,investigator:observed,
      investigation:{phase:'research',rounds:1,tokens:7000,calls:0},
      providerFailure:{reason:'output_limit',status:'incomplete',incompleteReason:'max_output_tokens',usage:{input:4500,output:2500,cachedInput:1000},model:'gpt-5.3-codex',message:'provider-private'},
      stages:[{stage:'research',outcome:'failed',tokens:7000,totalTokens:7000,elapsedMs:20}],
    }));
    const current=await run();
    expect(current.status).toBe('failed');expect(current.report).toBeNull();
    expect(current.execution).toMatchObject({outcome:'failed',failureCode:'codex_protocol',tokens:7000,usageIncomplete:false,providerFailure:{reason:'output_limit',status:'incomplete'}});
    expect(current.investigator).toEqual(observed);
    const stored=(await root.query(`SELECT data FROM ${schema}.support_cases WHERE id=$1`,[current.id])).rows[0].data;
    expect(stored.execution).toEqual(current.execution);expect(JSON.stringify(stored)).not.toContain('provider-private');
    await request('/cases');await service.tick();expect(investigateWithCodex).toHaveBeenCalledTimes(1);
  });
});
