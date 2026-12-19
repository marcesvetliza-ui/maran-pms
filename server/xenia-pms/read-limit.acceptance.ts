import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import pg from 'pg';

/** Called only by the owned-cluster acceptance test, with a real SSO session. */
export async function exerciseReadLimits(page: Page, installation: {
  origin: string; databaseUrl: string;
  roomId: string; roomTypeId: string; ratePlanId: string;
}, otherStaff: APIRequestContext) {
  const { origin } = installation, url = new URL(installation.databaseUrl);
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  assert.equal(url.hostname, 'localhost');
  assert.match(url.searchParams.get('host') || '', /^\/tmp\/xenia-multihotel-[^/]+\/socket$/);
  const request = page.context().request, headers = { Origin: origin };
  // A failed history read must leave the real detail usable and recoverable.
  const historyPath = origin + '/api/reservations/*/changelog';
  await page.route(historyPath, route => route.fulfill({ status: 429,
    contentType: 'application/json', headers: { 'Retry-After': '42' }, body: JSON.stringify({ error: 'Consultas limitadas para este ensayo' }) }));
  await page.goto(origin + '/reservations');
  await page.getByTestId('button-filter-all').click();
  await page.locator('[data-testid^="reservation-row-"]').first().click();
  await page.getByTestId('tab-historial').click();
  await expect(page.getByTestId('reservation-history-error')).toContainText('No se pudo cargar el historial');
  await expect(page.getByText('Sin cambios registrados aún.', { exact: true })).toHaveCount(0);
  await page.unroute(historyPath);
  const recoveredHistory = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/changelog') && r.status() === 200);
  await page.getByRole('button', { name: 'Reintentar historial', exact: true }).click();
  assert.ok(Array.isArray(await (await recoveredHistory).json()));
  await expect(page.getByTestId('reservation-history-error')).toHaveCount(0);
  await page.getByTestId('tab-folio').click();
  await expect(page.getByTestId('tab-folio')).toHaveAttribute('data-state', 'active');
  // Stop background polls before deliberately exhausting this staff member's quota.
  // Other users and the customer's administrator keep their own sessions.
  await page.close();
  let successfulReads = 0, retryAfter = 0;
  for (let i = 0; i < 515; i++) {
    const response = await request.get(origin + '/api/rooms', { timeout: 12000 });
    if (response.status() === 429) {
      retryAfter = Number(response.headers()['retry-after']);
      break;
    }
    assert.equal(response.status(), 200, await response.text());
    successfulReads++;
  }
  assert.ok(successfulReads > 0 && successfulReads < 515, 'authenticated reads retain a bounded quota');
  assert.ok(retryAfter > 0 && retryAfter <= 60, 'read exhaustion never creates a fifteen-minute lockout');
  assert.equal((await request.get(origin + '/api/rooms')).status(), 429);
  const permissions = await request.get(origin + '/api/permissions/mine');
  assert.equal(permissions.status(), 200);
  assert.equal((await permissions.json()).role, 'reception');
  assert.equal((await request.get(origin + '/api/auth/me')).status(), 200);
  assert.equal((await otherStaff.get(origin + '/api/rooms')).status(), 200);

  const guestResponse = await request.post(origin + '/api/guests', { headers, data: {
    firstName: 'Consulta', lastName: 'Ensayo ' + randomUUID(), nationality: 'Argentina', active: true,
  } });
  assert.equal(guestResponse.status(), 201, await guestResponse.text());
  const guest = await guestResponse.json();
  const reservationResponse = await request.post(origin + '/api/reservations', { headers, data: {
    guestId: guest.id, roomId: installation.roomId, roomTypeId: installation.roomTypeId, ratePlanId: installation.ratePlanId,
    checkInDate: '2095-01-20', checkOutDate: '2095-01-21', nights: 1, numberOfGuests: 1,
    baseRatePerNight: '50000', finalRatePerNight: '50000', totalRoomAmount: '50000', status: 'confirmed',
    notes: 'Ensayo descartable de límites de consultas',
  } });
  assert.equal(reservationResponse.status(), 201, await reservationResponse.text());
  const reservation = await reservationResponse.json(), pool = new pg.Pool({ connectionString: installation.databaseUrl });
  try {
    const row = (await pool.query('SELECT guest_id,status,total_room_amount FROM reservations WHERE id=$1', [reservation.id])).rows[0];
    assert.equal(row.guest_id, guest.id);
    assert.equal(row.status, 'confirmed');
    assert.equal(Number(row.total_room_amount), 50000);
  } finally { await pool.end(); }
  assert.equal((await request.get(origin + '/api/rooms')).status(), 429);
  assert.equal((await request.post(origin + '/api/auth/logout', { headers })).status(), 200);
  assert.equal((await request.get(origin + '/api/auth/me')).status(), 401);
  console.info('[Read limits] verified real SSO, bounded reads, independent staff and durable reservation after read exhaustion');
  return { successfulReads, retryAfter, realSsoSession: true, historyFailureRecovered: true, permissionChecksAvailable: true,
    otherStaffUnaffected: true, guestAndReservationCreatedAfterReadLimit: true, logoutAvailable: true,
    realHotelOperations: 0, providerCalls: 0 };
}
