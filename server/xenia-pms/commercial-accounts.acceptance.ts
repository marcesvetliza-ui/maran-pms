import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { expect, type Page, type APIRequestContext } from '@playwright/test';
import pg from 'pg';

export async function exerciseCommercialAccounts(adminPage:Page,staffPage:Page,options:{origin:string;databaseUrl:string;roomId:string;roomTypeId:string;ratePlanId:string;guestId:string},captureDir?:string){
 const {origin}=options,headers={Origin:origin},request=staffPage.context().request,admin=adminPage.context().request;
 const pool=new pg.Pool({connectionString:options.databaseUrl}),checks:string[]=[];
 const mark=(message:string)=>{checks.push(message);console.log('commercial-accounts:',message);};
 const post=async(api:APIRequestContext,path:string,data:unknown,status=200)=>{const response=await api.post(origin+path,{headers,data,timeout:20000});assert.equal(response.status(),status,await response.text());return response.json();};
 const pdfText=async(path:string)=>{const response=await admin.get(origin+path);assert.equal(response.status(),200,await response.text());const directory=mkdtempSync(join(tmpdir(),'xenia-accounts-pdf-'));try{const file=join(directory,'document.pdf');const data=await response.body();writeFileSync(file,data);if(captureDir){mkdirSync(captureDir,{recursive:true});writeFileSync(join(captureDir,path.includes('presupuestos')?'quote.pdf':path.includes('receipt-pdf')?'receipt.pdf':'group-folio.pdf'),data);}return execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8'});}finally{rmSync(directory,{recursive:true,force:true});}};
 try{
  const installation=await (await admin.get(origin+'/api/xenia/installation')).json();assert.equal(installation.capabilities.commercialAccounts,true);
  await adminPage.goto(origin+'/companies');await adminPage.getByTestId('button-add-company').click();
  await adminPage.getByTestId('input-company-razon-social').fill('Empresa Costa Ficticia');await adminPage.getByTestId('input-company-cuit').fill('30-12345678-9');
  const companyCreated=adminPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/companies'&&r.request().method()==='POST');
  await adminPage.getByTestId('button-save-company').click();const companyResponse=await companyCreated;assert.equal(companyResponse.status(),201,await companyResponse.text());const company=await companyResponse.json();
  await expect(adminPage.getByTestId('row-company-'+company.id)).toBeVisible();
  await adminPage.goto(origin+'/agencies');await adminPage.getByTestId('button-add-agency').click();
  await adminPage.getByTestId('input-agency-razon-social').fill('Agencia Costa Ficticia');await adminPage.getByTestId('input-agency-cuit').fill('30-87654321-9');
  const agencyCreated=adminPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/agencies'&&r.request().method()==='POST');
  await adminPage.getByTestId('button-save-agency').click();const agencyResponse=await agencyCreated;assert.equal(agencyResponse.status(),201,await agencyResponse.text());const agency=await agencyResponse.json();
  await expect(adminPage.getByTestId('row-agency-'+agency.id)).toBeVisible();mark('native company and agency creation retain property-owned records');
  const invalidReceipt=await admin.post(origin+`/api/companies/${company.id}/account/payment`,{headers,data:{paymentRequestId:randomUUID(),area:'recepcion',payments:[{method:'efectivo',amount:1.111}]}});
  assert.equal(invalidReceipt.status(),400);
  const today=new Date().toISOString().slice(0,10),arrival=new Date(Date.now()+2*86400000).toISOString().slice(0,10),departure=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
  const group=await post(admin,'/api/groups',{name:'Grupo Ensayo Costa',checkInDate:arrival,checkOutDate:departure,billingEntityType:'company',billingEntityId:company.id},201);
  const block=await post(admin,`/api/groups/${group.id}/blocks`,{roomTypeId:options.roomTypeId,quantity:1,agreedRate:'1500'},201);
  const preparedGroup=await (await admin.get(origin+`/api/groups/${group.id}`)).json();
  assert.equal(preparedGroup.reservations.length,1);
  const assigned=await admin.patch(origin+`/api/groups/${group.id}/placeholder-reservations/${preparedGroup.reservations[0].id}`,{headers,data:{roomId:options.roomId,roomTypeId:options.roomTypeId,guestId:options.guestId}});
  assert.equal(assigned.status(),200,await assigned.text());
  await adminPage.goto(origin+'/groups/'+group.id);await expect(adminPage.getByText('Grupo Ensayo Costa',{exact:true}).first()).toBeVisible();
  await adminPage.getByRole('tab',{name:/Folio/}).click();await expect(adminPage.getByTestId('group-manual-validation')).toBeVisible();await expect(adminPage.getByTestId('button-group-room-invoices')).toHaveCount(0);
  const groupPdf=await pdfText(`/api/groups/${group.id}/master-folio/pdf`);assert.match(groupPdf,/Hotel Costa Norte/);assert.doesNotMatch(groupPdf,/Maran|Alameda de la Federación/);
  mark('group block, reservation assignment, consolidated folio and property PDF use the common PMS');
  await adminPage.goto(origin+'/presupuestos');await adminPage.getByTestId('button-nuevo-presupuesto').click();
  await adminPage.getByTestId('input-para').fill('Empresa Costa Ficticia');await adminPage.getByTestId('input-item-desc-0').fill('Habitaciones del ensayo');
  await adminPage.getByTestId('input-item-qty-0').fill('2');await adminPage.getByTestId('input-item-cant-habs-0').fill('3');await adminPage.getByTestId('input-item-price-0').fill('100');
  const quoteCreated=adminPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/presupuestos'&&r.request().method()==='POST');
  await adminPage.getByTestId('button-save-presupuesto').click();const quoteResponse=await quoteCreated;assert.equal(quoteResponse.status(),201,await quoteResponse.text());const quote=await quoteResponse.json();assert.equal(Number(quote.total),600);
  if(captureDir){mkdirSync(captureDir,{recursive:true});await adminPage.screenshot({path:captureDir+'/commercial-quotes.png',fullPage:true});}
  const quotePdf=await pdfText(`/api/presupuestos/${quote.id}/pdf`);assert.match(quotePdf,/Hotel Costa Norte/);assert.match(quotePdf,/600,00/);assert.doesNotMatch(quotePdf,/Maran|MARAN|2850777|Banco Macro/);
  const concurrent=await Promise.all(Array.from({length:3},()=>post(admin,'/api/presupuestos',{para:'Cotización paralela',fechaEmision:today,items:[]},201)));
  assert.equal(new Set(concurrent.map(q=>q.numero)).size,3);
  await pool.query("CREATE FUNCTION public.reject_test_quote_item() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'controlled quote item failure'; END $$;CREATE TRIGGER reject_test_quote_item BEFORE INSERT ON presupuesto_items FOR EACH ROW EXECUTE FUNCTION public.reject_test_quote_item()");
  try {
   const data={para:'Documento que debe revertirse',fechaEmision:today,items:[{sector:'otro',descripcion:'Prueba',cantidad:'1',precioUnitario:'10',subtotal:'10'}]};
   assert.equal((await admin.post(origin+'/api/presupuestos',{headers,data})).status(),500);
   assert.equal((await pool.query("SELECT count(*) FROM presupuestos WHERE para=$1",[data.para])).rows[0].count,'0');
   assert.equal((await admin.patch(origin+`/api/presupuestos/${quote.id}`,{headers,data})).status(),500);
   assert.equal((await pool.query('SELECT para FROM presupuestos WHERE id=$1',[quote.id])).rows[0].para,'Empresa Costa Ficticia');
   assert.equal((await pool.query('SELECT count(*) FROM presupuesto_items WHERE presupuesto_id=$1',[quote.id])).rows[0].count,'1');
  } finally {await pool.query('DROP TRIGGER reject_test_quote_item ON presupuesto_items;DROP FUNCTION public.reject_test_quote_item()');}
mark('native quote quantities, PDF identity and concurrent numbering are verified');
  // The prior reception exercise closes its shift. Take its handover with the current verified principal.
  const current=(await (await request.get(origin+'/api/cash/shifts/current?area=reception')).json());
  const taking=await request.patch(origin+`/api/cash/shifts/${current.id}/tomar`,{headers,data:{}});assert.equal(taking.status(),200,await taking.text());
  const actor=await (await request.get(origin+'/api/auth/me')).json();
  const groupPaymentBody={paymentRequestId:randomUUID(),amount:'500.00',method:'efectivo',date:today,receiptType:'sin_comprobante',distribution:'equal',reference:'ENSAYO-GRUPAL-001',receiverDetails:{razonSocial:'Empresa Costa Ficticia',cuit:'30123456789'},concepts:[{description:'Anticipo grupal de ensayo',amount:500}]};
  const groupPayments=await Promise.all([post(request,`/api/groups/${group.id}/payment/v2`,groupPaymentBody),post(request,`/api/groups/${group.id}/payment/v2`,groupPaymentBody)]);
  assert.deepEqual(groupPayments[0],groupPayments[1]);
  assert.equal((await pool.query('SELECT count(*) FROM group_account_operations WHERE id=$1',[groupPaymentBody.paymentRequestId])).rows[0].count,'1');
  assert.equal((await request.post(origin+`/api/groups/${group.id}/payment/v2`,{headers,data:{...groupPaymentBody,amount:'501.00'}})).status(),409);
  mark('the shared group receipt accepts concurrent retries once, preserving its shift and distribution');

  await pool.query("INSERT INTO account_movements(entity_type,entity_id,type,date,description,amount) VALUES('guest',$1,'cargo',$2,'Cuenta ficticia reservada a administración','25')",[options.guestId,today]);
  const staffSummary=await (await request.get(origin+'/api/account-summary')).json();assert.deepEqual(staffSummary.guests,[]);
  const adminSummary=await (await admin.get(origin+'/api/account-summary')).json();assert.ok(adminSummary.guests.some((guest:any)=>guest.id===options.guestId));
  const cargo=randomUUID();await pool.query("INSERT INTO account_movements(id,entity_type,entity_id,type,date,description,amount) VALUES($1,'company',$2,'cargo',$3,'Cargo ficticio de ensayo','100.50')",[cargo,company.id,today]);
  await staffPage.goto(origin+'/companies');await staffPage.getByTestId('button-account-company-'+company.id).click();await staffPage.getByTestId('button-register-cc-payment').click();
  await staffPage.getByTestId('checkbox-charge-'+cargo).click();await staffPage.getByTestId('select-cc-payment-area').click();await staffPage.getByRole('option',{name:'Recepción',exact:true}).click();
  const endpoint=`/api/companies/${company.id}/account/payment`;let lostBody:any,attempts=0;
  await staffPage.route('**'+endpoint,async route=>{attempts++;lostBody=route.request().postDataJSON();const response=await route.fetch();assert.equal(response.status(),200,await response.text());if(attempts===1)await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Respuesta perdida en la prueba'})});else await route.fulfill({response});});
  const uncertain=staffPage.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST');await staffPage.getByTestId('button-confirm-cc-payment').click();assert.equal((await uncertain).status(),503);
  const confirmed=staffPage.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST');await staffPage.getByTestId('button-confirm-cc-payment').click();const saved=await confirmed;assert.equal(saved.status(),200);const receipt=await saved.json();await staffPage.unroute('**'+endpoint);
  const replays=await Promise.all([post(request,endpoint,lostBody),post(request,endpoint,lostBody)]);assert.ok(replays.every(r=>r.id===receipt.id));
  assert.equal((await pool.query('SELECT count(*) FROM account_movements WHERE id=$1',[receipt.id])).rows[0].count,'1');
  assert.equal((await pool.query("SELECT count(*) FROM cash_movements WHERE source_type='recibo_cta_cte' AND source_id=$1",[receipt.id])).rows[0].count,'1');
  assert.equal((await pool.query('SELECT count(*) FROM account_movement_allocations WHERE pago_id=$1',[receipt.id])).rows[0].count,'1');
  assert.equal((await request.post(origin+endpoint,{headers,data:{...lostBody,amount:'99'}})).status(),409);
  assert.equal((await admin.post(origin+endpoint,{headers,data:lostBody})).status(),409);
  const receiptPdf=await pdfText(`/api/account-movements/${receipt.id}/receipt-pdf`);assert.match(receiptPdf,/Hotel Costa Norte/);assert.doesNotMatch(receiptPdf,/Maran|68110008/);
  mark('native receipt survives a lost response and concurrent retries with one receipt, allocation and Caja movement');
  const agencyCargo=randomUUID();await pool.query("INSERT INTO account_movements(id,entity_type,entity_id,type,date,description,amount) VALUES($1,'agency',$2,'cargo',$3,'Cargo de prueba','80')",[agencyCargo,agency.id,today]);
  const agencyEndpoint=`/api/agencies/${agency.id}/account/payment`,body={paymentRequestId:randomUUID(),amount:'70.00',payments:[{method:'efectivo',amount:'40.00'},{method:'transferencia',amount:'30.00'}],paymentMethod:'varios',description:'Recibo de ensayo',area:'recepcion',date:today,allocations:[{cargoId:agencyCargo,amount:'80.00'}],retentions:[{concepto:'IIBB',monto:10}]};
  await pool.query("CREATE FUNCTION public.reject_test_cc_cash() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.source_type='recibo_cta_cte' THEN RAISE EXCEPTION 'controlled cash failure'; END IF; RETURN NEW; END $$;CREATE TRIGGER reject_test_cc_cash BEFORE INSERT ON cash_movements FOR EACH ROW EXECUTE FUNCTION public.reject_test_cc_cash()");
  try{const failed=await request.post(origin+agencyEndpoint,{headers,data:body});assert.equal(failed.status(),500);assert.equal((await pool.query('SELECT count(*) FROM cc_receipt_operations WHERE request_id=$1',[body.paymentRequestId])).rows[0].count,'0');assert.equal((await pool.query("SELECT count(*) FROM account_movements WHERE entity_id=$1 AND type='pago'",[agency.id])).rows[0].count,'0');assert.equal((await pool.query('SELECT count(*) FROM account_movement_allocations WHERE cargo_id=$1',[agencyCargo])).rows[0].count,'0');}
  finally{await pool.query('DROP TRIGGER reject_test_cc_cash ON cash_movements;DROP FUNCTION public.reject_test_cc_cash()');}
  const agencyReceipts=await Promise.all([post(request,agencyEndpoint,body),post(request,agencyEndpoint,body)]);assert.equal(agencyReceipts[0].id,agencyReceipts[1].id);
  assert.equal((await pool.query("SELECT count(*) FROM cash_movements WHERE source_type='recibo_cta_cte' AND source_id=$1",[agencyReceipts[0].id])).rows[0].count,'3');
  const expected=Number((await pool.query("SELECT COALESCE(sum(CASE WHEN movement_type='expense' THEN -amount ELSE amount END),0) AS value FROM cash_movements WHERE shift_id=$1 AND NOT anulado AND movement_type<>'informational' AND payment_method IN ('cash','efectivo')",[current.id])).rows[0].value);
  await post(request,`/api/cash/shifts/${current.id}/close`,{operationId:randomUUID(),efectivoContado:expected});
  assert.equal((await post(request,endpoint,lostBody)).id,receipt.id);mark('cash failure rolls back ledger and allocations; mixed tender and retention reconcile; replay still works after shift closure');
  if(captureDir){mkdirSync(captureDir,{recursive:true});await adminPage.goto(origin+'/companies');await adminPage.screenshot({path:captureDir+'/commercial-companies.png',fullPage:true});}
  return {checks,propertyId:installation.propertyId,actorRole:actor.role,realHotelOperations:0,providerCalls:0};
 }finally{await pool.end();}
}
