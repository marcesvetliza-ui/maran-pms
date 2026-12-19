// QA-only bundle of the shared native acceptance helper at e36c8b40a531d141b20d6873558d5c7ace50c902.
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

// ../xenia-operational-modules-20261219/live-modules-entry.ts
var import_strict2 = __toESM(require("node:assert/strict"));
var import_node_crypto2 = require("node:crypto");
var import_test2 = require("@playwright/test");

// server/xenia-pms/operational-modules.acceptance.ts
var import_strict = __toESM(require("node:assert/strict"), 1);
var import_node_crypto = require("node:crypto");
var import_node_fs = require("node:fs");
var import_test = require("@playwright/test");
async function exerciseOperationalModules(admin, reception, origin, roomId, captureDir, taskOrigin = "checkout") {
  const request = admin.context().request, headers = { Origin: origin };
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(/* @__PURE__ */ new Date());
  const send = async (method, path, data, status) => {
    const r = await request[method](origin + path, { headers, timeout: 12e3, ...method === "get" ? {} : { data } });
    import_strict.default.equal(r.status(), status, path + ": " + (await r.text()).slice(0, 800));
    return status === 204 ? null : r.json();
  };
  const rooms = await send("get", "/api/rooms", void 0, 200), room = rooms.find((r) => r.id === roomId);
  import_strict.default.ok(room);
  const worker = await send("post", "/api/housekeeping/staff", { fullName: "Operaria de ensayo " + (0, import_node_crypto.randomUUID)().slice(0, 8), kind: "permanent", date: day }, 201);
  await send("put", `/api/housekeeping/availability/${worker.id}/${day}`, { status: "working", shift: "morning", startTime: "08:00", endTime: "16:00", notes: "Jornada ficticia" }, 200);
  await send("patch", `/api/housekeeping/room/${roomId}/status`, { status: "dirty", expectedStatus: room.status, reason: "Ensayo de limpieza" }, 200);
  const pending = await send("get", "/api/housekeeping?date=" + day, void 0, 200);
  const inherited = taskOrigin === "checkout" ? pending.find((t) => t.roomId === roomId && t.taskType === "checkout_clean" && t.status === "pending") : await send("post", "/api/housekeeping", { roomId, taskType: "checkout_clean", priority: "normal", scheduledDate: day, notes: "Tarea ficticia del circuito publicado" }, 201);
  import_strict.default.ok(inherited, "The selected task origin must supply the expected cleaning task");
  import_strict.default.equal((await request.post(origin + "/api/housekeeping", { headers, data: { roomId, taskType: "checkout_clean", priority: "normal", scheduledDate: day } })).status(), 409);
  const task = await send("post", "/api/housekeeping/assign", { roomId, date: day, assignedTo: worker.id }, 200);
  import_strict.default.equal(task.id, inherited.id);
  import_strict.default.equal((await reception.context().request.post(origin + "/api/housekeeping", { headers, data: { roomId, scheduledDate: day } })).status(), 403);
  import_strict.default.equal((await reception.context().request.get(origin + "/api/housekeeping/staff")).status(), 403);
  const planning = await send("get", "/api/housekeeping/planning?date=" + day, void 0, 200);
  import_strict.default.ok(planning.rooms.some((r) => r.roomId === roomId || r.id === roomId));
  import_strict.default.equal((await request.put(origin + `/api/housekeeping/availability/${worker.id}/${day}`, { headers, data: { status: "working", shift: "morning", startTime: "08:00", endTime: "08:00", notes: "" } })).status(), 400);
  await admin.goto(origin + "/housekeeping");
  await (0, import_test.expect)(admin.getByRole("heading", { name: "Housekeeping", exact: true })).toBeVisible();
  await (0, import_test.expect)(admin.getByRole("link", { name: "Housekeeping", exact: true })).toBeVisible();
  if (captureDir) {
    (0, import_node_fs.mkdirSync)(captureDir, { recursive: true });
    await admin.screenshot({ path: captureDir + "/housekeeping-native.png", fullPage: true });
  }
  await admin.getByTestId("button-toggle-mobile-view").click();
  const start = admin.waitForResponse((r) => new URL(r.url()).pathname === `/api/housekeeping/${task.id}/start` && r.request().method() === "POST");
  await admin.getByTestId("button-start-task-" + task.id).click();
  await admin.getByTestId("button-confirm-action").click();
  import_strict.default.equal((await start).status(), 200);
  const first = await send("get", "/api/housekeeping/" + task.id, void 0, 200);
  import_strict.default.equal(first.status, "in_progress");
  const replay = await send("post", `/api/housekeeping/${task.id}/start`, {}, 200);
  import_strict.default.equal(replay.startedAt, first.startedAt);
  const complete = admin.waitForResponse((r) => new URL(r.url()).pathname === `/api/housekeeping/${task.id}/complete` && r.request().method() === "POST");
  await admin.getByTestId("button-complete-task-" + task.id).click();
  await admin.getByTestId("button-confirm-action").click();
  import_strict.default.equal((await complete).status(), 200);
  const inspected = admin.waitForResponse((r) => new URL(r.url()).pathname === `/api/housekeeping/${task.id}/inspect` && r.request().method() === "POST");
  await admin.getByTestId("button-inspect-task-" + task.id).click();
  await admin.getByTestId("button-confirm-action").click();
  import_strict.default.equal((await inspected).status(), 200);
  import_strict.default.equal((await send("get", "/api/housekeeping/" + task.id, void 0, 200)).status, "inspected");
  const futureDay = new Date((/* @__PURE__ */ new Date(day + "T12:00:00Z")).getTime() + 2 * 864e5).toISOString().slice(0, 10);
  const futureTask = await send("post", "/api/housekeeping", { roomId, taskType: "deep_clean", priority: "normal", scheduledDate: futureDay, assignedTo: worker.id }, 201);
  import_strict.default.equal((await request.post(origin + `/api/housekeeping/${futureTask.id}/start`, { headers, data: {} })).status(), 409);
  console.log("operational-modules: " + taskOrigin + " task, assignment and native cleaning confirmations verified");
  const loanItem = await send("post", "/api/loan-items", { name: "Elemento ficticio " + (0, import_node_crypto.randomUUID)().slice(0, 6), totalQuantity: 1 }, 200);
  const loan = await send("post", "/api/item-loans", { loanItemId: loanItem.id, roomNumber: room.roomNumber, quantity: 1 }, 200);
  await send("patch", `/api/item-loans/${loan.id}/return`, {}, 200);
  const found = await send("post", "/api/lost-found", { description: "Objeto ficticio del ensayo", category: "otro", location: "Recepci\xF3n", foundDate: day, foundBy: "Personal de ensayo", status: "en_custodia" }, 200);
  await send("patch", `/api/lost-found/${found.id}/status`, { status: "contactado" }, 200);
  await send("post", "/api/safe-box-openings", { roomId, date: day, openedBy: "Operador ficticio", requestedBy: "Ensayo" }, 201);
  import_strict.default.ok(Array.isArray(await send("get", "/api/housekeeping/inventory", void 0, 200)));
  await admin.goto(origin + "/maintenance");
  await (0, import_test.expect)(admin.getByRole("heading", { name: "Mantenimiento", exact: true })).toBeVisible();
  await admin.getByRole("tab", { name: "Equipos e instalaciones", exact: true }).click();
  const equipmentName = "Equipo de ensayo " + (0, import_node_crypto.randomUUID)().slice(0, 8), technicianName = "T\xE9cnico de ensayo " + (0, import_node_crypto.randomUUID)().slice(0, 8), orderTitle = "Orden ficticia " + (0, import_node_crypto.randomUUID)().slice(0, 8);
  await admin.getByRole("button", { name: "Nuevo equipo", exact: true }).click();
  await admin.locator("#equipment-name").fill(equipmentName);
  await admin.locator("#equipment-location").fill("Sector ficticio");
  const equipmentSaved = admin.waitForResponse((r) => new URL(r.url()).pathname === "/api/maintenance/equipment" && r.request().method() === "POST");
  await admin.getByRole("button", { name: "Guardar ficha", exact: true }).click();
  const equipmentResponse = await equipmentSaved;
  import_strict.default.equal(equipmentResponse.status(), 201);
  const equipment = (await send("get", "/api/maintenance/equipment", void 0, 200)).find((e) => e.name === equipmentName);
  import_strict.default.ok(equipment);
  console.log("operational-modules: equipment created through its native form and read back");
  await admin.getByTestId("tab-staff").click();
  await admin.getByTestId("button-new-staff").click();
  await admin.getByTestId("input-staff-name").fill(technicianName);
  const staffSaved = admin.waitForResponse((r) => new URL(r.url()).pathname === "/api/maintenance/staff" && r.request().method() === "POST");
  await admin.getByTestId("button-submit-staff").click();
  const staffResponse = await staffSaved;
  import_strict.default.equal(staffResponse.status(), 201);
  const technician = (await send("get", "/api/maintenance/staff", void 0, 200)).find((s) => s.name === technicianName);
  import_strict.default.ok(technician);
  console.log("operational-modules: own operational technician created through the native form");
  await admin.getByTestId("button-new-order").click();
  await admin.getByTestId("input-order-title").fill(orderTitle);
  await admin.getByTestId("input-order-location").fill("Sector ficticio");
  const orderSaved = admin.waitForResponse((r) => new URL(r.url()).pathname === "/api/maintenance/work-orders" && r.request().method() === "POST");
  await admin.getByTestId("button-submit-order").click();
  const orderResponse = await orderSaved;
  import_strict.default.equal(orderResponse.status(), 201);
  const order = (await send("get", "/api/maintenance/work-orders", void 0, 200)).find((o) => o.title === orderTitle);
  import_strict.default.ok(order);
  console.log("operational-modules: native work order persisted");
  await send("put", `/api/maintenance/work-orders/${order.id}/equipment`, { equipmentId: equipment.id }, 200);
  await admin.getByTestId("tab-orders").click();
  const assigned = admin.waitForResponse((r) => new URL(r.url()).pathname === `/api/maintenance/work-orders/${order.id}` && r.request().method() === "PATCH");
  await admin.getByTestId("select-assign-" + order.id).click();
  await admin.getByRole("option", { name: technician.name, exact: true }).click();
  import_strict.default.equal((await assigned).status(), 200);
  for (const action of ["start", "complete"]) {
    const response = admin.waitForResponse((r) => new URL(r.url()).pathname === `/api/maintenance/work-orders/${order.id}` && r.request().method() === "PATCH");
    await admin.getByTestId(`button-${action}-order-${order.id}`).click();
    import_strict.default.equal((await response).status(), 200);
  }
  const persisted = await send("get", `/api/maintenance/work-orders/${order.id}`, void 0, 200);
  import_strict.default.equal(persisted.status, "completed");
  import_strict.default.equal(persisted.assignedToId, technician.id);
  const history = await send("get", `/api/maintenance/equipment/${equipment.id}`, void 0, 200);
  import_strict.default.ok(JSON.stringify(history).includes(order.id));
  import_strict.default.ok(JSON.stringify(history).includes("order_updated"));
  const key = (0, import_node_crypto.randomUUID)(), operation = { requestId: key, title: "Solicitud vinculada de ensayo", description: "Reintento seguro", priority: "medium" };
  const linked = await send("post", `/api/maintenance/equipment/${equipment.id}/work-orders`, operation, 201);
  const repeated = await send("post", `/api/maintenance/equipment/${equipment.id}/work-orders`, operation, 201);
  import_strict.default.equal(repeated.id, linked.id);
  const block = await send("post", "/api/maintenance/blocks", { roomId, blockFrom: "2098-02-01", blockTo: "2098-02-03", blockedBy: "Ensayo", notes: "Prueba temporal" }, 201);
  import_strict.default.ok((await send("get", "/api/maintenance/blocks?roomId=" + roomId, void 0, 200)).some((b) => b.id === block.id));
  await send("delete", "/api/maintenance/blocks/" + block.id, {}, 204);
  const preventive = await send("post", "/api/maintenance/preventive", { name: "Preventiva ficticia", nextDueAt: day, frequency: "monthly", frequencyDays: 30 }, 201);
  const done = await send("post", `/api/maintenance/preventive/${preventive.id}/done`, { doneNotes: "Comprobaci\xF3n del ensayo" }, 200);
  import_strict.default.equal(Number(done.last_overdue_days), 0);
  const grouped = await send("post", "/api/maintenance/preventive/rooms", { name: "Preventiva por habitaci\xF3n " + (0, import_node_crypto.randomUUID)().slice(0, 6), intervalMonths: 1 }, 201);
  await send("post", `/api/maintenance/preventive/${grouped.id}/rooms/${roomId}/done`, { notes: "Comprobaci\xF3n por habitaci\xF3n" }, 201);
  const preventiveHistory = await send("get", `/api/maintenance/preventive/${grouped.id}/rooms/${roomId}/history`, void 0, 200);
  import_strict.default.equal(preventiveHistory.length, 1);
  import_strict.default.equal(preventiveHistory[0].notes, "Comprobaci\xF3n por habitaci\xF3n");
  import_strict.default.equal(preventiveHistory[0].performed_at, day);
  import_strict.default.equal((await reception.context().request.post(origin + "/api/maintenance/equipment", { headers, data: { name: "No autorizado", location: "Ensayo" } })).status(), 403);
  for (const path of ["/api/restaurant/tables", "/api/spa/services", "/api/events", "/api/reports/kpis"]) import_strict.default.equal((await request.get(origin + path)).status(), 403, path);
  const proof = { taskOrigin, housekeepingNativeStartCompleteInspect: true, assignmentAndAvailability: true, retriesPreserveStart: true, loansLostFoundSafeBox: true, inventoryRead: true, maintenanceNativeEquipmentTechnicianOrder: true, equipmentHistory: true, linkedOrderRetry: true, roomBlockRemoved: true, preventiveGeneralAndPerRoom: true, receptionLimits: true, otherModulesBlocked: true, providersCalled: 0 };
  if (captureDir) {
    await admin.screenshot({ path: captureDir + "/maintenance-native.png", fullPage: true });
    (0, import_node_fs.writeFileSync)(captureDir + "/operational-modules.json", JSON.stringify(proof, null, 2));
  }
  return proof;
}

