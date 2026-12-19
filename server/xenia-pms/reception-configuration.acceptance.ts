import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';

/** Compiled PMS, real central SSO and actual forms; only synthetic hotel data. */
export async function exerciseReceptionPreparation(page: Page, origin: string, captureDir?: string) {
  const request = page.context().request;
  const path = origin + '/api/xenia/preparation/reception-cash';
  const headers = {Origin: origin};
  await page.getByRole('link', {name: 'Preparar recepción', exact: true}).click();
  await expect(page).toHaveURL(origin + '/reception-setup');
  assert.equal(await (await request.get(path)).json(), null);
  await page.getByLabel('Nombre de la Caja de recepción').fill('Recepción Costa Norte');
  await page.getByLabel('Turnos por día').selectOption('3');
  const saved = page.waitForResponse(response => response.url() === path && response.request().method() === 'PATCH');
  await page.getByRole('button', {name: 'Guardar configuración', exact: true}).click();
  assert.equal((await saved).status(), 200);
  await page.reload();
  await expect(page.getByLabel('Nombre de la Caja de recepción')).toHaveValue('Recepción Costa Norte');
  await expect(page.getByLabel('Turnos por día')).toHaveValue('3');
  console.log('[Reception preparation] own cash name and shifts persisted after reload');
  if (captureDir) {
    await mkdir(captureDir, {recursive: true});
    await page.setViewportSize({width: 390, height: 844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.screenshot({path: captureDir + '/recepcion-configurada-mobile.png', fullPage: true});
    await page.setViewportSize({width: 1440, height: 1000});
  }
  await page.getByRole('link', {name: 'Configurar conceptos de consumo', exact: true}).click();
  await expect(page.getByRole('dialog')).toContainText('Conceptos de consumo');
  console.log('[Reception preparation] concept catalog opened from its preparation link');
  await page.getByTestId('btn-new-ct').click();
  await page.getByTestId('input-ct-label').fill('Agua Costa Norte');
  await page.getByTestId('input-ct-description').fill('Agua del establecimiento');
  await page.getByTestId('input-ct-amount').fill('900.50');
  const created = page.waitForResponse(response => response.url().endsWith('/api/charge-types') && response.request().method() === 'POST');
  await page.getByTestId('btn-save-ct').click();
  const creation = await created; assert.equal(creation.status(), 201);
  // The native form leaves this successful fetch body unread. As with the
  // other configuration forms, verify it through a fresh authenticated read.
  const concepts = await request.get(origin + '/api/charge-types/all', {timeout:12000});
  assert.equal(concepts.status(),200);
  const concept = (await concepts.json()).find((row: any)=>row.label==='Agua Costa Norte');
  assert.ok(concept);
  console.log('[Reception preparation] concept created without posting a charge');
  await page.getByTestId('btn-edit-ct-' + concept.id).click();
  await page.getByTestId('input-ct-amount').fill('1100.25');
  const edited = page.waitForResponse(response => response.url().endsWith('/api/charge-types/' + concept.id) && response.request().method() === 'PATCH');
  await page.getByTestId('btn-save-ct').click(); assert.equal((await edited).status(), 200);
  await page.reload(); await expect(page.getByRole('dialog')).toContainText('Agua Costa Norte');
  console.log('[Reception preparation] edited concept persisted and its link reopens after reload');
  const persisted=(await (await request.get(origin + '/api/charge-types/all')).json()).find((row:any)=>row.id===concept.id);
  assert.equal(Number(persisted.defaultAmount), 1100.25);
  if (captureDir) await page.screenshot({path: captureDir + '/concepto-configurado.png', fullPage: true});

  // Bad payloads, extra operational fields and wrong-origin requests cannot modify the catalogs.
  for (const data of [{areaLabel:'Otra',shiftsPerDay:0},{areaLabel:' ',shiftsPerDay:1},
    {areaLabel:'Otra',shiftsPerDay:1,area:'restaurant'},{areaLabel:'Otra',shiftsPerDay:1,openingBalance:10000}])
    assert.equal((await request.patch(path, {headers,data})).status(), 400);
  assert.equal((await request.patch(path, {headers:{Origin:'https://otro.xeniapms.com'},data:{areaLabel:'Otra',shiftsPerDay:1}})).status(), 403);
  assert.equal((await request.post(path, {headers,data:{areaLabel:'Otra',shiftsPerDay:1}})).status(), 403);
  assert.equal((await request.patch(origin + '/api/cash/configs/reception', {headers,data:{areaLabel:'Otra',shiftsPerDay:1}})).status(), 403);
  for (const data of [{defaultAmount:-1},{defaultAmount:1.001},{category:'otro-no-valido'},
    {reservationId:'no-cobrar',amount:1000},{active:true,propertyId:'otra-instalacion'},{hospitalityRules:[{service:'not-enabled'}]},{}])
    assert.equal((await request.patch(origin + '/api/charge-types/' + concept.id, {headers,data})).status(), 400);
  assert.deepEqual(await (await request.get(path)).json(), {areaLabel:'Recepción Costa Norte',shiftsPerDay:3});
  console.log('[Reception preparation] extra fields, wrong origins and invalid amounts rejected');
  return persisted;
}
