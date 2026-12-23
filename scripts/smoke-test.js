#!/usr/bin/env node
/**
 * Maran PMS — Smoke Test
 * Uso: node scripts/smoke-test.js [URL] [usuario] [password]
 * Ejemplo: node scripts/smoke-test.js https://maranpms.com.ar admin ********
 * Sin argumentos de URL, usa http://localhost:5000.
 * El usuario y la contraseña son obligatorios — nunca tienen un valor por
 * defecto acá; pasalos como argumentos o via las variables de entorno
 * SMOKE_TEST_USER / SMOKE_TEST_PASSWORD.
 */

const BASE_URL = process.argv[2] || "http://localhost:5000";
const ADMIN_USER = process.argv[3] || process.env.SMOKE_TEST_USER;
const ADMIN_PASS = process.argv[4] || process.env.SMOKE_TEST_PASSWORD;

if (!ADMIN_USER || !ADMIN_PASS) {
  console.error(
    "Falta usuario y/o contraseña. Uso: node scripts/smoke-test.js [URL] <usuario> <password>\n" +
    "o configurá SMOKE_TEST_USER / SMOKE_TEST_PASSWORD como variables de entorno.",
  );
  process.exit(1);
}

const RESET = "\x1b[0m";
const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const BOLD = "\x1b[1m";

let passed = 0;
let failed = 0;
let cookie = "";

function ok(name) {
  console.log(`  ${GREEN}✓${RESET} ${name}`);
  passed++;
}

function fail(name, reason) {
  console.log(`  ${RED}✗${RESET} ${name}`);
  if (reason) console.log(`    ${YELLOW}→ ${reason}${RESET}`);
  failed++;
}

async function request(method, path, body, useCookie = true) {
  const headers = { "Content-Type": "application/json" };
  if (useCookie && cookie) headers["Cookie"] = cookie;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const raw = await res.text();
  let json = null;
  try { json = JSON.parse(raw); } catch {}
  return { status: res.status, json, headers: res.headers };
}

