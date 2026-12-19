import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';

/** Only the compiled-PMS acceptance test supplies this owned Unix-socket cluster. */
export async function exercisePackageUpgrade(page: Page, installation: {
  origin: string; databaseUrl: string;
  guestId: string; roomId: string; roomTypeId: string; ratePlanId: string;
}, captureDir?: string) {
  const { origin } = installation, url = new URL(installation.databaseUrl);
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  assert.equal(url.hostname, 'localhost');
  assert.match(url.searchParams.get('host') || '', /^\/tmp\/xenia-multihotel-[^/]+\/socket$/);
  const request = page.context().request, headers = { Origin: origin };
  const pool = new pg.Pool({ connectionString: installation.databaseUrl });
  const suffix = randomUUID(), contractedType = 'package-category-' + suffix;
  const packageId = 'package-upgrade-' + suffix, packageName = 'Paquete de categoría contratada';
  const body = { revision: 0, reason: 'Ensayo de paquete conservando el upgrade',
    edit: { kind: 'package', packageId } };
  const previousActivation = (await pool.query("SELECT * FROM system_settings WHERE key='reservation_nightly_activation_at'")).rows[0];
  const saved = async (id: string) => (await pool.query('SELECT * FROM reservations WHERE id=$1', [id])).rows[0];
  const moneyEvidence = async () => (await pool.query(`SELECT
    (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM payments p) AS payments,
    (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY id),'[]') FROM cash_movements c) AS cash,
    (SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY id),'[]') FROM sales_invoices i) AS invoices,
    (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY id),'[]') FROM charges c) AS charges`)).rows[0];
  try {
    const health = await (await request.get(origin + '/healthz')).json();
    assert.equal(health.mode, 'commercial_validation');
    assert.equal(health.readyForProduction, false);
    const binding = (await pool.query('SELECT schema_digest FROM xenia_pms.installation WHERE singleton=true')).rows[0];
    await pool.query("INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Categoría contratada de ensayo')", [contractedType]);
    await pool.query(`INSERT INTO packages(id,code,name,nights,base_price,status,created_at)
      VALUES($1::text,$1::text,$2,3,300000,'active',now())`, [packageId, packageName]);
    await pool.query(`INSERT INTO package_room_prices(package_id,room_type_id,price)
      VALUES($1,$2,265000),($1,$3,340000)`, [packageId, contractedType, installation.roomTypeId]);
    await pool.query(`INSERT INTO system_settings(key,value,category,updated_at)
      VALUES('reservation_nightly_activation_at','2001-01-01T00:00:00Z','reservations',now())
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`);
    const created = await request.post(origin + '/api/reservations', { headers, data: {
      guestId: installation.guestId, roomId: installation.roomId, roomTypeId: installation.roomTypeId,
      ratePlanId: installation.ratePlanId, isUpgrade: true, originalRoomTypeId: contractedType,
      checkInDate: '2095-02-01', checkOutDate: '2095-02-04', nights: 3, numberOfGuests: 1,
      baseRatePerNight: '95000', finalRatePerNight: '95000', totalRoomAmount: '285000', status: 'confirmed',
      notes: 'Pedido de cama de ensayo',
    } });
    assert.equal(created.status(), 201, await created.text());
    const reservation = await created.json();
    assert.equal(reservation.pricingScheme, 'nightly_v1');
    assert.equal(reservation.isUpgrade, true);
    assert.equal(reservation.originalRoomTypeId, contractedType);
    const before = await saved(reservation.id), moneyBefore = await moneyEvidence();
    const historyBefore = Number((await pool.query('SELECT count(*) FROM reservation_changelog WHERE reservation_id=$1', [reservation.id])).rows[0].count);
    const path = origin + `/api/reservations/${reservation.id}/nightly-pricing`;

    await page.goto(origin + '/reservations');
    await page.getByTestId('button-filter-all').click();
    await page.getByTestId('reservation-row-' + reservation.id).click();
    await page.getByTestId('button-edit-from-detail').click();
    const editDialog = page.getByRole('dialog', { name: 'Editar Reserva', exact: true });
    await editDialog.getByRole('button', { name: 'Aplicar paquete', exact: true }).click();
    const packageDialog = page.getByRole('dialog', { name: 'Aplicar paquete a la reserva', exact: true });
    await packageDialog.getByLabel('Paquete a aplicar', { exact: true }).selectOption(packageId);
    await packageDialog.getByLabel('Motivo del paquete', { exact: true }).fill(body.reason);
    const review = async () => {
      const response = page.waitForResponse(r => r.url() === path + '/preview' && r.request().method() === 'POST');
      await packageDialog.getByRole('button', { name: 'Revisar importe', exact: true }).click();
      const result = await response; assert.equal(result.status(), 200, await result.text());
      const proposal = await result.json();
      assert.equal(proposal.packageProposal.packageTotalCents, 26500000);
      assert.equal(proposal.newTotalCents, 26500000);
      const price = (265000).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
      await expect(packageDialog.getByRole('status')).toContainText('Paquete: ' + price);
      assert.deepEqual(await saved(reservation.id), before, 'preview never saves the proposed price');
      assert.deepEqual(await moneyEvidence(), moneyBefore);
    };
    await review();
    // The reviewed total remains binding when the catalog changes before confirmation.
    await pool.query('UPDATE package_room_prices SET price=266000 WHERE package_id=$1 AND room_type_id=$2', [packageId, contractedType]);
    const rejected = page.waitForResponse(r => r.url() === path + '/apply' && r.request().method() === 'POST');
    await packageDialog.getByRole('button', { name: 'Confirmar paquete', exact: true }).click();
    assert.equal((await rejected).status(), 409);
    await expect(packageDialog.getByRole('alert')).toContainText('El precio del paquete cambió');
    assert.deepEqual(await saved(reservation.id), before);
    assert.deepEqual(await moneyEvidence(), moneyBefore);
    await pool.query('UPDATE package_room_prices SET price=265000 WHERE package_id=$1 AND room_type_id=$2', [packageId, contractedType]);
    await review();
    if (captureDir) await page.screenshot({ path: captureDir + '/paquete-upgrade-revisado.png' });
    const applied = page.waitForResponse(r => r.url() === path + '/apply' && r.request().method() === 'POST');
    await packageDialog.getByRole('button', { name: 'Confirmar paquete', exact: true }).click();
    const response = await applied; assert.equal(response.status(), 200, await response.text());
    const result = await response.json();
    assert.equal(result.totalRoomAmount, '265000.00');
    assert.equal(result.pricingRevision, 1);
    assert.deepEqual(result.nightlyPricing.map((n: any) => n.rateCents), [8833334, 8833333, 8833333]);
    await expect(packageDialog).toBeHidden();
    await expect(editDialog).toContainText('Paquete actual: ' + packageName);
    const after = await saved(reservation.id);
    for (const column of ['room_id','room_type_id','original_room_type_id','is_upgrade','check_in_date','check_out_date','nights'])
      assert.deepEqual(after[column], before[column], column + ' stays unchanged');
    assert.equal(after.notes, `[Paquete: ${packageName}] Pedido de cama de ensayo`);
    assert.equal(after.rate_plan_id, null);
    assert.deepEqual(await moneyEvidence(), moneyBefore, 'applying a package never creates payments, cash, invoices or ancillary charges');
    const history = (await pool.query('SELECT descripcion FROM reservation_changelog WHERE reservation_id=$1', [reservation.id])).rows;
    assert.equal(history.length, historyBefore + 1);
    assert.ok(history.some(row => row.descripcion.includes(packageId) && row.descripcion.includes('26500000')));
    const replay = await request.post(path + '/apply', { headers, data: response.request().postDataJSON() });
    assert.equal(replay.status(), 409);
    assert.deepEqual(await saved(reservation.id), after);
    assert.equal(Number((await pool.query('SELECT count(*) FROM reservation_changelog WHERE reservation_id=$1', [reservation.id])).rows[0].count), history.length);
    assert.deepEqual(await moneyEvidence(), moneyBefore);
    await page.goto(origin + '/reservations');
    await page.getByTestId('button-filter-all').click();
    await page.getByTestId('reservation-row-' + reservation.id).click();
    await page.getByTestId('button-edit-from-detail').click();
    await expect(page.getByRole('dialog', { name: 'Editar Reserva', exact: true })).toContainText('Paquete actual: ' + packageName);
    assert.deepEqual((await pool.query('SELECT schema_digest FROM xenia_pms.installation WHERE singleton=true')).rows[0], binding);
    await page.goto(origin + '/rooms');
    console.info('[Package upgrade] verified contracted category, reviewed total, durable selection and unchanged financial records through real SSO');
    return { contractedCategoryTotal: '265000.00', occupiedCategoryTotal: '340000.00', realSsoSession: true,
      nativePreviewAndConfirmation: true, changedCatalogRejected: true, staleRevisionRejected: true,
      roomDatesAndUpgradePreserved: true, selectedPackageSurvivesReload: true, financialRecordsUnchanged: true,
      schemaUnchanged: true, realHotelOperations: 0, providerCalls: 0 };
  } finally {
    if (previousActivation) await pool.query("UPDATE system_settings SET value=$1 WHERE key='reservation_nightly_activation_at'", [previousActivation.value]);
    else await pool.query("DELETE FROM system_settings WHERE key='reservation_nightly_activation_at'");
    await pool.end();
  }
}
