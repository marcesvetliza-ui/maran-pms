import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import pg from "pg";
import { nightlyTotal } from "../../shared/nightlyPricing";

// Run only with explicit destructive-test consent and a local test database.
const url = process.env.DATABASE_URL;
const available = !!url && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
if (available) {
  const target = new URL(url!);
  if (!["127.0.0.1", "localhost"].includes(target.hostname) || !/test/i.test(target.pathname)) {
    throw new Error("Nightly pricing tests require a disposable local test database.");
  }
}
const prefix = `nightly-test-${randomUUID()}`;
const idFor = (name: string) => `${prefix}-${name}`;
let applicationPool: pg.Pool, server: Server, base: string, storage: any, fixture: any;
let actor: "admin" | "reception" | "housekeeping" | null = "admin";
let counter = 0;
const editable = idFor("editable");
let previousActivation: any;
async function request(path: string, body?: any, method = "POST") {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : method,
    headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return {status:204,data:null};
  const text = await response.text();
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error(`HTTP ${response.status}: ${text.slice(0, 1800)}`);
  return { status: response.status, data: JSON.parse(text) };
}
const pathFor = (id = editable) => `/api/reservations/${id}/nightly-pricing`;
const rateBody = (extra: any = {}) => ({
  revision: 0, reason: "Prueba sintética de tarifa",
  edit: { kind: "rates", dates: fixture.nightlyPricing.map((n: any) => n.date), rate: "", discount: "5000", discountMode: "amount", discountScope: "night" },
  ...extra,
});
async function saved(id = editable) { return storage.getReservation(id); }
async function moneyEvidence() {
  return (await applicationPool.query(`SELECT
    (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM payments p) AS payments,
    (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY id),'[]') FROM cash_movements c) AS cash,
    (SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY id),'[]') FROM sales_invoices i) AS invoices,
    (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY id),'[]') FROM charges c) AS charges`)).rows[0];
}