async function runTests() {
  console.log(`\n${BOLD}Maran PMS — Smoke Test${RESET}`);
  console.log(`${YELLOW}Entorno: ${BASE_URL}${RESET}\n`);

  // ── 1. Health check ──────────────────────────────────────────────────────
  console.log(`${BOLD}1. Health check${RESET}`);
  try {
    const r = await request("GET", "/api/health", null, false);
    if (r.status === 200 && r.json?.status === "ok") ok("App responde OK");
    else fail("App responde OK", `HTTP ${r.status} — status: ${r.json?.status}`);
    if (r.json?.database === "ok") ok("Base de datos conectada");
    else fail("Base de datos conectada", `database: ${r.json?.database}`);
  } catch (e) {
    fail("App responde OK", e.message);
    fail("Base de datos conectada", "no se pudo conectar");
  }

  // ── 2. Login ─────────────────────────────────────────────────────────────
  console.log(`\n${BOLD}2. Autenticación${RESET}`);
  try {
    const r = await request("POST", "/api/auth/login", { username: ADMIN_USER, password: ADMIN_PASS }, false);
    if (r.status === 200 && r.json?.id) {
      ok(`Login como ${ADMIN_USER}`);
      const setCookie = r.headers.get("set-cookie");
      if (setCookie) cookie = setCookie.split(";")[0];
    } else {
      fail(`Login como ${ADMIN_USER}`, `HTTP ${r.status} — ${r.json?.message}`);
    }
  } catch (e) {
    fail(`Login como ${ADMIN_USER}`, e.message);
  }

  // ── 3. Dashboard ─────────────────────────────────────────────────────────
  console.log(`\n${BOLD}3. Dashboard${RESET}`);
  try {
    const r = await request("GET", "/api/dashboard/stats");
    if (r.status === 200 && r.json) ok("Stats del dashboard");
    else fail("Stats del dashboard", `HTTP ${r.status}`);
  } catch (e) { fail("Stats del dashboard", e.message); }

  // ── 4. Habitaciones ──────────────────────────────────────────────────────
  console.log(`\n${BOLD}4. Habitaciones${RESET}`);
  try {
    const r = await request("GET", "/api/rooms");
    if (r.status === 200 && Array.isArray(r.json) && r.json.length > 0) ok(`Lista de habitaciones (${r.json.length} hab.)`);
    else fail("Lista de habitaciones", `HTTP ${r.status} — ${r.json?.length ?? "?"} items`);
  } catch (e) { fail("Lista de habitaciones", e.message); }
  try {
    const r = await request("GET", "/api/room-types");
    if (r.status === 200 && Array.isArray(r.json)) ok(`Tipos de habitación (${r.json.length} tipos)`);
    else fail("Tipos de habitación", `HTTP ${r.status}`);
  } catch (e) { fail("Tipos de habitación", e.message); }

  // ── 5. Reservas ──────────────────────────────────────────────────────────
  console.log(`\n${BOLD}5. Reservas${RESET}`);
  try {
    const r = await request("GET", "/api/reservations");
    if (r.status === 200 && Array.isArray(r.json)) ok(`Lista de reservas (${r.json.length} reservas)`);
    else fail("Lista de reservas", `HTTP ${r.status}`);
  } catch (e) { fail("Lista de reservas", e.message); }

  // ── 6. Tarifas ───────────────────────────────────────────────────────────
  console.log(`\n${BOLD}6. Tarifas${RESET}`);
  try {
    const r = await request("GET", "/api/rate-plans");
    if (r.status === 200 && Array.isArray(r.json)) ok(`Planes de tarifa (${r.json.length} planes)`);
    else fail("Planes de tarifa", `HTTP ${r.status}`);
  } catch (e) { fail("Planes de tarifa", e.message); }

  // ── 7. Inventario ────────────────────────────────────────────────────────
  console.log(`\n${BOLD}7. Inventario${RESET}`);
  try {
    const r = await request("GET", "/api/inventory/items");
    if (r.status === 200 && Array.isArray(r.json)) ok(`Items de inventario (${r.json.length} items)`);
    else fail("Items de inventario", `HTTP ${r.status}`);
  } catch (e) { fail("Items de inventario", e.message); }

  // ── 8. Caja ──────────────────────────────────────────────────────────────
  console.log(`\n${BOLD}8. Caja${RESET}`);
  try {
    const r = await request("GET", "/api/cash/shifts");
    if (r.status === 200 && Array.isArray(r.json)) ok(`Turnos de caja (${r.json.length} turnos)`);
    else fail("Turnos de caja", `HTTP ${r.status}`);
  } catch (e) { fail("Turnos de caja", e.message); }

  // ── 9. Restaurant ────────────────────────────────────────────────────────
  console.log(`\n${BOLD}9. Restaurant${RESET}`);
  try {
    const r = await request("GET", "/api/restaurant/tables");
    if (r.status === 200 && Array.isArray(r.json)) ok(`Mesas del restaurant (${r.json.length} mesas)`);
    else fail("Mesas del restaurant", `HTTP ${r.status}`);
  } catch (e) { fail("Mesas del restaurant", e.message); }

  // Read-only: verify the new entry point, never configure a wallet or pay.
  console.log(`\n${BOLD}10. Mercado Pago${RESET}`);
  try {
    const r = await request("GET", "/api/online-payments/status");
    if (r.status === 200 && typeof r.json?.configured === "boolean" && r.json?.mode === "production")
      ok(`Pagos online disponibles · ${r.json.configured ? "cuenta conectada" : "sin cuenta conectada"}`);
    else fail("Estado de pagos online", `HTTP ${r.status}`);
    const anonymous = await request("GET", "/api/online-payments/settings", null, false);
    if (anonymous.status === 401) ok("Configuración de Mercado Pago protegida");
    else fail("Configuración de Mercado Pago protegida", `HTTP ${anonymous.status}`);
    const movements = await request("GET", "/api/online-payments/movements?pageSize=1");
    if (movements.status === 200 && Array.isArray(movements.json?.rows) && Number.isInteger(movements.json?.total) && typeof movements.json?.summary?.registeredAmount === "string")
      ok("Bandeja de pagos online disponible");
    else fail("Bandeja de pagos online", `HTTP ${movements.status}`);
    const protectedMovements = await request("GET", "/api/online-payments/movements", null, false);
    if (protectedMovements.status === 401) ok("Movimientos de Mercado Pago protegidos");
    else fail("Movimientos de Mercado Pago protegidos", `HTTP ${protectedMovements.status}`);
  } catch (e) { fail("Estado de pagos online", e.message); }

  // Read-only: validate the shipped catalog and real authenticated PDF routes.
  console.log(`\n${BOLD}11. Manuales${RESET}`);
  try {
    const catalog = await request("GET", "/api/manuals");
    const reception = Array.isArray(catalog.json) && catalog.json.find(topic => topic.id === "02-recepcion");
    if (catalog.status !== 200 || !reception?.edition || reception.updatedAt < "2026-12-23" || !reception.documents.some(doc => doc.kind === "ficha"))
      throw new Error(`Catálogo de Maran sin la edición actualizada · HTTP ${catalog.status}`);
    ok(`Catálogo de manuales actualizado (${catalog.json.length} temas autorizados)`);
    const documents = catalog.json.flatMap(topic => topic.documents);
    for (const doc of documents) {
      if (!/^\/api\/manuals\/files\/(por-area|entrega)\/[A-Za-z0-9_./-]+\.pdf$/.test(doc.url) || doc.url.includes(".."))
        throw new Error("Ruta de PDF inesperada");
      const pdf = await fetch(`${BASE_URL}${doc.url}`, {
        headers: { Cookie: cookie, Range: "bytes=0-4" }, redirect: "manual", signal: AbortSignal.timeout(30000),
      });
      if (pdf.status !== 206 || !pdf.headers.get("content-type")?.includes("application/pdf") || await pdf.text() !== "%PDF-")
        throw new Error(`PDF no disponible · HTTP ${pdf.status} · ${doc.url}`);
    }
    ok(`Lectura autenticada de ${documents.length} PDF`);
    const sample = reception.documents.find(doc => doc.kind === "manual");
    const download = await fetch(`${BASE_URL}${sample.url}?download=1`, {
      headers: { Cookie: cookie }, redirect: "manual", signal: AbortSignal.timeout(30000),
    });
    const bytes = Buffer.from(await download.arrayBuffer());
    if (download.status !== 200 || !download.headers.get("content-disposition")?.startsWith("attachment;") || bytes.subarray(0, 5).toString() !== "%PDF-")
      throw new Error(`Descarga del manual no disponible · HTTP ${download.status}`);
    ok("Descarga del manual de Recepción disponible");
    const anonymousCatalog = await request("GET", "/api/manuals", null, false);
    const anonymousPdf = await request("GET", sample.url, null, false);
    if (anonymousCatalog.status !== 401 || anonymousPdf.status !== 401)
      throw new Error("El catálogo o el PDF no exigieron sesión");
    ok("Catálogo y PDF protegidos sin sesión");
  } catch (e) { fail("Biblioteca de manuales", e.message); }

  // ── Resultado final ──────────────────────────────────────────────────────
  const total = passed + failed;
  console.log(`\n${"─".repeat(40)}`);
  if (failed === 0) {
    console.log(`${GREEN}${BOLD}✓ ${passed}/${total} checks pasaron — sistema OK${RESET}`);
  } else {
    console.log(`${RED}${BOLD}✗ ${failed}/${total} checks fallaron${RESET}`);
    console.log(`${GREEN}✓ ${passed}/${total} pasaron${RESET}`);
  }
  console.log("");
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((e) => {
  console.error(`\n${RED}Error inesperado: ${e.message}${RESET}`);
  process.exit(1);
});
