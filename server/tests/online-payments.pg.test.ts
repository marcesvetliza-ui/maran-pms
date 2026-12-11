import express from "express";
import { createHmac, randomUUID } from "node:crypto";
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { pool } from "../db";
import { storage } from "../db-storage";
import { initAppEnv, resetAppEnvForTests } from "../app-env";
import { setRolePermissionsCacheForTests } from "../permissions";
import { ONLINE_PAYMENT_PERMISSION } from "@shared/onlinePayments";
import { encryptPaymentSecret, MercadoPagoTestClient, OnlinePaymentError } from "../onlinePayments/provider";
import { ensureOnlinePaymentsSchema } from "../onlinePayments/schema";
import * as service from "../onlinePayments/service";
import { registerOnlinePaymentWebhook, registerOnlinePayments } from "../onlinePayments/routes";
const url=process.env.DATABASE_URL;
const enabled=!!url&&["localhost","127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!enabled)("Mercado Pago: durable evidence and the existing reservation ledger",()=>{
 let server:any,endpoint:string,configId:string,role="admin",counter=900000;
 const ids:string[]=[],configs:string[]=[];
 const actor="mp-test-"+randomUUID(),shift="mp-shift-"+randomUUID(),signatureSecret="synthetic-webhook-secret-never-live";
 const preferences=new Map<string,any>(),payments=new Map<string,any>(),orders=new Map<string,any>();
 let discoveryCalls=0,discoveryUnavailable=false,invalidDiscovery=false;
 let pauseDiscovery:(()=>Promise<void>)|null=null;
 let createCalls=0,lost=false,testUser=true,loseVerification=false,accountUnavailable=false,accountId=12345;
 const request=(path:string,method="GET",body?:unknown,headers:Record<string,string>={})=>fetch(endpoint+path,{method,headers:{"Content-Type":"application/json",...headers},body:body===undefined?undefined:JSON.stringify(body)});
 const count=async()=>Number((await pool.query("SELECT count(*) FROM payments WHERE reservation_id=ANY($1::varchar[])",[ids])).rows[0].count);
 async function fixture(amount="123.45"){
  const id=randomUUID();ids.push(id);
  await pool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,status,created_at)
   VALUES($1,$2,$3,$4,$5,CURRENT_DATE,CURRENT_DATE+2,'confirmed',now())`,[id,"MPTEST-"+id,"guest-"+id,"type-"+id,"room-"+id]);
  const input={id:randomUUID(),reservationId:id,amount,expiresAt:new Date(Date.now()+3600000).toISOString()};
  return {input,link:await service.createPaymentLink(input,actor)};
 }
 function payment(link:any,status="approved",changes:any={}){
  const id=String(++counter),order=String(++counter),pref=preferences.get(link.id);
  const value={id:Number(id),status,collector_id:12345,live_mode:false,currency_id:"ARS",transaction_amount:Number(link.amount),
   transaction_amount_refunded:0,external_reference:link.id,date_approved:status==="approved"?new Date().toISOString():null,order:{id:Number(order)},...changes};
  payments.set(id,value);orders.set(order,{preference_id:pref.id,external_reference:link.id,collector:{id:12345},payments:[{id:Number(id)}]});return id;
 }
 beforeAll(async()=>{
  initAppEnv({APP_ENV:"test",NODE_ENV:"test"});vi.stubEnv("ONLINE_PAYMENTS_ENCRYPTION_KEY","synthetic-master-".repeat(5));
  await ensureOnlinePaymentsSchema();
  vi.spyOn(MercadoPagoTestClient.prototype,"call").mockImplementation(async function(path,method="GET",body?:any){
   if(path==="/users/me"){
    if(accountUnavailable)throw new OnlinePaymentError("Cuenta temporalmente no disponible",503);
    return {id:accountId,site_id:"MLA",tags:testUser?["test_user"]:[]};
   }
   if(path==="/checkout/preferences"&&method==="POST"){
    createCalls++;const p={...body,id:"test-pref-"+body.external_reference,collector_id:12345,init_point:"https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=test-pref-"+body.external_reference,sandbox_init_point:"https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=test-pref-"+body.external_reference};preferences.set(body.external_reference,p);
    if(lost){lost=false;throw new OnlinePaymentError("Respuesta perdida",503);}if(loseVerification){loseVerification=false;testUser=false;}return p;
   }
   const q=new URL("https://local"+path);
   if(q.pathname==="/checkout/preferences/search"){const p=preferences.get(q.searchParams.get("external_reference")!);return {elements:p?[{id:p.id}]:[],total:p?1:0};}
   if(q.pathname.startsWith("/checkout/preferences/"))return [...preferences.values()].find(p=>p.id===q.pathname.split("/").pop());
   if(q.pathname==="/v1/payments/search"){discoveryCalls++;if(pauseDiscovery)await pauseDiscovery();if(discoveryUnavailable)throw new OnlinePaymentError("Synthetic provider unavailable",503);if(invalidDiscovery)return {results:[{id:999,external_reference:"unrelated"}],paging:{total:1}};const results=[...payments.values()].filter(p=>p.external_reference===q.searchParams.get("external_reference"));return {results,paging:{total:results.length}};}
   if(q.pathname.startsWith("/v1/payments/"))return payments.get(q.pathname.split("/").pop()!);
   if(q.pathname.startsWith("/merchant_orders/"))return orders.get(q.pathname.split("/").pop()!);
   throw Error("Unexpected provider path "+path);
  });
  await service.configurePayments("APP_USR-synthetic-credentials-only",signatureSecret,actor);
  configId=(await pool.query("SELECT id FROM online_payment_configs WHERE enabled")).rows[0].id;configs.push(configId);
  await pool.query("INSERT INTO cash_shifts(id,area,shift_number,opened_at,status)VALUES($1,'reception',987654,now(),'open')",[shift]);
  setRolePermissionsCacheForTests([{role:"admin",resourceKey:ONLINE_PAYMENT_PERMISSION}]);
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:actor,role,username:"online-test",fullName:"Synthetic"} as any;req.isAuthenticated=()=>true;next();});
  registerOnlinePaymentWebhook(app);registerOnlinePayments(app);
  server=await new Promise<any>(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});endpoint="http://127.0.0.1:"+server.address().port;
 });
 afterEach(()=>{pauseDiscovery=null;discoveryUnavailable=false;invalidDiscovery=false;role="admin";testUser=true;accountUnavailable=false;accountId=12345;});
 afterAll(async()=>{
  await new Promise<void>(resolve=>server?.close(()=>resolve()));
  const pids=(await pool.query("SELECT id FROM payments WHERE reservation_id=ANY($1::varchar[])",[ids])).rows.map(p=>p.id);
  await pool.query("DELETE FROM online_payment_notifications WHERE config_id=ANY($1::uuid[])",[configs]);
  await pool.query("DELETE FROM online_payment_receipts WHERE link_id IN(SELECT id FROM online_payment_links WHERE reservation_id=ANY($1::varchar[]))",[ids]);
  await pool.query("DELETE FROM online_payment_links WHERE reservation_id=ANY($1::varchar[])",[ids]);
  await pool.query("DELETE FROM online_payment_configs WHERE id=ANY($1::uuid[])",[configs]);
  await pool.query("DELETE FROM audit_logs WHERE entity_id=ANY($1::text[])",[pids]);
  await pool.query("DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=ANY($1::varchar[]))",[ids]);
  await pool.query("DELETE FROM folios WHERE entity_type='reservation' AND entity_id=ANY($1::varchar[])",[ids]);
  await pool.query("DELETE FROM cash_movements WHERE payment_id=ANY($1::varchar[])",[pids]);
  await pool.query("DELETE FROM payments WHERE reservation_id=ANY($1::varchar[])",[ids]);
  await pool.query("DELETE FROM reservations WHERE id=ANY($1::varchar[])",[ids]);await pool.query("DELETE FROM cash_shifts WHERE id=$1",[shift]);
  vi.restoreAllMocks();vi.unstubAllEnvs();resetAppEnvForTests();await pool.end();
 });
 it("creates one preference for repeated clicks and conserves the immutable amount",async()=>{
  const f=await fixture(),before=createCalls;
  const [a,b]=await Promise.all([service.createPaymentLink(f.input,actor),service.createPaymentLink(f.input,actor)]);
  expect(a.id).toBe(b.id);expect(createCalls).toBe(before);expect(a.checkoutUrl).toContain("https://www.mercadopago.com.ar/");
  await expect(service.createPaymentLink({...f.input,amount:"999"},actor)).rejects.toThrow("otros datos");
 });
 it("repairs a legacy URL by reading the same preference without creating another or posting money",async()=>{
  const f=await fixture(),pref=preferences.get(f.link.id),beforeCreate=createCalls,beforePayments=await count();
  await pool.query("UPDATE online_payment_links SET checkout_url=$2 WHERE id=$1",[f.link.id,pref.sandbox_init_point]);
  expect((await service.readPaymentLinks(f.input.reservationId))[0].checkoutUrl).toBeNull();
  const refreshed=await service.refreshPaymentLink(f.link.id);
  expect(refreshed.checkoutUrl).toBe(pref.init_point);expect(createCalls).toBe(beforeCreate);expect(await count()).toBe(beforePayments);
  expect((await pool.query("SELECT preference_id FROM online_payment_links WHERE id=$1",[f.link.id])).rows[0].preference_id).toBe(pref.id);
 });
 it("keeps old TEST-account payment lookup available but refuses to create another preference with it",async()=>{
  const f=await fixture(),pref=preferences.get(f.link.id),beforeCreate=createCalls,beforePayments=await count();
  const original=(await pool.query("SELECT token_encrypted FROM online_payment_configs WHERE id=$1",[configId])).rows[0].token_encrypted;
  try {
   await pool.query("UPDATE online_payment_links SET checkout_url=$2 WHERE id=$1",[f.link.id,pref.sandbox_init_point]);
   await pool.query("UPDATE online_payment_configs SET token_encrypted=$2 WHERE id=$1",[configId,encryptPaymentSecret("TEST-legacy-synthetic",`${configId}:token`)]);testUser=false;
   const refreshed=await service.refreshPaymentLink(f.link.id);expect(refreshed.checkoutUrl).toBeNull();expect(refreshed.message).toContain("Checkout Pro");
   await expect(service.configurePayments("TEST-invalid-for-checkout-pro",signatureSecret,actor)).rejects.toThrow("Checkout Pro");
   expect((await pool.query("SELECT id FROM online_payment_configs WHERE enabled")).rows[0].id).toBe(configId);
   await expect(service.createPaymentLink({...f.input,id:randomUUID()},actor)).rejects.toMatchObject({notCreated:true});
   expect(createCalls).toBe(beforeCreate);expect(await count()).toBe(beforePayments);
  } finally {testUser=true;await pool.query("UPDATE online_payment_configs SET token_encrypted=$2 WHERE id=$1",[configId,original]);}
 });
 it("recovers an uncertain creation without a second POST to the provider",async()=>{
  lost=true;const before=createCalls,f=await fixture();expect(f.link.status).toBe("uncertain");
  const recovered=await service.createPaymentLink(f.input,actor);expect(recovered.status).toBe("ready");expect(createCalls-before).toBe(1);
 });
 it("recovers an unpaid uncertain attempt through payment lookup using GET of the same preference",async()=>{
  lost=true;const before=createCalls,f=await fixture();expect(f.link.status).toBe("uncertain");
  const recovered=await service.refreshPaymentLink(f.link.id);expect(recovered.status).toBe("ready");expect(recovered.checkoutUrl).toBe(preferences.get(f.link.id).init_point);expect(createCalls-before).toBe(1);
 });
 it("recovers an already approved old TEST-account payment without reopening checkout or posting it twice",async()=>{
  const f=await fixture(),pid=payment(f.link),beforeCreate=createCalls,beforePayments=await count();
  const original=(await pool.query("SELECT token_encrypted FROM online_payment_configs WHERE id=$1",[configId])).rows[0].token_encrypted;
  try {
   await pool.query("UPDATE online_payment_links SET preference_id=NULL,checkout_url=NULL,status='uncertain' WHERE id=$1",[f.link.id]);
   await pool.query("UPDATE online_payment_configs SET token_encrypted=$2 WHERE id=$1",[configId,encryptPaymentSecret("TEST-legacy-synthetic",`${configId}:token`)]);testUser=false;
   const recovered=await service.refreshPaymentLink(f.link.id);expect(recovered.status).toBe("posted");expect(recovered.checkoutUrl).toBeNull();
   await service.refreshPaymentLink(f.link.id);expect(await count()).toBe(beforePayments+1);expect(createCalls).toBe(beforeCreate);
   expect((await pool.query("SELECT provider_payment_id FROM online_payment_receipts WHERE link_id=$1",[f.link.id])).rows[0].provider_payment_id).toBe(pid);
  } finally {testUser=true;await pool.query("UPDATE online_payment_configs SET token_encrypted=$2 WHERE id=$1",[configId,original]);}
 });
 it("does not treat a failed account recheck after creation as proof that no preference was created",async()=>{
  const before=createCalls;loseVerification=true;let f;
  try {f=await fixture();expect(f.link.status).toBe("uncertain");} finally {testUser=true;loseVerification=false;}
  const recovered=await service.createPaymentLink(f!.input,actor);expect(recovered.status).toBe("ready");expect(createCalls-before).toBe(1);
 });
 it("claims a new concurrent request once and can recover a lost preference from its paid order",async()=>{
  const f=await fixture(),input={...f.input,id:randomUUID()},before=createCalls;
  const [a,b]=await Promise.all([service.createPaymentLink(input,actor),service.createPaymentLink(input,actor)]);
  expect(a.id).toBe(b.id);expect(createCalls-before).toBe(1);
  lost=true;const uncertain=await fixture(),pid=payment(uncertain.link),paidBefore=await count();
  await service.processProviderPayment(configId,pid);expect(await count()).toBe(paidBefore+1);expect((await service.readPaymentLinks(uncertain.input.reservationId))[0].status).toBe("posted");
 });
 it.each(["pending","in_process","rejected"])("does not credit %s or trust the browser return",async status=>{
  const f=await fixture(),pid=payment(f.link,status),before=await count();await service.processProviderPayment(configId,pid);
  expect(await count()).toBe(before);expect((await request('/api/public/online-payments/result?status=approved&payment_id='+pid)).status).toBe(200);expect(await count()).toBe(before);
 });
 it("posts an approved payment once through payments, Caja and folio, including concurrent notifications",async()=>{
  const f=await fixture(),pid=payment(f.link),before=await count();
  await Promise.all([service.processProviderPayment(configId,pid),service.processProviderPayment(configId,pid)]);
  await service.processProviderPayment(configId,pid);expect(await count()).toBe(before+1);
  const receipt=(await pool.query("SELECT * FROM online_payment_receipts WHERE provider_payment_id=$1",[pid])).rows[0];
  expect(receipt.posting_status).toBe("posted");
  expect((await pool.query("SELECT amount,payment_method FROM cash_movements WHERE payment_id=$1",[receipt.payment_id])).rows).toEqual([{amount:"123.45",payment_method:"mercadopago"}]);
  expect((await pool.query("SELECT amount FROM folio_movements WHERE source_type='payment' AND source_id=$1",[receipt.payment_id])).rows).toEqual([{amount:"123.45"}]);
  expect((await pool.query("SELECT status FROM reservations WHERE id=$1",[f.input.reservationId])).rows[0].status).toBe("confirmed");
 });
 it("recovers the same approved test-user payment from the old mode-only review, once, including repeated notifications",async()=>{
  const f=await fixture("50"),pid=payment(f.link,"approved",{live_mode:true}),before=await count(),beforeCreate=createCalls;
  testUser=false;await service.processProviderPayment(configId,pid);testUser=true;
  expect((await service.readPaymentLinks(f.input.reservationId))[0]).toMatchObject({status:"review",message:"Se recibió un pago que no pertenece al entorno de pruebas. Requiere revisión."});
  expect(await count()).toBe(before);
  // The deployed worker recovers this exact former rejection via GET; no
  // new preference, second payment, or manual receipt is needed.
  await service.requeuePendingPaymentReceipts();
  await Promise.all([service.consumePaymentNotification(),service.refreshPaymentLink(f.link.id)]);
  await service.queuePaymentNotification(configId,pid);await service.consumePaymentNotification();
  expect(await count()).toBe(before+1);expect(createCalls).toBe(beforeCreate);
  const receipt=(await pool.query("SELECT * FROM online_payment_receipts WHERE collector_id='12345' AND provider_payment_id=$1",[pid])).rows[0];
  expect(receipt).toMatchObject({link_id:f.link.id,provider_status:"approved",posting_status:"posted",review_reason:null});
  expect((await pool.query("SELECT amount FROM payments WHERE id=$1",[receipt.payment_id])).rows).toEqual([{amount:"50.00"}]);
  expect((await pool.query("SELECT amount FROM cash_movements WHERE payment_id=$1",[receipt.payment_id])).rows).toEqual([{amount:"50.00"}]);
  expect((await pool.query("SELECT amount FROM folio_movements WHERE source_type='payment' AND source_id=$1",[receipt.payment_id])).rows).toEqual([{amount:"50.00"}]);
  expect((await service.readPaymentLinks(f.input.reservationId))[0].status).toBe("posted");
 });
 it("keeps a mode-only review retryable if account verification is unavailable and rejects a different or habitual collector",async()=>{
  const f=await fixture(),pid=payment(f.link,"approved",{live_mode:true}),before=await count();
  testUser=false;await service.processProviderPayment(configId,pid);testUser=true;
  accountUnavailable=true;await expect(service.processProviderPayment(configId,pid)).rejects.toMatchObject({status:503});accountUnavailable=false;
  accountId=999;await service.processProviderPayment(configId,pid);accountId=12345;
  expect(await count()).toBe(before);expect((await service.readPaymentLinks(f.input.reservationId))[0].status).toBe("review");
  await service.processProviderPayment(configId,pid);expect(await count()).toBe(before+1);
 });
 it("does not clear an unrelated financial review or a new mismatch just because the test collector is verified",async()=>{
  const f=await fixture(),pid=payment(f.link,"approved",{live_mode:true,transaction_amount:1}),before=await count();
  await service.processProviderPayment(configId,pid);payments.get(pid).transaction_amount=123.45;
  await service.processProviderPayment(configId,pid);
  expect(await count()).toBe(before);expect((await service.readPaymentLinks(f.input.reservationId))[0]).toMatchObject({status:"review",message:expect.stringContaining("importe")});
  const old=await fixture(),other=payment(old.link,"approved",{live_mode:true});testUser=false;
  await service.processProviderPayment(configId,other);testUser=true;payments.get(other).currency_id="USD";
  await service.processProviderPayment(configId,other);await service.requeuePendingPaymentReceipts();
  expect(await count()).toBe(before);
  expect((await pool.query("SELECT provider_payment_id FROM online_payment_notifications WHERE provider_payment_id=ANY($1::text[])",[[pid,other]])).rows).toEqual([]);
 });
 it.each([{live_mode:undefined},{live_mode:null},{live_mode:"true"},{currency_id:"USD"},{transaction_amount:1},{collector_id:999}])("preserves mismatched evidence without crediting it: %j",async changes=>{
  const f=await fixture(),pid=payment(f.link,"approved",changes),before=await count();await service.processProviderPayment(configId,pid);
  expect(await count()).toBe(before);expect((await pool.query("SELECT posting_status FROM online_payment_receipts WHERE provider_payment_id=$1",[pid])).rows[0].posting_status).toBe("review");
 });
 it("retains approved evidence after a local failure, rolls back ledger changes, and retries once",async()=>{
  const f=await fixture(),pid=payment(f.link),before=await count(),suffix=randomUUID().replaceAll('-',''),trigger='mp_fail_'+suffix;
  await pool.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.link_id='${f.link.id}'::uuid AND NEW.payment_id IS NOT NULL THEN RAISE EXCEPTION 'synthetic posting failure'; END IF; RETURN NEW; END $$;CREATE TRIGGER ${trigger} BEFORE UPDATE ON online_payment_receipts FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
  try{await service.processProviderPayment(configId,pid);expect(await count()).toBe(before);expect((await pool.query("SELECT provider_status,posting_status FROM online_payment_receipts WHERE provider_payment_id=$1",[pid])).rows[0]).toEqual({provider_status:"approved",posting_status:"pending"});}
  finally{await pool.query(`DROP TRIGGER ${trigger} ON online_payment_receipts;DROP FUNCTION ${trigger}()`);}
  await service.processProviderPayment(configId,pid);expect(await count()).toBe(before+1);
 });
 it("accepts a delayed notification for an approval made before expiry",async()=>{
  const f=await fixture(),pid=payment(f.link),before=await count();
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.now()+2*3600000);
  try{await service.processProviderPayment(configId,pid);expect(await count()).toBe(before+1);}finally{clock.mockRestore();}
 });
 it("does not attribute a payment with another preference or a changed external reference",async()=>{
  const f=await fixture(),pid=payment(f.link),before=await count();orders.get(String(payments.get(pid).order.id)).preference_id="another-preference";
  await service.processProviderPayment(configId,pid);expect(await count()).toBe(before);
  const first=await fixture(),same=payment(first.link,"pending");await service.processProviderPayment(configId,same);
  const second=await fixture(),p=payments.get(same);p.status="approved";p.date_approved=new Date().toISOString();p.external_reference=second.link.id;
  const order=orders.get(String(p.order.id));order.external_reference=second.link.id;order.preference_id=preferences.get(second.link.id).id;
  await service.processProviderPayment(configId,same);expect(await count()).toBe(before);
  expect((await service.readPaymentLinks(first.input.reservationId))[0].status).toBe("review");
 });
 it("does not lose approvals after cancellation or expiry and identifies a second payment",async()=>{
  const cancelled=await fixture();await pool.query("UPDATE reservations SET status='cancelled' WHERE id=$1",[cancelled.input.reservationId]);
  let pid=payment(cancelled.link),before=await count();await service.processProviderPayment(configId,pid);expect(await count()).toBe(before);
  const expired=await fixture();pid=payment(expired.link,"approved",{date_approved:new Date(Date.parse(expired.input.expiresAt)+60000).toISOString()});await service.processProviderPayment(configId,pid);expect(await count()).toBe(before);
  const f=await fixture();const first=payment(f.link),second=payment(f.link);await service.processProviderPayment(configId,first);await service.processProviderPayment(configId,second);expect(await count()).toBe(before+1);
  expect((await service.readPaymentLinks(f.input.reservationId))[0].status).toBe("review");
 });
 it("shows refunds and chargebacks for review without creating or silently annulling another collection",async()=>{
  const f=await fixture(),pid=payment(f.link);await service.processProviderPayment(configId,pid);const before=await count();
  payments.get(pid).status="refunded";payments.get(pid).transaction_amount_refunded=123.45;await service.processProviderPayment(configId,pid);
  expect(await count()).toBe(before);expect((await service.readPaymentLinks(f.input.reservationId))[0].status).toBe("review");
  expect((await pool.query("SELECT p.status FROM payments p JOIN online_payment_receipts e ON e.payment_id=p.id WHERE e.provider_payment_id=$1",[pid])).rows[0].status).toBe("active");
 });
 it("acknowledges only signed notifications, queues before processing, and ignores forged status fields",async()=>{
  const f=await fixture(),pid=payment(f.link,"pending"),ts=String(Math.floor(Date.now()/1000)),rid="test-request-123";
  const body={type:"payment",data:{id:pid},status:"approved"},path=`/api/public/online-payments/mercadopago/${configId}?data.id=${pid}`;
  expect((await request(path,"POST",body)).status).toBe(401);
  const headers={"x-request-id":rid,"x-signature":`ts=${ts},v1=${createHmac('sha256',signatureSecret).update(`id:${pid};request-id:${rid};ts:${ts};`).digest('hex')}`};
  const before=await count();expect((await request(path,"POST",body,headers)).status).toBe(200);expect(await count()).toBe(before);
  expect((await pool.query("SELECT requested,processed FROM online_payment_notifications WHERE config_id=$1 AND provider_payment_id=$2",[configId,pid])).rows[0]).toEqual({requested:"1",processed:"0"});
  await service.consumePaymentNotification();expect(await count()).toBe(before);
 });

 async function discoveryFixture(){
  await pool.query("UPDATE online_payment_links SET reconcile_next_at=now()+interval '1 day' WHERE reservation_id=ANY($1::varchar[])",[ids]);
  return fixture();
 }
 it("finds and posts an approval when neither the first nor the subsequent webhook arrives",async()=>{
  const f=await discoveryFixture(),pid=payment(f.link,"pending"),before=await count(),beforeCreate=createCalls;
  expect(await service.discoverUnnotifiedPayment()).toBe(true);
  expect(await count()).toBe(before); // Discovery queues IDs, not money.
  await service.consumePaymentNotification();expect(await count()).toBe(before);
  payments.get(pid).status="approved";payments.get(pid).date_approved=new Date().toISOString();
  await pool.query("UPDATE online_payment_links SET reconcile_next_at=now()-interval '1 second' WHERE id=$1",[f.link.id]);
  expect(await service.discoverUnnotifiedPayment()).toBe(true);await service.consumePaymentNotification();
  expect(await count()).toBe(before+1);expect(createCalls).toBe(beforeCreate);
  const receipt=(await pool.query("SELECT * FROM online_payment_receipts WHERE provider_payment_id=$1",[pid])).rows[0];
  expect(receipt.posting_status).toBe("posted");
  expect((await pool.query("SELECT amount FROM cash_movements WHERE payment_id=$1",[receipt.payment_id])).rows).toEqual([{amount:"123.45"}]);
  expect((await pool.query("SELECT amount FROM folio_movements WHERE source_type='payment' AND source_id=$1",[receipt.payment_id])).rows).toEqual([{amount:"123.45"}]);
  await service.queuePaymentNotification(configId,pid);await service.consumePaymentNotification();expect(await count()).toBe(before+1);
  await pool.query("UPDATE online_payment_links SET reconcile_next_at=now()-interval '1 second' WHERE id=$1",[f.link.id]);
  expect(await service.discoverUnnotifiedPayment()).toBe(false);
 });
 it("claims a silent checkout once across workers and backs off an unavailable provider",async()=>{
  const f=await discoveryFixture(),beforeSearch=discoveryCalls,beforeCreate=createCalls;
  discoveryUnavailable=true;
  const result=await Promise.all([service.discoverUnnotifiedPayment(),service.discoverUnnotifiedPayment()]);
  expect(result.filter(Boolean)).toHaveLength(1);expect(discoveryCalls-beforeSearch).toBe(1);expect(createCalls).toBe(beforeCreate);
  const failed=(await pool.query("SELECT reconcile_failures,reconcile_next_at>now()+interval '1 minute' AS delayed,reconcile_claim_id FROM online_payment_links WHERE id=$1",[f.link.id])).rows[0];
  expect(failed).toEqual({reconcile_failures:1,delayed:true,reconcile_claim_id:null});
  expect(await service.discoverUnnotifiedPayment()).toBe(false);
  discoveryUnavailable=false;await pool.query("UPDATE online_payment_links SET reconcile_next_at=now()-interval '1 second' WHERE id=$1",[f.link.id]);
  expect(await service.discoverUnnotifiedPayment()).toBe(true);
  const recovered=(await pool.query("SELECT reconcile_failures,reconcile_checked_at IS NOT NULL AS checked,reconcile_next_at>now()+interval '4 minutes' AS delayed FROM online_payment_links WHERE id=$1",[f.link.id])).rows[0];
  expect(recovered).toEqual({reconcile_failures:0,checked:true,delayed:true});
 });
 it("rejects an unrelated discovery result without queuing it or blocking other durable jobs",async()=>{
  const f=await discoveryFixture(),pid=payment(f.link),before=await count();
  invalidDiscovery=true;await service.discoverUnnotifiedPayment();invalidDiscovery=false;
  expect((await pool.query("SELECT * FROM online_payment_notifications WHERE provider_payment_id='999'")).rows).toHaveLength(0);expect(await count()).toBe(before);
  await service.queuePaymentNotification(configId,pid);await service.consumePaymentNotification();expect(await count()).toBe(before+1);
 });
 it("discovers a payment approved before expiry during the seven-day grace window",async()=>{
  const f=await discoveryFixture();
  const expiration=new Date(Date.now()-3600000),created=new Date(Date.now()-7200000);
  await pool.query("UPDATE online_payment_links SET expires_at=$2,created_at=$3 WHERE id=$1",[f.link.id,expiration,created]);
  const pid=payment(f.link,"approved",{date_approved:new Date(expiration.getTime()-60000).toISOString()}),before=await count();
  await service.discoverUnnotifiedPayment();await service.consumePaymentNotification();expect(await count()).toBe(before+1);
  expect((await pool.query("SELECT payment_id FROM online_payment_receipts WHERE provider_payment_id=$1",[pid])).rows[0].payment_id).toBeTruthy();
 });
 it("keeps historical, reviewed and definitely failed links outside automatic discovery",async()=>{
  const f=await discoveryFixture(),before=discoveryCalls;
  await pool.query("UPDATE online_payment_links SET expires_at=now()-interval '8 days' WHERE id=$1",[f.link.id]);
  expect(await service.discoverUnnotifiedPayment()).toBe(false);
  await pool.query("UPDATE online_payment_links SET expires_at=now()+interval '1 day',status='failed' WHERE id=$1",[f.link.id]);
  expect(await service.discoverUnnotifiedPayment()).toBe(false);
  await pool.query("UPDATE online_payment_links SET status='ready' WHERE id=$1",[f.link.id]);
  const pid=payment(f.link,"approved",{transaction_amount:999});await service.processProviderPayment(configId,pid);
  expect(await service.discoverUnnotifiedPayment()).toBe(false);expect(discoveryCalls).toBe(before);
 });
 it("does not let a late discovery response release a newer worker claim",async()=>{
  const f=await discoveryFixture();let release!:()=>void,entered!:()=>void;
  const paused=new Promise<void>(resolve=>release=resolve),started=new Promise<void>(resolve=>entered=resolve);
  pauseDiscovery=async()=>{entered();await paused;};
  const old=service.discoverUnnotifiedPayment();await started;
  const nextClaim=randomUUID();
  await pool.query("UPDATE online_payment_links SET reconcile_claim_id=$2,reconcile_leased_until=now()+interval '2 minutes' WHERE id=$1",[f.link.id,nextClaim]);
  release();await old;pauseDiscovery=null;
  const row=(await pool.query("SELECT reconcile_claim_id,reconcile_leased_until>now() AS leased FROM online_payment_links WHERE id=$1",[f.link.id])).rows[0];
  expect(row).toEqual({reconcile_claim_id:nextClaim,leased:true});
  await pool.query("UPDATE online_payment_links SET reconcile_leased_until='-infinity',reconcile_claim_id=NULL WHERE id=$1",[f.link.id]);
 });
 it("does not search for payment links on the real-data production environment",async()=>{
  await discoveryFixture();const before=discoveryCalls;
  initAppEnv({APP_ENV:"production",NODE_ENV:"production"});
  try{expect(await service.discoverUnnotifiedPayment()).toBe(false);expect(discoveryCalls).toBe(before);}
  finally{initAppEnv({APP_ENV:"test",NODE_ENV:"test"});}
 });
 it("does not expose credentials, requires permissions, and disables the entire entry point on Maran production",async()=>{
  const settings=await(await request('/api/online-payments/settings')).json();expect(JSON.stringify(settings)).not.toContain('APP_USR-synthetic');
  const beforeCreate=createCalls,beforePayments=await count();
  const inspection=await request('/api/online-payments/settings/inspect','POST');expect(inspection.status).toBe(200);
  expect(await inspection.json()).toMatchObject({collectorId:'12345',siteId:'MLA',testUser:true,credentialKind:'test_account'});
  expect(createCalls).toBe(beforeCreate);expect(await count()).toBe(beforePayments);
  role="spa";expect((await request('/api/online-payments/settings')).status).toBe(403);expect((await request('/api/online-payments/links?reservationId=any')).status).toBe(403);
  expect((await request('/api/online-payments/settings/inspect','POST')).status).toBe(403);
  initAppEnv({APP_ENV:"production",NODE_ENV:"production"});expect((await request('/api/online-payments/settings')).status).toBe(404);initAppEnv({APP_ENV:"test",NODE_ENV:"test"});
 });
 it("does not process an existing payment from the real-data production environment",async()=>{
  const f=await fixture(),pid=payment(f.link,"approved",{live_mode:true}),before=await count();
  initAppEnv({APP_ENV:"production",NODE_ENV:"production"});
  try{await expect(service.processProviderPayment(configId,pid)).rejects.toThrow("no están habilitados");expect(await count()).toBe(before);}
  finally{initAppEnv({APP_ENV:"test",NODE_ENV:"test"});}
 });
});
