import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import {chromium,expect} from '@playwright/test';
// @ts-expect-error Own Unix-only disposable PostgreSQL fixture.
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
import {readControlConfig} from './config';
import {setupControl} from './setup';
import {createControlApp} from './app';
import {XENIA_PROPERTY_ROLE_CATALOG} from '../../shared/xeniaPropertyRoles';
test('the native central creates and changes property profiles, keeps unsupported areas unavailable and fits a phone', {timeout:90000},async()=>{
 const fixture=createDisposableXeniaPostgres(),config=readControlConfig(fixture.env);let control:Awaited<ReturnType<typeof createControlApp>>|undefined,browser:Awaited<ReturnType<typeof chromium.launch>>|undefined,server:any;
 try{
  await setupControl(config);control=await createControlApp(config);const owner=(await control.store.credentials('admin.demo'))!,org=(await control.store.createOrganization(owner,'Cliente de perfiles nativo')).id;
  const password='Cuenta nativa '+randomBytes(24).toString('hex');await control.customers.createAdministrator(owner,org,{requestId:randomUUID(),username:'admin.perfiles.native',name:'Administración del ensayo nativo',password});
  const hotel=await control.store.createProperty(owner,{requestId:randomUUID(),organizationId:org,name:'Ensayo con perfiles',slug:'ensayo-perfiles',modules:['lodging'],storageKind:'pms'});
  const link=await control.pms.configure(owner,hotel.id,'http://127.0.0.1:22971','custom','commercial_validation'),credential=(await control.pms.authenticate(link.clientId,link.clientSecret)).credentialVersion;
  await control.pms.ready(link.clientId,credential,{databaseId:randomUUID(),propertyId:hotel.id,revision:'c'.repeat(40),template:'custom',mode:'commercial_validation',operationsEnabled:true,runtimeId:randomUUID(),operationalRoles:['jefe_recepcion','ama_de_llaves','housekeeping','maintenance','responsable_area','resp_administracion','comercial']});
  const other=await control.store.createProperty(owner,{organizationId:org,name:'Otro hotel pendiente de perfiles',slug:'otro-perfiles',modules:['lodging']});
  server=control.app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));config.origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  browser=await chromium.launch({headless:true,executablePath:process.env.XENIA_BROWSER_PATH||undefined});const context=await browser.newContext({viewport:{width:391,height:844}}),page=await context.newPage();page.setDefaultTimeout(12000);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(config.origin);await page.locator('#username').fill('admin.perfiles.native');await page.locator('#password').fill(password);await page.locator('#login-form .primary').click();await expect(page.locator('#workspace')).toBeVisible();await page.locator('#team-tab').click();
  await page.locator(`#team-property-options input[value="${hotel.id}"]`).check();await expect(page.locator('#team-role option')).toHaveCount(XENIA_PROPERTY_ROLE_CATALOG.length);
  assert.equal(await page.locator('#team-role option[value="housekeeping"]').isDisabled(),false);for(const role of ['restaurant','spa','events','resp_deposito'])assert.equal(await page.locator(`#team-role option[value="${role}"]`).isDisabled(),true);
  await page.locator('#team-role').selectOption('housekeeping');await expect(page.locator('#team-role-description')).toContainText('tareas de limpieza asignadas');
  await page.locator(`#team-property-options input[value="${other.id}"]`).check();assert.equal(await page.locator('#team-role').evaluate((select:HTMLSelectElement)=>select.checkValidity()),false);
  await page.locator(`#team-property-options input[value="${other.id}"]`).uncheck();assert.equal(await page.locator('#team-role').evaluate((select:HTMLSelectElement)=>select.checkValidity()),true);
  await page.locator('#team-name').fill('Limpieza del ensayo');await page.locator('#team-username').fill('limpieza.perfiles.native');await page.locator('#team-password').fill(password);
  const created=page.waitForResponse(response=>response.url().endsWith(`/api/organizations/${org}/users`)&&response.request().method()==='POST');await page.getByRole('button',{name:'Crear colaborador',exact:true}).click();assert.equal((await created).status(),201);
  const account=(await control.store.credentials('limpieza.perfiles.native'))!;const card=page.locator(`[data-principal-id="${account.id}"]`);await expect(card).toBeVisible();const selector=card.getByRole('combobox',{name:`Permiso de Limpieza del ensayo en ${hotel.name}`});await expect(selector).toHaveValue('housekeeping');
  await selector.selectOption('maintenance');const saved=page.waitForResponse(response=>response.url().endsWith(`/users/${account.id}/properties/${hotel.id}`)&&response.request().method()==='PUT');await card.locator(`button[data-property-id="${hotel.id}"]`).click();assert.equal((await saved).status(),200);await expect(selector).toHaveValue('maintenance');
  const membership=(await control.store.central.query('SELECT role FROM xenia_control.memberships WHERE principal_id=$1 AND property_id=$2',[account.id,hotel.id])).rows[0];assert.equal(membership.role,'maintenance');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),'Central profile selectors must fit the phone viewport');
  if(process.env.XENIA_SCREENSHOT_DIR){await mkdir(process.env.XENIA_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.XENIA_SCREENSHOT_DIR+'/central-operational-profiles.png',fullPage:true});}
  assert.deepEqual(errors,[]);await context.close();
 }finally{await browser?.close();if(server)await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});await control?.store.close();fixture.close();}
});
