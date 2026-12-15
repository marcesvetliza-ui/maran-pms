import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, expect, type Route } from "@playwright/test";
// @ts-expect-error Disposable local fixture; it never consumes an operational database URL.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { createControlApp } from "./app";
import { Supervision, supervisionDay } from "./supervision";

test("supervision shows evidence honestly, fits mobile and discards responses after logout", { timeout: 90_000 }, async () => {
  const fixture = createDisposableXeniaPostgres();
  let control: Awaited<ReturnType<typeof createControlApp>> | undefined;
  let server: ReturnType<NonNullable<typeof control>["app"]["listen"]> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    const config = readControlConfig(fixture.env);
    await setupControl(config);
    control = await createControlApp(config);
    server = control.app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    config.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const owner = (await control.store.credentials("admin.demo"))!;
    const organizationId = (await control.store.organizations())[0].id;
    const property = await control.store.createProperty(owner, {
      name: "Hotel <b>de prueba</b> con un nombre largo para revisar la vista en teléfonos y tabletas",
      slug: "supervision-demo", organizationId, modules: ["lodging"], storageKind: "pms", requestId: randomUUID(),
    });
    const publisher = await control.pms.configure(owner, property.id, "http://127.0.0.1:4499", "custom");
    const credential = (await control.pms.authenticate(publisher.clientId, publisher.clientSecret)).credentialVersion;
    const databaseId = randomUUID(), runtimeId = randomUUID(), revision = "a".repeat(40);
    await control.pms.ready(publisher.clientId, credential, {
      propertyId: property.id, databaseId, runtimeId, revision, template: "custom", mode: "qa", operationsEnabled: true,
    });
    const now = new Date();
    await new Supervision(control.store).record(publisher.clientId, credential, {
      databaseId, runtimeId, revision, observedAt: now.toISOString(),
      assistant: { state: "ready", revision: "b".repeat(40) },
      backups: {
        pms: { state: "verified", lastAttemptAt: new Date(now.getTime() - 30_000).toISOString(),
          lastVerifiedAt: new Date(now.getTime() - 10_000).toISOString(), verificationId: randomUUID(),
          archiveDigest: "c".repeat(64), archiveBytes: 12345 },
        assistant: null,
      },
      usage: { day: supervisionDay(now), spentUSD: 0, reservedUSD: 0.05, limitUSD: 1, uncertain: false },
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.XENIA_BROWSER_PATH,
      args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: "es-AR" });
    const page = await context.newPage(), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.install();
    await page.goto(config.origin);
    await page.locator("[data-persona=owner]").click();
    await page.locator("#supervision-tab").click();
    const core = page.locator('[data-operation-source="control"]');
    await expect(core).toContainText("Xenia Control");
    await expect(core).toContainText("Disponible");
    await expect(core).toContainText("Sin información");
    await expect(page.locator('[data-operation-source="maran"]')).toContainText("Sin señal");
    await expect(page.locator('[data-operation-source="assistant"]')).not.toContainText("0,00");
    const reporting = page.locator(`[data-property-id="${property.id}"]`);
    await expect(reporting).toContainText("Disponible");
    await expect(reporting).toContainText("Copia verificada informada");
    await expect(reporting).toContainText("Respaldo del asistente");
    await expect(reporting).toContainText("Sin información");
    await expect(reporting).toContainText("0,00");
    assert.equal(await reporting.locator("b").count(), 0);
    const aurora = (await control.store.properties(owner)).find(p => p.slug === "aurora-demo")!;
    const unknown = page.locator(`[data-property-id="${aurora.id}"]`);
    await expect(unknown).toContainText("Activo en el catálogo");
    await expect(unknown).toContainText("Sin señal");
    await expect(unknown).not.toContainText("Disponible");
    await expect(unknown).not.toContainText("0,00");
    for (const width of [360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1100 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "viewport " + width);
      if (process.env.XENIA_SCREENSHOT_DIR) {
        await mkdir(process.env.XENIA_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.XENIA_SCREENSHOT_DIR, `supervision-${width}.png`), fullPage: true });
      }
    }
    let lookups = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/admin/supervision") lookups++; });
    await page.clock.fastForward(16 * 60_000);
    await expect(reporting).toContainText("Datos vencidos");
    await expect(reporting).not.toContainText("Disponible");
    await expect(reporting).not.toContainText("0,00");
    assert.equal(lookups, 0, "display aging must not poll or start background work");
    await page.clock.resume();
    await page.route("**/api/admin/supervision", route => route.fulfill({ status: 503, json: { message: "Unavailable" } }));
    await page.locator("#supervision-refresh").click();
    await expect(page.locator("#supervision-error")).toBeVisible();
    await expect(page.locator("#supervision-list article")).toHaveCount(0);
    await page.unroute("**/api/admin/supervision");
    const pending: Route[] = [];
    await page.route("**/api/admin/supervision", route => { pending.push(route); });
    await page.locator("#supervision-refresh").click();
    await expect.poll(() => pending.length).toBe(1);
    await page.locator("#logout").click();
    await page.locator("[data-persona=reception]").click();
    await expect(page.locator("#supervision-tab")).toBeHidden();
    const leakedName = "This must not survive logout";
    await pending[0].fulfill({ json: { generatedAt: new Date().toISOString(), items: [{ name: leakedName }], nextCursor: null } });
    await expect(page.locator("#supervision-list article")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(leakedName);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await control?.close();
    fixture.close();
  }
});
