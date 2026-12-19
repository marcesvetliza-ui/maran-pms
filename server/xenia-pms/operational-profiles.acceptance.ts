import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {expect,type Page,type BrowserContext} from '@playwright/test';
import {xeniaProfileHome} from '../../shared/xeniaPropertyRoles';
const roles=['jefe_recepcion','ama_de_llaves','housekeeping','maintenance','responsable_area','resp_administracion','comercial'] as const;
/** Creates actual collaborators in the central UI, then exercises their real SSO
 * sessions against the compiled common PMS. Uses only the caller's own fixture. */
export async function exerciseOperationalProfiles(admin:Page,options:{controlOrigin:string;origin:string;organizationId:string;propertyId:string;roomId:string;password:string;onAccount?:(id:string)=>void},captureDir?:string){
 const {controlOrigin,origin,organizationId,propertyId,roomId,password}=options;
 const contexts:BrowserContext[]=[],accounts=new Map<string,{page:Page;id:string;principalId:string}>();
 const headers={Origin:origin},central=admin.context().request;
 const session=await (await central.get(controlOrigin+'/api/session')).json();const centralHeaders={Origin:controlOrigin,'X-CSRF-Token':session.csrfToken};
 const send=async(page:Page,method:'get'|'post'|'patch'|'put'|'delete',path:string,data:unknown,status=200)=>{
  const response=await page.context().request[method](origin+path,{headers,timeout:12000,...(method==='get'?{}:{data})});assert.equal(response.status(),status,path+': '+(await response.text()).slice(0,500));return status===204?null:response.json();
 };
 try{
  const hub=await admin.context().newPage();hub.setDefaultTimeout(12000);await hub.goto(controlOrigin);await hub.locator('#team-tab').click();
  for(const role of roles){
   const username='profile.'+role+'.'+randomUUID().slice(0,8);
   await hub.locator('#team-name').fill('Ensayo '+role);await hub.locator('#team-username').fill(username);await hub.locator('#team-password').fill(password);
   await hub.locator(`#team-property-options input[value="${propertyId}"]`).check();await hub.locator('#team-role').selectOption(role);
   const response=hub.waitForResponse(r=>r.url().endsWith(`/api/organizations/${organizationId}/users`)&&r.request().method()==='POST');await hub.locator('#team-user-form .primary').click();const created=await response;assert.equal(created.status(),201,await created.text());const principal=await created.json();options.onAccount?.(principal.id);
   const context=await admin.context().browser()!.newContext({ignoreHTTPSErrors:true,locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires',viewport:{width:1440,height:1000}});contexts.push(context);const page=await context.newPage();page.setDefaultTimeout(12000);
   await page.goto(controlOrigin);await page.locator('#username').fill(username);await page.locator('#password').fill(password);await page.locator('#login-form .primary').click();await page.locator('#open-pms').click();await expect(page).toHaveURL(origin+xeniaProfileHome(role));await expect(page.getByTestId('text-current-user')).toContainText('Ensayo '+role);
   const me=await send(page,'get','/api/auth/me',undefined);assert.equal(me.role,role);accounts.set(role,{page,id:me.id,principalId:principal.id});
   for(const path of ['/api/admin/users','/api/system-settings','/api/programming-support/chat'])assert.equal((await context.request.get(origin+path)).status(),403,role+': '+path);
   if(['housekeeping','ama_de_llaves','maintenance','responsable_area'].includes(role))for(const path of ['/api/payments','/api/reservations','/api/guests/person'])assert.equal((await context.request.get(origin+path)).status(),403,role+': '+path);
   console.log('operational-profiles: native central creation and SSO verified for '+role);
  }
  const worker=accounts.get('housekeeping')!,supervisor=accounts.get('ama_de_llaves')!,technician=accounts.get('maintenance')!,area=accounts.get('responsable_area')!,chief=accounts.get('jefe_recepcion')!,sales=accounts.get('comercial')!,finance=accounts.get('resp_administracion')!;
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date());
  const rooms=await send(supervisor.page,'get','/api/rooms',undefined);assert.ok(rooms.some((room:any)=>room.id===roomId));for(const room of rooms)for(const key of ['notes','baseRate','guest','phone','email'])assert.equal(key in room,false);
  await send(supervisor.page,'put',`/api/housekeeping/availability/${worker.id}/${day}`,{status:'working',shift:'morning',startTime:'08:00',endTime:'16:00',notes:'Ensayo del perfil'},200);
  const task=await send(supervisor.page,'post','/api/housekeeping',{roomId,taskType:'deep_clean',priority:'normal',scheduledDate:day,assignedTo:worker.id,notes:'Ensayo de acceso asignado'},201);
  const unassigned=await send(supervisor.page,'post','/api/housekeeping',{roomId,taskType:'turndown',priority:'normal',scheduledDate:day},201);
  const own=await send(worker.page,'get','/api/housekeeping?date='+day+'&assignedTo='+supervisor.id,undefined);assert.ok(own.some((value:any)=>value.id===task.id));assert.ok(own.every((value:any)=>value.assignedTo===worker.id));
  await send(worker.page,'post',`/api/housekeeping/${unassigned.id}/start`,{},403);await send(worker.page,'post',`/api/housekeeping/${task.id}/inspect`,{},403);await send(worker.page,'get','/api/housekeeping/staff',undefined,403);
  await send(supervisor.page,'delete','/api/housekeeping/'+unassigned.id,{},204);
  await worker.page.goto(origin+'/housekeeping');await expect(worker.page.getByRole('heading',{name:'Housekeeping',exact:true})).toBeVisible();await expect(worker.page.getByRole('tab',{name:'Objetos perdidos',exact:true})).toHaveCount(0);
  for(const action of ['start','complete']){const saved=worker.page.waitForResponse(r=>new URL(r.url()).pathname===`/api/housekeeping/${task.id}/${action}`&&r.request().method()==='POST');await worker.page.getByTestId(`button-${action}-task-${task.id}`).click();await worker.page.getByTestId('button-confirm-action').click();assert.equal((await saved).status(),200);}
  await supervisor.page.goto(origin+'/housekeeping');const view=supervisor.page.getByTestId('button-toggle-mobile-view');await expect(view).toBeVisible();if((await view.innerText()).includes('Vista móvil'))await view.click();await expect(supervisor.page.getByTestId('button-inspect-task-'+task.id)).toBeVisible();const inspected=supervisor.page.waitForResponse(r=>new URL(r.url()).pathname===`/api/housekeeping/${task.id}/inspect`&&r.request().method()==='POST');await supervisor.page.getByTestId('button-inspect-task-'+task.id).click();await supervisor.page.getByTestId('button-confirm-action').click();assert.equal((await inspected).status(),200);
  assert.equal((await send(supervisor.page,'get','/api/housekeeping/'+task.id,undefined)).status,'inspected');await send(area.page,'get','/api/housekeeping/planning?date='+day,undefined);await send(area.page,'get','/api/maintenance/work-orders',undefined);
  await technician.page.getByRole('tab',{name:'Equipos e instalaciones',exact:true}).click();await technician.page.getByRole('button',{name:'Nuevo equipo',exact:true}).click();await technician.page.locator('#equipment-name').fill('Equipo perfil '+randomUUID().slice(0,6));await technician.page.locator('#equipment-location').fill('Sector de ensayo');const equipmentSaved=technician.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/maintenance/equipment'&&r.request().method()==='POST');await technician.page.getByRole('button',{name:'Guardar ficha',exact:true}).click();assert.equal((await equipmentSaved).status(),201);
  await send(chief.page,'get','/api/reservations',undefined);await send(chief.page,'get','/api/cash/shifts?area=reception',undefined);await send(sales.page,'get','/api/presupuestos',undefined);await send(finance.page,'get','/api/companies',undefined);
  await send(sales.page,'post','/api/payments',{},403);await send(finance.page,'get','/api/reservations',undefined,403);
  const names=await send(finance.page,'get','/api/guests',undefined);for(const value of names)for(const key of ['documentNumber','phone','email','notes'])assert.equal(key in value,false);
  const changed=await central.put(controlOrigin+`/api/organizations/${organizationId}/users/${worker.principalId}/properties/${propertyId}`,{headers:centralHeaders,data:{role:'maintenance'}});assert.equal(changed.status(),200,await changed.text());await send(worker.page,'get','/api/housekeeping',undefined,401);
  const reverted=await central.put(controlOrigin+`/api/organizations/${organizationId}/users/${worker.principalId}/properties/${propertyId}`,{headers:centralHeaders,data:{role:'housekeeping'}});assert.equal(reverted.status(),200);await send(worker.page,'get','/api/housekeeping',undefined,401);
  const proof={profiles:[...roles],nativeCentralCreation:true,realSso:true,roleSpecificHome:true,assignedWorkerOnly:true,nativeWorkerStartComplete:true,nativeSupervisorInspection:true,nativeMaintenanceEquipment:true,restrictedLookupViews:true,financialGuestAdminLimits:true,openSessionInvalidatedOnRoleChange:true,regrantDoesNotReviveSession:true,providersCalled:0};
  if(captureDir){mkdirSync(captureDir,{recursive:true});await supervisor.page.screenshot({path:captureDir+'/operational-profile-supervisor.png',fullPage:true});writeFileSync(captureDir+'/operational-profiles.json',JSON.stringify(proof,null,2));}await hub.close();return proof;
 }catch(error){if(captureDir){mkdirSync(captureDir,{recursive:true});for(const [role,account]of accounts)if(['housekeeping','ama_de_llaves'].includes(role)){await account.page.screenshot({path:captureDir+'/profile-failure-'+role+'.png',fullPage:true}).catch(()=>{});writeFileSync(captureDir+'/profile-failure-'+role+'.txt',await account.page.locator('body').innerText().catch(()=>''));}}throw error;}finally{for(const context of contexts)await context.close();}
}
