import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";

/** Runs the actual type, room and rate forms against the compiled PMS. */
export async function exerciseNativeCustomerConfiguration(page: Page, origin: string, captureDir?: string) {
  // Existing native forms may leave successful fetch bodies unread. Observe
  // their POST status, then verify the durable catalogue through this session.
  const catalogue = async (path: string) => {
    const response = await page.context().request.get(origin + path, { timeout: 12000 });
    assert.equal(response.status(), 200);
    return response.json();
  };
  await page.goto(origin + "/rooms");
  await expect(page.getByText("Primero creá un tipo de habitación; después podrás agregar las habitaciones del hotel.", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("button-new-room-type").click();
  const typeDialog = page.getByRole("dialog", { name: "Nuevo tipo de habitación", exact: true });
  await typeDialog.getByLabel("Código", { exact: true }).fill("CN");
  await typeDialog.getByLabel("Nombre del tipo", { exact: true }).fill("Doble Costa");
  await typeDialog.getByLabel("Descripción", { exact: true }).fill("Configuración ficticia propia");
  const bounds = await typeDialog.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391, "The configuration dialog must fit a phone viewport");
  if (captureDir) { await mkdir(captureDir, { recursive: true }); await page.screenshot({ path: captureDir + "/tipo-habitacion-mobile.png" }); }
  const typeResponse = page.waitForResponse(r => new URL(r.url()).pathname === "/api/room-types" && r.request().method() === "POST");
  await typeDialog.getByRole("button", { name: "Crear tipo de habitación", exact: true }).click();
  const savedType = await typeResponse;
  assert.equal(savedType.status(), 201);
  await expect(typeDialog).toBeHidden();
  const type = (await catalogue("/api/room-types")).find((row: any) => row.code === "CN");
  assert.ok(type); assert.equal(type.baseOccupancy, 2); assert.equal(type.maxOccupancy, 2);
  console.info("[Native configuration] room type created from the mobile form");
  await page.setViewportSize({ width: 1440, height: 1000 });

  const rooms = [];
  for (const number of ["C-201", "C-202"]) {
    await page.getByTestId("button-new-room").click();
    const dialog = page.getByRole("dialog", { name: "Nueva Habitación", exact: true });
    await dialog.getByTestId("input-room-number").fill(number);
    await dialog.getByTestId("select-room-type").click();
    await page.getByRole("option", { name: "Doble Costa", exact: true }).click();
    await dialog.getByTestId("select-bed-config").click();
    await page.getByRole("option", { name: "Matrimonial", exact: true }).click();
    await dialog.getByTestId("checkbox-allowed-bedconfig-matrimonial").check();
    await dialog.getByTestId("input-floor").fill("2");
    const roomResponse = page.waitForResponse(r => new URL(r.url()).pathname === "/api/rooms" && r.request().method() === "POST");
    await dialog.getByTestId("button-submit-room").click();
    const savedRoom = await roomResponse;
    assert.equal(savedRoom.status(), 201);
    await expect(dialog).toBeHidden();
    const room = (await catalogue("/api/rooms")).find((row: any) => row.roomNumber === number);
    assert.ok(room); assert.equal(room.roomTypeId, type.id); rooms.push(room);
    console.info("[Native configuration] room created", number);
  }
  await page.reload();
  for (const room of rooms) await expect(page.getByText(room.roomNumber, { exact: true })).toBeVisible();
  if (captureDir) await page.screenshot({ path: captureDir + "/habitaciones-configuradas.png" });

  await page.goto(origin + "/rate-plans");
  await page.getByRole("button", { name: "Nuevo Plan", exact: true }).click();
  const rateDialog = page.getByRole("dialog", { name: "Nuevo Plan Tarifario", exact: true });
  await rateDialog.getByTestId("input-rate-plan-name").fill("Tarifa Costa");
  await rateDialog.getByTestId("select-room-type").click();
  await page.getByRole("option", { name: "Doble Costa", exact: true }).click();
  await rateDialog.getByTestId("input-base-rate").fill("50000");
  await rateDialog.getByTestId("input-rate-1pax").fill("50000");
  await rateDialog.getByTestId("input-rate-2pax").fill("50000");
  const rateResponse = page.waitForResponse(r => new URL(r.url()).pathname === "/api/rate-plans" && r.request().method() === "POST");
  await rateDialog.getByRole("button", { name: "Crear Plan", exact: true }).click();
  const savedRate = await rateResponse;
  assert.equal(savedRate.status(), 201);
  await expect(rateDialog).toBeHidden();
  const rate = (await catalogue("/api/rate-plans")).find((row: any) => row.name === "Tarifa Costa");
  assert.ok(rate); assert.equal(rate.roomTypeId, type.id);
  await page.reload(); await expect(page.getByText("Tarifa Costa", { exact: true })).toBeVisible();
  if (captureDir) await page.screenshot({ path: captureDir + "/tarifa-configurada.png" });
  console.info("[Native configuration] rate created and catalogues persisted after reload");
  return { type, rooms, rate };
}