// shared/xeniaOperationalModules.ts
var housekeeping = [
  ["GET|HEAD", /^\/api\/housekeeping(?:\/(?:inventory|preparations|planning|availability|staff(?:\/expired)?))?$/],
  ["GET|HEAD", /^\/api\/housekeeping\/(?!daily-report$)[^/]+$/],
  ["POST", /^\/api\/housekeeping(?:\/(?:bulk|assign|staff))?$/],
  ["PATCH|DELETE", /^\/api\/housekeeping\/[^/]+$/],
  ["POST", /^\/api\/housekeeping\/[^/]+\/(?:start|complete|inspect|finish-turn)$/],
  ["PATCH", /^\/api\/housekeeping\/room\/[^/]+\/status$/],
  ["PUT", /^\/api\/housekeeping\/room\/[^/]+\/preparation$/],
  ["PUT", /^\/api\/housekeeping\/availability\/[^/]+\/[^/]+$/],
  ["POST", /^\/api\/housekeeping\/planning\/[^/]+\/bed-preparation$/],
  ["GET|HEAD", /^\/api\/lost-found(?:\/[^/]+|\/lookup-room\/[^/]+)?$/],
  ["POST", /^\/api\/lost-found$/],
  ["PATCH", /^\/api\/lost-found\/[^/]+(?:\/status)?$/],
  ["GET|HEAD|POST", /^\/api\/(?:safe-box-openings|loan-items|item-loans)$/],
  ["PATCH|DELETE", /^\/api\/loan-items\/[^/]+$/],
  ["PATCH", /^\/api\/item-loans\/[^/]+\/return$/]
];
var maintenance = [
  ["GET|HEAD", /^\/api\/maintenance\/(?:request-rooms|dashboard|system-users|staff(?:\/[^/]+)?|work-orders(?:\/[^/]+(?:\/equipment)?)?|equipment(?:\/[^/]+)?|preventive(?:\/[^/]+\/rooms(?:\/[^/]+\/history)?)?)$/],
  ["POST", /^\/api\/maintenance\/(?:staff|work-orders|equipment|equipment\/[^/]+\/work-orders|preventive(?:\/rooms|\/[^/]+\/done|\/[^/]+\/rooms\/[^/]+\/done)?)$/],
  ["PATCH|DELETE", /^\/api\/maintenance\/(?:staff|work-orders|preventive)\/[^/]+$/],
  ["PATCH|DELETE", /^\/api\/maintenance\/preventive\/[^/]+\/rooms$/],
  ["PUT", /^\/api\/maintenance\/(?:equipment\/[^/]+|work-orders\/[^/]+\/equipment)$/]
];
var matches = (rules, method, path) => rules.some(([methods, re]) => methods.split("|").includes(method) && re.test(path));
function operationalModuleRequest(method, path) {
  if (path === "/api/housekeeping/daily-report") return void 0;
  if (matches(housekeeping, method, path)) return "housekeeping";
  if (matches(maintenance, method, path)) return "maintenance";
}
function operationalBlockWrite(method, path) {
  return method === "POST" && path === "/api/maintenance/blocks" || ["PATCH", "DELETE"].includes(method) && /^\/api\/maintenance\/blocks\/[^/]+$/.test(path);
}

