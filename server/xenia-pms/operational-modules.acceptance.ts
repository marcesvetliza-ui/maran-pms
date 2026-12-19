import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {expect,type Page} from '@playwright/test';

/** Shared native screens and persisted workflows on the compiled, isolated PMS. */
export async function exerciseOperationalModules(admin:Page,reception:Page,origin:string,roomId:string,captureDir?:string,taskOrigin:'checkout'|'controlled_fixture'='checkout'){
 const request=admin.context().request,headers={Origin:origin};
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date());
 const send=async(method:'get'|'post'|'put'|'patch'|'delete',path:string,data:unknown,status:number)=>{
  const r=await request[method](origin+path,{headers,timeout:12000,...(method==='get'?{}:{data})});assert.equal(r.status(),status,path+': '+(await r.text()).slice(0,800));return status===204?null:r.json();
 };
 const rooms=await send('get','/api/rooms',undefined,200),room=rooms.find((r:any)=>r.id===roomId);assert.ok(room);
 const worker=await send('post','/api/housekeeping/staff',{fullName:'Operaria de ensayo '+randomUUID().slice(0,8),kind:'permanent',date:day},201);
 await send('put',`/api/housekeeping/availability/${worker.id}/${day}`,{status:'working',shift:'morning',startTime:'08:00',endTime:'16:00',notes:'Jornada ficticia'},200);
 await send('patch',`/api/housekeeping/room/${roomId}/status`,{status:'dirty',expectedStatus:room.status,reason:'Ensayo de limpieza'},200);
 const pending=await send('get','/api/housekeeping?date='+day,undefined,200);
 const inherited=taskOrigin==='checkout'?pending.find((t:any)=>t.roomId===roomId&&t.taskType==='checkout_clean'&&t.status==='pending'):await send('post','/api/housekeeping',{roomId,taskType:'checkout_clean',priority:'normal',scheduledDate:day,notes:'Tarea ficticia del circuito publicado'},201);
 assert.ok(inherited,'The selected task origin must supply the expected cleaning task');
 assert.equal((await request.post(origin+'/api/housekeeping',{headers,data:{roomId,taskType:'checkout_clean',priority:'normal',scheduledDate:day}})).status(),409);
 const task=await send('post','/api/housekeeping/assign',{roomId,date:day,assignedTo:worker.id},200);assert.equal(task.id,inherited.id);
 assert.equal((await reception.context().request.post(origin+'/api/housekeeping',{headers,data:{roomId,scheduledDate:day}})).status(),403);
 assert.equal((await reception.context().request.get(origin+'/api/housekeeping/staff')).status(),403);
 const planning=await send('get','/api/housekeeping/planning?date='+day,undefined,200);assert.ok(planning.rooms.some((r:any)=>r.roomId===roomId||r.id===roomId));
 assert.equal((await request.put(origin+`/api/housekeeping/availability/${worker.id}/${day}`,{headers,data:{status:'working',shift:'morning',startTime:'08:00',endTime:'08:00',notes:''}})).status(),400);
 await admin.goto(origin+'/housekeeping');await expect(admin.getByRole('heading',{name:'Housekeeping',exact:true})).toBeVisible();
 await expect(admin.getByRole('link',{name:'Housekeeping',exact:true})).toBeVisible();
 if(captureDir){mkdirSync(captureDir,{recursive:true});await admin.screenshot({path:captureDir+'/housekeeping-native.png',fullPage:true});}
 await admin.getByTestId('button-toggle-mobile-view').click();
 const start=admin.waitForResponse(r=>new URL(r.url()).pathname===`/api/housekeeping/${task.id}/start`&&r.request().method()==='POST');
 await admin.getByTestId('button-start-task-'+task.id).click();await admin.getByTestId('button-confirm-action').click();assert.equal((await start).status(),200);
 const first=await send('get','/api/housekeeping/'+task.id,undefined,200);assert.equal(first.status,'in_progress');
 const replay=await send('post',`/api/housekeeping/${task.id}/start`,{},200);assert.equal(replay.startedAt,first.startedAt);
 const complete=admin.waitForResponse(r=>new URL(r.url()).pathname===`/api/housekeeping/${task.id}/complete`&&r.request().method()==='POST');
 await admin.getByTestId('button-complete-task-'+task.id).click();await admin.getByTestId('button-confirm-action').click();assert.equal((await complete).status(),200);
 const inspected=admin.waitForResponse(r=>new URL(r.url()).pathname===`/api/housekeeping/${task.id}/inspect`&&r.request().method()==='POST');
 await admin.getByTestId('button-inspect-task-'+task.id).click();await admin.getByTestId('button-confirm-action').click();assert.equal((await inspected).status(),200);
 assert.equal((await send('get','/api/housekeeping/'+task.id,undefined,200)).status,'inspected');
 const futureDay=new Date(new Date(day+'T12:00:00Z').getTime()+2*86400000).toISOString().slice(0,10);
 const futureTask=await send('post','/api/housekeeping',{roomId,taskType:'deep_clean',priority:'normal',scheduledDate:futureDay,assignedTo:worker.id},201);
 assert.equal((await request.post(origin+`/api/housekeeping/${futureTask.id}/start`,{headers,data:{}})).status(),409);
 console.log('operational-modules: '+taskOrigin+' task, assignment and native cleaning confirmations verified');
 const loanItem=await send('post','/api/loan-items',{name:'Elemento ficticio '+randomUUID().slice(0,6),totalQuantity:1},200);
 const loan=await send('post','/api/item-loans',{loanItemId:loanItem.id,roomNumber:room.roomNumber,quantity:1},200);await send('patch',`/api/item-loans/${loan.id}/return`,{},200);
 const found=await send('post','/api/lost-found',{description:'Objeto ficticio del ensayo',category:'otro',location:'Recepción',foundDate:day,foundBy:'Personal de ensayo',status:'en_custodia'},200);
 await send('patch',`/api/lost-found/${found.id}/status`,{status:'contactado'},200);
 await send('post','/api/safe-box-openings',{roomId,date:day,openedBy:'Operador ficticio',requestedBy:'Ensayo'},201);
 assert.ok(Array.isArray(await send('get','/api/housekeeping/inventory',undefined,200)));

 await admin.goto(origin+'/maintenance');await expect(admin.getByRole('heading',{name:'Mantenimiento',exact:true})).toBeVisible();
 await admin.getByRole('tab',{name:'Equipos e instalaciones',exact:true}).click();
 const equipmentName='Equipo de ensayo '+randomUUID().slice(0,8),technicianName='Técnico de ensayo '+randomUUID().slice(0,8),orderTitle='Orden ficticia '+randomUUID().slice(0,8);
 await admin.getByRole('button',{name:'Nuevo equipo',exact:true}).click();await admin.locator('#equipment-name').fill(equipmentName);await admin.locator('#equipment-location').fill('Sector ficticio');
 const equipmentSaved=admin.waitForResponse(r=>new URL(r.url()).pathname==='/api/maintenance/equipment'&&r.request().method()==='POST');
 await admin.getByRole('button',{name:'Guardar ficha',exact:true}).click();const equipmentResponse=await equipmentSaved;assert.equal(equipmentResponse.status(),201);const equipment=(await send('get','/api/maintenance/equipment',undefined,200)).find((e:any)=>e.name===equipmentName);assert.ok(equipment);console.log('operational-modules: equipment created through its native form and read back');
 await admin.getByTestId('tab-staff').click();await admin.getByTestId('button-new-staff').click();await admin.getByTestId('input-staff-name').fill(technicianName);
 const staffSaved=admin.waitForResponse(r=>new URL(r.url()).pathname==='/api/maintenance/staff'&&r.request().method()==='POST');
 await admin.getByTestId('button-submit-staff').click();const staffResponse=await staffSaved;assert.equal(staffResponse.status(),201);const technician=(await send('get','/api/maintenance/staff',undefined,200)).find((s:any)=>s.name===technicianName);assert.ok(technician);console.log('operational-modules: own operational technician created through the native form');
 await admin.getByTestId('button-new-order').click();await admin.getByTestId('input-order-title').fill(orderTitle);await admin.getByTestId('input-order-location').fill('Sector ficticio');
 const orderSaved=admin.waitForResponse(r=>new URL(r.url()).pathname==='/api/maintenance/work-orders'&&r.request().method()==='POST');
 await admin.getByTestId('button-submit-order').click();const orderResponse=await orderSaved;assert.equal(orderResponse.status(),201);const order=(await send('get','/api/maintenance/work-orders',undefined,200)).find((o:any)=>o.title===orderTitle);assert.ok(order);console.log('operational-modules: native work order persisted');
 await send('put',`/api/maintenance/work-orders/${order.id}/equipment`,{equipmentId:equipment.id},200);
 await admin.getByTestId('tab-orders').click();
 const assigned=admin.waitForResponse(r=>new URL(r.url()).pathname===`/api/maintenance/work-orders/${order.id}`&&r.request().method()==='PATCH');
 await admin.getByTestId('select-assign-'+order.id).click();await admin.getByRole('option',{name:technician.name,exact:true}).click();
 assert.equal((await assigned).status(),200);
 for(const action of ['start','complete'] as const){
  const response=admin.waitForResponse(r=>new URL(r.url()).pathname===`/api/maintenance/work-orders/${order.id}`&&r.request().method()==='PATCH');
  await admin.getByTestId(`button-${action}-order-${order.id}`).click();assert.equal((await response).status(),200);
 }
 const persisted=await send('get',`/api/maintenance/work-orders/${order.id}`,undefined,200);assert.equal(persisted.status,'completed');assert.equal(persisted.assignedToId,technician.id);
 const history=await send('get',`/api/maintenance/equipment/${equipment.id}`,undefined,200);assert.ok(JSON.stringify(history).includes(order.id));assert.ok(JSON.stringify(history).includes('order_updated'));
 const key=randomUUID(),operation={requestId:key,title:'Solicitud vinculada de ensayo',description:'Reintento seguro',priority:'medium'};
 const linked=await send('post',`/api/maintenance/equipment/${equipment.id}/work-orders`,operation,201);
 const repeated=await send('post',`/api/maintenance/equipment/${equipment.id}/work-orders`,operation,201);assert.equal(repeated.id,linked.id);
 const block=await send('post','/api/maintenance/blocks',{roomId,blockFrom:'2098-02-01',blockTo:'2098-02-03',blockedBy:'Ensayo',notes:'Prueba temporal'},201);
 assert.ok((await send('get','/api/maintenance/blocks?roomId='+roomId,undefined,200)).some((b:any)=>b.id===block.id));await send('delete','/api/maintenance/blocks/'+block.id,{},204);
 const preventive=await send('post','/api/maintenance/preventive',{name:'Preventiva ficticia',nextDueAt:day,frequency:'monthly',frequencyDays:30},201);
 const done=await send('post',`/api/maintenance/preventive/${preventive.id}/done`,{doneNotes:'Comprobación del ensayo'},200);assert.equal(Number(done.last_overdue_days),0);
 const grouped=await send('post','/api/maintenance/preventive/rooms',{name:'Preventiva por habitación '+randomUUID().slice(0,6),intervalMonths:1},201);
 await send('post',`/api/maintenance/preventive/${grouped.id}/rooms/${roomId}/done`,{notes:'Comprobación por habitación'},201);
 const preventiveHistory=await send('get',`/api/maintenance/preventive/${grouped.id}/rooms/${roomId}/history`,undefined,200);
 assert.equal(preventiveHistory.length,1);assert.equal(preventiveHistory[0].notes,'Comprobación por habitación');assert.equal(preventiveHistory[0].performed_at,day);
 assert.equal((await reception.context().request.post(origin+'/api/maintenance/equipment',{headers,data:{name:'No autorizado',location:'Ensayo'}})).status(),403);
 for(const path of ['/api/restaurant/tables','/api/spa/services','/api/events','/api/reports/kpis'])assert.equal((await request.get(origin+path)).status(),403,path);
 const proof={taskOrigin,housekeepingNativeStartCompleteInspect:true,assignmentAndAvailability:true,retriesPreserveStart:true,loansLostFoundSafeBox:true,inventoryRead:true,maintenanceNativeEquipmentTechnicianOrder:true,equipmentHistory:true,linkedOrderRetry:true,roomBlockRemoved:true,preventiveGeneralAndPerRoom:true,receptionLimits:true,otherModulesBlocked:true,providersCalled:0};
 if(captureDir){await admin.screenshot({path:captureDir+'/maintenance-native.png',fullPage:true});writeFileSync(captureDir+'/operational-modules.json',JSON.stringify(proof,null,2));}
 return proof;
}
