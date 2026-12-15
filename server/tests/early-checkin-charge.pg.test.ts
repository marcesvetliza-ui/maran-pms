import express from 'express';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getReservationFinancialSummary } from '@shared/reservationFolio';
import { getArgentinaOperationalDate } from '../utils/argentinaDateTime';
const actor = 'early-charge-test';
vi.mock('../auth', () => ({
  requireAuth: (req: any, _res: any, next: () => void) => { req.user = { id: 'early-charge-test', username: 'Synthetic reception', role: 'jefe_recepcion' }; next(); },
  requireRole: () => (_req: any, _res: any, next: () => void) => next(),
  requirePermission: () => (_req: any, _res: any, next: () => void) => next(),
}));
vi.mock('../email-service', () => ({ sendConfirmationEmail: vi.fn(async () => undefined) }));
const url = process.env.DATABASE_URL;
const enabled = !!url && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === 'true';
if (enabled && (!['localhost','127.0.0.1'].includes(new URL(url!).hostname) || !/test/i.test(new URL(url!).pathname))) throw Error('Disposable local test database required');
const pool = enabled ? new pg.Pool({ connectionString: url }) : null;
let server: Server, base: string;
type Fixture = { id: string; folio: string };
async function fixture(options: { early?: boolean; fee?: string; status?: string; lodging?: boolean } = {}): Promise<Fixture> {
  const id = 'early-' + randomUUID(), folio = id + '-folio';
  await pool!.query("INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Synthetic executive')", [id]);
  await pool!.query("INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1::text,$1::text,$1::text,'clean')", [id]);
  await pool!.query("INSERT INTO guests(id,first_name,last_name) VALUES($1::text,'Synthetic','Early')", [id]);
  await pool!.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status,total_room_amount,base_rate_per_night,final_rate_per_night,early_check_in,early_check_in_charge,early_check_in_time,created_at,pricing_scheme,nightly_pricing,pricing_revision)
    VALUES($1::text,$1::text,$1::text,$1::text,$1::text,$5::date,$5::date+1,1,$2,136000,136000,136000,$3,$4,'07:00',now(),'nightly_v1',jsonb_build_array(jsonb_build_object('date',$5::date::text,'rateCents',13600000,'discountCents',0)),0)`, [id, options.status ?? 'checked_in', options.early ?? true, options.fee ?? '68000', getArgentinaOperationalDate()]);
  const lodging = options.lodging !== false;
  await pool!.query("INSERT INTO folios(id,codigo,entity_type,entity_id,status,total_charges,total_payments,balance) VALUES($1::text,$1::text,'reservation',$2,'open',$3,0,$3)", [folio,id,lodging ? 136000 : 0]);
  if(lodging) await pool!.query("INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1::text,$2,'charge',136000,'Alojamiento','room',$3)", [id+'-lodging',folio,id]);
  return { id, folio };
}
async function facts(f: Fixture) {
  return {
    reservation: (await pool!.query('SELECT * FROM reservations WHERE id=$1::text',[f.id])).rows[0],
    charges: (await pool!.query('SELECT * FROM charges WHERE reservation_id=$1::text ORDER BY id',[f.id])).rows,
    folio: (await pool!.query('SELECT * FROM folios WHERE entity_type=\'reservation\' AND entity_id=$1::text',[f.id])).rows[0],
    movements: (await pool!.query('SELECT * FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type=\'reservation\' AND entity_id=$1::text) ORDER BY id',[f.id])).rows,
    payments: (await pool!.query('SELECT * FROM payments WHERE reservation_id=$1::text ORDER BY id',[f.id])).rows,
    invoices: (await pool!.query('SELECT * FROM sales_invoices WHERE reserva_id=$1::text ORDER BY id',[f.id])).rows,
    cash: (await pool!.query('SELECT * FROM cash_movements WHERE source_id=$1::text OR payment_id=$1::text ORDER BY id',[f.id])).rows,
  };
}
async function request(path: string, body: object, method = 'PATCH') {
  const r = await fetch(base + path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return { status:r.status, body:await r.json() };
}
const price = { earlyCheckIn:true, earlyCheckInTime:'07:00', earlyCheckInCharge:'68000' };
const save = (f:Fixture, body:object=price) => request(`/api/reservations/${f.id}`,body);
async function oldCharge(f:Fixture,mode:'none'|'room'|'linked'='none') {
  const id=f.id+'-charge';
  await pool!.query("INSERT INTO charges(id,reservation_id,description,amount,date,category) VALUES($1::text,$2,'Early Check-in 07:00',68000,CURRENT_DATE,'otros')",[id,f.id]);
  if(mode!=='none') {
    await pool!.query("INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1::text,$2,'charge',68000,'Early Check-in 07:00',$3,$4)",[id+'-movement',f.folio,mode==='room'?'room':'early_checkin',mode==='room'?f.id:id]);
    await pool!.query('UPDATE folios SET total_charges=total_charges+68000,balance=balance+68000 WHERE id=$1::text',[f.folio]);
  }
  return id;
}
async function clean(f:Fixture) {
  await pool!.query('DELETE FROM reservation_changelog WHERE reservation_id=$1::text',[f.id]);
  await pool!.query('DELETE FROM audit_logs WHERE entity_id=$1::text OR entity_id IN(SELECT id FROM charges WHERE reservation_id=$1::text)',[f.id]);
  await pool!.query("DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=$1::text)",[f.id]);
  await pool!.query("DELETE FROM folios WHERE entity_type='reservation' AND entity_id=$1::text",[f.id]);
  for(const [table,key] of [['payments','reservation_id'],['sales_invoices','reserva_id'],['charges','reservation_id'],['reservations','id'],['rooms','id'],['guests','id'],['room_types','id']]) await pool!.query(`DELETE FROM ${table} WHERE ${key}=$1::text`,[f.id]);
}
describe.skipIf(!enabled)('Early check-in: agreed price, operational charge and folio are atomic',()=>{
  beforeAll(async()=>{
    await pool!.query("INSERT INTO users(id,username,password,role) VALUES($1::text,$1::text,'synthetic-only','jefe_recepcion') ON CONFLICT(id) DO NOTHING",[actor]);
    const {registerReservationsRoutes}=await import('../routes/reservations');const app=express();app.use(express.json());registerReservationsRoutes(app);
    server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${(server.address() as any).port}`;
  },60000);
  afterAll(async()=>{if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));await pool?.query('DELETE FROM users WHERE id=$1::text',[actor]);await pool?.end();const {pool:applicationPool}=await import('../db');await applicationPool.end();});
  it('repairs an explicitly saved $68,000 early with no charge; concurrent retries total $204,000 once',async()=>{
    const f=await fixture();try{
      const before=await facts(f);const results=await Promise.all([save(f),save(f)]);for(const r of results)expect(r.status,JSON.stringify(r.body)).toBe(200);
      const after=await facts(f);expect(after.charges).toHaveLength(1);expect(after.charges[0]).toMatchObject({amount:'68000.00',description:'Early Check-in 07:00'});
      expect(after.movements.filter(m=>m.source_type==='early_checkin')).toEqual([expect.objectContaining({source_id:after.charges[0].id,amount:'68000.00'})]);
      expect(after.folio).toMatchObject({total_charges:'204000.00',balance:'204000.00'});
      expect(getReservationFinancialSummary(136000,after.charges,[],[]).operationalFolioBalance).toBe(204000);
      expect(after.reservation.total_room_amount).toBe('136000.00');expect(after.payments).toEqual(before.payments);expect(after.invoices).toEqual(before.invoices);expect(after.cash).toEqual(before.cash);
      expect((await save(f)).status).toBe(200);expect((await facts(f)).charges).toEqual(after.charges);
    }finally{await clean(f);}
  });
  it.each([true,false])('registers the first fee when early was previously enabled=%s without cost',async early=>{
    const f=await fixture({early,fee:'0'});try{const r=await save(f);expect(r.status,JSON.stringify(r.body)).toBe(200);expect((await facts(f)).charges).toHaveLength(1);}finally{await clean(f);}
  });
  it('creates a priced reservation with exactly one early charge and one linked movement',async()=>{
    const f=await fixture({early:false,fee:'0'});let created:Fixture|undefined;
    try{const r=await request('/api/reservations',{guestId:f.id,roomId:f.id,roomTypeId:f.id,checkInDate:'2090-02-01',checkOutDate:'2090-02-02',nights:1,status:'pending',finalRatePerNight:'136000',baseRatePerNight:'136000',totalRoomAmount:'136000',...price},'POST');
      expect(r.status,JSON.stringify(r.body)).toBe(201);created={id:r.body.id,folio:''};const after=await facts(created);expect(after.charges).toHaveLength(1);expect(after.movements).toHaveLength(1);expect(after.folio.total_charges).toBe('68000.00');
    }finally{if(created){await pool!.query('DELETE FROM reservation_changelog WHERE reservation_id=$1::text',[created.id]);await pool!.query('DELETE FROM audit_logs WHERE entity_id=$1::text',[created.id]);await pool!.query("DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_id=$1::text)",[created.id]);await pool!.query('DELETE FROM folios WHERE entity_id=$1::text',[created.id]);await pool!.query('DELETE FROM charges WHERE reservation_id=$1::text',[created.id]);await pool!.query('DELETE FROM reservations WHERE id=$1::text',[created.id]);}await clean(f);}
  });
  it.each(['2026-12-15T01:30:00Z','2026-12-15T15:30:00Z'])('records a previously agreed early at check-in and does not duplicate it on another check-in (%s)',async now=>{
    // Exercise both sides of the UTC/Buenos Aires calendar boundary, while
    // keeping actual timers for HTTP and PostgreSQL I/O.
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(now));
    let f:Fixture|undefined;try{
      f=await fixture({status:'confirmed',lodging:false});
      const expectedDay=now.includes('01:30')?'2026-12-14':'2026-12-15';
      expect((await pool!.query('SELECT check_in_date::text AS day FROM reservations WHERE id=$1',[f.id])).rows[0].day).toBe(expectedDay);
      for(let i=0;i<2;i++){const r=await request(`/api/reservations/${f.id}/check-in`,{},'POST');expect(r.status,JSON.stringify(r.body)).toBe(200);}
      const after=await facts(f);expect(after.charges).toHaveLength(1);expect(after.movements.filter(m=>m.source_type==='early_checkin')).toHaveLength(1);expect(after.folio.total_charges).toBe('204000.00');
    }finally{try{if(f)await clean(f);}finally{vi.useRealTimers();}}
  });
  it('operational flag/hour requests and courtesy do not initialize financial charges',async()=>{
    const f=await fixture({early:false,fee:'0'});try{
      expect((await save(f,{earlyCheckIn:true,earlyCheckInTime:'08:00'})).status).toBe(200);
      expect((await save(f,{earlyCheckIn:true,earlyCheckInCharge:''})).status).toBe(200);expect((await facts(f)).charges).toHaveLength(0);
    }finally{await clean(f);}
  });
  it.each(['none','room','linked'] as const)('keeps a legacy charge and supplies at most its missing projection: %s',async mode=>{
    const f=await fixture();try{const id=await oldCharge(f,mode),before=await facts(f);expect((await save(f)).status).toBe(200);const after=await facts(f);expect(after.charges).toEqual(before.charges);expect(after.charges[0].id).toBe(id);expect(after.folio.total_charges).toBe('204000.00');expect(after.movements.filter(m=>m.source_type==='early_checkin'||m.description.startsWith('Early'))).toHaveLength(1);expect((await save(f)).status).toBe(200);}finally{await clean(f);}
  });
  it('does not restore an intentionally voided early from unchanged reservation metadata',async()=>{
    const f=await fixture();try{const id=await oldCharge(f);await pool!.query("UPDATE charges SET status='anulado' WHERE id=$1::text",[id]);const before=await facts(f);expect((await save(f)).status).toBe(200);const after=await facts(f);expect(after.charges).toEqual(before.charges);expect(after.movements).toEqual(before.movements);expect(after.folio).toEqual(before.folio);}finally{await clean(f);}
  });
  it('requires the folio editor to change an existing fee and preserves that correction on later saves',async()=>{
    const f=await fixture();try{const id=await oldCharge(f,'linked'),before=await facts(f);expect((await save(f,{...price,earlyCheckInCharge:'34000'})).status).toBe(409);expect(await facts(f)).toEqual(before);
      const r=await request(`/api/reservations/${f.id}/manual-charges/${id}`,{description:'Early Check-in 07:00',amount:'34000.00',expectedAmount:'68000.00',expectedDescription:'Early Check-in 07:00',motivo:'Corrección acordada del early'});expect(r.status,JSON.stringify(r.body)).toBe(200);
      expect((await save(f,{...price,earlyCheckInCharge:'34000'})).status).toBe(200);const after=await facts(f);expect(after.charges).toHaveLength(1);expect(after.reservation.early_check_in_charge).toBe('34000.00');expect(after.folio.total_charges).toBe('170000.00');
    }finally{await clean(f);}
  });
  it('adds early after separately invoiced lodging, preserving invoice and payment evidence',async()=>{
    const f=await fixture({fee:'0'});try{
      await pool!.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,modo_ficticio,reserva_id,source_charge_ids,source_charge_amounts,items)
        VALUES('FB',9997,(SELECT coalesce(max(numero),0)+1 FROM sales_invoices WHERE tipo_comprobante='FB' AND punto_venta=9997),CURRENT_DATE,'Synthetic early','Consumidor Final',136000,136000,'emitida',true,$1::text,'["accommodation"]','{"accommodation":136000}','[]')`,[f.id]);
      await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1::text,$1::text,136000,'transferencia',CURRENT_DATE,'active')",[f.id]);const before=await facts(f);const r=await save(f);expect(r.status,JSON.stringify(r.body)).toBe(200);const after=await facts(f);expect(after.invoices).toEqual(before.invoices);expect(after.payments).toEqual(before.payments);expect(after.cash).toEqual(before.cash);expect(after.charges).toHaveLength(1);
    }finally{await clean(f);}
  });
  it.each(['closed','orphan','duplicate','invalid','unknown_invoice','transferred','incoherent'] as const)('rejects unsafe %s without a partial save',async kind=>{
    const f=await fixture();try{
      if(kind==='closed')await pool!.query("UPDATE folios SET status='closed' WHERE id=$1::text",[f.folio]);
      if(kind==='orphan')await pool!.query("INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1::text,$2,'charge',68000,'Early Check-in 07:00','room',$3)",[f.id+'-orphan',f.folio,f.id]);
      if(kind==='duplicate'){await oldCharge(f);await pool!.query("INSERT INTO charges(id,reservation_id,description,amount,date,category) VALUES($1::text,$2,'Early Check-in 08:00',68000,CURRENT_DATE,'otros')",[f.id+'-duplicate',f.id]);}
      if(kind==='transferred'){const id=await oldCharge(f);await pool!.query("UPDATE charges SET billing_transfers='[{\"transferId\":\"synthetic\"}]'::jsonb WHERE id=$1::text",[id]);}
      if(kind==='incoherent'){const id=await oldCharge(f,'linked');await pool!.query('UPDATE folio_movements SET amount=68001 WHERE source_id=$1::text',[id]);}
      if(kind==='unknown_invoice')await pool!.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,modo_ficticio,reserva_id,items) VALUES('FB',9997,(SELECT coalesce(max(numero),0)+1 FROM sales_invoices WHERE tipo_comprobante='FB' AND punto_venta=9997),CURRENT_DATE,'Synthetic unknown','Consumidor Final',204000,204000,'emitida',true,$1::text,'[]')`,[f.id]);
      const before=await facts(f);expect((await save(f,kind==='invalid'?{...price,earlyCheckInCharge:'-1'}:price)).status).toBe(409);expect(await facts(f)).toEqual(before);
    }finally{await clean(f);}
  });
  it('rolls back reservation, charge and ledger when recording its audit fails',async()=>{
    const f=await fixture({fee:'0'}),trigger='early_fail_'+randomUUID().replaceAll('-','');try{
      await pool!.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${f.id}' AND NEW.description='Early check-in: cargo y folio registrados juntos' THEN RAISE EXCEPTION 'Synthetic early audit failure'; END IF; RETURN NEW; END $$`);
      await pool!.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);const before=await facts(f);expect((await save(f)).status).toBe(500);expect(await facts(f)).toEqual(before);
    }finally{await pool!.query(`DROP TRIGGER IF EXISTS ${trigger} ON audit_logs`);await pool!.query(`DROP FUNCTION IF EXISTS ${trigger}()`);await clean(f);}
  });
});