async function invoicedStayWithTransferredCharge(checkIn='2090-06-01'){
  const id=idFor(`extension-${randomUUID()}`),chargeId=idFor(`transfer-${randomUUID()}`);
  const checkOut=new Date(Date.parse(`${checkIn}T00:00:00Z`)+86400000).toISOString().slice(0,10);
  const snapshot=[{date:checkIn,rateCents:26600000,discountCents:0}];
  await applicationPool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_id,room_type_id,
    check_in_date,check_out_date,nights,base_rate_per_night,final_rate_per_night,total_room_amount,
    discount_type,discount_value,status,source,number_of_guests,created_at,pricing_scheme,pricing_revision,nightly_pricing)
    VALUES($1::text,$1::text,$2,$3,$4,$5,$6,1,266000,266000,266000,'none',0,'checked_in','directo',1,NOW(),'nightly_v1',0,$7)`,
    [id,idFor('guest'),idFor('room-5'),idFor('type'),checkIn,checkOut,JSON.stringify(snapshot)]);
  await applicationPool.query(`INSERT INTO charges(id,reservation_id,description,amount,date,category)
    VALUES($1,$2,'Alojamiento transferido desde otra habitación · prueba sintética',266000,$3,'room')`,[chargeId,id,checkIn]);
  await applicationPool.query(`INSERT INTO payments(id,reservation_id,amount,method,notes,date,status)
    VALUES($1,$2,532000,'efectivo','Pago del alojamiento y el cargo transferido · prueba sintética',NOW(),'active')`,[idFor(`paid-${randomUUID()}`),id]);
  const invoice=await applicationPool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,
    cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,modo_ficticio,reserva_id,source_charge_ids,source_charge_amounts,items)
    VALUES('FA',999,(SELECT coalesce(max(numero),0)+1 FROM sales_invoices WHERE tipo_comprobante='FA' AND punto_venta=999),NOW(),
    'Prueba sintética de extensión','Responsable Inscripto',532000,532000,'emitida',true,$1,$2,$3,'[]') RETURNING id`,
    [id,JSON.stringify([`accommodation:${checkIn}`,chargeId]),JSON.stringify({[`accommodation:${checkIn}`]:266000,[chargeId]:266000})]);
  return {reservation:await saved(id),invoiceId:invoice.rows[0].id,chargeId};
}
describe.skipIf(!available)("precios nocturnos · PostgreSQL y middleware reales · datos sintéticos en base desechable", () => {
  beforeAll(async () => {
    ({ pool: applicationPool } = await import("../db"));
    await (await import("../accommodationPermissions")).ensureAccommodationPermissionsSchema();
    previousActivation = (await applicationPool.query("SELECT * FROM system_settings WHERE key='reservation_nightly_activation_at'")).rows[0];
    await applicationPool.query(`INSERT INTO system_settings(key,value,category,updated_at) VALUES ('reservation_nightly_activation_at','2001-01-01T00:00:00Z','reservations',NOW())
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`);
    await (await import("../permissions")).loadRolePermissionsCache();
    ({ storage } = await import("../db-storage"));
    const { registerReservationsRoutes } = await import("../routes/reservations");
    await applicationPool.query(`INSERT INTO system_users(id,username,password,email,full_name,role,is_active,created_at)
      VALUES ($1::text,$1::text,'unused-synthetic','nightly@example.invalid','Synthetic nightly actor','admin','true',NOW())`, [idFor("admin")]);
    await applicationPool.query("INSERT INTO room_types(id,code,name) VALUES ($1::text,$1::text,'Synthetic nightly type')", [idFor("type")]);
    await applicationPool.query("INSERT INTO guests(id,first_name,last_name,document_type,document_number) VALUES ($1::text,'Synthetic','Nightly','dni',$1::text)", [idFor("guest")]);
    for (let i=1; i<=5; i++) await applicationPool.query("INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES ($1::text,$1::text,$2,0,'available')", [idFor(`room-${i}`),idFor("type")]);
    const baseline = [9_000_000,9_500_000,10_000_000].map((rateCents,index) => ({date:`2090-01-0${index+1}`,rateCents,discountCents:0}));
    for (const [index,name] of ["editable","partial","full","legacy"].entries()) {
      await applicationPool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_id,room_type_id,
        check_in_date,check_out_date,nights,base_rate_per_night,final_rate_per_night,total_room_amount,
        discount_type,discount_value,status,source,number_of_guests,created_at,pricing_scheme,pricing_revision,nightly_pricing)
        VALUES ($1::text,$1::text,$2,$3,$4,'2090-01-01','2090-01-04',3,95000,95000,285000,'none',0,'confirmed','directo',1,'2000-01-01',$5,0,$6)`,
        [idFor(name),idFor("guest"),idFor(`room-${index+1}`),idFor("type"),name==="legacy"?"legacy":"nightly_v1",name==="legacy"?null:JSON.stringify(baseline)]);
      await applicationPool.query("INSERT INTO payments(id,reservation_id,amount,method,notes,date,status) VALUES ($1,$2,50000,'efectivo','Synthetic advance',NOW(),'active')",[idFor(`payment-${name}`),idFor(name)]);
      if (["partial","full"].includes(name)) await applicationPool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,
        cliente_condicion_iva,monto_neto,monto_total,estado,modo_ficticio,reserva_id,source_charge_ids,source_charge_amounts,items)
        VALUES ('FB',999,$1,NOW(),'Synthetic nightly','Consumidor Final',$2,$2,'emitida',true,$3,'["accommodation"]',$4,'[]')`,
        [index,name==="full"?285000:50000,idFor(name),JSON.stringify({accommodation:name==="full"?285000:50000})]);
    }
    fixture = await saved();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.isAuthenticated = (() => actor !== null) as any;
      if (actor) req.user = { id: idFor("admin"), username: "Demo Actor", role: actor } as any;
      next();
    });
    registerReservationsRoutes(app);
    (await import("../accommodationPermissions")).registerAccommodationPermissionRoutes(app);
    app.use((error: any, _req: any, res: any, _next: any) => {
      console.error("Synthetic API middleware error:", error.stack || error.message);
      res.status(error.statusCode || 500).json({ error: error.message });
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address() as any;
    base = `http://127.0.0.1:${address.port}`;
  }, 60_000);
  beforeEach(async () => {
    actor = "admin";
    await applicationPool.query(`UPDATE reservations SET nightly_pricing=$1,pricing_revision=0,
      total_room_amount=$2,base_rate_per_night=$3,final_rate_per_night=$4,
      discount_type='none',discount_value=0,check_in_date=$5,check_out_date=$6,nights=3
      WHERE id=$7`, [JSON.stringify(fixture.nightlyPricing), fixture.totalRoomAmount, fixture.baseRatePerNight, fixture.finalRatePerNight, fixture.checkInDate, fixture.checkOutDate, editable]);
    await applicationPool.query("DELETE FROM reservation_changelog WHERE reservation_id=$1 AND tipo<>'creation'", [editable]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (applicationPool) {
      await applicationPool.query("DELETE FROM sales_invoices WHERE reserva_id IN (SELECT id FROM reservations WHERE guest_id=$1)",[idFor("guest")]);
      await applicationPool.query("DELETE FROM payments WHERE reservation_id IN (SELECT id FROM reservations WHERE guest_id=$1)",[idFor("guest")]);
      await applicationPool.query("DELETE FROM charges WHERE reservation_id IN (SELECT id FROM reservations WHERE guest_id=$1)",[idFor("guest")]);
      await applicationPool.query("DELETE FROM reservation_changelog WHERE reservation_id IN (SELECT id FROM reservations WHERE guest_id=$1)",[idFor("guest")]);
      await applicationPool.query("DELETE FROM reservations WHERE guest_id=$1",[idFor("guest")]);
      await applicationPool.query("DELETE FROM rooms WHERE room_type_id=$1",[idFor("type")]);
      await applicationPool.query("DELETE FROM room_types WHERE id=$1",[idFor("type")]);
      await applicationPool.query("DELETE FROM guests WHERE id=$1",[idFor("guest")]);
      await applicationPool.query("DELETE FROM user_permission_overrides WHERE user_id=$1",[idFor("admin")]);
      await applicationPool.query("DELETE FROM audit_logs WHERE user_id=$1",[idFor("admin")]);
      await applicationPool.query("DELETE FROM system_users WHERE id=$1",[idFor("admin")]);
      if (previousActivation) await applicationPool.query("UPDATE system_settings SET value=$1 WHERE key='reservation_nightly_activation_at'",[previousActivation.value]);
      else await applicationPool.query("DELETE FROM system_settings WHERE key='reservation_nightly_activation_at'");
      await applicationPool.end();
    }
  });
  it("autoriza con middleware real, sin depender de los controles del navegador", async () => {
    actor = null;
    expect((await request(pathFor())).status).toBe(401);
    actor = "housekeeping";
    expect((await request(`${pathFor()}/apply`, rateBody())).status).toBe(403);
    actor = "reception";

  });
  async function withParking(reservationId:string,run:(chargeId:string,folioId:string)=>Promise<void>) {
    const before=(await applicationPool.query("SELECT * FROM folios WHERE entity_type='reservation' AND entity_id=$1",[reservationId])).rows[0];
    const charge=await storage.createCharge({reservationId,description:'Cochera (x3)',amount:'22500.00',date:'2090-01-01',category:'otros',isRecurring:true,unitAmount:'7500.00',createdBy:idFor('admin')});
    await storage.addFolioCharge('reservation',reservationId,22500,'Cochera (x3)','charge',charge.id,'Synthetic');
    const folio=(await applicationPool.query("SELECT * FROM folios WHERE entity_type='reservation' AND entity_id=$1",[reservationId])).rows[0];
    try{await run(charge.id,folio.id);}finally{
      await applicationPool.query('DELETE FROM folio_movements WHERE source_id=$1',[charge.id]);await applicationPool.query('DELETE FROM charges WHERE id=$1',[charge.id]);
      if(before)await applicationPool.query('UPDATE folios SET total_charges=$1,balance=$2 WHERE id=$3',[before.total_charges,before.balance,folio.id]);
      else {await applicationPool.query('DELETE FROM folio_movements WHERE folio_id=$1',[folio.id]);await applicationPool.query('DELETE FROM folios WHERE id=$1',[folio.id]);}
    }
  }
  it('acortar desde Modificar estadía ajusta la cochera y su folio en la misma operación; extender vuelve a usar el precio nocturno',async()=>{
    await withParking(editable,async(chargeId,folioId)=>{
      const moneyBefore=await moneyEvidence();
      const body={revision:0,reason:'Retiro anticipado de prueba',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-02',addedRates:{}}};
      const preview=await request(`${pathFor()}/preview`,body);expect(preview.status,JSON.stringify(preview.data)).toBe(200);expect(preview.data.recurringCharges).toMatchObject([{id:chargeId,previousAmount:'22500.00',newAmount:'7500.00',nights:1}]);
      const applied=await request(`${pathFor()}/apply`,{...body,expectedRecurringCharges:preview.data.recurringCharges});expect(applied.status,JSON.stringify(applied.data)).toBe(200);
      let charge=(await applicationPool.query('SELECT * FROM charges WHERE id=$1',[chargeId])).rows[0];expect(charge.amount).toBe('7500.00');expect(charge.unit_amount).toBe('7500.00');expect(charge.description).toBe('Cochera (x1)');
      const mirror=(await applicationPool.query('SELECT amount,description FROM folio_movements WHERE source_id=$1',[chargeId])).rows[0];expect(mirror).toMatchObject({amount:'7500.00',description:'Cochera (x1)'});
      expect((await applicationPool.query('SELECT total_charges FROM folios WHERE id=$1',[folioId])).rows[0].total_charges).toBe('7500.00');
      const extensionBody={revision:1,reason:'Extensión de prueba',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-04',addedRates:{'2090-01-02':'95000','2090-01-03':'100000'}}};
      const extensionPreview=await request(`${pathFor()}/preview`,extensionBody);
      const extended=await request(`${pathFor()}/apply`,{...extensionBody,expectedRecurringCharges:extensionPreview.data.recurringCharges});expect(extended.status,JSON.stringify(extended.data)).toBe(200);
      charge=(await applicationPool.query('SELECT * FROM charges WHERE id=$1',[chargeId])).rows[0];expect(charge.amount).toBe('22500.00');expect(charge.description).toBe('Cochera (x3)');
      expect(await moneyEvidence()).toEqual(moneyBefore);
    });
  });
  it('la edición de una cochera nocturna conserva la recurrencia y no crea otro cargo',async()=>{
    await withParking(editable,async(chargeId)=>{
      const actions=await request(`/api/reservations/${editable}/manual-charge-actions`);expect(actions.status).toBe(200);expect(actions.data.charges.find((c:any)=>c.id===chargeId)).toMatchObject({eligible:true,isRecurring:true,stayNights:3});
      const result=await request(`/api/reservations/${editable}/manual-charges/${chargeId}`,{description:'Cochera',amount:'18000.00',expectedAmount:'22500.00',expectedDescription:'Cochera (x3)',motivo:'Corrección de tarifa nocturna'},'PATCH');expect(result.status,JSON.stringify(result.data)).toBe(200);
      const charge=(await applicationPool.query('SELECT * FROM charges WHERE id=$1',[chargeId])).rows[0];expect(charge.unit_amount).toBe('6000.00');expect(charge.amount).toBe('18000.00');expect(charge.description).toBe('Cochera (x3)');expect(charge.is_recurring).toBe(true);
      const body={revision:0,reason:'Acortar estadía',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-02',addedRates:{}}};const preview=await request(`${pathFor()}/preview`,body);expect((await request(`${pathFor()}/apply`,{...body,expectedRecurringCharges:preview.data.recurringCharges})).status).toBe(200);
      expect((await applicationPool.query('SELECT amount FROM charges WHERE id=$1',[chargeId])).rows[0].amount).toBe('6000.00');
    });
  });
  it('rechaza el cambio completo si la cochera está transferida o su folio no coincide',async()=>{
    await withParking(editable,async(chargeId)=>{
      const before=await saved();const moneyBefore=await moneyEvidence();
      const body={revision:0,reason:'Acortar estadía',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-02',addedRates:{}}};
      await applicationPool.query("UPDATE charges SET billing_transfers='[{\"transferId\":\"test\"}]'::jsonb WHERE id=$1",[chargeId]);
      expect((await request(`${pathFor()}/preview`,body)).status).toBe(409);expect((await request(`${pathFor()}/apply`,body)).status).toBe(409);
      await applicationPool.query("UPDATE charges SET billing_transfers='[]'::jsonb WHERE id=$1",[chargeId]);
      await applicationPool.query('UPDATE folio_movements SET amount=22501 WHERE source_id=$1',[chargeId]);
      expect((await request(`${pathFor()}/apply`,body)).status).toBe(409);
      expect((await saved()).checkOutDate).toBe(before.checkOutDate);expect((await saved()).pricingRevision).toBe(0);
      expect((await applicationPool.query('SELECT amount FROM charges WHERE id=$1',[chargeId])).rows[0].amount).toBe('22500.00');expect(await moneyEvidence()).toEqual(moneyBefore);
    });
  });
  it('si cambia el cargo tras la vista previa exige revisar otra vez y no acorta la estadía',async()=>{
    await withParking(editable,async(chargeId,folioId)=>{
      const body={revision:0,reason:'Acortar estadía',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-02',addedRates:{}}};
      expect((await request(`${pathFor()}/apply`,body)).status).toBe(409);
      const preview=await request(`${pathFor()}/preview`,body);expect(preview.status).toBe(200);
      await applicationPool.query('UPDATE charges SET amount=24000,unit_amount=8000 WHERE id=$1',[chargeId]);
      await applicationPool.query('UPDATE folio_movements SET amount=24000 WHERE source_id=$1',[chargeId]);
      await applicationPool.query('UPDATE folios SET total_charges=24000,balance=24000 WHERE id=$1',[folioId]);
      expect((await request(`${pathFor()}/apply`,{...body,expectedRecurringCharges:preview.data.recurringCharges})).status).toBe(409);
      expect((await saved()).nights).toBe(3);expect((await saved()).pricingRevision).toBe(0);
    });
  });
  it('el ajuste nocturno conserva los cargos fijos aunque tengan el mismo nombre',async()=>{
    await withParking(editable,async()=>{
      const fixed=await storage.createCharge({reservationId:editable,description:'Cochera extra',amount:'7500.00',date:'2090-01-01',category:'otros',isRecurring:false});
      await storage.addFolioCharge('reservation',editable,7500,'Cochera extra','charge',fixed.id,'Synthetic');
      const original=(await applicationPool.query('SELECT * FROM charges WHERE id=$1',[fixed.id])).rows[0];
      try{
        const body={revision:0,reason:'Acortar estadía',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-02',addedRates:{}}};const preview=await request(`${pathFor()}/preview`,body);
        expect(preview.data.recurringCharges).toHaveLength(1);
        expect((await request(`${pathFor()}/apply`,{...body,expectedRecurringCharges:preview.data.recurringCharges})).status).toBe(200);
        expect((await applicationPool.query('SELECT * FROM charges WHERE id=$1',[fixed.id])).rows[0]).toEqual(original);
      }finally{await applicationPool.query('DELETE FROM folio_movements WHERE source_id=$1',[fixed.id]);await applicationPool.query('DELETE FROM charges WHERE id=$1',[fixed.id]);}
    });
  });
  it('un cargo por noche facturado no se modifica y bloquea el cambio sin guardados parciales',async()=>{
    await withParking(editable,async(chargeId)=>{
      const invoice=(await applicationPool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,modo_ficticio,reserva_id,source_charge_ids,source_charge_amounts,items)
       VALUES('FB',999,(SELECT COALESCE(MAX(numero),0)+1 FROM sales_invoices WHERE tipo_comprobante='FB' AND punto_venta=999),NOW(),'Prueba cochera','Consumidor Final',22500,22500,'emitida',true,$1,$2,$3,'[]') RETURNING id`,[editable,JSON.stringify([chargeId]),JSON.stringify({[chargeId]:22500})])).rows[0].id;
      try{
        const before=await saved(),evidence=await moneyEvidence();
        const result=await request(`${pathFor()}/apply`,{revision:0,reason:'Acortar estadía',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-02',addedRates:{}}});
        expect(result.status).toBe(409);expect((await saved()).checkOutDate).toBe(before.checkOutDate);expect(await moneyEvidence()).toEqual(evidence);
      }finally{await applicationPool.query('DELETE FROM sales_invoices WHERE id=$1',[invoice]);}
    });
  });
  it('el recorrido anterior de edición de reserva usa el mismo ajuste de cochera y folio',async()=>{
    const id=idFor('legacy');await withParking(id,async(chargeId)=>{
      const result=await request(`/api/reservations/${id}`,{checkOutDate:'2090-01-02',nights:1},'PATCH');expect(result.status,JSON.stringify(result.data)).toBe(200);
      expect((await applicationPool.query('SELECT amount FROM charges WHERE id=$1',[chargeId])).rows[0].amount).toBe('7500.00');
      expect((await applicationPool.query('SELECT amount FROM folio_movements WHERE source_id=$1',[chargeId])).rows[0].amount).toBe('7500.00');
    });
  });
  it("aplica el permiso por rol en preview y PATCH y retira la edición individual", async () => {
    actor = "reception";
    expect((await request("/api/reservation-edit-permission")).data.canEdit).toBe(true);
    expect((await request(`${pathFor()}/preview`, rateBody())).status).toBe(200);
    expect((await request(`/api/admin/accommodation-permissions/${idFor("admin")}`, {allowed:true}, "PUT")).status).toBe(403);
    actor = "admin";
    const { revokePermission, grantPermission } = await import("../permissions");
    expect((await request(`/api/admin/accommodation-permissions/${idFor("admin")}`, {allowed:false}, "PUT")).status).toBe(410);
    try {
      await revokePermission("admin", "reservations:edit-accommodation");
      expect((await request("/api/reservation-edit-permission")).data.canEdit).toBe(false);
      expect((await request(`${pathFor()}/preview`, rateBody())).status).toBe(403);
      expect((await request(`${pathFor()}/apply`, rateBody())).status).toBe(403);
      expect((await request(`/api/reservations/${editable}`, {totalRoomAmount:"1"}, "PATCH")).status).toBe(403);
      expect((await saved()).pricingRevision).toBe(0);
    } finally {
      await grantPermission("admin", "reservations:edit-accommodation");
    }
    expect((await request("/api/reservation-edit-permission")).data.canEdit).toBe(true);
  });
  it("sin configuración una nueva reserva usa precios nocturnos sin aceptar el detalle inyectado", async () => {
    const activation = (await applicationPool.query("SELECT value FROM system_settings WHERE key='reservation_nightly_activation_at'")).rows[0]?.value;
    await applicationPool.query("DELETE FROM system_settings WHERE key='reservation_nightly_activation_at'");
    try {
      const result = await request("/api/reservations", {
        guestId:fixture.guestId,roomTypeId:fixture.roomTypeId,roomId:idFor("room-5"),
        checkInDate:"2090-03-01",checkOutDate:"2090-03-02",nights:1,
        baseRatePerNight:"90000",finalRatePerNight:"90000",totalRoomAmount:"90000",
        status:"confirmed",source:"directo",pricingScheme:"nightly_v1",nightlyPricing:fixture.nightlyPricing,
      });
      expect(result.status).toBe(201);
      expect(result.data.pricingScheme).toBe("nightly_v1");
      expect(result.data.nightlyPricing).toEqual([{date:"2090-03-01",rateCents:9000000,discountCents:0}]);
    } finally {
      await applicationPool.query("INSERT INTO system_settings(key,value,category,updated_at) VALUES ('reservation_nightly_activation_at',$1,'reservations',NOW())",[activation]);
    }
  });
  it("crea paquetes con total exacto aunque el promedio por noche redondee hacia abajo", async () => {
    const result=await request("/api/reservations",{
      guestId:fixture.guestId,roomTypeId:fixture.roomTypeId,roomId:idFor("room-5"),
      checkInDate:"2090-04-01",checkOutDate:"2090-04-04",nights:3,
      baseRatePerNight:"33.33",finalRatePerNight:"33.33",totalRoomAmount:"100.00",
      discountType:"none",discountValue:"0",status:"confirmed",source:"directo",
    });
    expect(result.status).toBe(201);
    expect(result.data.totalRoomAmount).toBe("100.00");
    expect(nightlyTotal(result.data.nightlyPricing)).toBe(10000);
    expect(result.data.nightlyPricing.every((n:any)=>n.discountCents===0)).toBe(true);
  });
  it.each(["autorizacion_pendiente","ambiguous"])("no modifica alojamiento ante evidencia fiscal %s", async state => {
    const id=idFor("full");
    try {
      await applicationPool.query("UPDATE sales_invoices SET estado=$1,source_charge_amounts=$2 WHERE reserva_id=$3",
        [state === "ambiguous"?"emitida":state,state === "ambiguous"?null:JSON.stringify({accommodation:285000}),id]);
      const result=await request(pathFor(id));
      expect(result.data.fiscal.state).toBe(state === "ambiguous"?"revisar":"en_curso");
      expect((await request(`${pathFor(id)}/apply`,rateBody())).status).toBe(409);
    } finally {
      await applicationPool.query("UPDATE sales_invoices SET estado='emitida',source_charge_amounts=$1 WHERE reserva_id=$2",[JSON.stringify({accommodation:285000}),id]);
    }
  });
  it("remite al Folio Maestro cuando hay facturación del grupo", async () => {
    const group=idFor("group");
    await applicationPool.query("INSERT INTO groups(id,group_code,name,check_in_date,check_out_date,status,created_at) VALUES ($1::text,$1::text,'Synthetic nightly group','2090-01-01','2090-01-04','confirmed',NOW())",[group]);
    try {
      await applicationPool.query("INSERT INTO group_reservation_links(id,group_id,reservation_id) VALUES ($1,$2,$3)",[idFor("group-link"),group,editable]);
      await applicationPool.query("UPDATE sales_invoices SET group_id=$1 WHERE reserva_id=$2",[group,idFor("full")]);
      expect((await request(pathFor())).data.fiscal.state).toBe("grupal");
      const result=await request(`${pathFor()}/apply`,rateBody());
      expect(result.status).toBe(409);
      expect(result.data.error).toContain("Folio Maestro");
    } finally {
      await applicationPool.query("UPDATE sales_invoices SET group_id=NULL WHERE group_id=$1",[group]);
      await applicationPool.query("DELETE FROM group_reservation_links WHERE group_id=$1",[group]);
      await applicationPool.query("DELETE FROM groups WHERE id=$1",[group]);
    }
  });
  const nightBody = (overrides:any={}) => ({date:'2090-01-01',amount:'100000.00',expectedAmount:90000,expectedTotal:285000,revision:0,reason:'Cambio individual solicitado',...overrides});
  it('edita una noche desde prefactura, recalcula total y conserva cobros y facturas', async()=>{
    const evidence=await moneyEvidence();
    const response=await request(`/api/reservations/${editable}/accommodation-night`,nightBody());
    expect(response.status,JSON.stringify(response.data)).toBe(200);
    expect(response.data.totalRoomAmount).toBe('295000.00');expect(response.data.pricingRevision).toBe(1);
    expect(response.data.nightlyPricing).toEqual([{date:'2090-01-01',rateCents:10000000,discountCents:0},...fixture.nightlyPricing.slice(1)]);
    expect(await moneyEvidence()).toEqual(evidence);
    const folio=await request(`/api/reservations/${editable}/folio`);expect(folio.data.accommodationNights.map((n:any)=>n.amount)).toEqual([100000,95000,100000]);
    expect((await request(`/api/reservations/${editable}/accommodation-night`,nightBody())).status).toBe(409);
  });
  it('exige autenticación, permiso y motivo en la edición de prefactura',async()=>{
    actor=null;expect((await request(`/api/reservations/${editable}/accommodation-night`,nightBody())).status).toBe(401);
    actor='housekeeping';expect((await request(`/api/reservations/${editable}/accommodation-night`,nightBody())).status).toBe(403);
    actor='admin';expect((await request(`/api/reservations/${editable}/accommodation-night`,nightBody({reason:''}))).status).toBe(400);
    expect((await saved()).pricingRevision).toBe(0);
  });
  it('serializa dos ediciones simultáneas de una noche y deja una sola revisión',async()=>{
    const results=await Promise.all([100000,110000].map(amount=>request(`/api/reservations/${editable}/accommodation-night`,nightBody({amount:String(amount)}))));
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);expect((await saved()).pricingRevision).toBe(1);
  });
  it('permite editar una noche sin cobertura, pero protege otra noche ya facturada',async()=>{
    await applicationPool.query("UPDATE sales_invoices SET source_charge_amounts=$1,source_charge_ids=$2 WHERE reserva_id=$3",[JSON.stringify({'accommodation:2090-01-01':90000}),JSON.stringify(['accommodation:2090-01-01']),idFor('partial')]);
    try{
      const id=idFor('partial');
      expect((await request(`/api/reservations/${id}/accommodation-night`,nightBody())).status).toBe(409);
      const edit=await request(`/api/reservations/${id}/accommodation-night`,nightBody({date:'2090-01-02',expectedAmount:95000,amount:'98000'}));
      expect(edit.status,JSON.stringify(edit.data)).toBe(200);expect(edit.data.nightlyPricing[0].rateCents).toBe(9000000);
    }finally{await applicationPool.query("UPDATE sales_invoices SET source_charge_amounts=$1,source_charge_ids='[\"accommodation\"]' WHERE reserva_id=$2",[JSON.stringify({accommodation:50000}),idFor('partial')]);}
  });
  it('identifica un reparto legacy y lo persiste sólo al guardar una edición explícita',async()=>{
    await applicationPool.query("UPDATE reservations SET pricing_scheme='legacy',nightly_pricing=NULL WHERE id=$1",[editable]);
    try{
      const folio=await request(`/api/reservations/${editable}/folio`);expect(folio.data.accommodationNights.every((n:any)=>n.derived)).toBe(true);
      expect((await saved()).pricingScheme).toBe('legacy');
      const edit=await request(`/api/reservations/${editable}/accommodation-night`,nightBody({expectedAmount:95000,amount:'100000'}));
      expect(edit.status,JSON.stringify(edit.data)).toBe(200);expect(edit.data.pricingScheme).toBe('nightly_v1');expect(edit.data.totalRoomAmount).toBe('290000.00');
    }finally{await applicationPool.query("UPDATE reservations SET pricing_scheme='nightly_v1' WHERE id=$1",[editable]);}
  });

  it("la previsualización no escribe; guardar persiste total, revisión, actor, antes/después y motivo", async () => {
    const evidence = await moneyEvidence();
    const preview = await request(`${pathFor()}/preview`, rateBody());
    expect(preview.status).toBe(200);
    expect((await saved()).pricingRevision).toBe(0);
    const applied = await request(`${pathFor()}/apply`, rateBody());
    expect(applied.status).toBe(200);
    const reloaded = (await request(pathFor())).data.reservation;
    expect(reloaded.pricingRevision).toBe(1);
    expect(reloaded.totalRoomAmount).toBe("270000.00");
    expect(nightlyTotal(reloaded.nightlyPricing)).toBe(27_000_000);
    // Prefactura consumes this existing endpoint: use the saved total, not
    // a reconstructed rounded average, and keep the advance untouched.
    const folio = await request(`/api/reservations/${editable}/folio`);
    expect(folio.status).toBe(200);
    expect(folio.data.roomTotal).toBe(270000);
    expect(folio.data.totalPayments).toBe(50000);
    expect(folio.data.balance).toBe(220000);
    const log = (await applicationPool.query("SELECT * FROM reservation_changelog WHERE reservation_id=$1 AND tipo='tarifa'", [editable])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].operador).toBe("Demo Actor");
    expect(log[0].fecha).toBeTruthy();
    expect(log[0].descripcion).toContain("Prueba sintética de tarifa");
    expect(log[0].descripcion).toContain('"before"');
    expect(log[0].descripcion).toContain('"after"');
    expect(await moneyEvidence()).toEqual(evidence);
  });
  it("usa el esquema nocturno sólo en nuevas altas del servidor; fecha de ingreso futura no convierte las anteriores", async () => {
    const future = (offset: number) => new Date(Date.parse(`${fixture.checkInDate}T00:00:00Z`) + offset * 86400000).toISOString().slice(0,10);
    const body = { guestId: fixture.guestId, roomTypeId: fixture.roomTypeId, roomId: idFor("room-5"),
      checkInDate: future(30), checkOutDate: future(31), nights: 1,
      baseRatePerNight: "90000", finalRatePerNight: "85000", totalRoomAmount: "85000",
      discountType: "fixed", discountValue: "5000", status: "confirmed", source: "directo",
      createdAt: "1900-01-01", pricingScheme: "legacy" };
    const first = await request("/api/reservations", body);
    expect(first.status).toBe(201);
    expect(first.data.pricingScheme).toBe("nightly_v1");
    expect(first.data.nightlyPricing).toEqual([{ date: body.checkInDate, rateCents: 9_000_000, discountCents: 500_000 }]);
    const activation = (await applicationPool.query("SELECT value FROM system_settings WHERE key='reservation_nightly_activation_at'")).rows[0]?.value;
    expect((await saved(idFor("legacy"))).pricingScheme).toBe("legacy");
    await applicationPool.query("UPDATE system_settings SET value='2999-01-01T00:00:00Z' WHERE key='reservation_nightly_activation_at'");
    try {
      const second = await request("/api/reservations", { ...body, checkInDate: future(32), checkOutDate: future(33), pricingScheme: "nightly_v1" });
      expect(second.status).toBe(201);
      expect(second.data.pricingScheme).toBe("nightly_v1");
      expect(second.data.nightlyPricing).toEqual([{date:future(32),rateCents:9000000,discountCents:500000}]);
    } finally {
      await applicationPool.query("UPDATE system_settings SET value=$1 WHERE key='reservation_nightly_activation_at'", [activation]);
    }
  });
  it("rechaza datos inválidos y motivo vacío sin alterar nada", async () => {
    expect((await request(`${pathFor()}/apply`, rateBody({ reason: "" }))).status).toBe(400);
    const invalid = rateBody(); invalid.edit.discount = "-1";
    expect((await request(`${pathFor()}/apply`, invalid)).status).toBe(400);
    expect((await saved()).pricingRevision).toBe(0);
  });
  it("permite observación opcional sólo para tarifas de una habitación grupal y conserva la auditoría", async () => {
    const group=idFor('optional-reason-group');
    await applicationPool.query("INSERT INTO groups(id,group_code,name,check_in_date,check_out_date,status,created_at) VALUES ($1::text,$1::text,'Synthetic optional reason','2090-01-01','2090-01-04','confirmed',now())",[group]);
    try {
      await applicationPool.query('INSERT INTO group_reservation_links(id,group_id,reservation_id) VALUES($1,$2,$3)',[group+'-link',group,editable]);
      const moneyBefore=await moneyEvidence();
      const result=await request(`${pathFor()}/apply`,rateBody({reason:''}));
      expect(result.status,JSON.stringify(result.data)).toBe(200);
      const changed=await saved();expect(changed.pricingRevision).toBe(1);expect(changed.totalRoomAmount).toBe('270000.00');
      const log=(await applicationPool.query("SELECT operador,descripcion FROM reservation_changelog WHERE reservation_id=$1 AND tipo='tarifa'",[editable])).rows[0];
      expect(log.operador).toBe('Demo Actor');expect(log.descripcion).toContain('285000.00 → $270000.00');
      const detail=JSON.parse(log.descripcion.split('Detalle: ')[1]);expect(detail).toMatchObject({reason:null,actorId:idFor('admin'),revision:1});expect(detail.before).toHaveLength(3);expect(detail.after).toHaveLength(3);
      expect(await moneyEvidence()).toEqual(moneyBefore);
      const stay=await request(`${pathFor()}/apply`,{revision:1,reason:'',edit:{kind:'stay',checkIn:'2090-01-01',checkOut:'2090-01-03',addedRates:{}}});expect(stay.status).toBe(400);
    } finally {
      await applicationPool.query('DELETE FROM group_reservation_links WHERE group_id=$1',[group]);await applicationPool.query('DELETE FROM groups WHERE id=$1',[group]);
    }
  });
  it("serializa dos operadores: uno guarda y el otro recibe conflicto", async () => {
    const replies = await Promise.all([
      request(`${pathFor()}/apply`, rateBody()),
      request(`${pathFor()}/apply`, rateBody({ reason: "Segundo operador" })),
    ]);
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await saved()).pricingRevision).toBe(1);
    expect((await applicationPool.query("SELECT count(*)::int AS n FROM reservation_changelog WHERE reservation_id=$1 AND tipo='tarifa'", [editable])).rows[0].n).toBe(1);
  });
  it.each(["partial", "full"])("bloquea factura %s tanto en el endpoint nuevo como en el PATCH anterior", async (suffix) => {
    const id = idFor(suffix);
    const state = await request(pathFor(id));
    expect(state.data.blocked).toContain("fiscal");
    expect(state.data.fiscal.state).toBe(suffix === "partial" ? "parcial" : "facturado");
    expect((await request(`${pathFor(id)}/apply`, rateBody())).status).toBe(409);
    expect((await request(`/api/reservations/${id}`, { totalRoomAmount: "1" }, "PATCH")).status).toBe(409);
  });
  it('extiende una estadía facturada y pagada con cargos transferidos sin modificar esos documentos o cobros',async()=>{
    const {reservation:before,chargeId}=await invoicedStayWithTransferredCharge();
    const state=await request(pathFor(before.id));expect(state.data.fiscal.state).toBe('facturado');expect(state.data.canExtend).toBe(true);
    const checkOut=new Date(Date.parse(`${before.checkOutDate}T00:00:00Z`)+86400000).toISOString().slice(0,10);
    const proposal={revision:0,reason:'Prolongación de la estadía',edit:{kind:'stay',checkIn:before.checkInDate,checkOut,addedRates:{[before.checkOutDate]:'266000'}}};
    const money=await moneyEvidence();expect((await request(`${pathFor(before.id)}/preview`,proposal)).status).toBe(200);
    const results=await Promise.all([request(`${pathFor(before.id)}/apply`,proposal),request(`${pathFor(before.id)}/apply`,proposal)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    const after=await saved(before.id);expect(after.checkOutDate).toBe(checkOut);expect(after.pricingRevision).toBe(1);
    expect(after.nightlyPricing.slice(0,1)).toEqual(before.nightlyPricing);expect(after.totalRoomAmount).toBe('532000.00');
    expect(await moneyEvidence()).toEqual(money);
    const charge=(await applicationPool.query('SELECT * FROM charges WHERE id=$1',[chargeId])).rows[0];expect(Number(charge.amount)).toBe(266000);
    const paid=(await applicationPool.query('SELECT sum(amount)::numeric AS total FROM payments WHERE reservation_id=$1',[before.id])).rows[0];
    expect(Number(after.totalRoomAmount)+Number(charge.amount)-Number(paid.total)).toBe(266000);
    const fiscal=(await request(pathFor(before.id))).data.fiscal;expect(fiscal.state).toBe('parcial');expect(fiscal.pendingCents).toBe(26600000);
    expect((await request(`${pathFor(before.id)}/apply`,{...proposal,revision:1,edit:{...proposal.edit,checkOut:before.checkOutDate,addedRates:{}}})).status).toBe(409);
    expect((await request(`/api/reservations/${before.id}`,{checkOutDate:'2090-07-01'},'PATCH')).status).toBe(409);
  });
  it('vuelve a bloquear la extensión si aparece una autorización pendiente después de la revisión',async()=>{
    const {reservation:before,invoiceId}=await invoicedStayWithTransferredCharge('2090-07-01');
    const checkOut='2090-07-03';const proposal={revision:0,reason:'Extensión de prueba',edit:{kind:'stay',checkIn:before.checkInDate,checkOut,addedRates:{[before.checkOutDate]:'266000'}}};
    expect((await request(`${pathFor(before.id)}/preview`,proposal)).status).toBe(200);
    await applicationPool.query("UPDATE sales_invoices SET estado='autorizacion_pendiente' WHERE id=$1",[invoiceId]);
    const money=await moneyEvidence();expect((await request(pathFor(before.id))).data.canExtend).toBe(false);
    expect((await request(`${pathFor(before.id)}/apply`,proposal)).status).toBe(409);expect(await moneyEvidence()).toEqual(money);
    expect((await saved(before.id)).checkOutDate).toBe(before.checkOutDate);
  });
  it('mantiene el control de disponibilidad física de las noches nuevas aun con alojamiento facturado',async()=>{
    const {reservation:before}=await invoicedStayWithTransferredCharge('2090-08-01');
    const proposal={revision:0,reason:'Extensión de prueba',overrideTentativeGroupWarning:true,edit:{kind:'stay',checkIn:before.checkInDate,checkOut:'2090-08-03',addedRates:{[before.checkOutDate]:'266000'}}};
    expect((await request(`${pathFor(before.id)}/preview`,proposal)).status).toBe(200);
    await invoicedStayWithTransferredCharge('2090-08-02');
    const money=await moneyEvidence();expect((await request(`${pathFor(before.id)}/apply`,proposal)).status).toBe(409);
    expect((await saved(before.id)).checkOutDate).toBe(before.checkOutDate);expect(await moneyEvidence()).toEqual(money);
  });
  it("no convierte anteriores al leer, editar notas o intentar inyectar un esquema", async () => {
    const id = idFor("legacy");
    const before = await saved(id);
    expect((await request(`${pathFor(id)}/apply`, rateBody())).status).toBe(409);
    expect((await request(`/api/reservations/${id}`, { notes: "Nota sintética", pricingScheme: "nightly_v1", nightlyPricing: fixture.nightlyPricing, pricingRevision: 300 }, "PATCH")).status).toBe(200);
    const after = await saved(id);
    expect(after.pricingScheme).toBe("legacy");
    expect(after.nightlyPricing).toBe(null);
    expect(after.totalRoomAmount).toBe(before.totalRoomAmount);
  });
  it("impide cambiar noches o tarifas por el PATCH genérico del Planning", async () => {
    expect((await request(`/api/reservations/${editable}`, { nights: 4 }, "PATCH")).status).toBe(409);
    expect((await request(`/api/reservations/${editable}`, { finalRatePerNight: "1" }, "PATCH")).status).toBe(409);
    expect((await saved()).totalRoomAmount).toBe(fixture.totalRoomAmount);
  });
  it("conserva la confirmación explícita de cupos tentativos al extender la estadía", async () => {
    const group=idFor("tentative");
    await applicationPool.query("INSERT INTO groups(id,group_code,name,check_in_date,check_out_date,status,created_at) VALUES ($1::text,$1::text,'Synthetic tentative group','2090-01-04','2090-01-05','tentative',NOW())",[group]);
    try {
      await applicationPool.query("INSERT INTO group_room_blocks(id,group_id,room_type_id,quantity) VALUES ($1,$2,$3,5)",[idFor("block"),group,idFor("type")]);
      const proposal={revision:0,reason:"Extensión con aviso de grupo",edit:{kind:"stay",checkIn:fixture.checkInDate,checkOut:"2090-01-05",addedRates:{"2090-01-04":"97000"}}};
      const warning=await request(`${pathFor()}/preview`,proposal);
      expect(warning.status).toBe(409);
      expect(warning.data.code).toBe("GROUP_BLOCK_WARNING");
      expect(warning.data.canOverride).toBe(true);
      expect((await request(`${pathFor()}/preview`,{...proposal,overrideTentativeGroupWarning:true})).status).toBe(200);
      expect((await request(`${pathFor()}/apply`,{...proposal,overrideTentativeGroupWarning:true})).status).toBe(200);
    } finally {
      await applicationPool.query("DELETE FROM group_room_blocks WHERE group_id=$1",[group]);
      await applicationPool.query("DELETE FROM groups WHERE id=$1",[group]);
    }
  });
  it("quita una noche junto con su descuento y conserva exactamente las restantes", async () => {
    const discounted = await request(`${pathFor()}/apply`, rateBody());
    expect(discounted.status).toBe(200);
    const current = await saved();
    const proposal = { revision: 1, reason: "Acortar estadía sintética", edit: {
      kind: "stay", checkIn: current.nightlyPricing[1].date, checkOut: current.checkOutDate, addedRates: {},
    } };
    expect((await request(`${pathFor()}/preview`, proposal)).status).toBe(200);
    expect((await request(`${pathFor()}/apply`, proposal)).status).toBe(200);
    expect((await saved()).nightlyPricing).toEqual(current.nightlyPricing.slice(1));
  });
  it("precio explícito para agregadas; revalida disponibilidad al confirmar, no sólo en preview", async () => {
    const nextDay = new Date(Date.parse(`${fixture.checkOutDate}T00:00:00Z`) + 86400000).toISOString().slice(0,10);
    const proposal = { revision: 0, reason: "Extensión sintética", edit: {
      kind: "stay", checkIn: fixture.checkInDate, checkOut: nextDay, addedRates: {},
    } };
    expect((await request(`${pathFor()}/preview`, proposal)).status).toBe(400);
    (proposal.edit.addedRates as any)[fixture.checkOutDate] = "97000.01";
    expect((await request(`${pathFor()}/preview`, proposal)).status).toBe(200);
    expect((await request(`${pathFor()}/apply`, proposal)).status).toBe(200);
    const extended = await saved();
    expect(extended.nightlyPricing.slice(0,3)).toEqual(fixture.nightlyPricing);
    expect(extended.nightlyPricing[3].rateCents).toBe(9_700_001);
    expect(extended.totalRoomAmount).toBe("382000.01");
    // A second extension loses availability after preview.
    proposal.revision = 1;
    proposal.edit.checkOut = new Date(Date.parse(`${nextDay}T00:00:00Z`) + 86400000).toISOString().slice(0,10);
    (proposal.edit.addedRates as any)[nextDay] = "98000.01";
    expect((await request(`${pathFor()}/preview`, proposal)).status).toBe(200);
    await storage.createReservation({ ...fixture, id: undefined, reservationCode: `CONFLICT-${++counter}`, nightlyPricing: undefined,
      checkInDate: nextDay, checkOutDate: proposal.edit.checkOut, nights: 1,
      baseRatePerNight: "97000.01", finalRatePerNight: "97000.01", totalRoomAmount: "97000.01", createdAt: new Date() });
    expect((await request(`${pathFor()}/apply`, proposal)).status).toBe(409);
    expect((await saved()).checkOutDate).toBe(nextDay);
  });
  it("una falla del historial revierte precio, revisión y auditoría en la misma transacción", async () => {
    await applicationPool.query(`CREATE FUNCTION reject_nightly_test_history() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic history failure'; END$$;
      CREATE TRIGGER reject_nightly_test_history BEFORE INSERT ON reservation_changelog FOR EACH ROW EXECUTE FUNCTION reject_nightly_test_history()`);
    try {
      expect((await request(`${pathFor()}/apply`, rateBody())).status).toBe(500);
      expect((await saved()).pricingRevision).toBe(0);
      expect((await saved()).totalRoomAmount).toBe(fixture.totalRoomAmount);
    } finally {
      await applicationPool.query("DROP TRIGGER reject_nightly_test_history ON reservation_changelog; DROP FUNCTION reject_nightly_test_history()");
    }
  });
  it("converts to a package atomically while preserving payments, cash, invoices and stay dates",async()=>{
    const pkg=idFor("conversion-package");
    await applicationPool.query("INSERT INTO packages(id,code,name,nights,base_price,status,created_at) VALUES($1::text,$1::text,'Synthetic Package',3,300000.01,'active',now())",[pkg]);
    try {
      const evidence=await moneyEvidence(),before=await saved();
      const body={revision:0,reason:"Corregir reserva a paquete",edit:{kind:"package",packageId:pkg}};
      const preview=await request(`${pathFor()}/preview`,body);expect(preview.status).toBe(200);expect(preview.data.newTotalCents).toBe(30000001);
      expect((await saved()).totalRoomAmount).toBe(before.totalRoomAmount);
      const applied=await request(`${pathFor()}/apply`,{...body,edit:{...body.edit,expectedTotalCents:30000001}});
      expect(applied.status).toBe(200);expect(applied.data.notes).toContain("[Paquete: Synthetic Package]");
      expect(applied.data.ratePlanId).toBeNull();expect(applied.data.pricingRevision).toBe(1);
      expect(applied.data.checkInDate).toBe(before.checkInDate);expect(applied.data.checkOutDate).toBe(before.checkOutDate);
      expect(nightlyTotal(applied.data.nightlyPricing)).toBe(30000001);
      expect(await moneyEvidence()).toEqual(evidence);
      expect((await applicationPool.query("SELECT descripcion FROM reservation_changelog WHERE reservation_id=$1 AND tipo='tarifa'",[editable])).rows.some(r=>r.descripcion.includes(pkg))).toBe(true);
      expect((await request(`${pathFor()}/apply`,{...body,edit:{...body.edit,expectedTotalCents:30000001}})).status).toBe(409);
      expect((await request(`${pathFor(idFor("partial"))}/preview`,body)).status).toBe(409);
    } finally {await applicationPool.query("DELETE FROM packages WHERE id=$1",[pkg]);}
  });
  it("previews and confirms the package's charged category for an upgrade without moving rooms or changing money records",async()=>{
    const pkg=idFor('upgrade-package'),chargedType=idFor('charged-type');
    await applicationPool.query("INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Synthetic charged category')",[chargedType]);
    await applicationPool.query("INSERT INTO packages(id,code,name,nights,base_price,status,created_at) VALUES($1::text,$1::text,'Synthetic upgrade package',3,265000,'active',now())",[pkg]);
    try {
      await applicationPool.query("INSERT INTO package_room_prices(package_id,room_type_id,price) VALUES($1,$2,265000),($1,$3,340000)",[pkg,chargedType,idFor('type')]);
      await applicationPool.query("UPDATE reservations SET is_upgrade=true,original_room_type_id=$2 WHERE id=$1",[editable,chargedType]);
      const before=await saved(),evidence=await moneyEvidence();
      const body={revision:0,reason:'Aplicar paquete conservando el upgrade',edit:{kind:'package',packageId:pkg}};
      const preview=await request(`${pathFor()}/preview`,body);
      expect(preview.status).toBe(200);expect(preview.data.newTotalCents).toBe(26500000);
      expect((await saved()).totalRoomAmount).toBe(before.totalRoomAmount);
      const applied=await request(`${pathFor()}/apply`,{...body,edit:{...body.edit,expectedTotalCents:26500000}});
      expect(applied.status).toBe(200);expect(applied.data.totalRoomAmount).toBe('265000.00');
      expect(applied.data.roomId).toBe(before.roomId);expect(applied.data.roomTypeId).toBe(before.roomTypeId);
      expect(applied.data.originalRoomTypeId).toBe(chargedType);expect(applied.data.isUpgrade).toBe(true);
      expect(applied.data.checkInDate).toBe(before.checkInDate);expect(applied.data.checkOutDate).toBe(before.checkOutDate);
      expect(await moneyEvidence()).toEqual(evidence);
    } finally {
      await applicationPool.query("UPDATE reservations SET is_upgrade=false,original_room_type_id=null WHERE id=$1",[editable]);
      await applicationPool.query("DELETE FROM package_room_prices WHERE package_id=$1",[pkg]);
      await applicationPool.query("DELETE FROM packages WHERE id=$1",[pkg]);
      await applicationPool.query("DELETE FROM room_types WHERE id=$1",[chargedType]);
    }
  });
  it("requires a reviewed package price and rejects catalog changes before applying",async()=>{
    const pkg=idFor("changed-package");await applicationPool.query("INSERT INTO packages(id,code,name,nights,base_price,status,created_at) VALUES($1::text,$1::text,'Synthetic Changed',3,300000,'active',now())",[pkg]);
    try {
      const body={revision:0,reason:"Revisar paquete",edit:{kind:"package",packageId:pkg}};
      expect((await request(`${pathFor()}/apply`,body)).status).toBe(400);
      const preview=await request(`${pathFor()}/preview`,body);expect(preview.status).toBe(200);
      await applicationPool.query("UPDATE packages SET base_price=400000 WHERE id=$1",[pkg]);
      expect((await request(`${pathFor()}/apply`,{...body,edit:{...body.edit,expectedTotalCents:preview.data.newTotalCents}})).status).toBe(409);
      expect((await saved()).pricingRevision).toBe(0);
    } finally {await applicationPool.query("DELETE FROM packages WHERE id=$1",[pkg]);}
  });

  it("serializa con el mismo bloqueo de emisión fiscal y no edita después de una nueva factura", async () => {
    const { withReservationFinancialLock } = await import("../nightlyPricingGuard");
    let release!: () => void, acquired!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { acquired = resolve; });
    const emission = withReservationFinancialLock(editable, async () => {
      acquired(); await hold;
      await applicationPool.query("UPDATE sales_invoices SET reserva_id=$1 WHERE reserva_id=$2", [editable,idFor("full")]);
    });
    await ready;
    let settled = false;
    const editing = request(`${pathFor()}/apply`, rateBody()).finally(() => { settled = true; });
    await new Promise(resolve => setTimeout(resolve, 50));
    try { expect(settled).toBe(false); } finally { release(); }
    await emission;
    expect((await editing).status).toBe(409);
    expect((await saved()).pricingRevision).toBe(0);
  });

});
