"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// script/xenia-ensayo-circuit.ts
var import_strict3 = __toESM(require("node:assert/strict"), 1);
var import_promises3 = require("node:fs/promises");
var import_test3 = require("@playwright/test");

// server/xenia-pms/customer-configuration.acceptance.ts
var import_strict = __toESM(require("node:assert/strict"), 1);
var import_promises = require("node:fs/promises");
var import_test = require("@playwright/test");
async function exerciseNativeCustomerConfiguration(page2, origin, captureDir) {
  const catalogue = async (path) => {
    const response = await page2.context().request.get(origin + path, { timeout: 12e3 });
    import_strict.default.equal(response.status(), 200);
    return response.json();
  };
  await page2.goto(origin + "/rooms");
  await (0, import_test.expect)(page2.getByText("Primero cre\xE1 un tipo de habitaci\xF3n; despu\xE9s podr\xE1s agregar las habitaciones del hotel.", { exact: true })).toBeVisible();
  await page2.setViewportSize({ width: 390, height: 844 });
  await page2.getByTestId("button-new-room-type").click();
  const typeDialog = page2.getByRole("dialog", { name: "Nuevo tipo de habitaci\xF3n", exact: true });
  await typeDialog.getByLabel("C\xF3digo", { exact: true }).fill("CN");
  await typeDialog.getByLabel("Nombre del tipo", { exact: true }).fill("Doble Costa");
  await typeDialog.getByLabel("Descripci\xF3n", { exact: true }).fill("Configuraci\xF3n ficticia propia");
  const bounds = await typeDialog.boundingBox();
  import_strict.default.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391, "The configuration dialog must fit a phone viewport");
  if (captureDir) {
    await (0, import_promises.mkdir)(captureDir, { recursive: true });
    await page2.screenshot({ path: captureDir + "/tipo-habitacion-mobile.png" });
  }
  const typeResponse = page2.waitForResponse((r) => new URL(r.url()).pathname === "/api/room-types" && r.request().method() === "POST");
  await typeDialog.getByRole("button", { name: "Crear tipo de habitaci\xF3n", exact: true }).click();
  const savedType = await typeResponse;
  import_strict.default.equal(savedType.status(), 201);
  await (0, import_test.expect)(typeDialog).toBeHidden();
  const type = (await catalogue("/api/room-types")).find((row) => row.code === "CN");
  import_strict.default.ok(type);
  import_strict.default.equal(type.baseOccupancy, 2);
  import_strict.default.equal(type.maxOccupancy, 2);
  console.info("[Native configuration] room type created from the mobile form");
  await page2.setViewportSize({ width: 1440, height: 1e3 });
  const rooms = [];
  for (const number of ["C-201", "C-202"]) {
    await page2.getByTestId("button-new-room").click();
    const dialog = page2.getByRole("dialog", { name: "Nueva Habitaci\xF3n", exact: true });
    await dialog.getByTestId("input-room-number").fill(number);
    await dialog.getByTestId("select-room-type").click();
    await page2.getByRole("option", { name: "Doble Costa", exact: true }).click();
    await dialog.getByTestId("select-bed-config").click();
    await page2.getByRole("option", { name: "Matrimonial", exact: true }).click();
    await dialog.getByTestId("checkbox-allowed-bedconfig-matrimonial").check();
    await dialog.getByTestId("input-floor").fill("2");
    const roomResponse = page2.waitForResponse((r) => new URL(r.url()).pathname === "/api/rooms" && r.request().method() === "POST");
    await dialog.getByTestId("button-submit-room").click();
    const savedRoom = await roomResponse;
    import_strict.default.equal(savedRoom.status(), 201);
    await (0, import_test.expect)(dialog).toBeHidden();
    const room = (await catalogue("/api/rooms")).find((row) => row.roomNumber === number);
    import_strict.default.ok(room);
    import_strict.default.equal(room.roomTypeId, type.id);
    rooms.push(room);
    console.info("[Native configuration] room created", number);
  }
  await page2.reload();
  for (const room of rooms) await (0, import_test.expect)(page2.getByText(room.roomNumber, { exact: true })).toBeVisible();
  if (captureDir) await page2.screenshot({ path: captureDir + "/habitaciones-configuradas.png" });
  await page2.goto(origin + "/rate-plans");
  await page2.getByRole("button", { name: "Nuevo Plan", exact: true }).click();
  const rateDialog = page2.getByRole("dialog", { name: "Nuevo Plan Tarifario", exact: true });
  await rateDialog.getByTestId("input-rate-plan-name").fill("Tarifa Costa");
  await rateDialog.getByTestId("select-room-type").click();
  await page2.getByRole("option", { name: "Doble Costa", exact: true }).click();
  await rateDialog.getByTestId("input-base-rate").fill("50000");
  await rateDialog.getByTestId("input-rate-1pax").fill("50000");
  await rateDialog.getByTestId("input-rate-2pax").fill("50000");
  const rateResponse = page2.waitForResponse((r) => new URL(r.url()).pathname === "/api/rate-plans" && r.request().method() === "POST");
  await rateDialog.getByRole("button", { name: "Crear Plan", exact: true }).click();
  const savedRate = await rateResponse;
  import_strict.default.equal(savedRate.status(), 201);
  await (0, import_test.expect)(rateDialog).toBeHidden();
  const rate = (await catalogue("/api/rate-plans")).find((row) => row.name === "Tarifa Costa");
  import_strict.default.ok(rate);
  import_strict.default.equal(rate.roomTypeId, type.id);
  await page2.reload();
  await (0, import_test.expect)(page2.getByText("Tarifa Costa", { exact: true })).toBeVisible();
  if (captureDir) await page2.screenshot({ path: captureDir + "/tarifa-configurada.png" });
  console.info("[Native configuration] rate created and catalogues persisted after reload");
  return { type, rooms, rate };
}

