import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { generate } from "otplib";
// @ts-expect-error The fixture creates its own isolated Unix-socket-only cluster.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { createControlApp } from "./app";
import { centralRecoveryState } from "./recovery-state";
import { twoFactorKeyId } from "./two-factor-crypto";

test("the real browser completes private enrollment, second-factor login and recovery without storing secrets", { timeout: 90000 }, async () => {
  const fixture = createDisposableXeniaPostgres(), key = randomBytes(32);
  const username = "security.browser", password = "Only-A-Fictitious-Browser-Account!";
  const config = readControlConfig({ ...fixture.env, XENIA_CONTROL_DEMO: "false", XENIA_CONTROL_TOTP_ENCRYPTION_KEY: key.toString("base64") });
  let control: Awaited<ReturnType<typeof createControlApp>> | undefined;
  let server: ReturnType<NonNullable<typeof control>["app"]["listen"]> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let now = Date.now();
  try {
    await setupControl(config, { username, name: "Administración ficticia", password });
    control = await createControlApp(config, { now: () => now });
    const identity = await centralRecoveryState(control.store.central);
    // Synthetic key-coverage evidence for this UI fixture; real archives are tested separately.
    await control.store.central.query(`INSERT INTO xenia_control.offsite_backups
      (run_id,slot,destination_digest,runtime_id,key_id,status,object_key,started_at,verified_at,archive_bytes,source_revision,security_key_id)
      VALUES($1,$2,$3,$4,$5,'verified','browser-fixture-only',$6,$6,64,$7,$8)`,
      [randomUUID(), new Date(now).toISOString(), "a".repeat(64), identity.runtime_id, "b".repeat(64), new Date(now), "c".repeat(40), twoFactorKeyId(key)]);
    server = control.app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    config.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.XENIA_BROWSER_PATH, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, locale: "es-AR" });
    const page = await context.newPage(), errors: string[] = [], external: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === config.origin) void route.continue();
      else { external.push(url.origin); void route.abort(); }
    });
    const login = async () => {
      await page.locator("#username").fill(username); await page.locator("#password").fill(password);
      await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    };
    await page.goto(config.origin); await login();
    await expect(page.locator("#workspace")).toBeVisible();
    await page.locator("#security-tab").click();
    await expect(page.locator("#twofactor-begin")).toBeEnabled();
    await expect(page.locator("#twofactor-status")).toHaveText("Desactivada");
    await page.locator("#twofactor-begin").click();
    await page.locator("#twofactor-setup-password").fill(password);
    await page.getByRole("button", { name: "Preparar activación", exact: true }).click();
    await expect(page.locator("#twofactor-qr")).toBeVisible();
    const seed = (await page.locator("#twofactor-secret").textContent())!;
    assert.match(seed, /^[A-Z2-7]{32,64}$/);
    await page.locator("#twofactor-confirm-code").fill(await generate({ secret: seed, epoch: now / 1000 }));
    await page.getByRole("button", { name: "Confirmar activación", exact: true }).click();
    await expect(page.locator("#twofactor-code-list li")).toHaveCount(10);
    const codes = await page.locator("#twofactor-code-list code").allTextContents();
    await expect(page.locator("#twofactor-status")).toHaveText("Activada");
    const storage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
    assert.equal(storage.includes(seed), false);
    for (const code of codes) assert.equal(storage.includes(code), false);
    await page.getByRole("button", { name: "Ya los guardé", exact: true }).click();
    await expect(page.locator("#twofactor-code-list li")).toHaveCount(0);
    await expect(page.locator("#twofactor-secret")).toHaveText("");
    await expect(page.locator("#twofactor-qr")).not.toHaveAttribute("src");
    await page.locator("#logout").click();
    await expect(page.locator("#login-form")).toBeVisible(); await login();
    await expect(page.locator("#mfa-login-form")).toBeVisible();
    await expect(page.locator("#workspace")).toBeHidden();
    assert.equal(await page.evaluate(async () => (await fetch("/api/properties")).status), 401);
    now += 30_000;
    await page.locator("#mfa-login-code").fill(await generate({ secret: seed, epoch: now / 1000 }));
    await page.getByRole("button", { name: "Verificar ingreso", exact: true }).click();
    await expect(page.locator("#workspace")).toBeVisible();
    await page.locator("#logout").click(); await expect(page.locator("#login-form")).toBeVisible(); await login();
    await expect(page.locator("#mfa-login-form")).toBeVisible();
    await page.locator("#mfa-login-code").fill(codes[0]); await page.getByRole("button", { name: "Verificar ingreso", exact: true }).click();
    await expect(page.locator("#workspace")).toBeVisible(); await page.locator("#security-tab").click();
    await expect(page.locator("#twofactor-description")).toContainText("9 códigos");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    if (process.env.XENIA_SCREENSHOT_DIR) {
      await mkdir(process.env.XENIA_SCREENSHOT_DIR, { recursive: true });
      // Capture only after all QR, seed and one-time recovery codes have been erased.
      await page.screenshot({ path: join(process.env.XENIA_SCREENSHOT_DIR, "seguridad-cuenta-movil.png"), fullPage: true });
    }
    await page.locator("#twofactor-regenerate").click();
    await page.locator("#twofactor-change-password").fill(password); await page.locator("#twofactor-change-code").fill(codes[1]);
    await page.getByRole("button", { name: "Renovar códigos", exact: true }).click();
    await expect(page.locator("#twofactor-code-list li")).toHaveCount(10);
    const replaced = await page.locator("#twofactor-code-list code").allTextContents();
    await page.getByRole("button", { name: "Ya los guardé", exact: true }).click();
    await page.locator("#twofactor-disable").click(); await page.locator("#twofactor-change-password").fill(password);
    await page.locator("#twofactor-change-code").fill(replaced[0]);
    await page.getByRole("button", { name: "Confirmar desactivación", exact: true }).click();
    await expect(page.locator("#twofactor-status")).toHaveText("Desactivada");
    await page.locator("#twofactor-begin").click(); await page.locator("#twofactor-setup-password").fill(password);
    await page.getByRole("button", { name: "Preparar activación", exact: true }).click();
    await expect(page.locator("#twofactor-qr")).toBeVisible();
    await page.locator("#operations-tab").click();
    await expect(page.locator("#twofactor-secret")).toHaveText("");
    await expect(page.locator("#twofactor-qr")).not.toHaveAttribute("src");
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
  } finally {
    await browser?.close();
    if (server) await new Promise<void>(resolve => { server!.close(() => resolve()); server!.closeAllConnections(); });
    await control?.close(); fixture.close();
  }
});
