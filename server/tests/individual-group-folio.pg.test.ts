import {randomUUID} from 'node:crypto';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import express from 'express';
vi.mock('../billing/billingConfig',async original=>{const actual=await original<any>();return {...actual,getBillingConfig:async()=>({...await actual.getBillingConfig(),modoArca:false,arcaAmbiente:'ficticio'})};});
const suite=process.env.CI==='true'&&/(127\.0\.0\.1|localhost):5432\/maran_test$/.test(process.env.DATABASE_URL||'')?describe:describe.skip;
let pool:any,server:any,url:string;const groups:string[]=[];const shift='group-flex-shift-'+randomUUID();
async function request(path:string,body:any){const r=await fetch(url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
async function fixture(){
 const group='individual-group-'+randomUUID();groups.push(group);const ids=[group+'a',group+'b'];
 await pool.query("INSERT INTO groups(id,group_code,name,check_in_date,check_out_date,status,master_folio_config,created_at) VALUES($1::text,$1::text,'Synthetic Individual Group','2026-11-10','2026-11-11','confirmed','accommodation',now())",[group]);
 for(const id of ids){
  await pool.query("INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,total_room_amount,base_rate_per_night,final_rate_per_night,status,created_at) VALUES($1::text,$1::text,$2,$3,$4,'2026-11-10','2026-11-11',1,121,121,121,'confirmed',now())",[id,id+'guest',id+'type',id+'room']);
  await pool.query('INSERT INTO group_reservation_links(id,group_id,reservation_id) VALUES($1,$2,$3)',[id+'link',group,id]);
 }
 const payment={reservationId:ids[0],amount:'121.00',method:'transferencia',date:'2026-11-11',reference:null,notes:null,receiptType:'factura_b',billingTarget:'guest',paymentRequestId:randomUUID()};
 const invoice={tipoComprobante:'FB',cliente:{razonSocial:'Synthetic AIMETTA',condicionIva:'Consumidor Final'},items:[{descripcion:'Alojamiento',cantidad:1,precioUnitario:121,subtotalNeto:100,subtotal:121,alicuotaIva:'21'}],reservaId:ids[0],sourceChargeIds:['accommodation'],sourceChargeAmounts:{accommodation:121},cashFormaPagoDetalle:[{method:'transferencia',amount:121}],creditOperationId:randomUUID(),prefacturaRecovery:{version:2,payments:[payment],checkoutRequested:true}};
 return {group,ids,payment,invoice};
}
suite('individual group room from its own prefactura',()=>{
 beforeAll(async()=>{
  ({pool}=await import('../db'));await pool.query((await import('../groupPaymentRequest')).GROUP_PAYMENT_REQUEST_SCHEMA_SQL);await pool.query("INSERT INTO cash_shifts(id,area,opened_by,status,shift_number,opened_at) VALUES($1,'reception','group-flex-test','open',999997,now())",[shift]);await(await import('../permissions')).loadRolePermissionsCache();
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:'individual-group-test',username:'Synthetic Individual Group',role:'admin'} as any;req.isAuthenticated=()=>true;next();});
  (await import('../routes/groups')).registerGroupsRoutes(app);(await import('../billing/routes')).registerBillingRoutes(app);(await import('../routes/reservations')).registerReservationsRoutes(app);
  server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));url=`http://127.0.0.1:${server.address().port}`;
 });
 afterAll(async()=>{
  if(server)await new Promise<void>(r=>server.close(()=>r()));
  for(const group of groups){
   const ids=(await pool.query('SELECT reservation_id FROM group_reservation_links WHERE group_id=$1',[group])).rows.map((r:any)=>r.reservation_id);
   await pool.query("DELETE FROM cash_movements WHERE payment_id IN(SELECT id FROM payments WHERE reservation_id=ANY($1::text[])) OR payment_id IN(SELECT id FROM group_payments WHERE group_id=$2)",[ids,group]);
   await pool.query('DELETE FROM account_movements WHERE reservation_id=ANY($1::text[])',[ids]);
   await pool.query('DELETE FROM payments WHERE reservation_id=ANY($1::text[])',[ids]);
   await pool.query('DELETE FROM charges WHERE reservation_id=ANY($1::text[])',[ids]);
   await pool.query('DELETE FROM billing_operations WHERE owner_id=ANY($1::text[])',[ids]);
   await pool.query('DELETE FROM sales_invoices WHERE reserva_id=ANY($1::text[]) OR group_id=$2',[ids,group]);await pool.query('DELETE FROM group_payments WHERE group_id=$1',[group]);await pool.query('DELETE FROM group_account_operations WHERE group_id=$1',[group]);
   await pool.query('DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_id=ANY($1::text[]))',[ids]);
   await pool.query('DELETE FROM folios WHERE entity_id=ANY($1::text[])',[ids]);
   await pool.query('DELETE FROM group_reservation_links WHERE group_id=$1',[group]);
   await pool.query('DELETE FROM reservation_changelog WHERE reservation_id=ANY($1::text[])',[ids]);
   await pool.query('DELETE FROM companies WHERE id=$1',[group+'company']);
   await pool.query('DELETE FROM reservations WHERE id=ANY($1::text[])',[ids]);await pool.query('DELETE FROM groups WHERE id=$1',[group]);
   await pool.query('DELETE FROM housekeeping_tasks WHERE room_id=ANY($1::text[])',[ids.map((id:string)=>id+'room')]);
   await pool.query('DELETE FROM rooms WHERE id=ANY($1::text[])',[ids.map((id:string)=>id+'room')]);
   await pool.query('DELETE FROM room_types WHERE id=ANY($1::text[])',[ids.map((id:string)=>id+'type')]);
  }await pool.query('DELETE FROM cash_shifts WHERE id=$1',[shift]);await pool?.end();
 });
 it.each(['accommodation','all','none'])('invoices an individual group room to CC from its original intent without a group payment or cash collection (%s)',async config=>{
  const f=await fixture(),id=f.ids[0],company=f.group+'company';
  await pool.query('UPDATE groups SET master_folio_config=$2 WHERE id=$1',[f.group,config]);
  await pool.query("INSERT INTO companies(id,razon_social,cuil_cuit,condicion_iva) VALUES($1,'Synthetic Company CC','30712345678','responsable_inscripto')",[company]);
  await pool.query("UPDATE reservations SET check_in_date='2026-12-03',check_out_date='2026-12-06',nights=3,total_room_amount=498000,base_rate_per_night=166000,final_rate_per_night=166000 WHERE id=$1",[id]);
  const sources={'accommodation:2026-12-03':166000,'accommodation:2026-12-04':166000,'accommodation:2026-12-05':166000};
  const original={...f.invoice,tipoComprobante:'FA',cliente:{razonSocial:'Synthetic Company CC',cuit:'30712345678',condicionIva:'Responsable Inscripto'},
   items:[{descripcion:'Alojamiento',cantidad:1,precioUnitario:498000,subtotalNeto:498000/1.21,subtotal:498000,alicuotaIva:'21'}],
   reservationBillingAction:'collect_and_invoice',reservationSettlementMethod:'cuenta_corriente',ccEntityType:'company',ccEntityId:company,
   cashFormaPago:'cuenta_corriente',cashFormaPagoDetalle:[{method:'cuenta_corriente',amount:498000}],puntoVentaOverride:5,
   sourceChargeIds:Object.keys(sources),sourceChargeAmounts:sources,prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}};
  const before=JSON.stringify(original);
  const issued=await request('/api/billing/invoices',original);expect(issued.status,JSON.stringify(issued.body)).toBe(201);
  const responses=await Promise.all([request('/api/billing/invoices',original),request('/api/billing/invoices',original)]);
  for(const r of responses){expect(r.status,JSON.stringify(r.body)).toBe(201);expect(r.body.id).toBe(issued.body.id);}
  expect(JSON.stringify(original)).toBe(before);
  expect((await pool.query('SELECT id,source_charge_amounts,payment_id FROM sales_invoices WHERE reserva_id=$1',[id])).rows).toHaveLength(1);
  const payments=(await pool.query('SELECT id,amount,method FROM payments WHERE reservation_id=$1',[id])).rows;
  expect(payments).toHaveLength(1);expect(payments[0]).toMatchObject({amount:'498000.00',method:'cuenta_corriente'});
  expect((await pool.query('SELECT type,amount,entity_type,entity_id,payment_id FROM account_movements WHERE reservation_id=$1',[id])).rows).toEqual([{type:'cargo',amount:'498000.00',entity_type:'company',entity_id:company,payment_id:payments[0].id}]);
  const movements=(await pool.query('SELECT movement_type,payment_method FROM cash_movements WHERE payment_id=$1',[payments[0].id])).rows;
  expect(movements).toHaveLength(1);expect(movements[0]).toMatchObject({movement_type:'informational',payment_method:'current_account'});
  expect((await pool.query('SELECT id FROM group_payments WHERE group_id=$1',[f.group])).rows).toHaveLength(0);
  expect((await pool.query('SELECT id FROM payments WHERE reservation_id=$1',[f.ids[1]])).rows).toHaveLength(0);
  expect((await pool.query('SELECT status FROM reservations WHERE id=$1',[id])).rows[0].status).toBe('confirmed');
  const snapshot=await(await import('../billing/groupInvoiceScope')).getGroupInvoiceSnapshot(f.group);
  expect(snapshot.sources.find(s=>s.id===`reservation:${id}:accommodation`)).toMatchObject({invoiced:498000,available:0});
  expect(snapshot.financial.operationalBalance).toBe(121);
  const duplicate=await request('/api/billing/invoices',{...original,creditOperationId:randomUUID()});expect(duplicate.status).toBe(409);
  expect((await pool.query('SELECT id FROM account_movements WHERE reservation_id=$1',[id])).rows).toHaveLength(1);
 });
 it.each(['accommodation', 'all', 'none'])('checks out one room of an existing group with %s coverage, preserving all debt and fiscal sources', async config => {
  const f = await fixture();
  const id = f.ids[0];
  await pool.query("UPDATE groups SET status='inhouse', master_folio_config=$2, created_at='2020-01-01', check_out_date=(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date+7 WHERE id=$1", [f.group, config]);
  await pool.query("UPDATE reservations SET status='checked_in', created_at='2020-01-01', check_out_date=(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date WHERE id=ANY($1::text[])", [f.ids]);
  await pool.query("INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Synthetic departure type')", [id+'type']);
  await pool.query("INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES($1,$2,$3,8,'occupied')", [id+'room', id, id+'type']);
  await pool.query("INSERT INTO charges(id,reservation_id,description,amount,date,category,status) VALUES($1,$2,'Synthetic minibar',35,CURRENT_DATE,'minibar','active')", [id+'charge', id]);
  const { storage } = await import('../db-storage');
  const { getGroupInvoiceSnapshot } = await import('../billing/groupInvoiceScope');
  const before = await getGroupInvoiceSnapshot(f.group);
  const roomBefore = (await pool.query('SELECT * FROM reservations WHERE id=$1', [id])).rows[0];
  const cashBefore = (await pool.query('SELECT count(*) FROM cash_movements WHERE shift_id=$1', [shift])).rows;

  const result = await request(`/api/reservations/${id}/check-out`, { groupDeparture: true, reason: 'Guest leaves before the rest of the group' });
  expect(result.status, JSON.stringify(result.body)).toBe(200);

  const roomAfter = (await pool.query('SELECT * FROM reservations WHERE id=$1', [id])).rows[0];
  expect(roomAfter.status).toBe('checked_out');
  expect(roomAfter.checked_out_at).not.toBeNull();
  for (const field of ['check_in_date', 'check_out_date', 'nights', 'total_room_amount', 'final_rate_per_night']) {
   expect(roomAfter[field]).toEqual(roomBefore[field]);
  }
  expect((await pool.query('SELECT status FROM rooms WHERE id=$1', [id+'room'])).rows[0].status).toBe('dirty');
  expect((await pool.query('SELECT status FROM reservations WHERE id=$1', [f.ids[1]])).rows[0].status).toBe('checked_in');
  expect((await pool.query('SELECT status FROM groups WHERE id=$1', [f.group])).rows[0].status).toBe('inhouse');
  expect((await pool.query('SELECT id FROM payments WHERE reservation_id=ANY($1::text[])', [f.ids])).rows).toHaveLength(0);
  expect((await pool.query('SELECT id FROM sales_invoices WHERE reserva_id=ANY($1::text[]) OR group_id=$2', [f.ids,f.group])).rows).toHaveLength(0);
  expect((await pool.query('SELECT id FROM account_movements WHERE reservation_id=ANY($1::text[])', [f.ids])).rows).toHaveLength(0);
  expect((await pool.query('SELECT count(*) FROM cash_movements WHERE shift_id=$1', [shift])).rows).toEqual(cashBefore);
  const ledger = await storage.getGroupReservationLedger(f.group);
  expect(ledger.find(line => line.reservationId===id)).toMatchObject({ status:'checked_out', accommodationTotal:121, extrasTotal:35, paymentsTotal:0 });
  const after = await getGroupInvoiceSnapshot(f.group);
  expect(after.financial).toEqual(before.financial);
  expect(after.sources).toEqual(before.sources);
  expect(after.financial.operationalBalance).toBe(277);
 });
 it('issues, collects and retries from the room, with fiscal coverage reflected in its group',async()=>{
  const f=await fixture();
  const invoice=await request('/api/billing/invoices',f.invoice);expect(invoice.status,JSON.stringify(invoice.body)).toBe(201);
  const retry=await request('/api/billing/invoices',f.invoice);expect(retry.body.id).toBe(invoice.body.id);
  const body={...f.payment,invoiceData:{id:invoice.body.id,tipoComprobante:'FB',puntoVenta:invoice.body.puntoVenta,numero:invoice.body.numero,total:121}};
  const altered=await request('/api/payments',{...body,method:'efectivo'});expect(altered.status).toBe(409);
  const paid=await request('/api/payments',body);expect(paid.status,JSON.stringify(paid.body)).toBeLessThan(300);
  const replay=await request('/api/payments',body);expect(replay.body.id).toBe(paid.body.id);
  expect((await pool.query('SELECT reservation_id,amount,method FROM payments WHERE reservation_id=ANY($1::text[])',[f.ids])).rows).toEqual([{reservation_id:f.ids[0],amount:'121.00',method:'transferencia'}]);
  const snapshot=await (await import('../billing/groupInvoiceScope')).getGroupInvoiceSnapshot(f.group);
  expect(snapshot.sources.find(s=>s.id===`reservation:${f.ids[0]}:accommodation`)).toMatchObject({invoiced:121,available:0});
  expect(snapshot.sources.find(s=>s.id===`reservation:${f.ids[1]}:accommodation`)).toMatchObject({invoiced:0,available:121});
  expect(snapshot.financial.operationalBalance).toBe(121);
  const cash=(await pool.query("SELECT amount,payment_method FROM cash_movements WHERE payment_id=$1 AND movement_type='income'",[paid.body.id])).rows;
  expect(cash).toHaveLength(1);expect(Number(cash[0].amount)).toBe(121);expect(['transfer','transferencia']).toContain(cash[0].payment_method);
  const checkout=await request(`/api/reservations/${f.ids[0]}/check-out`,{requireSettled:true});expect(checkout.status,JSON.stringify(checkout.body)).toBeLessThan(300);
  expect((await pool.query('SELECT status FROM reservations WHERE id=$1',[f.ids[0]])).rows[0].status).toBe('checked_out');
  expect((await pool.query('SELECT status FROM reservations WHERE id=$1',[f.ids[1]])).rows[0].status).toBe('confirmed');

 });
 it('rejects an unfrozen direct group invoice before issuing',async()=>{
  const f=await fixture();const {prefacturaRecovery,...body}=f.invoice;
  const r=await request('/api/billing/invoices',body);expect(r.status).toBe(409);
  expect((await pool.query('SELECT id FROM sales_invoices WHERE reserva_id=$1',[f.ids[0]])).rows).toHaveLength(0);
 });
 it('rejects automatic invoice-only requests from old tabs and contradictory action/payment plans before persisting an attempt',async()=>{
  const f=await fixture();
  const stale={...f.invoice,groupDocumentationOnly:true,cashFormaPagoDetalle:undefined,prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}};
  for(const body of [stale,{...stale,reservationBillingAction:'collect_and_invoice'},{...f.invoice,reservationBillingAction:'invoice_only'}]){
   const rejected=await request('/api/billing/invoices',body);expect(rejected.status,JSON.stringify(rejected.body)).toBe(409);
  }
  expect((await pool.query('SELECT id FROM sales_invoices WHERE reserva_id=$1',[f.ids[0]])).rows).toHaveLength(0);
  expect((await pool.query('SELECT operation_id FROM billing_operations WHERE owner_id=$1',[f.ids[0]])).rows).toHaveLength(0);
 });
 it('preserves an exactly matching frozen legacy invoice-only operation',async()=>{
  const f=await fixture();
  const body={...f.invoice,groupDocumentationOnly:true,cashFormaPagoDetalle:undefined,prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}};
  const {operationSnapshot,payloadHash}=await import('../billing/operationJournal');
  const snapshot=operationSnapshot(body);
  await pool.query("INSERT INTO billing_operations(operation_id,owner_type,owner_id,payload_hash,request_snapshot,fiscal_identity,stage) VALUES($1,'reservation',$2,$3,$4,'{}','prepared')",[f.invoice.creditOperationId,f.ids[0],payloadHash(snapshot),JSON.stringify(snapshot)]);
  const issued=await request('/api/billing/invoices',body);expect(issued.status,JSON.stringify(issued.body)).toBe(201);
  const changed=await request('/api/billing/invoices',{...body,cliente:{...body.cliente,razonSocial:'Different recipient'}});expect(changed.status).toBe(409);
  expect((await pool.query('SELECT id FROM cash_movements WHERE source_id=$1',[f.ids[0]])).rows).toHaveLength(0);
 });
 it('collects an invoice-only document atomically from a closed room, links its method, and replays without reissuing',async()=>{
  const f=await fixture();
  const chargeId=randomUUID();
  await pool.query("INSERT INTO charges(id,reservation_id,description,amount,date,status) VALUES($1,$2,'Synthetic extras',35,'2026-11-11','active')",[chargeId,f.ids[0]]);
  const folio=await(await import('../db-storage')).storage.getOrCreateFolio('reservation',f.ids[0]);
  await pool.query("INSERT INTO folio_movements(folio_id,type,amount,description) VALUES($1,'charge',156,'Synthetic lodging and extras')",[folio.id]);
  await pool.query('UPDATE folios SET total_charges=156,total_payments=0,balance=156 WHERE id=$1',[folio.id]);
  const issued=await request('/api/billing/invoices',{...f.invoice,items:[{...f.invoice.items[0],descripcion:'Synthetic extras',precioUnitario:35,subtotal:35,subtotalNeto:35/1.21}],sourceChargeIds:[chargeId],sourceChargeAmounts:{[chargeId]:35},groupDocumentationOnly:true,reservationBillingAction:'invoice_only',cashFormaPagoDetalle:undefined,prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}});
  expect(issued.status,JSON.stringify(issued.body)).toBe(201);
  const before=(await pool.query('SELECT * FROM sales_invoices WHERE id=$1',[issued.body.id])).rows[0];
  await pool.query("UPDATE reservations SET status='checked_out' WHERE id=$1",[f.ids[0]]);
  const path=`/api/reservations/${f.ids[0]}/invoices/${issued.body.id}/collect`;
  const body={amount:'35.00',method:'efectivo',paymentRequestId:randomUUID()};
  const [first,retry]=await Promise.all([request(path,body),request(path,body)]);
  expect(first.status,JSON.stringify(first.body)).toBeLessThan(300);expect(retry.body.id).toBe(first.body.id);
  const after=(await pool.query('SELECT * FROM sales_invoices WHERE id=$1',[issued.body.id])).rows[0];
  for(const key of Object.keys(before).filter(key=>!['payment_id','cash_forma_pago','cash_forma_pago_detalle','credit_reapplication_intent'].includes(key)))expect(after[key],key).toEqual(before[key]);
  expect(after).toMatchObject({payment_id:first.body.id,cash_forma_pago:'efectivo',cash_forma_pago_detalle:[{method:'efectivo',amount:35}]});
  expect(JSON.parse(first.body.invoiceRef).id).toBe(issued.body.id);
  expect((await pool.query("SELECT amount,payment_method FROM cash_movements WHERE payment_id=$1 AND movement_type='income'",[first.body.id])).rows).toEqual([{amount:'35.00',payment_method:'cash'}]);
  expect((await pool.query("SELECT source_id FROM folio_movements WHERE type='payment' AND source_id=$1",[first.body.id])).rows).toHaveLength(1);
  expect((await pool.query("SELECT id FROM audit_logs WHERE entity_id=$1 AND description='Cobro de factura emitida; sin nueva emisión fiscal'",[String(issued.body.id)])).rows).toHaveLength(1);
  expect((await pool.query('SELECT id FROM sales_invoices WHERE reserva_id=$1',[f.ids[0]])).rows).toHaveLength(1);
  expect((await pool.query('SELECT status FROM reservations WHERE id=$1',[f.ids[0]])).rows[0].status).toBe('checked_out');
  const snapshot=await(await import('../billing/groupInvoiceScope')).getGroupInvoiceSnapshot(f.group);expect(snapshot.financial.operationalBalance).toBe(242);
  expect((await pool.query('SELECT balance FROM folios WHERE id=$1',[folio.id])).rows[0].balance).toBe('121.00');
  const duplicate=await request(path,{...body,paymentRequestId:randomUUID()});expect(duplicate.status).toBe(409);
 });
 it('rolls back payment, folio, invoice linkage and audit if Caja has no open shift',async()=>{
  const f=await fixture();
  const issued=await request('/api/billing/invoices',{...f.invoice,groupDocumentationOnly:true,reservationBillingAction:'invoice_only',cashFormaPagoDetalle:undefined,prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}});expect(issued.status).toBe(201);
  const shifts=(await pool.query("SELECT id FROM cash_shifts WHERE area IN('reception','recepcion') AND status='open'")).rows.map((r:any)=>r.id);
  try{
   await pool.query("UPDATE cash_shifts SET status='closed' WHERE id=ANY($1::text[])",[shifts]);
   const r=await request(`/api/reservations/${f.ids[0]}/invoices/${issued.body.id}/collect`,{amount:'121.00',method:'efectivo',paymentRequestId:randomUUID()});expect(r.status,JSON.stringify(r.body)).toBe(409);
   expect((await pool.query('SELECT id FROM payments WHERE reservation_id=$1',[f.ids[0]])).rows).toHaveLength(0);
   expect((await pool.query('SELECT payment_id,cash_forma_pago FROM sales_invoices WHERE id=$1',[issued.body.id])).rows[0]).toEqual({payment_id:null,cash_forma_pago:null});
   expect((await pool.query("SELECT id FROM audit_logs WHERE entity_id=$1 AND description='Cobro de factura emitida; sin nueva emisión fiscal'",[String(issued.body.id)])).rows).toHaveLength(0);
  }finally{await pool.query("UPDATE cash_shifts SET status='open' WHERE id=ANY($1::text[])",[shifts]);}
 });
 it.each([true,false])('blocks individual billing when group coverage is known or historically ambiguous (%s)',async(mapped)=>{
  const f=await fixture();const issued=await request('/api/billing/invoices',f.invoice);expect(issued.status).toBe(201);
  await pool.query('UPDATE sales_invoices SET group_id=$2,reserva_id=NULL,source_charge_amounts=$3 WHERE id=$1',[issued.body.id,f.group,mapped?JSON.stringify({[`reservation:${f.ids[0]}:accommodation`]:121}):null]);
  const next={...f.invoice,creditOperationId:randomUUID(),prefacturaRecovery:{...f.invoice.prefacturaRecovery,payments:[{...f.payment,paymentRequestId:randomUUID()}]}};
  const blocked=await request('/api/billing/invoices',next);expect(blocked.status,JSON.stringify(blocked.body)).toBe(409);
  expect(blocked.body.error).toMatch(/facturados desde el grupo|facturación histórica/);
  await pool.query('UPDATE sales_invoices SET group_id=NULL,reserva_id=$2 WHERE id=$1',[issued.body.id,f.ids[0]]);
 });

 it.each([false,true])('documents pending room sources without collecting money or transferring debt, already paid=%s',async paid=>{
  const f=await fixture();await pool.query("UPDATE groups SET master_folio_config='none' WHERE id=$1",[f.group]);
  if(paid){const payment=await request('/api/payments',{...f.payment,paymentPurpose:'group_room_collection',receiptType:'none'});expect(payment.status,JSON.stringify(payment.body)).toBe(201);}
  const before=await pool.query('SELECT count(*) FROM cash_movements WHERE shift_id=$1',[shift]);
  const invoice={...f.invoice,groupDocumentationOnly:true,reservationBillingAction:"invoice_only",cashFormaPagoDetalle:undefined,prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}};
  const issued=await request('/api/billing/invoices',invoice);expect(issued.status,JSON.stringify(issued.body)).toBe(201);
  const replay=await request('/api/billing/invoices',invoice);expect(replay.body.id).toBe(issued.body.id);
  const repeated=await request('/api/billing/invoices',{...invoice,creditOperationId:randomUUID()});expect(repeated.status).toBe(409);
  expect((await pool.query('SELECT count(*) FROM cash_movements WHERE shift_id=$1',[shift])).rows).toEqual(before.rows);
  expect((await pool.query('SELECT id FROM account_movements WHERE reservation_id=$1',[f.ids[0]])).rows).toHaveLength(0);
  const snapshot=await(await import('../billing/groupInvoiceScope')).getGroupInvoiceSnapshot(f.group);
  expect(snapshot.sources.find(s=>s.id===`reservation:${f.ids[0]}:accommodation`)).toMatchObject({invoiced:121,available:0});
  expect(snapshot.financial.operationalBalance).toBe(paid?121:242);
 });
 it('collects an already group-invoiced room without another invoice and safely settles a closed room',async()=>{
  const f=await fixture();const issued=await request('/api/billing/invoices',f.invoice);expect(issued.status).toBe(201);
  await pool.query('UPDATE sales_invoices SET group_id=$2,reserva_id=NULL,source_charge_amounts=$3 WHERE id=$1',[issued.body.id,f.group,JSON.stringify({[`reservation:${f.ids[0]}:accommodation`]:121})]);
  await pool.query("UPDATE reservations SET status='checked_out' WHERE id=$1",[f.ids[0]]);
  const body={...f.payment,paymentPurpose:'group_room_collection',receiptType:'none'};
  const [first,retry]=await Promise.all([request('/api/payments',body),request('/api/payments',body)]);expect(first.status,JSON.stringify(first.body)).toBeLessThan(300);expect(first.body.id).toBe(retry.body.id);
  expect((await pool.query('SELECT id FROM payments WHERE reservation_id=$1',[f.ids[0]])).rows).toHaveLength(1);
  expect((await pool.query('SELECT id FROM cash_movements WHERE payment_id=$1',[first.body.id])).rows).toHaveLength(1);
  expect((await pool.query('SELECT status FROM reservations WHERE id=$1',[f.ids[0]])).rows[0].status).toBe('checked_out');
  const account=await(await fetch(url+`/api/reservations/${f.ids[0]}/group-account`)).json();expect(account).toMatchObject({balance:0,pendingInvoice:0,groupCoverage:{accommodation:121}});
  const bad=await request('/api/payments',{...body,paymentRequestId:randomUUID()});expect(bad.status).toBe(409);
 });
 it('blocks a paid-room legacy request from bypassing group fiscal coverage',async()=>{
  const f=await fixture();const issued=await request('/api/billing/invoices',f.invoice);expect(issued.status).toBe(201);
  await pool.query('UPDATE sales_invoices SET group_id=$2,reserva_id=NULL,source_charge_amounts=$3 WHERE id=$1',[issued.body.id,f.group,JSON.stringify({[`reservation:${f.ids[0]}:accommodation`]:121})]);
  const payment=await request('/api/payments',{...f.payment,paymentPurpose:'group_room_collection'});expect(payment.status).toBe(201);
  const bypass={...f.invoice,creditOperationId:randomUUID(),ordinaryAdvanceApplications:[{paymentId:payment.body.id,amount:121}],prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}};
  const rejected=await request('/api/billing/invoices',bypass);expect(rejected.status,JSON.stringify(rejected.body)).toBe(409);
  expect((await pool.query('SELECT id FROM sales_invoices WHERE reserva_id=$1',[f.ids[0]])).rows).toHaveLength(0);
 });
 it.each(['transfer', 'credit_card'])('invoices a recorded group-room advance using %s, preserving cash and shared fiscal capacity',async method=>{
  const f=await fixture();const id=f.ids[0];
  await pool.query("UPDATE reservations SET total_room_amount=201000,base_rate_per_night=201000,final_rate_per_night=201000 WHERE id=$1",[id]);
  const collected=await request('/api/payments',{...f.payment,amount:'166000.00',method,paymentPurpose:'group_room_collection',receiptType:'none'});expect(collected.status,JSON.stringify(collected.body)).toBe(201);
  const paymentId=collected.body.id;
  const paymentBefore=(await pool.query('SELECT * FROM payments WHERE id=$1',[paymentId])).rows[0];
  const cashBefore=(await pool.query('SELECT * FROM cash_movements WHERE payment_id=$1 ORDER BY id',[paymentId])).rows;
  const preview=await(await fetch(url+`/api/reservations/${id}/payments/${paymentId}/invoice-preview`)).json();
  expect(preview).toMatchObject({amount:166000,method:method==='transfer'?'transferencia':'tarjeta_credito',sourceChargeAmounts:{accommodation:166000}});
  const invoice={tipoComprobante:'FB',cliente:f.invoice.cliente,reservaId:id,paymentId,items:[{descripcion:'Anticipo registrado',cantidad:1,precioUnitario:166000,subtotal:166000,alicuotaIva:'21'}],cashFormaPago:method,cashFormaPagoDetalle:[{method:preview.method,amount:166000}],sourceChargeIds:Object.keys(preview.sourceChargeAmounts),sourceChargeAmounts:preview.sourceChargeAmounts};
  const [first,retry]=await Promise.all([request('/api/billing/invoices',invoice),request('/api/billing/invoices',invoice)]);
  expect(first.status,JSON.stringify(first.body)).toBe(201);expect(retry.status,JSON.stringify(retry.body)).toBe(201);expect(retry.body.id).toBe(first.body.id);
  const paymentAfter=(await pool.query('SELECT * FROM payments WHERE id=$1',[paymentId])).rows[0];
  expect(JSON.parse(paymentAfter.invoice_ref).id).toBe(first.body.id);
  expect({...paymentAfter,invoice_ref:null}).toEqual({...paymentBefore,invoice_ref:null});
  expect((await pool.query('SELECT * FROM cash_movements WHERE payment_id=$1 ORDER BY id',[paymentId])).rows).toEqual(cashBefore);
  expect((await pool.query('SELECT id FROM payments WHERE reservation_id=$1',[id])).rows).toHaveLength(1);
  expect((await pool.query('SELECT id FROM account_movements WHERE reservation_id=$1',[id])).rows).toHaveLength(0);
  const account=await(await import('../billing/groupAccount')).groupAccountSnapshot(id);expect(account).toMatchObject({paid:166000,balance:35000,pendingInvoice:35000,fiscalRequiresReview:false});
  const snapshot=await(await import('../billing/groupInvoiceScope')).getGroupInvoiceSnapshot(f.group);
  expect(snapshot.sources.find(s=>s.id===`reservation:${id}:accommodation`)).toMatchObject({invoiced:166000,available:35000});
  expect((await pool.query('SELECT id FROM sales_invoices WHERE payment_id=$1',[paymentId])).rows).toHaveLength(1);
  // A lost authorization response must resume this exact claim, not consume
  // the now-smaller residual capacity or create another receipt.
  await pool.query("UPDATE sales_invoices SET estado='autorizacion_pendiente' WHERE id=$1",[first.body.id]);
  expect((await request('/api/billing/invoices',invoice)).body.id).toBe(first.body.id);
 });
 it('rejects an advance whose sources were already invoiced by the group, and does not reuse a void receipt',async()=>{
  const f=await fixture();const id=f.ids[0];
  const issued=await request('/api/billing/invoices',{...f.invoice,groupDocumentationOnly:true,reservationBillingAction:"invoice_only",cashFormaPagoDetalle:undefined,prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}});expect(issued.status).toBe(201);
  await pool.query('UPDATE sales_invoices SET reserva_id=NULL,group_id=$2,source_charge_ids=$3,source_charge_amounts=$4 WHERE id=$1',[issued.body.id,f.group,JSON.stringify([`reservation:${id}:accommodation`]),JSON.stringify({[`reservation:${id}:accommodation`]:121})]);
  const paid=await request('/api/payments',{...f.payment,paymentPurpose:'group_room_collection',receiptType:'none'});expect(paid.status).toBe(201);
  const invoice={tipoComprobante:'FB',cliente:f.invoice.cliente,reservaId:id,paymentId:paid.body.id,items:f.invoice.items,cashFormaPago:'transferencia',cashFormaPagoDetalle:[{method:'transferencia',amount:121}]};
  const denied=await request('/api/billing/invoices',invoice);expect(denied.status,JSON.stringify(denied.body)).toBe(409);expect(denied.body.error).toMatch(/pendientes de facturar/);
  await pool.query("UPDATE payments SET status='anulado' WHERE id=$1",[paid.body.id]);
  expect((await request('/api/billing/invoices',invoice)).status).toBe(409);
  expect((await pool.query('SELECT id FROM sales_invoices WHERE payment_id=$1',[paid.body.id])).rows).toHaveLength(0);
 });
 it('serializes separate advance invoices that compete for the same room and group sources',async()=>{
  const f=await fixture();const id=f.ids[0];
  const payments=[randomUUID(),randomUUID()];
  for(const paymentId of payments)await pool.query("INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1,$2,'80.00','transfer','2026-11-12','active')",[paymentId,id]);
  const attempts=payments.map(paymentId=>({tipoComprobante:'FB',cliente:f.invoice.cliente,reservaId:id,paymentId,items:[{descripcion:'Anticipo',cantidad:1,precioUnitario:80,subtotal:80,alicuotaIva:'21'}],cashFormaPago:'transfer',cashFormaPagoDetalle:[{method:'transferencia',amount:80}]}));
  const results=await Promise.all(attempts.map(body=>request('/api/billing/invoices',body)));
  expect(results.map(r=>r.status).sort(),JSON.stringify(results)).toEqual([201,409]);
  expect((await pool.query('SELECT id FROM sales_invoices WHERE reserva_id=$1',[id])).rows).toHaveLength(1);
  expect(await(await import('../billing/groupAccount')).groupAccountSnapshot(id)).toMatchObject({paid:160,pendingInvoice:41});
  expect((await pool.query('SELECT id FROM cash_movements WHERE payment_id=ANY($1::text[])',[payments])).rows).toHaveLength(0);
 });
 it('shares fiscal sources when invoicing a child allocation of an existing group receipt',async()=>{
  const f=await fixture();const id=f.ids[0];
  const parent=await request(`/api/groups/${f.group}/payment`,{paymentRequestId:randomUUID(),distribution:'manual',distributionDetail:{[id]:100},paymentRows:[{method:'transfer',amount:'100.00',reference:'synthetic bank receipt'}],receiptType:'none',receiverDetails:{razonSocial:'Synthetic group',dni:'30123456'},concepts:[{description:'Anticipo',amount:100}]});expect(parent.status,JSON.stringify(parent.body)).toBe(200);
  const p=(await pool.query('SELECT * FROM payments WHERE group_payment_id=$1',[parent.body.groupPaymentId])).rows[0];
  const cashBefore=(await pool.query('SELECT * FROM cash_movements WHERE payment_id=$1 ORDER BY id',[parent.body.groupPaymentId])).rows;
  const issued=await request('/api/billing/invoices',{tipoComprobante:'FB',cliente:f.invoice.cliente,reservaId:id,paymentId:p.id,items:[{descripcion:'Anticipo',cantidad:1,precioUnitario:100,subtotal:100,alicuotaIva:'21'}],cashFormaPago:p.method,cashFormaPagoDetalle:[{method:p.method,amount:100}]});expect(issued.status,JSON.stringify(issued.body)).toBe(201);
  expect((await pool.query('SELECT * FROM cash_movements WHERE payment_id=$1 ORDER BY id',[parent.body.groupPaymentId])).rows).toEqual(cashBefore);
  expect(await(await import('../billing/groupAccount')).groupAccountSnapshot(id)).toMatchObject({paid:100,balance:21,pendingInvoice:21});
 });
 it('does not attribute an old fiscal payment source to room charges automatically',async()=>{
  const f=await fixture();const issued=await request('/api/billing/invoices',f.invoice);expect(issued.status).toBe(201);
  await pool.query('UPDATE sales_invoices SET source_charge_amounts=$2,source_charge_ids=$3 WHERE id=$1',[issued.body.id,JSON.stringify({'payment:legacy':121}),JSON.stringify(['payment:legacy'])]);
  const account=await(await import('../billing/groupAccount')).groupAccountSnapshot(f.ids[0]);expect(account).toMatchObject({fiscalRequiresReview:true,pendingInvoice:null});
  const rejected=await request('/api/billing/invoices',{...f.invoice,groupDocumentationOnly:true,reservationBillingAction:"invoice_only",cashFormaPagoDetalle:undefined,creditOperationId:randomUUID(),prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}});expect(rejected.status).toBe(409);
  const paid=await request('/api/payments',{...f.payment,paymentPurpose:'group_room_collection'});expect(paid.status,JSON.stringify(paid.body)).toBe(201);
 });
 it('leaves an advance unassigned, then applies mixed instruments to selected rooms without another Caja event',async()=>{
  const f=await fixture();
  const body={paymentRequestId:randomUUID(),paymentRows:[{method:'cash',amount:'40.00',reference:'advance'},{method:'transfer',amount:'60.00',reference:'bank'}],receiptType:'none',receiverDetails:{razonSocial:'Synthetic Group',dni:'30123456'},concepts:[{description:'Anticipo',amount:100}],leaveUnassigned:true};
  const parent=await request(`/api/groups/${f.group}/master-payment`,body);expect(parent.status,JSON.stringify(parent.body)).toBe(200);
  const repeated=await request(`/api/groups/${f.group}/master-payment`,body);expect(repeated.body.groupPaymentId).toBe(parent.body.groupPaymentId);
  const conflict=await request(`/api/groups/${f.group}/master-payment`,{...body,paymentRows:[{method:'cash',amount:'99.00',reference:'changed'}]});expect(conflict.status).toBe(409);
  const read=()=>fetch(url+`/api/reservations/${f.ids[0]}/group-account`).then(r=>r.json());expect(await read()).toMatchObject({balance:121,unassigned:100});
  const blocked=await request('/api/payments',{...f.payment,paymentPurpose:'group_room_collection'});expect(blocked.status).toBe(409);
  const allocation={operationId:randomUUID(),receiptId:parent.body.groupPaymentId,allocations:{[f.ids[0]]:'35.00',[f.ids[1]]:'25.00'}};
  const [apply,replay]=await Promise.all([request(`/api/groups/${f.group}/allocate-advance`,allocation),request(`/api/groups/${f.group}/allocate-advance`,allocation)]);expect(apply.status,JSON.stringify(apply.body)).toBe(200);expect(replay.status).toBe(200);
  expect(await read()).toMatchObject({balance:86,paid:35,unassigned:40});
  const cash=(await pool.query('SELECT amount,payment_method FROM cash_movements WHERE payment_id=$1 ORDER BY amount',[parent.body.groupPaymentId])).rows;expect(cash).toHaveLength(2);expect(cash.reduce((n:any,p:any)=>n+Number(p.amount),0)).toBe(100);
  const snapshot=await(await import('../billing/groupInvoiceScope')).getGroupInvoiceSnapshot(f.group);expect(snapshot.financial.collected).toBe(100);expect(snapshot.financial.operationalBalance).toBe(142);
  const children=(await pool.query('SELECT method,sum(amount::numeric)::text amount FROM payments WHERE group_payment_id=$1 GROUP BY method ORDER BY method',[parent.body.groupPaymentId])).rows;expect(children).toEqual([{method:'efectivo',amount:'40.00'},{method:'transferencia',amount:'20.00'}]);
  const altered=await request(`/api/groups/${f.group}/allocate-advance`,{...allocation,allocations:{[f.ids[0]]:36,[f.ids[1]]:24}});expect(altered.status).toBe(409);
  const over=await request(`/api/groups/${f.group}/allocate-advance`,{...allocation,operationId:randomUUID(),allocations:{[f.ids[0]]:41}});expect(over.status).toBe(409);
  const foreign=await request(`/api/groups/${f.group}/allocate-advance`,{...allocation,operationId:randomUUID(),allocations:{'foreign-reservation':1}});expect(foreign.status).toBe(409);
  expect(await read()).toMatchObject({unassigned:40});
  for(const amount of ['0.10','0.20'])expect((await request(`/api/groups/${f.group}/allocate-advance`,{operationId:randomUUID(),receiptId:parent.body.groupPaymentId,allocations:{[f.ids[0]]:amount}})).status).toBe(200);
  expect(await read()).toMatchObject({paid:35.3,unassigned:39.7,reviewReceipts:[]});
  await pool.query("UPDATE payments SET notes='Nota editada después de aplicar' WHERE group_payment_id=$1",[parent.body.groupPaymentId]);
  expect((await request(`/api/groups/${f.group}/allocate-advance`,allocation)).status).toBe(200);
  const reversed=await fetch(url+`/api/groups/${f.group}/master-payments/${parent.body.groupPaymentId}`,{method:'DELETE'});expect(reversed.status,await reversed.text()).toBe(200);
  const lateRetry=await request(`/api/groups/${f.group}/master-payment`,body);expect(lateRetry.status).toBe(409);expect(lateRetry.body.error).toMatch(/anulado/);
  expect((await request(`/api/groups/${f.group}/allocate-advance`,allocation)).status).toBe(409);
  expect((await pool.query('SELECT id FROM group_payments WHERE group_id=$1',[f.group])).rows).toHaveLength(0);

 });
 it('allows a frozen individual settlement when a master receipt already has proven room allocations',async()=>{
  const f=await fixture();
  const master=await request(`/api/groups/${f.group}/master-payment`,{paymentRequestId:randomUUID(),paymentRows:[{method:'transfer',amount:'100.00',reference:'allocated master'}],receiptType:'none',receiverDetails:{razonSocial:'Synthetic Group',dni:'30123456'},concepts:[{description:'Anticipo',amount:100}]});expect(master.status,JSON.stringify(master.body)).toBe(200);
  const prior=(await pool.query('SELECT id,amount FROM payments WHERE reservation_id=$1',[f.ids[0]])).rows[0];expect(prior.amount).toBe('50.00');
  const payment={...f.payment,amount:'71.00'};
  const invoice={...f.invoice,ordinaryAdvanceApplications:[{paymentId:prior.id,amount:50}],prefacturaRecovery:{version:2,payments:[payment],checkoutRequested:false}};
  const issued=await request('/api/billing/invoices',invoice);expect(issued.status,JSON.stringify(issued.body)).toBe(201);
  await pool.query("UPDATE reservations SET status='checked_out' WHERE id=$1",[f.ids[0]]);
  const paid=await request('/api/payments',{...payment,invoiceData:{id:issued.body.id}});expect(paid.status,JSON.stringify(paid.body)).toBe(201);
  const snapshot=await(await import('../billing/groupAccount')).groupAccountSnapshot(f.ids[0]);expect(snapshot).toMatchObject({balance:0,paid:121,unassigned:0,reviewReceipts:[]});
 });
 it('rejects a missing group collection choice before freezing an operation and recovers a legacy unsent card intent',async()=>{
  const f=await fixture();
  const parent=await request(`/api/groups/${f.group}/master-payment`,{paymentRequestId:randomUUID(),paymentRows:[{method:'transfer',amount:'100.00',reference:'preflight advance'}],receiptType:'none',receiverDetails:{razonSocial:'Synthetic Group',dni:'30123456'},concepts:[{description:'Anticipo',amount:100}],leaveUnassigned:true});
  expect(parent.status,JSON.stringify(parent.body)).toBe(200);
  const card={...f.payment,method:'tarjeta_credito'};
  const body={...f.invoice,reservationBillingAction:'collect_and_invoice',cashFormaPago:'tarjeta_credito',cashFormaPagoDetalle:[{method:'tarjeta_credito',amount:121}],prefacturaRecovery:{version:2,payments:[card],checkoutRequested:false}};
  const denied=await request('/api/billing/invoices',body);
  expect(denied.status).toBe(409);
  expect(denied.body).toMatchObject({code:'GROUP_ADVANCE_CHOICE_REQUIRED',safeToReset:true});
  expect((await pool.query('SELECT 1 FROM billing_operations WHERE operation_id=$1',[body.creditOperationId])).rows).toHaveLength(0);
  expect((await pool.query('SELECT 1 FROM sales_invoices WHERE reserva_id=$1',[f.ids[0]])).rows).toHaveLength(0);
  expect((await pool.query('SELECT 1 FROM payments WHERE reservation_id=$1',[f.ids[0]])).rows).toHaveLength(0);
  const {db}=await import('../db');
  const {beginBillingOperation}=await import('../billing/operationJournal');
  await beginBillingOperation(db,{...body,creditReapplicationIntent:{operationId:body.creditOperationId}},{environment:'ficticio',issuer:'00000000000',pointOfSale:1,type:'FB'});
  const found=await fetch(url+`/api/billing/reservations/${f.ids[0]}/pending-operation`).then(r=>r.json());
  expect(found.pending).toMatchObject({stage:'prepared',safeToCorrect:true,preflightCorrection:{code:'GROUP_ADVANCE_CHOICE_REQUIRED'},attempt:{payments:[{amount:'121.00',method:'tarjeta_credito'}]}});
  const corrected=await request(`/api/billing/reservations/${f.ids[0]}/operations/${body.creditOperationId}/correct-reception`,{});
  expect(corrected.status,JSON.stringify(corrected.body)).toBe(200);
  expect(corrected.body).toMatchObject({corrected:true,request:{cashFormaPago:'tarjeta_credito',prefacturaRecovery:{payments:[{amount:'121.00',method:'tarjeta_credito'}]}}});
  expect((await pool.query('SELECT stage FROM billing_operations WHERE operation_id=$1',[body.creditOperationId])).rows[0].stage).toBe('corrected');
  expect((await fetch(url+`/api/billing/reservations/${f.ids[0]}/pending-operation`).then(r=>r.json())).pending).toBeNull();
  expect((await pool.query('SELECT 1 FROM sales_invoices WHERE reserva_id=$1',[f.ids[0]])).rows).toHaveLength(0);
  expect((await pool.query('SELECT 1 FROM payments WHERE reservation_id=$1',[f.ids[0]])).rows).toHaveLength(0);
  expect(await(await import('../billing/groupAccount')).groupAccountSnapshot(f.ids[0])).toMatchObject({unassigned:100,paid:0});
 });
 it('accepts explicitly confirmed new money without consuming unassigned group advances',async()=>{
  const f=await fixture();
  const parent=await request(`/api/groups/${f.group}/master-payment`,{paymentRequestId:randomUUID(),paymentRows:[{method:'transfer',amount:'100.00',reference:'new advance'}],receiptType:'none',receiverDetails:{razonSocial:'Synthetic Group',dni:'30123456'},concepts:[{description:'Anticipo',amount:100}],leaveUnassigned:true});expect(parent.status,JSON.stringify(parent.body)).toBe(200);
  const denied=await request('/api/billing/invoices',f.invoice);expect(denied.status).toBe(409);
  const invoice={...f.invoice,creditOperationId:randomUUID(),reservationBillingAction:'collect_and_invoice',acknowledgeUnassignedAdvance:true};
  const issued=await request('/api/billing/invoices',invoice);expect(issued.status,JSON.stringify(issued.body)).toBe(201);
  const paid=await request('/api/payments',{...f.payment,invoiceData:{id:issued.body.id}});expect(paid.status,JSON.stringify(paid.body)).toBe(201);
  expect(await(await import('../billing/groupAccount')).groupAccountSnapshot(f.ids[0])).toMatchObject({balance:0,paid:121,unassigned:100});
 });
 it('records a manual group distribution exactly once and leaves both reservations open',async()=>{
  const f=await fixture();const body={paymentRequestId:randomUUID(),distribution:'manual',distributionDetail:{[f.ids[0]]:31,[f.ids[1]]:69},paymentRows:[{method:'transfer',amount:'100.00',reference:'manual'}],receiptType:'none',receiverDetails:{razonSocial:'Synthetic Group',dni:'30123456'},concepts:[{description:'Anticipo',amount:100}]};
  const result=await request(`/api/groups/${f.group}/payment`,body);expect(result.status,JSON.stringify(result.body)).toBe(200);
  const again=await request(`/api/groups/${f.group}/payment`,body);expect(again.body.groupPaymentId).toBe(result.body.groupPaymentId);
  expect((await pool.query('SELECT reservation_id,amount FROM payments WHERE group_payment_id=$1 ORDER BY reservation_id',[result.body.groupPaymentId])).rows).toEqual([{reservation_id:f.ids[0],amount:'31.00'},{reservation_id:f.ids[1],amount:'69.00'}]);
  expect((await pool.query('SELECT status FROM reservations WHERE id=ANY($1::text[])',[f.ids])).rows.every((r:any)=>r.status==='confirmed')).toBe(true);
 });

});