// server/xenia-pms/reception-configuration.acceptance.ts
var import_strict2 = __toESM(require("node:assert/strict"), 1);
var import_promises2 = require("node:fs/promises");
var import_test2 = require("@playwright/test");
async function exerciseReceptionPreparation(page2, origin, captureDir) {
  const request = page2.context().request;
  const path = origin + "/api/xenia/preparation/reception-cash";
  const headers = { Origin: origin };
  await page2.getByRole("link", { name: "Preparar recepci\xF3n", exact: true }).click();
  await (0, import_test2.expect)(page2).toHaveURL(origin + "/reception-setup");
  import_strict2.default.equal(await (await request.get(path)).json(), null);
  await page2.getByLabel("Nombre de la Caja de recepci\xF3n").fill("Recepci\xF3n Costa Norte");
  await page2.getByLabel("Turnos por d\xEDa").selectOption("3");
  const saved = page2.waitForResponse((response) => response.url() === path && response.request().method() === "PATCH");
  await page2.getByRole("button", { name: "Guardar configuraci\xF3n", exact: true }).click();
  import_strict2.default.equal((await saved).status(), 200);
  await page2.reload();
  await (0, import_test2.expect)(page2.getByLabel("Nombre de la Caja de recepci\xF3n")).toHaveValue("Recepci\xF3n Costa Norte");
  await (0, import_test2.expect)(page2.getByLabel("Turnos por d\xEDa")).toHaveValue("3");
  console.log("[Reception preparation] own cash name and shifts persisted after reload");
  if (captureDir) {
    await (0, import_promises2.mkdir)(captureDir, { recursive: true });
    await page2.setViewportSize({ width: 390, height: 844 });
    import_strict2.default.equal(await page2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page2.screenshot({ path: captureDir + "/recepcion-configurada-mobile.png", fullPage: true });
    await page2.setViewportSize({ width: 1440, height: 1e3 });
  }
  await page2.getByRole("link", { name: "Configurar conceptos de consumo", exact: true }).click();
  await (0, import_test2.expect)(page2.getByRole("dialog")).toContainText("Conceptos de consumo");
  console.log("[Reception preparation] concept catalog opened from its preparation link");
  await page2.getByTestId("btn-new-ct").click();
  await page2.getByTestId("input-ct-label").fill("Agua Costa Norte");
  await page2.getByTestId("input-ct-description").fill("Agua del establecimiento");
  await page2.getByTestId("input-ct-amount").fill("900.50");
  const created = page2.waitForResponse((response) => response.url().endsWith("/api/charge-types") && response.request().method() === "POST");
  await page2.getByTestId("btn-save-ct").click();
  const creation = await created;
  import_strict2.default.equal(creation.status(), 201);
  const concepts = await request.get(origin + "/api/charge-types/all", { timeout: 12e3 });
  import_strict2.default.equal(concepts.status(), 200);
  const concept = (await concepts.json()).find((row) => row.label === "Agua Costa Norte");
  import_strict2.default.ok(concept);
  console.log("[Reception preparation] concept created without posting a charge");
  await page2.getByTestId("btn-edit-ct-" + concept.id).click();
  await page2.getByTestId("input-ct-amount").fill("1100.25");
  const edited = page2.waitForResponse((response) => response.url().endsWith("/api/charge-types/" + concept.id) && response.request().method() === "PATCH");
  await page2.getByTestId("btn-save-ct").click();
  import_strict2.default.equal((await edited).status(), 200);
  await page2.reload();
  await (0, import_test2.expect)(page2.getByRole("dialog")).toContainText("Agua Costa Norte");
  console.log("[Reception preparation] edited concept persisted and its link reopens after reload");
  const persisted = (await (await request.get(origin + "/api/charge-types/all")).json()).find((row) => row.id === concept.id);
  import_strict2.default.equal(Number(persisted.defaultAmount), 1100.25);
  if (captureDir) await page2.screenshot({ path: captureDir + "/concepto-configurado.png", fullPage: true });
  for (const data of [
    { areaLabel: "Otra", shiftsPerDay: 0 },
    { areaLabel: " ", shiftsPerDay: 1 },
    { areaLabel: "Otra", shiftsPerDay: 1, area: "restaurant" },
    { areaLabel: "Otra", shiftsPerDay: 1, openingBalance: 1e4 }
  ])
    import_strict2.default.equal((await request.patch(path, { headers, data })).status(), 400);
  import_strict2.default.equal((await request.patch(path, { headers: { Origin: "https://otro.xeniapms.com" }, data: { areaLabel: "Otra", shiftsPerDay: 1 } })).status(), 403);
  import_strict2.default.equal((await request.post(path, { headers, data: { areaLabel: "Otra", shiftsPerDay: 1 } })).status(), 403);
  import_strict2.default.equal((await request.patch(origin + "/api/cash/configs/reception", { headers, data: { areaLabel: "Otra", shiftsPerDay: 1 } })).status(), 403);
  for (const data of [
    { defaultAmount: -1 },
    { defaultAmount: 1.001 },
    { category: "otro-no-valido" },
    { reservationId: "no-cobrar", amount: 1e3 },
    { active: true, propertyId: "otra-instalacion" },
    {}
  ])
    import_strict2.default.equal((await request.patch(origin + "/api/charge-types/" + concept.id, { headers, data })).status(), 400);
  import_strict2.default.deepEqual(await (await request.get(path)).json(), { areaLabel: "Recepci\xF3n Costa Norte", shiftsPerDay: 3 });
  console.log("[Reception preparation] extra fields, wrong origins and invalid amounts rejected");
  return persisted;
}

// script/xenia-ensayo-circuit.ts
var CONTROL = "https://app.xeniapms.com";
var PMS = "https://ensayo.qa.xeniapms.com";
var PRIVATE = "http://xenia-ensayo-pms.railway.internal:3000";
var PROPERTY = "d779ecbf-b470-45e3-999f-102b1e3d7c98";
var ORGANIZATION = "6c84c933-e131-4e05-a3a2-8d2925767e36";
var REVISION = "04c58427d484a8d48de59148f49c1fe9e57dd6e1";
var ADMIN = "admin.ensayo.20261216";
var STAFF = "recepcion.ensayo.20261216b";
var VIEWER = "consulta.ensayo.20261216b";
var CAPTURES = "/tmp/ensayo-capturas";
var NOTE = "Ensayo integral Xenia 20261216 - datos ficticios";
var step = "preflight";
var page;
var browser;
function mark(name, details = {}) {
  step = name;
  console.log(JSON.stringify({ status: "ensayo_circuit_progress", step, ...details }));
}
async function json(context, origin, path) {
  const r = await context.request.get(origin + path, { timeout: 12e3 });
  import_strict3.default.equal(r.status(), 200);
  return r.json();
}
async function newSession(username, password) {
  const context = await browser.newContext({ locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", viewport: { width: 1440, height: 1e3 } });
  await context.route("**/*", (route) => [CONTROL, PMS].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
  const p = await context.newPage();
  p.setDefaultTimeout(2e4);
  p.setDefaultNavigationTimeout(3e4);
  page = p;
  await p.goto(CONTROL, { waitUntil: "domcontentloaded" });
  await p.locator("#username").fill(username);
  await p.locator("#password").fill(password);
  const pending = p.waitForResponse((r) => r.url() === CONTROL + "/api/login" && r.request().method() === "POST");
  await p.locator("#login-form .primary").click();
  import_strict3.default.equal((await pending).status(), 200);
  await (0, import_test3.expect)(p.locator("#workspace")).toBeVisible();
  const properties = await json(context, CONTROL, "/api/properties");
  import_strict3.default.equal(properties.length, 1);
  import_strict3.default.equal(properties[0].id, PROPERTY);
  import_strict3.default.equal(properties[0].name, "Xenia Ensayo Integral");
  import_strict3.default.equal(properties[0].status, "active");
  import_strict3.default.equal((await context.request.get(CONTROL + "/api/admin/backup-status")).status(), 403);
  return { context, p };
}
async function enterPms(p) {
  await (0, import_test3.expect)(p.locator("#property-selector")).toHaveValue(PROPERTY);
  await p.locator("#open-pms").click();
  await (0, import_test3.expect)(p).toHaveURL(PMS + "/planning");
  await (0, import_test3.expect)(p.getByTestId("xenia-pms-context")).toContainText("DATOS FICTICIOS");
  await (0, import_test3.expect)(p.getByTestId("xenia-pms-context")).toContainText("Validaci\xF3n comercial");
  const h = await json(p.context(), PMS, "/healthz");
  import_strict3.default.equal(h.revision, REVISION);
  import_strict3.default.equal(h.propertyId, PROPERTY);
  import_strict3.default.equal(h.mode, "commercial_validation");
  import_strict3.default.equal(h.readyForProduction, false);
  const installation = await json(p.context(), PMS, "/api/xenia/installation");
  import_strict3.default.equal(installation.operationsEnabled, true);
}
async function prepareTeam(p) {
  mark("native_customer_team");
  await p.locator("#team-tab").click();
  await (0, import_test3.expect)(p.locator("#team-organization")).toHaveValue(ORGANIZATION);
  for (const item of [
    { username: STAFF, name: "Recepci\xF3n del Ensayo Xenia", role: "reception", password: process.env.ENSAYO_STAFF_PASSWORD },
    { username: VIEWER, name: "Consulta del Ensayo Xenia", role: "viewer", password: process.env.ENSAYO_VIEWER_PASSWORD }
  ]) {
    const users = await json(p.context(), CONTROL, `/api/organizations/${ORGANIZATION}/users`);
    const existing = users.filter((u) => u.username === item.username);
    import_strict3.default.ok(existing.length <= 1);
    if (existing.length) {
      import_strict3.default.equal(existing[0].active, true);
      import_strict3.default.equal(existing[0].isAdministrator, false);
      import_strict3.default.equal(existing[0].properties.length, 1);
      import_strict3.default.equal(existing[0].properties[0].propertyId, PROPERTY);
      import_strict3.default.equal(existing[0].properties[0].role, item.role);
      continue;
    }
    await (0, import_test3.expect)(p.locator("#team-user-form .primary")).toBeEnabled();
    await p.locator("#team-name").fill(item.name);
    await p.locator("#team-username").fill(item.username);
    await p.locator("#team-password").fill(item.password);
    await p.locator("#team-role").selectOption(item.role);
    const choices = p.locator("#team-property-options input");
    import_strict3.default.equal(await choices.count(), 1);
    await p.locator(`#team-property-options input[value="${PROPERTY}"]`).check();
    const pending = p.waitForResponse((r) => new URL(r.url()).pathname === `/api/organizations/${ORGANIZATION}/users` && r.request().method() === "POST");
    await p.locator("#team-user-form .primary").click();
    import_strict3.default.equal((await pending).status(), 201);
    await (0, import_test3.expect)(p.locator("#team-user-form .primary")).toBeEnabled();
    await (0, import_test3.expect)(p.locator("#team-list")).toContainText(item.username);
  }
  await p.reload();
  await p.locator("#team-tab").click();
  await (0, import_test3.expect)(p.locator("#team-list")).toContainText(STAFF);
  await (0, import_test3.expect)(p.locator("#team-list")).toContainText(VIEWER);
  mark("customer_team_verified", { roles: ["reception", "viewer"], onePropertyOnly: true, nativeForms: true });
}
async function configure(p) {
  const context = p.context();
  const types = await json(context, PMS, "/api/room-types");
  if (types.length === 0) {
    mark("native_room_and_rate_forms");
    await exerciseNativeCustomerConfiguration(p, PMS, CAPTURES);
  }
  const [savedTypes, rooms, rates] = await Promise.all(["/api/room-types", "/api/rooms", "/api/rate-plans"].map((path) => json(context, PMS, path)));
  import_strict3.default.equal(savedTypes.length, 1);
  import_strict3.default.equal(savedTypes[0].code, "CN");
  import_strict3.default.equal(rooms.length, 2);
  import_strict3.default.deepEqual(rooms.map((r) => r.roomNumber).sort(), ["C-201", "C-202"]);
  import_strict3.default.equal(rates.length, 1);
  import_strict3.default.equal(rates[0].name, "Tarifa Costa");
  import_strict3.default.equal(Number(rates[0].baseRate), 5e4);
  const reception = await json(context, PMS, "/api/xenia/preparation/reception-cash");
  if (reception === null) {
    mark("native_reception_and_consumption_forms");
    await exerciseReceptionPreparation(p, PMS, CAPTURES);
  }
  import_strict3.default.deepEqual(await json(context, PMS, "/api/xenia/preparation/reception-cash"), { areaLabel: "Recepci\xF3n Costa Norte", shiftsPerDay: 3 });
  const concepts = await json(context, PMS, "/api/charge-types/all");
  import_strict3.default.equal(concepts.length, 1);
  import_strict3.default.equal(concepts[0].label, "Agua Costa Norte");
  import_strict3.default.equal(Number(concepts[0].defaultAmount), 1100.25);
  mark("native_configuration_verified", { roomTypes: 1, rooms: 2, rate: 5e4, shiftsPerDay: 3, conceptAmount: 1100.25, persistedAfterReload: true });
}
async function operate(p) {
  const context = p.context(), request = context.request, headers = { Origin: PMS };
  const actor = await json(context, PMS, "/api/auth/me");
  import_strict3.default.equal(actor.username, STAFF);
  const actorName = actor.fullName || actor.username;
  import_strict3.default.equal((await request.post(PMS + "/api/room-types", { headers, data: { code: "NO", name: "No autorizado" } })).status(), 403);
  import_strict3.default.equal((await request.patch(PMS + "/api/xenia/preparation/reception-cash", { headers, data: { areaLabel: "No autorizado", shiftsPerDay: 1 } })).status(), 403);
  mark("reception_configuration_permissions_verified");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(/* @__PURE__ */ new Date());
  const tomorrow = new Date((/* @__PURE__ */ new Date(today + "T12:00:00Z")).getTime() + 864e5).toISOString().slice(0, 10);
  const initialReservations = await json(context, PMS, "/api/reservations");
  import_strict3.default.equal(initialReservations.length, 0, "Resume from observed trial state; never create a second trial reservation blindly");
  mark("native_guest_form");
  await p.goto(PMS + "/guests");
  await p.getByTestId("button-new-guest").click();
  const guestDialog = p.getByRole("dialog", { name: "Nuevo Hu\xE9sped", exact: true });
  await guestDialog.getByTestId("input-last-name").fill("Prueba Xenia");
  await guestDialog.getByTestId("input-first-name").fill("Hu\xE9sped Ficticio");
  const guestPending = p.waitForResponse((r) => new URL(r.url()).pathname === "/api/guests" && r.request().method() === "POST");
  await guestDialog.getByTestId("button-submit-guest").click();
  const guestResponse = await guestPending;
  import_strict3.default.equal(guestResponse.status(), 201);
  const guest = await guestResponse.json();
  await (0, import_test3.expect)(guestDialog).toBeHidden();
  mark("native_reservation_form");
  await p.goto(PMS + "/reservations");
  await p.getByTestId("button-new-reservation").click();
  const reservationDialog = p.getByRole("dialog", { name: "Nueva Reserva", exact: true });
  await reservationDialog.getByTestId("input-search-guest").fill("Prueba Xenia");
  await reservationDialog.getByTestId("guest-result-" + guest.id).click();
  await reservationDialog.getByTestId("input-check-in").fill(today);
  await reservationDialog.getByTestId("input-check-out").fill(tomorrow);
  await reservationDialog.getByTestId("select-room-type").click();
  await p.getByRole("option", { name: "Doble Costa", exact: true }).click();
  await reservationDialog.getByTestId("select-room").click();
  await p.getByRole("option", { name: "Hab. C-201", exact: true }).click();
  await reservationDialog.getByTestId("input-num-guests").fill("1");
  await reservationDialog.getByTestId("select-rate-plan").click();
  await p.getByRole("option", { name: /Tarifa Costa/ }).click();
  await reservationDialog.getByTestId("input-reservation-notes").fill(NOTE);
  const reservedPending = p.waitForResponse((r) => new URL(r.url()).pathname === "/api/reservations" && r.request().method() === "POST");
  await reservationDialog.getByTestId("button-submit-reservation").click();
  const reservedResponse = await reservedPending;
  import_strict3.default.equal(reservedResponse.status(), 201);
  const reservation = await reservedResponse.json();
  import_strict3.default.equal(reservation.guestId, guest.id);
  import_strict3.default.equal(Number(reservation.totalRoomAmount), 5e4);
  import_strict3.default.equal(reservation.status, "confirmed");
  await (0, import_test3.expect)(reservationDialog).toBeHidden();
  mark("native_reservation_verified", { reservationId: reservation.id, roomAmount: 5e4, guestCreatedUsingForm: true });
  await p.goto(PMS + "/cash-register");
  const previousShift = await json(context, PMS, "/api/cash/shifts/current?area=reception");
  import_strict3.default.ok(!previousShift?.id, "Inspect an existing shift before continuing");
  await p.getByTestId("btn-open-shift-reception").click();
  await p.getByTestId("btn-turno-tipo-ma\xF1ana-reception").click();
  await p.getByTestId("select-opened-by-reception").click();
  await p.getByRole("option", { name: actorName, exact: true }).click();
  await p.getByTestId("input-opening-fund-reception").fill("10000");
  const openedPending = p.waitForResponse((r) => new URL(r.url()).pathname === "/api/cash/shifts/open" && r.request().method() === "POST");
  await p.getByTestId("btn-confirm-open-shift-reception").click();
  const openedResponse = await openedPending;
  import_strict3.default.equal(openedResponse.status(), 201);
  const shift = await openedResponse.json();
  import_strict3.default.equal(shift.openedBy, STAFF);
  import_strict3.default.equal((await request.post(PMS + "/api/cash/shifts/open", { headers, data: openedResponse.request().postDataJSON() })).status(), 200);
  mark("native_reception_shift_verified", { shiftId: shift.id, openingFund: 1e4, identicalRetry: "replayed" });
  await p.goto(PMS + "/check-in");
  await p.getByTestId("button-checkin-" + reservation.id).click();
  const checkInPending = p.waitForResponse((r) => new URL(r.url()).pathname === `/api/reservations/${reservation.id}/check-in` && r.request().method() === "POST");
  await p.getByTestId("button-confirm-checkin").click();
  import_strict3.default.equal((await checkInPending).status(), 200);
  import_strict3.default.equal((await json(context, PMS, "/api/reservations/" + reservation.id)).status, "checked_in");
  mark("native_checkin_verified");
  await p.goto(PMS + "/reservations");
  await p.getByTestId("button-filter-all").click();
  await p.getByTestId("reservation-row-" + reservation.id).click();
  await p.getByRole("tab", { name: "Folio", exact: true }).click();
  await p.getByTestId("button-add-charge").click();
  await p.getByTestId("select-charge-preset").click();
  await p.getByRole("option", { name: "Agua Costa Norte", exact: true }).click();
  const chargePending = p.waitForResponse((r) => new URL(r.url()).pathname === "/api/charges" && r.request().method() === "POST");
  await p.getByTestId("button-confirm-charge").click();
  const chargeResponse = await chargePending;
  import_strict3.default.equal(chargeResponse.status(), 201);
  const charge = await chargeResponse.json();
  const chargeBody = chargeResponse.request().postDataJSON();
  import_strict3.default.equal((await request.post(PMS + "/api/charges", { headers, data: chargeBody })).status(), 200);
  import_strict3.default.equal((await request.post(PMS + "/api/charges", { headers, data: { ...chargeBody, amount: "2000" } })).status(), 409);
  const expected = 51100.25;
  const folioPath = `/api/reservations/${reservation.id}/folio`;
  import_strict3.default.equal(Number((await json(context, PMS, folioPath)).balance), expected);
  import_strict3.default.equal((await request.post(PMS + `/api/reservations/${reservation.id}/check-out`, { headers, data: { requireSettled: true } })).status(), 409);
  import_strict3.default.equal((await request.post(PMS + `/api/reservations/${reservation.id}/check-out`, { headers, data: { forceCheckout: true } })).status(), 400);
  mark("native_consumption_and_balance_guards_verified", { chargeId: charge.id, amount: 1100.25, balance: expected, conflictingRetry: "rejected" });
  await p.getByTestId("button-add-payment").click();
  await p.getByTestId("input-payment-amount-0").fill(expected.toFixed(2));
  const paymentPending = p.waitForResponse((r) => new URL(r.url()).pathname === "/api/payments" && r.request().method() === "POST");
  await p.getByTestId("button-confirm-payment").click();
  const paymentResponse = await paymentPending;
  import_strict3.default.equal(paymentResponse.status(), 201);
  const payment = await paymentResponse.json();
  const paymentBody = paymentResponse.request().postDataJSON();
  import_strict3.default.equal(paymentBody.method, "efectivo");
  import_strict3.default.equal(paymentBody.reservationId, reservation.id);
  import_strict3.default.equal((await request.post(PMS + "/api/payments", { headers, data: paymentBody })).status(), 200);
  import_strict3.default.equal((await request.post(PMS + "/api/payments", { headers, data: { ...paymentBody, amount: "1" } })).status(), 409);
  import_strict3.default.equal((await request.post(PMS + "/api/payments", { headers, data: { ...paymentBody, method: "mercadopago" } })).status(), 400);
  import_strict3.default.equal(Number((await json(context, PMS, folioPath)).balance), 0);
  await p.screenshot({ path: CAPTURES + "/folio-pagado.png" });
  mark("native_manual_payment_verified", { paymentId: payment.id, amount: expected, balance: 0, identicalRetry: "replayed", providerCalls: 0 });
  await p.getByTestId("button-early-checkout").click();
  const checkoutPending = p.waitForResponse((r) => new URL(r.url()).pathname === `/api/reservations/${reservation.id}/check-out` && r.request().method() === "POST");
  await p.getByTestId("button-confirm-xenia-qa-checkout").click();
  import_strict3.default.equal((await checkoutPending).status(), 200);
  import_strict3.default.equal((await json(context, PMS, "/api/reservations/" + reservation.id)).status, "checked_out");
  import_strict3.default.equal(Number((await json(context, PMS, folioPath)).balance), 0);
  mark("native_checkout_verified", { reservationId: reservation.id, balance: 0 });
  await p.goto(PMS + "/cash-register");
  await p.getByTestId("btn-close-shift-header-reception").click();
  await p.getByText("Billetes $1.000", { exact: true }).locator("..").locator("input").fill("61");
  await p.getByText("Monedas ($)", { exact: true }).locator("..").locator("input").fill("100.25");
  await p.getByTestId("select-closed-by-reception").click();
  await p.getByRole("option", { name: actorName, exact: true }).click();
  const closingPending = p.waitForResponse((r) => new URL(r.url()).pathname === `/api/cash/shifts/${shift.id}/close` && r.request().method() === "POST");
  await p.getByTestId("btn-confirm-close-shift-reception").click();
  const closingResponse = await closingPending;
  import_strict3.default.equal(closingResponse.status(), 200);
  const closing = await closingResponse.json();
  import_strict3.default.equal(Number(closing.summary.totalCash), 61100.25);
  import_strict3.default.equal(Number(closing.summary.totalTransfer), 0);
  import_strict3.default.equal(Number(closing.summary.totalGeneral), 61100.25);
  import_strict3.default.equal(closing.shift.closedBy, STAFF);
  import_strict3.default.equal(Number(closingResponse.request().postDataJSON().efectivoContado) - Number(closing.summary.totalCash), 0);
  await (0, import_test3.expect)(p.getByTestId("validation-cash-reconciliation")).toContainText("Efectivo esperado");
  await (0, import_test3.expect)(p.getByRole("dialog", { name: "Resumen de Cierre" })).toContainText("FONDOS Y COBROS NETOS");
  await p.screenshot({ path: CAPTURES + "/cierre-conciliado.png" });
  mark("native_cash_reconciliation_verified", { openingFund: 1e4, netReceipts: expected, countedCash: 61100.25, difference: 0, shiftId: shift.id });
}
async function checkViewer() {
  mark("viewer_session");
  const { context, p } = await newSession(VIEWER, process.env.ENSAYO_VIEWER_PASSWORD);
  await enterPms(p);
  await p.goto(PMS + "/rooms");
  await (0, import_test3.expect)(p.getByTestId("button-new-room")).toHaveCount(0);
  await (0, import_test3.expect)(p.getByTestId("button-new-room-type")).toHaveCount(0);
  for (const path of ["/api/room-types", "/api/charges", "/api/payments", "/api/cash/shifts/open"])
    import_strict3.default.equal((await context.request.post(PMS + path, { headers: { Origin: PMS }, data: {} })).status(), 403);
  import_strict3.default.equal((await context.request.get(PMS + "/api/xenia/backup/status")).status(), 403);
  const reservations = await json(context, PMS, "/api/reservations");
  import_strict3.default.equal(reservations.length, 1);
  import_strict3.default.equal(reservations[0].notes, NOTE);
  import_strict3.default.equal(reservations[0].status, "checked_out");
  mark("viewer_permissions_verified", { canReadTrialReservation: true, operationalWritesDenied: true, configurationWritesDenied: true });
  await context.close();
}
(async () => {
  import_strict3.default.equal(process.env.ENSAYO_AUTHORIZATION, "XENIA_ENSAYO_20261215");
  import_strict3.default.equal(process.env.RAILWAY_SERVICE_NAME, "xenia-ensayo-validacion-20261216");
  for (const name of ["ENSAYO_PASSWORD", "ENSAYO_STAFF_PASSWORD", "ENSAYO_VIEWER_PASSWORD"]) import_strict3.default.ok((process.env[name] || "").length >= 32);
  for (const name of ["OWNER_USERNAME", "OWNER_PASSWORD", "DATABASE_URL", "CONTROL_DATABASE_URL"]) import_strict3.default.ok(!process.env[name], "No owner or database credentials belong in this runner");
  const phase = process.env.ENSAYO_PHASE || "team";
  import_strict3.default.ok(["team", "configure", "operate"].includes(phase));
  const h = await fetch(PRIVATE + "/healthz", { signal: AbortSignal.timeout(8e3) });
  import_strict3.default.equal(h.status, 200);
  const health = await h.json();
  import_strict3.default.equal(health.propertyId, PROPERTY);
  import_strict3.default.equal(health.revision, REVISION);
  import_strict3.default.equal(health.mode, "commercial_validation");
  import_strict3.default.equal(health.readyForProduction, false);
  await (0, import_promises3.mkdir)(CAPTURES, { recursive: true });
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  browser = await import_test3.chromium.launch({ headless: true, executablePath: "/usr/bin/chromium", ...proxy ? { proxy: { server: proxy } } : {}, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  mark("customer_admin_session", { phase });
  const admin = await newSession(ADMIN, process.env.ENSAYO_PASSWORD);
  if (phase === "team") await prepareTeam(admin.p);
  if (phase === "configure") {
    await enterPms(admin.p);
    await configure(admin.p);
  }
  if (phase === "operate") {
    await admin.context.close();
    mark("reception_session");
    const staff = await newSession(STAFF, process.env.ENSAYO_STAFF_PASSWORD);
    await enterPms(staff.p);
    await operate(staff.p);
    await staff.context.close();
    await checkViewer();
  } else await admin.context.close();
  console.log(JSON.stringify({ status: "xenia_ensayo_phase_verified", phase, propertyId: PROPERTY, revision: REVISION, providerCalls: 0, productionReady: false, nativePanel: true }));
})().catch(async (error) => {
  const code = String(error?.message || "").match(/\b(?:net::ERR_[A-Z0-9_]+|ECONN[A-Z]+|ENOTFOUND)\b/)?.[0] || "check_failed";
  const visible = page && !page.isClosed() ? await page.locator("[data-testid]").evaluateAll((nodes) => nodes.filter((n) => n.getClientRects().length).map((n) => n.getAttribute("data-testid")).slice(0, 35)).catch(() => []) : [];
  console.log(JSON.stringify({ status: "xenia_ensayo_circuit_needs_attention", step, code, visibleTestIds: visible }));
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
});
