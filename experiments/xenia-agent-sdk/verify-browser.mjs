/** Real UI + real support services + real SDK + fixture provider. No model inference. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { startPrototype } from "./dist/server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const { chromium } = createRequire(path.join(root, "package.json"))(
  "@playwright/test",
);
const output =
  process.env.XENIA_AGENT_ARTIFACTS || path.join(here, "dist/browser-results");
await mkdir(output, { recursive: true });
let host, browser;
const errors = [],
  checks = {};
try {
  host = await startPrototype({
    databaseUrl: process.env.XENIA_AGENT_TEST_DATABASE_URL,
    sourceRoot: process.env.XENIA_AGENT_SOURCE_ROOT,
    baselineModule: process.env.XENIA_AGENT_BASELINE_MODULE,
  });
  browser = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto(host.base + "/programming-support?candidate=B");
  await page.getByText(/Laboratorio aislado de Xenia/).waitFor();
  const request = (candidate, path, body) =>
    fetch(host.base + "/api/programming-support" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Lab-Candidate": candidate,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, data: await r.json() }));
  const first = "ACLARACION: necesito ayuda desde esta pantalla.";
  await page.getByLabel("Contanos qué pasó").fill(first);
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await page
    .getByText("¿Qué mensaje apareció en pantalla?", { exact: true })
    .waitFor();
  await page
    .getByRole("status")
    .filter({ hasText: "Prueba B · SDK oficial · proveedor simulado" })
    .waitFor();
  checks.nativeSdkSend = true;
  await page
    .getByLabel("Tu mensaje", { exact: true })
    .fill("El mensaje era mesa no disponible.");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await page
    .getByText(
      "Conservé el dato que aportaste. Esta es una respuesta simulada.",
      { exact: true },
    )
    .waitFor();
  const before = (await request("B", "/cases")).data;
  assert.equal(before.length, 1);
  assert.equal(before[0].messages.length, 4);
  const budgetBefore = await host.budget.summary();
  await page.getByText("Detalle del agente de prueba", { exact: true }).click();
  await page.getByText(/Modelo solicitado: gpt-5.3-codex/).waitFor();
  checks.executionDetails = true;
  await page.reload();
  await page
    .getByRole("button", {
      name: new RegExp(first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    })
    .click();
  await page
    .getByText(
      "Conservé el dato que aportaste. Esta es una respuesta simulada.",
      { exact: true },
    )
    .waitFor();
  assert.deepEqual(await host.budget.summary(), budgetBefore);
  checks.reloadWithoutNewWork = true;
  await page.screenshot({
    path: path.join(output, "B-conversacion.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Nueva consulta", exact: true })
    .click();
  await page
    .getByLabel("Contanos qué pasó")
    .fill("LEER_CODIGO: revisá la definición del contrato de recomendaciones.");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await page
    .getByText("Ver diagnóstico y evidencia", { exact: true })
    .waitFor();
  await page.getByText("Ver diagnóstico y evidencia", { exact: true }).click();
  await page.getByText(/shared\/support-recommendation.ts:1/).waitFor();
  await page.getByText("Detalle del agente de prueba", { exact: true }).click();
  await page
    .getByText("Solicitudes al modelo: 3 · Herramientas: 1 · Revisiones: 1.", {
      exact: true,
    })
    .waitFor();
  checks.toolAndReviewedEvidence = true;
  await page.getByText(/Investigaciones del hotel:\s*1\/10/).waitFor();
  checks.meterUpdatesAfterCompletion = true;
  await page.screenshot({
    path: path.join(output, "B-diagnostico.png"),
    fullPage: true,
  });
  await page.getByRole("combobox", { name: "Candidato" }).selectOption("A");
  await page
    .getByLabel("Contanos qué pasó")
    .fill("Consulta sintética para el piloto congelado A.");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await page
    .getByText(
      "Respuesta del proveedor simulado para probar el circuito de soporte.",
      { exact: true },
    )
    .waitFor();
  assert.equal((await request("A", "/cases")).data.length, 1);
  assert.equal((await request("B", "/cases")).data.length, 2);
  checks.baselineAAndSeparatedCases = true;
  await page.screenshot({
    path: path.join(output, "A-conversacion.png"),
    fullPage: true,
  });
  const summary = await host.budget.summary();
  assert.ok(
    summary.rows.some((r) => r.candidate === "A" && r.status === "settled"),
  );
  assert.ok(
    summary.rows.some((r) => r.candidate === "B" && r.status === "settled"),
  );
  checks.commonBudgetLedger = true;
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(output, "resultado-navegador.json"),
    JSON.stringify(
      {
        kind: "offline-functional-browser",
        provider: "fixture",
        realModelCalls: 0,
        actualUsd: 0,
        qualityComparison: false,
        checks,
        budgetSimulation: summary,
        pageErrors: errors,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    JSON.stringify({ output, checks, realModelCalls: 0, actualUsd: 0 }),
  );
} finally {
  await browser?.close();
  await host?.stop();
}
