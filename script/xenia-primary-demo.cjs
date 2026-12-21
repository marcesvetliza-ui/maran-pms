"use strict";
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict'),{chromium,expect,request}=require('@playwright/test');
const CONTROL='https://app.xeniapms.com',PMS='https://ensayo.qa.xeniapms.com',PROPERTY='d779ecbf-b470-45e3-999f-102b1e3d7c98',REVISION='cf9c31a23d9fc15b8f882cb576470965fcabbe04';
const contexts=[],runtimeErrors=[];let blockedAssistantWrites=0,tenderHistoryRequests=0,cardHistoryRequests=0;let step='disabled',proof,demoCompanyId,currentPage,currentProfile='none';
const DEMO_NAME='Empresa Demo Xenia - Ficticia',DEMO_CUIT='00-00000000-0',DEMO_NOTES="Registro ficticio exclusivo de la demo principal de Xenia. Sin validez fiscal; no enviar comunicaciones, emitir comprobantes ni registrar cobros reales.";
function scope(e,now=Date.now()){
 assert.equal(e.RAILWAY_PROJECT_ID,'04d6392e-514a-4a35-963e-1322c0671eb7');assert.equal(e.RAILWAY_ENVIRONMENT_ID,'4d702160-f43b-4fb4-b47d-d5531cfae523');assert.equal(e.RAILWAY_SERVICE_ID,'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62');
 assert.equal(e.ENSAYO_AUTHORIZATION,'ACCEPT_XENIA_SHARED_CORE_FIX_20261221');assert.equal(e.ENSAYO_EXPECTED_PMS_REVISION,REVISION);
 const until=Date.parse(e.ENSAYO_ACCESS_VALID_UNTIL||'');assert.ok(until>now&&until-now<=3600000);
 assert.ok(!Object.entries(e).some(([k,v])=>v&&(/^(OPENAI_|AI_INTEGRATIONS_|OWNER_|XENIA_INITIAL_ADMIN_|SUPPORT_SHARED_SECRET$|RAILWAY_TOKEN$)/.test(k)||/DATABASE_URL$/.test(k))));
}
function permitted(method,url){const u=new URL(url);return[CONTROL,PMS].includes(u.origin)&&(['GET','HEAD','OPTIONS'].includes(method)||method==='POST'&&(u.origin===CONTROL&&['/api/login','/api/logout'].includes(u.pathname)||u.origin===PMS&&u.pathname==='/api/auth/logout'));}
async function response(c,path,status=200){const url=path.startsWith('https://')?path:PMS+path;assert.ok([CONTROL,PMS].includes(new URL(url).origin));const r=await c.request.get(url,{timeout:12000});assert.equal(r.status(),status);return r;}
async function get(c,path){return(await response(c,path)).json();}
async function login(names,password,mobile=false,profile){
 assert.ok(password&&password!=='RETIRED');currentProfile=profile;
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({acceptDownloads:true,deviceScaleFactor:2,locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires',viewport:mobile?{width:390,height:844}:{width:1280,height:900}});
 const c={request:context.request,context,browser,detached:false,closed:false};contexts.push(c);
 await context.route('**/*',r=>{const q=r.request();if(q.method()==='GET'&&new URL(q.url()).origin===PMS&&/^\/api\/cash\/shifts\/[^/]+\/tender-rectifications$/.test(new URL(q.url()).pathname))tenderHistoryRequests++;if(q.method()==='GET'&&new URL(q.url()).origin===PMS&&/^\/api\/cash\/shifts\/[^/]+\/card-rectifications$/.test(new URL(q.url()).pathname))cardHistoryRequests++;if(permitted(q.method(),q.url()))return r.continue();if(q.method()==='POST'&&q.url().startsWith(PMS+'/api/xenia/assistant/'))blockedAssistantWrites++;return r.abort();});
 const p=await context.newPage();currentPage=p;p.setDefaultTimeout(12000);
 p.on('pageerror',e=>{if(runtimeErrors.length<8)runtimeErrors.push({profile,name:e.name,message:safeError(e)});});
 let ok=false;
 for(const name of names){await p.goto(CONTROL);await p.locator('#username').fill(name);await p.locator('#password').fill(password);const pending=p.waitForResponse(r=>r.url()===CONTROL+'/api/login'&&r.request().method()==='POST');await p.locator('#login-form .primary').click();const r=await pending;if(r.status()===401)continue;assert.equal(r.status(),200);ok=true;break;}
 assert.ok(ok);await expect(p.locator('#workspace')).toBeVisible();assert.equal((await get(c,CONTROL+'/api/session')).user.platformAdmin,false);
 const properties=await get(c,CONTROL+'/api/properties');assert.equal(properties.length,1);assert.equal(properties[0].id,PROPERTY);
 await p.locator('#open-pms').click();await expect(p).toHaveURL(PMS+'/planning');
 const health=await get(c,'/healthz');assert.equal(health.revision,REVISION);assert.equal(health.propertyId,PROPERTY);assert.equal(health.mode,'commercial_validation');assert.equal(health.readyForProduction,false);assert.equal(health.capabilities.commercialReports,true);
 await expect(p.getByTestId('text-planning-title')).toBeVisible();await expect(p.getByTestId('xenia-pms-context')).toContainText('DATOS FICTICIOS');
 assert.equal((await get(c,'/api/auth/me')).role,{admin:'admin',reception:'reception',viewer:'xenia_viewer'}[profile]);
 return{c,p,health};
}
async function detachUI(actor){
 const state=await actor.c.context.storageState();
 assert.ok(state.cookies.every(c=>['app.xeniapms.com','ensayo.qa.xeniapms.com'].includes(c.domain)));
 const api=await request.newContext({storageState:state,timeout:12000});
 await actor.c.context.close();await actor.c.browser.close();
 actor.c.request=api;actor.c.detached=true;
}
async function closeSession(c){
 if(c.closed)return;
 assert.equal((await c.request.post(PMS+'/api/auth/logout',{headers:{Origin:PMS},data:{},timeout:8000})).status(),200);
 const session=await get(c,CONTROL+'/api/session');
 if(session.user)assert.equal((await c.request.post(CONTROL+'/api/logout',{headers:{Origin:CONTROL,'X-CSRF-Token':session.csrfToken},data:{},timeout:8000})).status(),200);
 assert.equal((await c.request.get(PMS+'/api/auth/me',{timeout:8000})).status(),401);
 const central=await get(c,CONTROL+'/api/session');assert.ok(!central.user);
 c.closed=true;
 if(c.detached)await c.request.dispose();else{await c.context.close();await c.browser.close();}
}
async function walk(actor,pages){
 for(const [path,testid] of pages){
  step=currentProfile+':'+path;await actor.p.goto(PMS+path);
  await expect(actor.p.getByTestId(testid)).toBeVisible();
  await expect(actor.p.getByTestId('xenia-pms-context')).toContainText('DATOS FICTICIOS');
  await expect(actor.p.getByTestId('button-error-retry')).toHaveCount(0);
 }
}
async function cashHistory(actor){
 step=currentProfile+':cash-history';await actor.p.goto(PMS+'/cash-register');
 await expect(actor.p.getByTestId('tab-historial')).toBeVisible();
 const history=await get(actor.c,'/api/cash/summary');
 const closed=history.find(row=>['reception','recepcion'].includes(row.area)&&row.shiftId);
 assert.ok(closed,'La prueba necesita el cierre ficticio existente.');
 await actor.p.getByTestId('tab-historial').click();
 await expect(actor.p.getByTestId('history-row-'+closed.id)).toBeVisible();
 const reading=actor.p.waitForResponse(r=>r.url()===PMS+'/api/cash/shifts/'+closed.shiftId&&r.request().method()==='GET');
 await actor.p.getByTestId('btn-view-detail-'+closed.id).click();
 const result=await reading;assert.equal(result.status(),200);const detail=await result.json();
 assert.equal(detail.shift.id,closed.shiftId);assert.equal(detail.shift.status,'closed');assert.ok(detail.summary);
 const dialog=actor.p.getByRole('dialog',{name:'Detalle del Turno',exact:true});
 await expect(dialog).toBeVisible();await expect(dialog.getByText('Cerrado · solo lectura',{exact:true})).toBeVisible();
 await expect(dialog.getByTestId('cash-detail-scroll')).toContainText('Totales registrados en el cierre');
 step=currentProfile+':cash-history-no-alerts';await expect(dialog.getByRole('alert')).toHaveCount(0);
 await expect(dialog.getByText('Rectificaciones de medios — cierre original conservado',{exact:true})).toHaveCount(0);
 assert.equal(tenderHistoryRequests,0);assert.equal(cardHistoryRequests,0);await actor.p.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
}
async function companySummary(actor){
 const summary=await get(actor.c,'/api/companies/'+demoCompanyId+'/commercial-summary');
 assert.equal(summary.reservationCount,0);assert.equal(summary.cancelledCount,0);assert.equal(summary.latestCreatedDate,null);assert.deepEqual(summary.billing,[]);
 await actor.p.goto(PMS+'/companies');await expect(actor.p.getByTestId('page-companies')).toBeVisible();
 await actor.p.getByTestId('input-search-company').fill(DEMO_NAME);
 await actor.p.getByTestId('button-detail-company-'+demoCompanyId).click();
 const panel=actor.p.getByTestId('company-commercial-summary');await expect(panel).toBeVisible();
 await expect(panel).toContainText('Incluye 0 canceladas');await expect(panel).toContainText('No es cobro ni saldo de cuenta corriente');
}
function safeLocation(url){try{const u=new URL(url);return{origin:u.origin,path:u.pathname};}catch{return null;}}
function safeError(error){const first=String(error?.message||'').split('\n')[0];return /cookie|authorization|password|token|secret/i.test(first)?'[detalle omitido]':safeText(first);}
function safeText(s){return String(s||'').replace(/https?:\/\/[^\s)]+/g,u=>{const a=safeLocation(u);return a?a.origin+a.path:'[url]';}).slice(0,500);}
async function diagnostics(){try{return{profile:currentProfile,location:currentPage?safeLocation(currentPage.url()):null,visibleTestIds:currentPage&&!currentPage.isClosed()?await currentPage.locator('[data-testid]').evaluateAll(ns=>ns.filter(n=>{const r=n.getBoundingClientRect();return r.width>0&&r.height>0;}).map(n=>n.getAttribute('data-testid')).slice(0,70)):[],runtimeErrors};}catch{return{profile:currentProfile,runtimeErrors};}}
function csvRows(csv){const rows=[];let row=[],cell='',quoted=false;csv=csv.replace(/^\uFEFF/,'');for(let i=0;i<csv.length;i++){const ch=csv[i];if(ch==='"'){if(quoted&&csv[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){row.push(cell);cell='';}else if(ch==='\n'&&!quoted){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}else cell+=ch;}assert.equal(quoted,false);if(cell||row.length){row.push(cell.replace(/\r$/,''));rows.push(row);}return rows;}
async function denied(actor,companyId){for(const path of['package-sales','reservation-segments'])await response(actor.c,'/api/reports/commercial/'+path+'?from=2026-12-01&to=2026-12-31',403);await actor.p.goto(PMS+'/reports');await expect(actor.p.getByRole('alert')).toHaveText('Los informes comerciales no están disponibles para tu acceso a este establecimiento.');await expect(actor.p.getByTestId('tabs-reports')).toHaveCount(0);return companyId;}
function canonical(v){return Array.isArray(v)?v.map(canonical).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;}
async function operatingSnapshot(c){const hash=createHash('sha256');for(const path of['/api/rooms','/api/rate-plans','/api/reservations','/api/cash/shifts?area=reception'])hash.update(path+JSON.stringify(canonical(await get(c,path))));return hash.digest('hex');}
async function findDemoCompany(admin){
 const all=await get(admin.c,'/api/companies'),matches=all.filter(c=>c.razonSocial===DEMO_NAME);assert.equal(matches.length,1);
 assert.equal(matches[0].cuilCuit,DEMO_CUIT);assert.equal(matches[0].notes,DEMO_NOTES);demoCompanyId=matches[0].id;
 assert.equal(demoCompanyId,'425c7eed-4448-4664-9766-16ff12384a21');
}
async function run(){
 if(process.env.DEMO_PROFILE_ACCEPTANCE_ENABLED!=='true'){console.log(JSON.stringify({status:'xenia_demo_profile_acceptance_disabled',modelCalls:0,credentialsReady:['ENSAYO_PASSWORD','ENSAYO_STAFF_PASSWORD','ENSAYO_VIEWER_PASSWORD'].some(k=>!!process.env[k]&&process.env[k]!=='RETIRED')}));return;}
 step='scope';scope(process.env);
 step='admin';const admin=await login(['admin.ensayo.20261216','admin.ensayo.20261215'],process.env.ENSAYO_PASSWORD,true,'admin');
 step='preserved-history';const preserved=await get(admin.c,'/api/xenia/assistant/cases');const failed=preserved.find(c=>c.id==='8ed60845-3d7d-40e4-8571-4f04ba8a4e78');assert.ok(failed&&failed.status==='failed'&&failed.messages.every(m=>m.author!=='assistant'));assert.equal(Object.hasOwn(failed,'version'),false);const before=await get(admin.c,'/api/xenia/assistant/usage');assert.equal(before.dailyUsd,.25);assert.equal(before.reservedUsd,0);
 step='demo-company';const operatingBefore=await operatingSnapshot(admin.c);await findDemoCompany(admin);
 step='reports-ui';await admin.p.goto(PMS+'/reports');await expect(admin.p.getByTestId('reports-page')).toBeVisible();await expect(admin.p.getByTestId('button-area-comercial')).toBeVisible();assert.equal(await admin.p.locator('[data-testid^="button-area-"]').count(),1);await expect(admin.p.getByTestId('button-export-csv')).toBeEnabled();
 const from=await admin.p.getByTestId('input-date-from').inputValue(),to=await admin.p.getByTestId('input-date-to').inputValue(),q='?from='+from+'&to='+to;
 const packages=await get(admin.c,'/api/reports/commercial/package-sales'+q);assert.deepEqual(packages.period,{from,to});assert.equal(packages.dateBasis,'reservation_created');
 const packagePanel=admin.p.locator('[data-state="active"][role="tabpanel"]');await expect(packagePanel).toContainText('Vendidos: '+packages.totals.sold);await expect(packagePanel).toContainText('Pendientes / tentativas: '+packages.totals.pending);
 step='segments-ui';await admin.p.getByTestId('tab-reservation-segments').click();await expect(admin.p.getByTestId('button-export-csv')).toBeEnabled();const segments=await get(admin.c,'/api/reports/commercial/reservation-segments'+q);assert.deepEqual(segments.period,{from,to});assert.equal(segments.passingThrough,null);assert.equal(segments.channels.reduce((n,r)=>n+r.count,0),segments.total-segments.cancelled);assert.equal(segments.profiles.reduce((n,r)=>n+r.count,0),segments.total-segments.cancelled);
 const segmentPanel=admin.p.locator('[data-state="active"][role="tabpanel"]');await expect(segmentPanel).toContainText('Reservas creadas en el período: '+segments.total);await expect(segmentPanel).toContainText('sus totales no se suman entre sí');
 step='csv-download';const pending=admin.p.waitForEvent('download');await admin.p.getByTestId('button-export-csv').click();const download=await pending;assert.match(download.suggestedFilename(),/^segmentos-por-creacion-.*\.csv$/);const stream=await download.createReadStream();assert.ok(stream);const chunks=[];for await(const chunk of stream)chunks.push(chunk);const rows=csvRows(Buffer.concat(chunks).toString('utf8'));
 assert.deepEqual(rows[0],['Desde (creación)','Hasta (creación)','Dimensión (no sumar entre dimensiones)','Clasificación','Reservas']);assert.equal(rows.length,1+segments.channels.length+segments.profiles.length+5);for(const row of rows.slice(1)){assert.equal(row.length,5);assert.equal(row[0],from);assert.equal(row[1],to);}assert.ok(rows.some(row=>row[3]==='De paso'&&row[4]==='Sin dato'));
 for(const path of['package-sales','reservation-segments']){await response(admin.c,'/api/reports/commercial/'+path+'?from=invalid&to='+to,400);await response(admin.c,'/api/reports/commercial/'+path+'?from='+to+'&to='+from,400);}
 step='company-ui';const companies=await get(admin.c,'/api/companies');const company=companies.find(c=>c.id===demoCompanyId);assert.ok(company);const missing='/api/companies/00000000-0000-4000-8000-000000000001/commercial-summary';await response(admin.c,missing,404);
 await admin.p.goto(PMS+'/companies');await expect(admin.p.getByTestId('page-companies')).toBeVisible();if(company){const summary=await get(admin.c,'/api/companies/'+company.id+'/commercial-summary');assert.equal(summary.reservationCount,0);assert.equal(summary.cancelledCount,0);assert.equal(summary.latestCreatedDate,null);assert.deepEqual(summary.billing,[]);await admin.p.getByTestId('input-search-company').fill(company.razonSocial);await admin.p.getByTestId('button-detail-company-'+company.id).click();const summaryPanel=admin.p.getByTestId('company-commercial-summary');await expect(summaryPanel).toBeVisible();await expect(summaryPanel).toContainText('Incluye '+summary.cancelledCount+' canceladas');await expect(summaryPanel).toContainText('No es cobro ni saldo de cuenta corriente');}else{assert.equal(companies.length,0);await expect(admin.p.getByText('No hay empresas registradas',{exact:true})).toBeVisible();}

 await cashHistory(admin);
 step='capture-picker';await admin.p.goto(PMS+'/planning');await expect(admin.p.getByTestId('text-planning-title')).toBeVisible();
 const capture=await admin.p.screenshot({fullPage:false,animations:'disabled'});
 step='capture-open-chat';await admin.p.getByTestId('button-xenia-assistant').click();await expect(admin.p.getByTestId('assistant-budget')).toBeVisible();
 step='capture-chat-dialog';const dialog=admin.p.getByRole('dialog',{name:'Asistente Xenia',exact:true});await expect(dialog).toBeVisible();
 async function chooseCapture(){
  step='capture-filechooser';const choosing=admin.p.waitForEvent('filechooser');await dialog.getByTestId('button-attach-xenia-assistant').click();
  await (await choosing).setFiles({name:'captura-ensayo.png',mimeType:'image/png',buffer:capture});
  step='capture-preview';const image=dialog.getByTestId('xenia-assistant-capture-preview').getByRole('img',{name:'Vista previa de la captura que vas a enviar',exact:true});
  await expect(image).toBeVisible();await expect(image).toHaveJSProperty('complete',true);await expect(admin.p.getByTestId('button-send-xenia-assistant')).toBeEnabled();
  step='capture-dimensions';const dimensions=await image.evaluate(i=>({width:i.naturalWidth,height:i.naturalHeight,source:i.src}));
  assert.ok(dimensions.width>0&&dimensions.height>0&&dimensions.width<=1600&&dimensions.height<=1600);
  const raw=Buffer.from(dimensions.source.split(',')[1],'base64');assert.ok(raw.length>=24&&raw.length<=500000);
 }
 await chooseCapture();await admin.p.getByRole('button',{name:'Quitar captura',exact:true}).click();await expect(admin.p.getByTestId('xenia-assistant-capture-preview')).toHaveCount(0);
 await expect(admin.p.getByTestId('button-send-xenia-assistant')).toBeDisabled();
 step='capture-new-draft';await chooseCapture();await admin.p.getByRole('button',{name:'Nueva consulta',exact:true}).click();
 await expect(admin.p.getByTestId('xenia-assistant-capture-preview')).toHaveCount(0);await expect(admin.p.getByTestId('button-send-xenia-assistant')).toBeDisabled();
 await admin.p.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
 await detachUI(admin);
 step='staff';const staff=await login(['recepcion.ensayo.20261216b','recepcion.ensayo.20261216'],process.env.ENSAYO_STAFF_PASSWORD,false,'reception');
 await walk(staff,[['/reservations','text-reservations-title'],['/check-in','text-checkin-title'],['/check-out','text-checkout-title'],['/rooms','text-rooms-title'],['/guests','text-guests-title']]);
 step='staff-cash';await staff.p.goto(PMS+'/cash-register');await expect(staff.p.getByRole('heading',{name:'Caja de recepción · Prueba',exact:true})).toBeVisible();await expect(staff.p.getByTestId('tab-reception')).toBeVisible();
 await cashHistory(staff);
 step='staff-company';await companySummary(staff);
 step='staff-report-permission';await denied(staff);await closeSession(staff.c);
 step='viewer';const viewer=await login(['consulta.ensayo.20261216b','consulta.ensayo.20261216'],process.env.ENSAYO_VIEWER_PASSWORD,false,'viewer');
 await walk(viewer,[['/reservations','text-reservations-title'],['/rooms','text-rooms-title'],['/guests','text-guests-title']]);
 step='viewer-assistant-hidden';await expect(viewer.p.getByTestId('button-xenia-assistant')).toHaveCount(0);
 step='viewer-readonly';await viewer.p.goto(PMS+'/planning');await expect(viewer.p.getByTestId('text-planning-title')).toBeVisible();
 // The existing seed grants operations screens as READ views to xenia_viewer.
 // Only XENIA_QA_OPERATE_STAY is absent (setup.ts seedQaOperations).
 await expect(viewer.p.getByTestId('nav-new-reservation')).toHaveCount(0);
 for(const id of ['nav-check-in','nav-check-out','nav-cash-register'])await expect(viewer.p.getByTestId(id)).toBeVisible();
 await walk(viewer,[['/check-in','text-checkin-title'],['/check-out','text-checkout-title']]);
 step='viewer-cash-readonly';await viewer.p.goto(PMS+'/cash-register');
 await expect(viewer.p.getByRole('heading',{name:'Caja de recepción · Prueba',exact:true})).toBeVisible();
 await expect(viewer.p.getByTestId('tab-reception')).toBeVisible();
 await expect(viewer.p.locator('[data-testid^="btn-open-shift-"]:enabled,[data-testid^="btn-close-shift-header-"]:enabled,[data-testid^="btn-tomar-turno-"]:enabled')).toHaveCount(0);
 await cashHistory(viewer);
 step='viewer-operation-rejection';
 // Empty bodies and nonexistent IDs cannot form valid financial operations.
 // The role boundary must reject them with 403 BEFORE validation or handlers.
 const fixture='00000000-0000-4000-8000-000000000001';
 for(const path of ['/api/reservations/'+fixture+'/check-in','/api/reservations/'+fixture+'/check-out','/api/charges','/api/payments','/api/cash/shifts/open','/api/cash/shifts/'+fixture+'/close']){
  const r=await viewer.c.request.post(PMS+path,{headers:{Origin:PMS},data:{},timeout:12000});assert.equal(r.status(),403);
  const body=await r.json();assert.equal(body.error??body.message,'Tu acceso a este establecimiento es de consulta.');
 }
 await response(viewer.c,'/api/xenia/assistant/usage',403);
 step='viewer-report-permission';await denied(viewer);await response(viewer.c,'/api/companies/'+demoCompanyId+'/commercial-summary',403);await closeSession(viewer.c);
 step='operating-data';assert.equal(await operatingSnapshot(admin.c),operatingBefore);
 step='budget';const after=await get(admin.c,'/api/xenia/assistant/usage');assert.equal(after.dailyUsd,.25);assert.equal(after.spentUsd,before.spentUsd);assert.equal(after.responsesUsed,before.responsesUsed);assert.equal(after.reservedUsd,0);
 assert.equal(blockedAssistantWrites,0);assert.equal(tenderHistoryRequests,0);assert.equal(cardHistoryRequests,0);assert.deepEqual(runtimeErrors,[]);proof={status:'xenia_shared_core_ui_verified',revision:REVISION,propertyId:PROPERTY,primaryDemo:true,cashHistoryProfiles:3,cashHistoryReadOnlyVerified:true,optionalTenderHistoryRequests:tenderHistoryRequests,optionalCardHistoryRequests:cardHistoryRequests,capturePickerVerified:true,captureBoundsVerified:true,captureDraftDiscardVerified:true,assistantWriteAttempts:blockedAssistantWrites,failedCaseVersionHidden:true,failedCasePreserved:true,companyId:demoCompanyId,companyReused:true,companyWriteRequests:0,operationalReadSnapshotsUnchanged:true,remainingUsd:after.remainingUsd,renewsAt:after.renewsAt,packageTotalsMatch:true,segmentTotalsMatch:true,commercialAreaOnly:true,companySummaryVerified:!!company,companyEmptyStateVerified:!company,invalidPeriodsRejected:true,missingCompany404:true,staffReportDenied:true,staffCompanyPermitted:true,staffOperationalScreens:7,viewerReadScreens:7,viewerOperationsReadViews:true,viewerNewReservationHidden:true,viewerCashControlsDisabled:true,viewerDeniedMutationProbes:6,viewerAssistantDenied:true,viewerDenied:true,isolatedBrowserPerRole:true,csvPeriodMatches:true,csvRows:rows.length-1,mobileWidth:390,dailyUsd:after.dailyUsd,spentUsd:after.spentUsd,newModelCalls:0,financialWrites:0,personalAccountChanges:0,readyForProduction:false};
}
async function cleanup(){for(const c of contexts)await closeSession(c);return contexts.filter(c=>c.closed).length;}
module.exports={scope,permitted,csvRows,safeLocation,safeError};
if(require.main===module)(async()=>{
 let failed=false,cleanupFailed=false;
 const enabled=process.env.DEMO_PROFILE_ACCEPTANCE_ENABLED==='true';
 try{await run();}
 catch(error){failed=true;console.log(JSON.stringify({status:'xenia_shared_core_ui_failed',step,assertion:error?.code==='ERR_ASSERTION',code:'check_failed',error:safeError(error),diagnostic:await diagnostics(),newModelCalls:0,financialWrites:0}));}
 finally{
  try{const sessionsClosed=await cleanup();if(proof&&!failed)console.log(JSON.stringify({...proof,sessionsClosed}));}
  catch{cleanupFailed=true;console.log(JSON.stringify({status:'xenia_shared_core_ui_cleanup_failed',step}));}
  for(const c of contexts){await c.context?.close().catch(()=>{});await c.browser?.close().catch(()=>{});}
 }
 // A completed finite check reports its result explicitly. The Railway
 // verifier requires the positive proof; process completion cannot pass it.
 console.log(JSON.stringify({status:'xenia_demo_execution_completed',outcome:enabled?(failed||cleanupFailed?'failed':'passed'):'disabled',validationPassed:enabled&&!failed&&!cleanupFailed&&!!proof,modelCalls:0}));
 process.exitCode=0;
})();