// ../xenia-operational-modules-20261219/live-modules-entry.ts
var CONTROL = "https://app.xeniapms.com";
var PMS = "https://ensayo.qa.xeniapms.com";
var PROPERTY = "d779ecbf-b470-45e3-999f-102b1e3d7c98";
var REVISION = process.env.ENSAYO_EXPECTED_PMS_REVISION;
var CONTROL_REVISION = "04f4ce52d97a569786fdd71f9265a75afb35bac9";
var browser;
var step = "guard";
var fixtureRoomId;
var actors = [];
var redact = (text) => ["ENSAYO_PASSWORD", "ENSAYO_STAFF_PASSWORD", "ENSAYO_VIEWER_PASSWORD"].reduce((s, k) => process.env[k] ? s.replaceAll(process.env[k], "[redacted]") : s, text);
async function read(context, origin, path) {
  import_strict2.default.ok([CONTROL, PMS].includes(origin));
  import_strict2.default.ok(path.startsWith("/") && !path.startsWith("//"));
  const r = await context.request.get(origin + path, { timeout: 12e3 });
  import_strict2.default.equal(r.status(), 200, "read " + path + " status " + r.status());
  return r.json();
}
async function closeActor(actor) {
  if (actor.entered) {
    import_strict2.default.equal((await actor.context.request.post(PMS + "/api/auth/logout", { headers: { Origin: PMS }, data: {}, timeout: 8e3 })).status(), 200);
    actor.entered = false;
  }
  if (actor.loggedIn) {
    const s = await read(actor.context, CONTROL, "/api/session");
    import_strict2.default.equal(s.user.username, actor.username);
    import_strict2.default.equal(s.user.platformAdmin, false);
    import_strict2.default.equal((await actor.context.request.post(CONTROL + "/api/logout", { headers: { Origin: CONTROL, "X-CSRF-Token": s.csrfToken }, data: {}, timeout: 8e3 })).status(), 200);
    actor.loggedIn = false;
  }
  import_strict2.default.equal((await actor.context.request.get(PMS + "/api/auth/me", { timeout: 8e3 })).status(), 401);
}
async function login(names, password, role) {
  const context = await browser.newContext({ locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", viewport: { width: 1440, height: 1e3 } });
  await context.route("**/*", (route) => {
    const request = route.request(), u = new URL(request.url());
    const origin = [CONTROL, PMS].includes(u.origin) && !u.username && !u.password;
    const write = u.origin === CONTROL && request.method() === "POST" && ["/api/login", "/api/logout"].includes(u.pathname) || u.origin === PMS && (request.method() === "POST" && ["/api/auth/logout", "/api/rooms"].includes(u.pathname) || !!operationalModuleRequest(request.method(), u.pathname) || operationalBlockWrite(request.method(), u.pathname));
    return origin && (["GET", "HEAD", "OPTIONS"].includes(request.method()) || write) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12e3);
  page.setDefaultNavigationTimeout(2e4);
  const wait = page.waitForResponse.bind(page);
  page.waitForResponse = ((...args) => {
    const promise = wait(...args);
    promise.catch(() => {
    });
    return promise;
  });
  const actor = { context, page, username: "", loggedIn: false, entered: false };
  actors.push(actor);
  let identity;
  for (const name of names) {
    await page.goto(CONTROL, { waitUntil: "domcontentloaded" });
    await page.locator("#username").fill(name);
    await page.locator("#password").fill(password);
    const pending = page.waitForResponse((r2) => r2.url() === CONTROL + "/api/login" && r2.request().method() === "POST");
    await page.locator("#login-form .primary").click();
    const r = await pending;
    if (r.status() === 401) continue;
    import_strict2.default.equal(r.status(), 200, "synthetic_login_status");
    actor.username = name;
    actor.loggedIn = true;
    identity = await r.json();
    break;
  }
  import_strict2.default.ok(identity, "scoped_synthetic_credentials_need_attention");
  import_strict2.default.equal(identity.user.platformAdmin, false);
  await (0, import_test2.expect)(page.locator("#workspace")).toBeVisible();
  const properties = await read(context, CONTROL, "/api/properties");
  import_strict2.default.equal(properties.length, 1);
  import_strict2.default.equal(properties[0].id, PROPERTY);
  import_strict2.default.equal(properties[0].status, "active");
  await (0, import_test2.expect)(page.locator("#property-selector")).toHaveValue(PROPERTY);
  await page.locator("#open-pms").click();
  await (0, import_test2.expect)(page).toHaveURL(PMS + "/planning");
  actor.entered = true;
  await (0, import_test2.expect)(page.getByTestId("xenia-pms-context")).toContainText("DATOS FICTICIOS");
  const who = await read(context, PMS, "/api/auth/me");
  import_strict2.default.equal(who.username, "xenia." + identity.user.id);
  import_strict2.default.equal(who.role, role);
  import_strict2.default.equal((await context.request.get(CONTROL + "/api/admin/backup-status", { timeout: 8e3 })).status(), 403);
  return actor;
}
async function run() {
  if (process.env.ENSAYO_OPERATIONAL_ACCESS_ENABLED !== "true") {
    console.log(JSON.stringify({ status: "ensayo_operational_modules_disabled" }));
    return;
  }
  import_strict2.default.equal(process.env.ENSAYO_AUTHORIZATION, "ISOLATED_OPERATIONAL_MODULES_20261219");
  import_strict2.default.equal(process.env.ENSAYO_PHASE, "operational_modules");
  import_strict2.default.equal(process.env.RAILWAY_SERVICE_ID, "4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62");
  import_strict2.default.equal(process.env.RAILWAY_PROJECT_ID, "04d6392e-514a-4a35-963e-1322c0671eb7");
  import_strict2.default.equal(process.env.RAILWAY_ENVIRONMENT_ID, "4d702160-f43b-4fb4-b47d-d5531cfae523");
  import_strict2.default.match(REVISION, /^[a-f0-9]{40}$/);
  const deadline = Date.parse(process.env.ENSAYO_ACCESS_VALID_UNTIL || "");
  import_strict2.default.ok(deadline > Date.now() && deadline - Date.now() <= 25 * 60 * 1e3);
  for (const [key, value] of Object.entries(process.env)) if (value && (/^(OWNER_|XENIA_INITIAL_ADMIN_)/.test(key) || /(^|_)DATABASE_URL$/.test(key) || /^(PGPASSWORD|POSTGRES_PASSWORD|OPENAI_API_KEY|ANTHROPIC_API_KEY|RESEND_API_KEY)$/.test(key))) throw Error("broad_credentials");
  import_strict2.default.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, "0");
  for (const key of ["ENSAYO_PASSWORD", "ENSAYO_STAFF_PASSWORD", "ENSAYO_VIEWER_PASSWORD"]) import_strict2.default.ok(process.env[key].length >= 32);
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  browser = await import_test2.chromium.launch({ headless: true, executablePath: "/usr/bin/chromium", ...proxy ? { proxy: { server: proxy } } : {}, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const probe = await browser.newContext();
  try {
    step = "health";
    const health = await read(probe, PMS, "/healthz");
    import_strict2.default.equal(health.revision, REVISION);
    import_strict2.default.equal(health.propertyId, PROPERTY);
    import_strict2.default.equal(health.mode, "commercial_validation");
    import_strict2.default.equal(health.readyForProduction, false);
    for (const capability of ["commercialAccounts", "housekeepingDailyReport", "housekeeping", "maintenance"]) import_strict2.default.equal(health.capabilities[capability], true);
    import_strict2.default.equal((await read(probe, CONTROL, "/healthz")).revision, CONTROL_REVISION);
  } finally {
    await probe.close();
  }
  step = "admin_sso";
  const admin = await login(["admin.ensayo.20261216"], process.env.ENSAYO_PASSWORD, "admin");
  step = "reception_sso";
  const reception = await login(["recepcion.ensayo.20261216b", "recepcion.ensayo.20261216"], process.env.ENSAYO_STAFF_PASSWORD, "reception");
  step = "isolated_room";
  const types = await read(admin.context, PMS, "/api/room-types");
  import_strict2.default.ok(types.length > 0);
  const number = "OPS-" + (0, import_node_crypto2.randomUUID)().slice(0, 8);
  const created = await admin.context.request.post(PMS + "/api/rooms", { headers: { Origin: PMS }, data: { roomNumber: number, roomTypeId: types[0].id, floor: 9, status: "available", bedConfig: "matrimonial", allowedBedConfigs: ["matrimonial"], notes: "Habitaci\xF3n ficticia del circuito de gobernanta y mantenimiento" }, timeout: 12e3 });
  import_strict2.default.equal(created.status(), 201);
  fixtureRoomId = (await created.json()).id;
  const reservations = await read(admin.context, PMS, "/api/reservations");
  import_strict2.default.equal(reservations.some((r) => r.roomId === fixtureRoomId), false);
  step = "native_operational_modules";
  const proof = await exerciseOperationalModules(admin.page, reception.page, PMS, fixtureRoomId, void 0, "controlled_fixture");
  step = "viewer_sso";
  const viewer = await login(["consulta.ensayo.20261216b", "consulta.ensayo.20261216"], process.env.ENSAYO_VIEWER_PASSWORD, "xenia_viewer");
  for (const path of ["/api/housekeeping", "/api/maintenance/work-orders", "/api/maintenance/equipment", "/api/housekeeping/daily-report", "/api/xenia/backup/status"]) import_strict2.default.equal((await viewer.context.request.get(PMS + path, { timeout: 1e4 })).status(), 403, path);
  step = "session_close";
  for (const actor of actors) await closeActor(actor);
  console.log(JSON.stringify({ status: "xenia_ensayo_published_operational_modules_verified", revision: REVISION, controlRevision: CONTROL_REVISION, propertyId: PROPERTY, fixtureRoomId, actualPublishedOrigins: true, fixtureCreatedThroughAuthorizedApi: true, ...proof, viewerPrivilegedReadsRefused: true, rolesVerified: ["admin", "reception", "viewer"], sessionClosed: true, financialWrites: 0, providerCalls: 0, personalAccountChanges: 0, readyForProduction: false }));
}
run().catch(async (error) => {
  let sessionClosed = true;
  for (const actor of actors) try {
    await closeActor(actor);
  } catch {
    sessionClosed = false;
  }
  console.log(JSON.stringify({ status: "xenia_ensayo_published_operational_modules_needs_attention", step, fixtureRoomId, code: "check_failed", diagnostic: redact(String(error?.message || error)).slice(0, 700), sessionClosed }));
  process.exitCode = 1;
}).finally(async () => {
  for (const actor of actors) await actor.context.close();
  await browser?.close();
});
