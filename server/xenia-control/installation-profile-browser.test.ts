import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
// @ts-expect-error Synthetic disposable cluster; never accepts a running hotel's URL.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { createControlApp } from "./app";

test("platform draft preparation validates, exports and discards stale results without changing hotels", { timeout: 90000 }, async () => {
  const fixture = createDisposableXeniaPostgres(), config = readControlConfig(fixture.env);
  let control: Awaited<ReturnType<typeof createControlApp>> | undefined;
  let server: ReturnType<Awaited<ReturnType<typeof createControlApp>>["app"]["listen"]> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const errors: string[] = [];
  try {
    await setupControl(config); control = await createControlApp(config);
    const actor = (await control.store.credentials("admin.demo"))!;
    const property = (await control.store.properties(actor)).find(hotel => hotel.slug === "aurora-demo")!;
    await control.pms.configure(actor, property.id, "http://127.0.0.1:5299", "aurora");
    const installationsBefore = (await control.store.central.query("SELECT * FROM xenia_control.pms_installations")).rows;
    server = control.app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server!.once("listening", resolve));
    config.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const reviewUrl = config.origin + "/api/admin/installation-profile/review";
    browser = await chromium.launch({ headless: true, executablePath: process.env.XENIA_BROWSER_PATH || undefined });
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage(); page.setDefaultTimeout(12000); page.on("pageerror", error => errors.push(error.message));
    await page.goto(config.origin); await page.locator('[data-persona="owner"]').click();
    await page.locator("#property-selector").selectOption(property.id);
    await page.locator("#admin-tab").click();
    const card = page.locator("#installation-profile-card"), review = page.locator("#profile-review");
    const downloadButton = page.locator("#profile-download");
    const reviewButton = card.getByRole("button", { name: "Revisar borrador", exact: true });
    await expect(card).toBeVisible(); await expect(downloadButton).toBeDisabled();
    await expect(card.getByLabel("Estadía y Caja", { exact: true })).toBeDisabled();
    await expect(card.locator('input[name="requestedModule"]:checked')).toHaveCount(0);
    await card.getByLabel("Restaurant", { exact: true }).check();
    await reviewButton.click();
    await expect(page.locator("#notice")).toContainText("Seleccioná Alojamiento");
    await expect(downloadButton).toBeDisabled();
    await card.getByLabel("Alojamiento", { exact: true }).check();
    await card.getByLabel("Estadía y Caja", { exact: true }).check();
    await card.getByLabel("Nombre del borrador", { exact: true }).fill("Base para futuros clientes");
    await card.getByLabel("Correo previsto", { exact: true }).selectOption("resend");
    await card.getByLabel("Asistente previsto", { exact: true }).selectOption("requested");
    await reviewButton.click();
    await expect(review).toBeVisible(); await expect(downloadButton).toBeEnabled();
    await expect(review).toContainText("preparación comercial pendiente");
    await expect(page.locator("#profile-module-review")).toContainText("Fuera del alcance operativo QA");
    await review.getByText("Datos pendientes de la instalación", { exact: true }).click();
    await expect(page.locator("#profile-missing")).toContainText("Asignar el cliente comercial");
    await review.getByText("Requisitos para operar con clientes", { exact: true }).click();
    await expect(page.locator("#profile-production-requirements")).toContainText("correo propio");
    const downloaded = page.waitForEvent("download"); await downloadButton.click(); const file = await downloaded;
    assert.equal(file.suggestedFilename(), "xenia-base-configurable.json");
    const profile = JSON.parse(await readFile((await file.path())!, "utf8"));
    assert.equal(profile.status, "draft"); assert.equal(profile.organization.id, null);
    assert.equal(profile.installation.clientId, null); assert.equal(profile.installation.pmsOrigin, null);
    assert.deepEqual(profile.requestedModules, ["lodging", "restaurant"]);
    assert.equal(profile.operations.staysAndCash, true); assert.equal(profile.integrations.assistant, "requested");
    assert.ok(!("readyForProduction" in profile));
    assert.deepEqual((await control.store.central.query("SELECT * FROM xenia_control.pms_installations")).rows, installationsBefore);
    assert.ok(!(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).includes("Base para futuros clientes"));
    if (process.env.XENIA_SCREENSHOT_DIR) {
      await mkdir(process.env.XENIA_SCREENSHOT_DIR, { recursive: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: process.env.XENIA_SCREENSHOT_DIR + "/base-configurable-desktop.png", fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "La preparación debe caber en un teléfono");
    if (process.env.XENIA_SCREENSHOT_DIR) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: process.env.XENIA_SCREENSHOT_DIR + "/base-configurable-mobile.png", fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });

    // Every edit invalidates the prior export, including a validation error.
    await card.getByLabel("Zona horaria", { exact: true }).fill("Invalid/Zone");
    await expect(downloadButton).toBeDisabled(); await expect(review).toBeHidden();
    await reviewButton.click(); await expect(page.locator("#notice")).toContainText("Revisá la zona horaria");
    await expect(card.getByLabel("Nombre del borrador", { exact: true })).toHaveValue("Base para futuros clientes");
    await card.getByLabel("Zona horaria", { exact: true }).fill("America/Argentina/Buenos_Aires");

    let release: (() => Promise<void>) | undefined;
    await page.route(reviewUrl, async route => {
      const response = await route.fetch();
      release = () => route.fulfill({ response });
    });
    await reviewButton.click(); await expect.poll(() => Boolean(release)).toBe(true);
    await card.getByLabel("Nombre del borrador", { exact: true }).fill("Borrador editado mientras se revisa");
    await release!(); await expect(reviewButton).toBeEnabled();
    await expect(downloadButton).toBeDisabled(); await expect(review).toBeHidden();
    await page.unroute(reviewUrl); await reviewButton.click(); await expect(downloadButton).toBeEnabled();
    await page.reload(); await page.locator("#admin-tab").click();
    await expect(card.getByLabel("Nombre del borrador", { exact: true })).toHaveValue("Base configurable de Xenia");
    await expect(downloadButton).toBeDisabled();

    // A successful response for a previous identity cannot restore a privileged draft.
    release = undefined;
    await page.route(reviewUrl, async route => { const response = await route.fetch(); release = () => route.fulfill({ response }); });
    await reviewButton.click(); await expect.poll(() => Boolean(release)).toBe(true);
    const other = await context.newPage(); await other.goto(config.origin); await other.locator("#logout").click();
    await expect(page.locator("#login-view")).toBeVisible();
    await other.locator('[data-persona="viewer"]').click();
    await expect(page.locator("#user-name")).toHaveText("Consulta Brisa");
    await release!(); await page.unroute(reviewUrl);
    await expect(card).toBeHidden(); await expect(page.locator("#admin-tab")).toBeHidden();
    await expect(downloadButton).toBeDisabled();
    assert.equal(await page.locator("#profile-name").inputValue(), "");
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (server) await new Promise<void>(resolve => { server!.close(() => resolve()); server!.closeAllConnections(); });
    if (control) await control.close(); fixture.close();
  }
});
