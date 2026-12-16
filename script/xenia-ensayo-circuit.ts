import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { exerciseNativeCustomerConfiguration } from '../server/xenia-pms/customer-configuration.acceptance';
import { exerciseReceptionPreparation } from '../server/xenia-pms/reception-configuration.acceptance';

// This is a separate remote trial. The disposable-database acceptance helpers
// retain their localhost guards and are never invoked by this runner.
const CONTROL = 'https://app.xeniapms.com';
const PMS = 'https://ensayo.qa.xeniapms.com';
const PRIVATE = 'http://xenia-ensayo-pms.railway.internal:3000';
const PROPERTY = 'd779ecbf-b470-45e3-999f-102b1e3d7c98';
const ORGANIZATION = '6c84c933-e131-4e05-a3a2-8d2925767e36';
const REVISION = '04c58427d484a8d48de59148f49c1fe9e57dd6e1';
const ADMIN = 'admin.ensayo.20261216';
const STAFF = 'recepcion.ensayo.20261216b';
const VIEWER = 'consulta.ensayo.20261216b';
const CAPTURES = '/tmp/ensayo-capturas';
const NOTE = 'Ensayo integral Xenia 20261216 - datos ficticios';
let step = 'preflight';
let page: Page | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
function mark(name: string, details: Record<string, unknown> = {}) {
  step = name;
  console.log(JSON.stringify({ status: 'ensayo_circuit_progress', step, ...details }));
}
async function json(context: BrowserContext, origin: string, path: string) {
  const r = await context.request.get(origin + path, { timeout: 12000 });
  assert.equal(r.status(), 200);
  return r.json();
}
async function newSession(username: string, password: string) {
  const context = await browser!.newContext({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires', viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', route => [CONTROL, PMS].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
  const p = await context.newPage();
  p.setDefaultTimeout(20000); p.setDefaultNavigationTimeout(30000); page = p;
  await p.goto(CONTROL, { waitUntil: 'domcontentloaded' });
  await p.locator('#username').fill(username);
  await p.locator('#password').fill(password);
  const pending = p.waitForResponse(r => r.url() === CONTROL + '/api/login' && r.request().method() === 'POST');
  await p.locator('#login-form .primary').click();
  assert.equal((await pending).status(), 200);
  await expect(p.locator('#workspace')).toBeVisible();
  const properties = await json(context, CONTROL, '/api/properties');
  assert.equal(properties.length, 1); assert.equal(properties[0].id, PROPERTY);
  assert.equal(properties[0].name, 'Xenia Ensayo Integral'); assert.equal(properties[0].status, 'active');
  assert.equal((await context.request.get(CONTROL + '/api/admin/backup-status')).status(), 403);
  return { context, p };
}
async function enterPms(p: Page) {
  await expect(p.locator('#property-selector')).toHaveValue(PROPERTY);
  await p.locator('#open-pms').click();
  await expect(p).toHaveURL(PMS + '/planning');
  await expect(p.getByTestId('xenia-pms-context')).toContainText('DATOS FICTICIOS');
  await expect(p.getByTestId('xenia-pms-context')).toContainText('Validación comercial');
  const h = await json(p.context(), PMS, '/healthz');
  assert.equal(h.revision, REVISION); assert.equal(h.propertyId, PROPERTY);
  assert.equal(h.mode, 'commercial_validation'); assert.equal(h.readyForProduction, false);
  const installation = await json(p.context(), PMS, '/api/xenia/installation');
  assert.equal(installation.operationsEnabled, true);
}
async function prepareTeam(p: Page) {
  mark('native_customer_team');
  await p.locator('#team-tab').click();
  await expect(p.locator('#team-organization')).toHaveValue(ORGANIZATION);
  for (const item of [
    { username: STAFF, name: 'Recepción del Ensayo Xenia', role: 'reception', password: process.env.ENSAYO_STAFF_PASSWORD! },
    { username: VIEWER, name: 'Consulta del Ensayo Xenia', role: 'viewer', password: process.env.ENSAYO_VIEWER_PASSWORD! },
  ]) {
    const users = await json(p.context(), CONTROL, `/api/organizations/${ORGANIZATION}/users`);
    const existing = users.filter((u: any) => u.username === item.username);
    assert.ok(existing.length <= 1);
    if (existing.length) {
      assert.equal(existing[0].active, true); assert.equal(existing[0].isAdministrator, false);
      assert.equal(existing[0].properties.length, 1);
      assert.equal(existing[0].properties[0].propertyId, PROPERTY); assert.equal(existing[0].properties[0].role, item.role);
      continue;
    }
    await expect(p.locator('#team-user-form .primary')).toBeEnabled();
    await p.locator('#team-name').fill(item.name);
    await p.locator('#team-username').fill(item.username);
    await p.locator('#team-password').fill(item.password);
    await p.locator('#team-role').selectOption(item.role);
    const choices = p.locator('#team-property-options input');
    assert.equal(await choices.count(), 1);
    await p.locator(`#team-property-options input[value="${PROPERTY}"]`).check();
    const pending = p.waitForResponse(r => new URL(r.url()).pathname === `/api/organizations/${ORGANIZATION}/users` && r.request().method() === 'POST');
    await p.locator('#team-user-form .primary').click();
    assert.equal((await pending).status(), 201);
    await expect(p.locator('#team-user-form .primary')).toBeEnabled();
    await expect(p.locator('#team-list')).toContainText(item.username);
  }
  await p.reload();
  await p.locator('#team-tab').click();
  await expect(p.locator('#team-list')).toContainText(STAFF);
  await expect(p.locator('#team-list')).toContainText(VIEWER);
  mark('customer_team_verified', { roles: ['reception', 'viewer'], onePropertyOnly: true, nativeForms: true });
}
async function configure(p: Page) {
  const context = p.context();
  const types = await json(context, PMS, '/api/room-types');
  if (types.length === 0) {
    mark('native_room_and_rate_forms');
    await exerciseNativeCustomerConfiguration(p, PMS, CAPTURES);
  }
  const [savedTypes, rooms, rates] = await Promise.all(['/api/room-types', '/api/rooms', '/api/rate-plans'].map(path => json(context, PMS, path)));
  assert.equal(savedTypes.length, 1); assert.equal(savedTypes[0].code, 'CN');
  assert.equal(rooms.length, 2); assert.deepEqual(rooms.map((r: any) => r.roomNumber).sort(), ['C-201', 'C-202']);
  assert.equal(rates.length, 1); assert.equal(rates[0].name, 'Tarifa Costa'); assert.equal(Number(rates[0].baseRate), 50000);
  const reception = await json(context, PMS, '/api/xenia/preparation/reception-cash');
  if (reception === null) {
    mark('native_reception_and_consumption_forms');
    await exerciseReceptionPreparation(p, PMS, CAPTURES);
  }
  assert.deepEqual(await json(context, PMS, '/api/xenia/preparation/reception-cash'), { areaLabel: 'Recepción Costa Norte', shiftsPerDay: 3 });
  const concepts = await json(context, PMS, '/api/charge-types/all');
  assert.equal(concepts.length, 1); assert.equal(concepts[0].label, 'Agua Costa Norte'); assert.equal(Number(concepts[0].defaultAmount), 1100.25);
  mark('native_configuration_verified', { roomTypes: 1, rooms: 2, rate: 50000, shiftsPerDay: 3, conceptAmount: 1100.25, persistedAfterReload: true });
}
async function operate(p: Page) {
  const context = p.context(), request = context.request, headers = { Origin: PMS };
  const actor = await json(context, PMS, '/api/auth/me');
  assert.equal(actor.username, STAFF); const actorName = actor.fullName || actor.username;
  assert.equal((await request.post(PMS + '/api/room-types', { headers, data: { code: 'NO', name: 'No autorizado' } })).status(), 403);
  assert.equal((await request.patch(PMS + '/api/xenia/preparation/reception-cash', { headers, data: { areaLabel: 'No autorizado', shiftsPerDay: 1 } })).status(), 403);
  mark('reception_configuration_permissions_verified');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  const tomorrow = new Date(new Date(today + 'T12:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
  const initialReservations = await json(context, PMS, '/api/reservations');
  assert.equal(initialReservations.length, 0, 'Resume from observed trial state; never create a second trial reservation blindly');
  mark('native_guest_form');
  await p.goto(PMS + '/guests');
  await p.getByTestId('button-new-guest').click();
  const guestDialog = p.getByRole('dialog', { name: 'Nuevo Huésped', exact: true });
  await guestDialog.getByTestId('input-last-name').fill('Prueba Xenia');
  await guestDialog.getByTestId('input-first-name').fill('Huésped Ficticio');
  const guestPending = p.waitForResponse(r => new URL(r.url()).pathname === '/api/guests' && r.request().method() === 'POST');
  await guestDialog.getByTestId('button-submit-guest').click();
  const guestResponse = await guestPending; assert.equal(guestResponse.status(), 201); const guest = await guestResponse.json();
  await expect(guestDialog).toBeHidden();
  mark('native_reservation_form');
  await p.goto(PMS + '/reservations');
  await p.getByTestId('button-new-reservation').click();
  const reservationDialog = p.getByRole('dialog', { name: 'Nueva Reserva', exact: true });
  await reservationDialog.getByTestId('input-search-guest').fill('Prueba Xenia');
  await reservationDialog.getByTestId('guest-result-' + guest.id).click();
  await reservationDialog.getByTestId('input-check-in').fill(today);
  await reservationDialog.getByTestId('input-check-out').fill(tomorrow);
  await reservationDialog.getByTestId('select-room-type').click();
  await p.getByRole('option', { name: 'Doble Costa', exact: true }).click();
  await reservationDialog.getByTestId('select-room').click();
  await p.getByRole('option', { name: 'Hab. C-201', exact: true }).click();
  await reservationDialog.getByTestId('input-num-guests').fill('1');
  await reservationDialog.getByTestId('select-rate-plan').click();
  await p.getByRole('option', { name: /Tarifa Costa/ }).click();
  await reservationDialog.getByTestId('input-reservation-notes').fill(NOTE);
  const reservedPending = p.waitForResponse(r => new URL(r.url()).pathname === '/api/reservations' && r.request().method() === 'POST');
  await reservationDialog.getByTestId('button-submit-reservation').click();
  const reservedResponse = await reservedPending; assert.equal(reservedResponse.status(), 201); const reservation = await reservedResponse.json();
  assert.equal(reservation.guestId, guest.id); assert.equal(Number(reservation.totalRoomAmount), 50000); assert.equal(reservation.status, 'confirmed');
  await expect(reservationDialog).toBeHidden();
  mark('native_reservation_verified', { reservationId: reservation.id, roomAmount: 50000, guestCreatedUsingForm: true });

  await p.goto(PMS + '/cash-register');
  const previousShift = await json(context, PMS, '/api/cash/shifts/current?area=reception');
  assert.ok(!previousShift?.id, 'Inspect an existing shift before continuing');
  await p.getByTestId('btn-open-shift-reception').click();
  await p.getByTestId('btn-turno-tipo-mañana-reception').click();
  await p.getByTestId('select-opened-by-reception').click();
  await p.getByRole('option', { name: actorName, exact: true }).click();
  await p.getByTestId('input-opening-fund-reception').fill('10000');
  const openedPending = p.waitForResponse(r => new URL(r.url()).pathname === '/api/cash/shifts/open' && r.request().method() === 'POST');
  await p.getByTestId('btn-confirm-open-shift-reception').click();
  const openedResponse = await openedPending; assert.equal(openedResponse.status(), 201); const shift = await openedResponse.json();
  assert.equal(shift.openedBy, STAFF);
  assert.equal((await request.post(PMS + '/api/cash/shifts/open', { headers, data: openedResponse.request().postDataJSON() })).status(), 200);
  mark('native_reception_shift_verified', { shiftId: shift.id, openingFund: 10000, identicalRetry: 'replayed' });

  await p.goto(PMS + '/check-in');
  await p.getByTestId('button-checkin-' + reservation.id).click();
  const checkInPending = p.waitForResponse(r => new URL(r.url()).pathname === `/api/reservations/${reservation.id}/check-in` && r.request().method() === 'POST');
  await p.getByTestId('button-confirm-checkin').click();
  assert.equal((await checkInPending).status(), 200);
  assert.equal((await json(context, PMS, '/api/reservations/' + reservation.id)).status, 'checked_in');
  mark('native_checkin_verified');
  await p.goto(PMS + '/reservations'); await p.getByTestId('button-filter-all').click();
  await p.getByTestId('reservation-row-' + reservation.id).click();
  await p.getByRole('tab', { name: 'Folio', exact: true }).click();
  await p.getByTestId('button-add-charge').click(); await p.getByTestId('select-charge-preset').click();
  await p.getByRole('option', { name: 'Agua Costa Norte', exact: true }).click();
  const chargePending = p.waitForResponse(r => new URL(r.url()).pathname === '/api/charges' && r.request().method() === 'POST');
  await p.getByTestId('button-confirm-charge').click();
  const chargeResponse = await chargePending; assert.equal(chargeResponse.status(), 201); const charge = await chargeResponse.json();
  const chargeBody = chargeResponse.request().postDataJSON();
  assert.equal((await request.post(PMS + '/api/charges', { headers, data: chargeBody })).status(), 200);
  assert.equal((await request.post(PMS + '/api/charges', { headers, data: { ...chargeBody, amount: '2000' } })).status(), 409);
  const expected = 51100.25;
  const folioPath = `/api/reservations/${reservation.id}/folio`;
  assert.equal(Number((await json(context, PMS, folioPath)).balance), expected);
  assert.equal((await request.post(PMS + `/api/reservations/${reservation.id}/check-out`, { headers, data: { requireSettled: true } })).status(), 409);
  assert.equal((await request.post(PMS + `/api/reservations/${reservation.id}/check-out`, { headers, data: { forceCheckout: true } })).status(), 400);
  mark('native_consumption_and_balance_guards_verified', { chargeId: charge.id, amount: 1100.25, balance: expected, conflictingRetry: 'rejected' });

  await p.getByTestId('button-add-payment').click();
  await p.getByTestId('input-payment-amount-0').fill(expected.toFixed(2));
  const paymentPending = p.waitForResponse(r => new URL(r.url()).pathname === '/api/payments' && r.request().method() === 'POST');
  await p.getByTestId('button-confirm-payment').click();
  const paymentResponse = await paymentPending; assert.equal(paymentResponse.status(), 201); const payment = await paymentResponse.json();
  const paymentBody = paymentResponse.request().postDataJSON();
  assert.equal(paymentBody.method, 'efectivo'); assert.equal(paymentBody.reservationId, reservation.id);
  assert.equal((await request.post(PMS + '/api/payments', { headers, data: paymentBody })).status(), 200);
  assert.equal((await request.post(PMS + '/api/payments', { headers, data: { ...paymentBody, amount: '1' } })).status(), 409);
  assert.equal((await request.post(PMS + '/api/payments', { headers, data: { ...paymentBody, method: 'mercadopago' } })).status(), 400);
  assert.equal(Number((await json(context, PMS, folioPath)).balance), 0);
  await p.screenshot({ path: CAPTURES + '/folio-pagado.png' });
  mark('native_manual_payment_verified', { paymentId: payment.id, amount: expected, balance: 0, identicalRetry: 'replayed', providerCalls: 0 });

  await p.getByTestId('button-early-checkout').click();
  const checkoutPending = p.waitForResponse(r => new URL(r.url()).pathname === `/api/reservations/${reservation.id}/check-out` && r.request().method() === 'POST');
  await p.getByTestId('button-confirm-xenia-qa-checkout').click();
  assert.equal((await checkoutPending).status(), 200);
  assert.equal((await json(context, PMS, '/api/reservations/' + reservation.id)).status, 'checked_out');
  assert.equal(Number((await json(context, PMS, folioPath)).balance), 0);
  mark('native_checkout_verified', { reservationId: reservation.id, balance: 0 });

  await p.goto(PMS + '/cash-register');
  await p.getByTestId('btn-close-shift-header-reception').click();
  await p.getByText('Billetes $1.000', { exact: true }).locator('..').locator('input').fill('61');
  await p.getByText('Monedas ($)', { exact: true }).locator('..').locator('input').fill('100.25');
  await p.getByTestId('select-closed-by-reception').click();
  await p.getByRole('option', { name: actorName, exact: true }).click();
  const closingPending = p.waitForResponse(r => new URL(r.url()).pathname === `/api/cash/shifts/${shift.id}/close` && r.request().method() === 'POST');
  await p.getByTestId('btn-confirm-close-shift-reception').click();
  const closingResponse = await closingPending; assert.equal(closingResponse.status(), 200); const closing = await closingResponse.json();
  assert.equal(Number(closing.summary.totalCash), 61100.25); assert.equal(Number(closing.summary.totalTransfer), 0);
  assert.equal(Number(closing.summary.totalGeneral), 61100.25); assert.equal(closing.shift.closedBy, STAFF);
  assert.equal(Number(closingResponse.request().postDataJSON().efectivoContado) - Number(closing.summary.totalCash), 0);
  await expect(p.getByTestId('validation-cash-reconciliation')).toContainText('Efectivo esperado');
  await expect(p.getByRole('dialog', { name: 'Resumen de Cierre' })).toContainText('FONDOS Y COBROS NETOS');
  await p.screenshot({ path: CAPTURES + '/cierre-conciliado.png' });
  mark('native_cash_reconciliation_verified', { openingFund: 10000, netReceipts: expected, countedCash: 61100.25, difference: 0, shiftId: shift.id });
}
async function checkViewer() {
  mark('viewer_session');
  const { context, p } = await newSession(VIEWER, process.env.ENSAYO_VIEWER_PASSWORD!);
  await enterPms(p); await p.goto(PMS + '/rooms');
  await expect(p.getByTestId('button-new-room')).toHaveCount(0);
  await expect(p.getByTestId('button-new-room-type')).toHaveCount(0);
  for (const path of ['/api/room-types', '/api/charges', '/api/payments', '/api/cash/shifts/open'])
    assert.equal((await context.request.post(PMS + path, { headers: { Origin: PMS }, data: {} })).status(), 403);
  assert.equal((await context.request.get(PMS + '/api/xenia/backup/status')).status(), 403);
  const reservations = await json(context, PMS, '/api/reservations'); assert.equal(reservations.length, 1);
  assert.equal(reservations[0].notes, NOTE); assert.equal(reservations[0].status, 'checked_out');
  mark('viewer_permissions_verified', { canReadTrialReservation: true, operationalWritesDenied: true, configurationWritesDenied: true });
  await context.close();
}

(async () => {
  assert.equal(process.env.ENSAYO_AUTHORIZATION, 'XENIA_ENSAYO_20261215');
  assert.equal(process.env.RAILWAY_SERVICE_NAME, 'xenia-ensayo-validacion-20261216');
  for (const name of ['ENSAYO_PASSWORD', 'ENSAYO_STAFF_PASSWORD', 'ENSAYO_VIEWER_PASSWORD']) assert.ok((process.env[name] || '').length >= 32);
  for (const name of ['OWNER_USERNAME', 'OWNER_PASSWORD', 'DATABASE_URL', 'CONTROL_DATABASE_URL']) assert.ok(!process.env[name], 'No owner or database credentials belong in this runner');
  const phase = process.env.ENSAYO_PHASE || 'team'; assert.ok(['team', 'configure', 'operate'].includes(phase));
  const h = await fetch(PRIVATE + '/healthz', { signal: AbortSignal.timeout(8000) }); assert.equal(h.status, 200);
  const health = await h.json(); assert.equal(health.propertyId, PROPERTY); assert.equal(health.revision, REVISION);
  assert.equal(health.mode, 'commercial_validation'); assert.equal(health.readyForProduction, false);
  await mkdir(CAPTURES, { recursive: true });
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', ...(proxy ? { proxy: { server: proxy } } : {}), args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  mark('customer_admin_session', { phase });
  const admin = await newSession(ADMIN, process.env.ENSAYO_PASSWORD!);
  if (phase === 'team') await prepareTeam(admin.p);
  if (phase === 'configure') { await enterPms(admin.p); await configure(admin.p); }
  if (phase === 'operate') {
    await admin.context.close();
    mark('reception_session');
    const staff = await newSession(STAFF, process.env.ENSAYO_STAFF_PASSWORD!);
    await enterPms(staff.p); await operate(staff.p); await staff.context.close(); await checkViewer();
  } else await admin.context.close();
  console.log(JSON.stringify({ status: 'xenia_ensayo_phase_verified', phase, propertyId: PROPERTY, revision: REVISION, providerCalls: 0, productionReady: false, nativePanel: true }));
})().catch(async error => {
  const code = String(error?.message || '').match(/\b(?:net::ERR_[A-Z0-9_]+|ECONN[A-Z]+|ENOTFOUND)\b/)?.[0] || 'check_failed';
  // Never print Playwright call logs: fill() failures can contain credentials.
  const visible = page && !page.isClosed() ? await page.locator('[data-testid]').evaluateAll(nodes => nodes.filter(n => n.getClientRects().length).map(n => n.getAttribute('data-testid')).slice(0, 35)).catch(() => []) : [];
  console.log(JSON.stringify({ status: 'xenia_ensayo_circuit_needs_attention', step, code, visibleTestIds: visible }));
  process.exitCode = 1;
}).finally(async () => { await browser?.close(); });
