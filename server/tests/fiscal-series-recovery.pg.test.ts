import { attachGroupInvoiceCompositionSources } from "../billing/groupInvoiceScope";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lastAuthorizedForRequest } from "./helpers/wsfeLastAuthorizedFixture";

const mocks = vi.hoisted(() => ({ point: 5, last: 253, authorize: vi.fn(), consult: vi.fn() }));
vi.mock("../billing/billingConfig", () => ({ getBillingConfig: async () => ({ arcaAmbiente: "homologacion", puntoVentaHomolog: mocks.point, arcaCuit: "30717698130" }) }));
vi.mock("../billing/wsaaClient", () => ({ getTokenAuth: async () => ({ token: "synthetic", sign: "synthetic" }) }));
vi.mock("../billing/wsfevClient", () => ({ feCAESolicitar: mocks.authorize, feCompConsultar: mocks.consult }));
const url = process.env.DATABASE_URL;
const enabled = !!url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname) && /test/i.test(new URL(url).pathname);
const suite = enabled ? describe : describe.skip;
const pool = enabled ? new pg.Pool({ connectionString: url }) : null;
const originalFetch = global.fetch;
const authorization = { cae: "71234567890123", caeFechaVto: new Date("2026-11-23T15:00:00Z") };
let emit: typeof import("../billing/invoiceService").emitirFactura;

async function fixture(run: (f: any) => Promise<void>, reservation: boolean | 'restaurant' | 'spa' | 'group' = false, registeredAdvance = false, composition = false, derivedIntent = false) {
  mocks.point = 10000 + Math.floor(Math.random() * 70000);
  const point = mocks.point, oldOperation = randomUUID(), newOperation = randomUUID(), reservationId = randomUUID();
  const folioId = reservation === true ? randomUUID() : null;
  if (folioId) await pool!.query("INSERT INTO folios(id,codigo,entity_type,entity_id) VALUES($1::text,$1::text,'reservation',$2)", [folioId, reservationId]);
  if (reservation === 'restaurant') await pool!.query("INSERT INTO restaurant_orders(id,order_number,status,total,opened_at) VALUES($1::text,$1::text,'closed','146400',now())",[reservationId]);
  if (reservation === 'spa') await pool!.query("INSERT INTO spa_accounts(id,appointment_id,guest_name,status,total,opened_at) VALUES($1,$1,'Prueba','open','146400',now())",[reservationId]);
  if (reservation === 'group') await pool!.query("INSERT INTO groups(id,group_code,name,check_in_date,check_out_date,created_at) VALUES($1::text,$1::text,'Prueba','2026-11-23','2026-11-24',now())",[reservationId]);
  const paymentId = registeredAdvance ? randomUUID() : undefined;
  if (paymentId) await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1,$2,146400,'transferencia',CURRENT_DATE,'active')",[paymentId,reservationId]);
  const request: any = { tipoComprobante: "FB", cliente: { razonSocial: "Receptor sintético", cuit: "30717698130", condicionIva: "Consumidor Final" },
    items: [{ descripcion: "Venta sintética", cantidad: 1, precioUnitario: 146400, alicuotaIva: "21", subtotalNeto: 120991.74, subtotal: 146400 }],
    puntoVentaOverride: point, ...(reservation === true ? { reservaId: reservationId, prefacturaRecovery: { version: 2, payments: [], checkoutRequested: false } }
      : reservation === 'restaurant' ? { restaurantOrderId: reservationId }
      : reservation === 'spa' ? { spaAccountId: reservationId }
      : reservation === 'group' ? { groupId: reservationId }
      : { recipientMode: "centro_comprobantes", cashArea: "recepcion" }),
    cashFormaPago: "efectivo", cashFormaPagoDetalle: [{ method: "efectivo", amount: 146400 }] };
  if (paymentId) {
    delete request.prefacturaRecovery;
    Object.assign(request,{paymentId,cashFormaPago:'transferencia',cashFormaPagoDetalle:[{method:'transferencia',amount:146400}]});
  }
  const compositionSources = ["401", "407", "807"].map(roomNumber => ({ id: `reservation:${randomUUID()}:accommodation`, kind: "accommodation" as const, concept: "Alojamiento", destination: `Habitación ${roomNumber}`, reservationCode: `SYN-${roomNumber}`, roomNumber }));
  if (composition || derivedIntent) {
    delete request.cashFormaPago; delete request.cashFormaPagoDetalle;
    request.sourceChargeIds = compositionSources.map(s => s.id);
    request.sourceChargeAmounts = Object.fromEntries(compositionSources.map(s => [s.id, 48800]));
    if (reservation === 'group') request.groupPaymentIntent = { endpoint: `/api/groups/${reservationId}/master-payment`, body: { paymentRows: [{ method: "transfer", amount: "146400.00" }], receiptType: "factura_b", settlementBreakdown: { documentTotal: 146400, newCollection: 146400, appliedAdvances: 0 } } };
  }
  if (derivedIntent) delete request.groupPaymentIntent.body.settlementBreakdown;
  // The reservation route resolves folioId on the server, after freezing the
  // browser request. Reproduce that normal path, including the stored folio.
  const data = { ...request, ...(derivedIntent ? { groupPaymentIntent: { ...request.groupPaymentIntent, body: { ...request.groupPaymentIntent.body, settlementBreakdown: { documentTotal: 146400, newCollection: 146400, appliedAdvances: 0 } } } } : {}), ...(composition ? { items: attachGroupInvoiceCompositionSources(request.items, compositionSources) } : {}), ...(folioId ? { folioId } : {}), ...(paymentId ? { sourceChargeIds:[`payment:${paymentId}`],sourceChargeAmounts:{[`payment:${paymentId}`]:146400} } : {}), ...(!reservation ? { centerSettlementArea: "recepcion" } : {}), operationId: oldOperation, requestSnapshot: request } as any;
  mocks.authorize.mockRejectedValueOnce(Object.assign(new Error("ARCA 10015: receptor no registrado"), { code: "ARCA_AUTHORIZATION_REJECTED", statusCode: 400 }));
  try {
    await expect(emit(data)).rejects.toMatchObject({ code: "ARCA_AUTHORIZATION_REJECTED" });
    const invoice = (await pool!.query("SELECT * FROM sales_invoices WHERE punto_venta=$1", [point])).rows[0];
    const { restaurantOrderId, spaAccountId, groupId, groupPaymentIntent, paymentId: originalPayment, ...nextBase } = request as any;
    const nextRequest = { ...nextBase, reservaId: randomUUID(), cliente: { ...request.cliente, razonSocial: "Otra reserva sintética" },
      prefacturaRecovery: { version: 2, payments: [], checkoutRequested: false } };
    if (composition || derivedIntent) { delete nextRequest.sourceChargeIds; delete nextRequest.sourceChargeAmounts; }
    const next = { ...nextRequest, operationId: newOperation, requestSnapshot: nextRequest } as any;
    await run({ point, invoice, oldOperation, newOperation, next, data, reservationId, folioId, paymentId });
  } finally {
    const operations = (await pool!.query("SELECT operation_id FROM billing_operations WHERE fiscal_identity->>'pointOfSale'=$1", [String(point)])).rows.map(r => r.operation_id);
    await pool!.query("DELETE FROM audit_logs WHERE entity_type='billing_operation' AND entity_id=ANY($1)", [operations]);
    await pool!.query("DELETE FROM billing_operations WHERE fiscal_identity->>'pointOfSale'=$1", [String(point)]);
    await pool!.query("DELETE FROM sales_invoices WHERE punto_venta=$1", [point]);
    await pool!.query("DELETE FROM invoice_counters WHERE punto_venta=$1", [point]);
    if(paymentId) {
      await pool!.query("DELETE FROM cash_movements WHERE source_type='payment' AND source_id=$1",[paymentId]);
      await pool!.query('DELETE FROM payments WHERE id=$1',[paymentId]);
    }
    if (folioId) {
      await pool!.query("DELETE FROM folio_movements WHERE folio_id=$1", [folioId]);
      await pool!.query("DELETE FROM folios WHERE id=$1", [folioId]);
    }
    if (reservation === 'restaurant') await pool!.query('DELETE FROM restaurant_orders WHERE id=$1',[reservationId]);
    if (reservation === 'spa') await pool!.query('DELETE FROM spa_accounts WHERE id=$1',[reservationId]);
    if (reservation === 'group') await pool!.query('DELETE FROM groups WHERE id=$1',[reservationId]);
  }
}

suite("Recuperación segura de la serie después de un borrador retenido", () => {
  beforeAll(async () => { ({ emitirFactura: emit } = await import("../billing/invoiceService")); });
  beforeEach(() => {
    mocks.last = 253; mocks.authorize.mockReset().mockResolvedValue(authorization); mocks.consult.mockReset().mockResolvedValue(null);
    global.fetch = vi.fn(async (_url, init) => new Response(lastAuthorizedForRequest(mocks.last, init), { status: 200 })) as any;
  });
  afterAll(async () => { global.fetch = originalFetch; await pool?.end(); });

  it('releases a rejected group draft with server-added composition and an unposted collection intent', async () => fixture(async f => {
    const originalJournal = (await pool!.query("SELECT payload_hash,request_snapshot FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0];
    const before = (await pool!.query("SELECT (SELECT count(*) FROM payments)::int AS payments,(SELECT count(*) FROM group_payments)::int AS groups,(SELECT count(*) FROM cash_movements)::int AS cash,(SELECT count(*) FROM account_movements)::int AS accounts")).rows[0];
    mocks.consult.mockRejectedValueOnce(new Error('synthetic verification delay'));
    await expect(emit(f.next)).rejects.toMatchObject({ code: 'BILLING_NUMBER_CONFLICT' });
    expect((await pool!.query("SELECT stage,invoice_id FROM billing_operations WHERE operation_id=$1", [f.newOperation])).rows[0]).toEqual({ stage: 'blocked', invoice_id: null });
    const result = await emit(f.next);
    expect(result.numero).toBe(254); expect(result.id).not.toBe(f.invoice.id);
    expect(mocks.consult).toHaveBeenCalledTimes(2);
    const archived = (await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0];
    expect(archived).toMatchObject({ stage: 'corrected', invoice_id: null, payload_hash: originalJournal.payload_hash });
    expect(archived.request_snapshot.discardedDraft.items).toEqual(f.invoice.items);
    expect(archived.request_snapshot.discardedDraft.group_payment_intent).toEqual(f.invoice.group_payment_intent);
    const after = (await pool!.query("SELECT (SELECT count(*) FROM payments)::int AS payments,(SELECT count(*) FROM group_payments)::int AS groups,(SELECT count(*) FROM cash_movements)::int AS cash,(SELECT count(*) FROM account_movements)::int AS accounts")).rows[0];
    expect(after).toEqual(before);
    expect((await emit(f.next)).id).toBe(result.id); expect(mocks.authorize).toHaveBeenCalledTimes(2);
  }, 'group', false, true));

  it.each(['amount', 'tax', 'quantity', 'description', 'source', 'duplicate-source', 'unknown-metadata', 'intent'])('preserves a changed group draft: %s', async kind => fixture(async f => {
    const items = structuredClone(f.invoice.items);
    if (kind === 'amount') items[0].subtotal += 1;
    if (kind === 'tax') items[0].alicuotaIva = '10.5';
    if (kind === 'quantity') items[0].cantidad += 1;
    if (kind === 'description') items[0].descripcion += ' cambiado';
    if (kind === 'source') items[0].groupCompositionSources[0].id = 'another-source';
    if (kind === 'duplicate-source') items[0].groupCompositionSources.push(items[0].groupCompositionSources[0]);
    if (kind === 'unknown-metadata') items[0].groupCompositionSources[0].amount = 1;
    await pool!.query("UPDATE sales_invoices SET items=$1 WHERE id=$2", [JSON.stringify(items), f.invoice.id]);
    if (kind === 'intent') await pool!.query("UPDATE sales_invoices SET group_payment_intent=jsonb_set(group_payment_intent,'{body,paymentRows,0,amount}','\"1.00\"'::jsonb) WHERE id=$1", [f.invoice.id]);
    await expect(emit(f.next)).rejects.toMatchObject({ code: 'BILLING_NUMBER_CONFLICT' });
    expect((await pool!.query("SELECT estado,cae FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual({ estado: 'autorizacion_pendiente', cae: null });
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }, 'group', false, true));

  it('recovers an authorized group draft once and assigns the next number to the other room', async () => fixture(async f => {
    mocks.consult.mockImplementationOnce(async () => { mocks.last = 254; return authorization; });
    const result = await emit(f.next);
    expect(result.numero).toBe(255);
    const recovered = (await pool!.query("SELECT estado,cae,items,group_payment_intent FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0];
    expect(recovered).toEqual({ estado: 'emitida', cae: authorization.cae, items: f.invoice.items, group_payment_intent: f.invoice.group_payment_intent });
    expect((await emit(f.next)).id).toBe(result.id); expect(mocks.authorize).toHaveBeenCalledTimes(2);
  }, 'group', false, true));

  it('never retires a group draft that already has an actual payment link', async () => fixture(async f => {
    const id = randomUUID();
    try {
      await pool!.query("INSERT INTO group_payments(id,group_id,amount,method,date,invoice_id) VALUES($1,$2,146400,'transfer',CURRENT_DATE,$3)", [id, f.reservationId, f.invoice.id]);
      await expect(emit(f.next)).rejects.toMatchObject({ code: 'BILLING_NUMBER_CONFLICT' });
      expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual(f.invoice);
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally { await pool!.query("DELETE FROM group_payments WHERE id=$1", [id]); }
  }, 'group', false, true));

  it('keeps an uncertain group collection protected and does not wait on another group payment', async () => fixture(async f => {
    await pool!.query("UPDATE billing_operations SET stage='uncertain',error_code='ARCA_RESULT_UNCERTAIN' WHERE operation_id=$1", [f.oldOperation]);
    await expect(emit(f.next)).rejects.toMatchObject({ code: 'BILLING_NUMBER_CONFLICT' });
    await pool!.query("UPDATE billing_operations SET stage='rejected',error_code='ARCA_AUTHORIZATION_REJECTED' WHERE operation_id=$1", [f.oldOperation]);
    const c = await pool!.connect();
    try {
      await c.query("BEGIN"); await c.query("SELECT id FROM groups WHERE id=$1 FOR UPDATE", [f.reservationId]);
      await expect(emit(f.next)).rejects.toMatchObject({ code: 'BILLING_NUMBER_CONFLICT' });
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally { await c.query("ROLLBACK"); c.release(); }
    expect((await emit(f.next)).numero).toBe(254);
  }, 'group', false, true));

  it('preserves existing authorized recovery for exact fiscal items with a server-derived legacy intent', async () => fixture(async f => {
    // Existing exact-item proofs must not gain a new intent-equality blocker.
    // A rejected derived intent still remains protected by the economic checks.
    await expect(emit(f.next)).rejects.toMatchObject({ code: 'BILLING_NUMBER_CONFLICT' });
    mocks.consult.mockImplementationOnce(async () => { mocks.last = 254; return authorization; });
    expect((await emit(f.next)).numero).toBe(255);
    expect((await pool!.query("SELECT cae,group_payment_intent FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual({ cae: authorization.cae, group_payment_intent: f.invoice.group_payment_intent });
    expect(mocks.authorize).toHaveBeenCalledTimes(2);
  }, 'group', false, false, true));

  it('does not reinterpret group composition metadata as a room invoice proof', async () => fixture(async f => {
    await expect(emit(f.next)).rejects.toMatchObject({ code: 'BILLING_NUMBER_CONFLICT' });
    expect(mocks.consult).not.toHaveBeenCalled();
  }, true, false, true));

  it('another room can invoice after a rejected registered advance, retaining its receipt and immutable request', async () => fixture(async f => {
    const {operationSnapshot,payloadHash}=await import('../billing/operationJournal');
    await pool!.query("INSERT INTO cash_movements(area,source_type,source_id,payment_method,amount) VALUES('recepcion','payment',$1,'transferencia',146400)",[f.paymentId]);
    await pool!.query("INSERT INTO folio_movements(folio_id,type,amount,description,source_type,source_id) VALUES($1,'payment',146400,'Anticipo ya recibido','payment',$2)",[f.folioId,f.paymentId]);
    await pool!.query('UPDATE folios SET total_charges=146400,total_payments=146400,balance=0 WHERE id=$1',[f.folioId]);
    const payment=(await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows;
    const cash=(await pool!.query("SELECT * FROM cash_movements WHERE source_type='payment' AND source_id=$1",[f.paymentId])).rows;
    const folio=(await pool!.query('SELECT * FROM folios WHERE id=$1',[f.folioId])).rows;
    const movements=(await pool!.query('SELECT * FROM folio_movements WHERE folio_id=$1',[f.folioId])).rows;
    const journal=(await pool!.query('SELECT * FROM billing_operations WHERE operation_id=$1',[f.oldOperation])).rows[0];
    expect(journal.request_snapshot).not.toHaveProperty('sourceChargeIds');
    expect(f.invoice.source_charge_ids).toEqual([`payment:${f.paymentId}`]);
    const next=await emit(f.next);
    expect(next.numero).toBe(254);expect(next.reservaId).toBe(f.next.reservaId);expect(next.id).not.toBe(f.invoice.id);
    expect((await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows).toEqual(payment);
    expect((await pool!.query("SELECT * FROM cash_movements WHERE source_type='payment' AND source_id=$1",[f.paymentId])).rows).toEqual(cash);
    expect((await pool!.query('SELECT * FROM folios WHERE id=$1',[f.folioId])).rows).toEqual(folio);
    expect((await pool!.query('SELECT * FROM folio_movements WHERE folio_id=$1',[f.folioId])).rows).toEqual(movements);
    const archived=(await pool!.query('SELECT * FROM billing_operations WHERE operation_id=$1',[f.oldOperation])).rows[0];
    expect(archived).toMatchObject({stage:'corrected',invoice_id:null,payload_hash:journal.payload_hash,request_snapshot:{discardedDraft:{id:f.invoice.id,payment_id:f.paymentId}}});
    expect(payloadHash(operationSnapshot(archived.request_snapshot))).toBe(journal.payload_hash);
    expect((await emit(f.next)).id).toBe(next.id);
    expect(mocks.consult).toHaveBeenCalledTimes(1);expect(mocks.authorize).toHaveBeenCalledTimes(2);
    expect((await pool!.query("SELECT id FROM cash_movements WHERE source_type='comprobante' AND source_id=$1",[String(f.invoice.id)])).rows).toHaveLength(0);
  },true,true));

  it.each(['amount','method','cancelled','linked','link-failed','wrong-reservation','missing'] as const)('does not retire a changed or linked registered advance: %s',async kind=>fixture(async f=>{
    if(kind==='amount')await pool!.query('UPDATE payments SET amount=146401 WHERE id=$1',[f.paymentId]);
    if(kind==='method')await pool!.query("UPDATE payments SET method='efectivo' WHERE id=$1",[f.paymentId]);
    if(kind==='cancelled')await pool!.query("UPDATE payments SET status='anulado' WHERE id=$1",[f.paymentId]);
    if(kind==='linked')await pool!.query('UPDATE payments SET invoice_ref=$2 WHERE id=$1',[f.paymentId,JSON.stringify({id:f.invoice.id})]);
    if(kind==='link-failed')await pool!.query('UPDATE payments SET invoice_link_failed=true WHERE id=$1',[f.paymentId]);
    if(kind==='wrong-reservation')await pool!.query('UPDATE payments SET reservation_id=$2 WHERE id=$1',[f.paymentId,randomUUID()]);
    if(kind==='missing')await pool!.query('DELETE FROM payments WHERE id=$1',[f.paymentId]);
    const before=(await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows;
    await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
    expect((await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows).toEqual(before);
    expect((await pool!.query('SELECT * FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows[0]).toEqual(f.invoice);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  },true,true));

  it('recognizes the same receipt when the route normalized an English method and numeric amount',async()=>fixture(async f=>{
    const {operationSnapshot,payloadHash}=await import('../billing/operationJournal');
    const snapshot={...f.data.requestSnapshot,cashFormaPago:'transfer',cashFormaPagoDetalle:[{method:'transfer',amount:'146400.00'}]};
    await pool!.query('UPDATE billing_operations SET request_snapshot=$2,payload_hash=$3 WHERE operation_id=$1',[f.oldOperation,JSON.stringify(snapshot),payloadHash(operationSnapshot(snapshot))]);
    const payment=(await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows;
    expect((await emit(f.next)).numero).toBe(254);
    expect((await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows).toEqual(payment);
  },true,true));

  it.each(['source-id','source-amount'])('does not accept a different derived advance source: %s',async kind=>fixture(async f=>{
    if(kind==='source-id')await pool!.query('UPDATE sales_invoices SET source_charge_ids=$2 WHERE id=$1',[f.invoice.id,JSON.stringify([`payment:${randomUUID()}`])]);
    else await pool!.query('UPDATE sales_invoices SET source_charge_amounts=$2 WHERE id=$1',[f.invoice.id,JSON.stringify({[`payment:${f.paymentId}`]:1})]);
    await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
    expect(mocks.consult).not.toHaveBeenCalled();expect(mocks.authorize).toHaveBeenCalledTimes(1);
  },true,true));

  it('recovers the authorized advance invoice for its original room and gives the next room a new number',async()=>fixture(async f=>{
    const before=(await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows;
    mocks.consult.mockImplementationOnce(async()=>{mocks.last=254;return authorization;});
    const next=await emit(f.next);
    expect(next.numero).toBe(255);expect(next.reservaId).toBe(f.next.reservaId);
    expect((await pool!.query('SELECT id,estado,payment_id,reserva_id,cae FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows[0]).toMatchObject({estado:'emitida',payment_id:f.paymentId,reserva_id:f.reservationId,cae:authorization.cae});
    expect((await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows).toEqual(before);
    expect(mocks.authorize).toHaveBeenCalledTimes(2);
  },true,true));

  it('preserves a registered advance during a lost verification response and automatically succeeds after recovery',async()=>fixture(async f=>{
    mocks.consult.mockRejectedValueOnce(new Error('ARCA unavailable'));
    await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
    expect((await pool!.query('SELECT * FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows[0]).toEqual(f.invoice);
    expect((await emit(f.next)).numero).toBe(254);
  },true,true));

  it('does not wait on a payment being edited while holding the fiscal series',async()=>fixture(async f=>{
    const connection=await pool!.connect();
    try {
      await connection.query('BEGIN');await connection.query('SELECT id FROM payments WHERE id=$1 FOR UPDATE',[f.paymentId]);
      await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
      expect((await pool!.query('SELECT id FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows).toHaveLength(1);
    } finally {await connection.query('ROLLBACK');connection.release();}
    expect((await emit(f.next)).numero).toBe(254);
  },true,true));

  it('two rooms recover the same rejected advance once and receive different fiscal numbers',async()=>fixture(async f=>{
    const originalPayment=(await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows;
    mocks.authorize.mockImplementation(async(req)=>{mocks.last=req.numero;return authorization;});
    const otherRequest={...f.next.requestSnapshot,reservaId:randomUUID()};
    const other={...otherRequest,operationId:randomUUID(),requestSnapshot:otherRequest};
    const attempts=[f.next,other];
    const first=await Promise.allSettled(attempts.map(attempt=>emit(attempt as any)));
    const results=[];
    for(const [index,result] of first.entries()) {
      if(result.status==='fulfilled')results.push(result.value);
      else {
        expect(result.reason).toMatchObject({statusCode:409});
        results.push(await emit(attempts[index] as any));
      }
    }
    expect(results.map(row=>row.numero).sort()).toEqual([254,255]);
    expect(new Set(results.map(row=>row.id)).size).toBe(2);
    expect(mocks.consult).toHaveBeenCalledTimes(1);expect(mocks.authorize).toHaveBeenCalledTimes(3);
    expect((await pool!.query('SELECT * FROM payments WHERE id=$1',[f.paymentId])).rows).toEqual(originalPayment);
  },true,true));

  it("libera la serie de otra habitación sin alterar la cuenta ni los cargos del folio original", async () => fixture(async f => {
    await pool!.query("UPDATE folios SET total_charges=146400,balance=146400 WHERE id=$1", [f.folioId]);
    await pool!.query("INSERT INTO folio_movements(folio_id,type,amount,description,source_type,source_id) VALUES($1,'charge',146400,'Alojamiento original','room',$2)", [f.folioId, f.reservationId]);
    const pendingCredit = { operationId: f.oldOperation, status: "pending", payments: [], ordinaryAdvances: [],
      settlement: { status: "pending", method: "tarjeta_credito", destination: "none", amount: 146400 } };
    await pool!.query("UPDATE sales_invoices SET credit_reapplication_intent=$2 WHERE id=$1", [f.invoice.id, JSON.stringify(pendingCredit)]);
    const folio = (await pool!.query("SELECT * FROM folios WHERE id=$1", [f.folioId])).rows;
    const movements = (await pool!.query("SELECT * FROM folio_movements WHERE folio_id=$1", [f.folioId])).rows;
    const result = await emit(f.next);
    expect(result.numero).toBe(254);
    expect(result.reservaId).toBe(f.next.reservaId);
    expect(result.id).not.toBe(f.invoice.id);
    expect((await pool!.query("SELECT * FROM folios WHERE id=$1", [f.folioId])).rows).toEqual(folio);
    expect((await pool!.query("SELECT * FROM folio_movements WHERE folio_id=$1", [f.folioId])).rows).toEqual(movements);
    const archived = (await pool!.query("SELECT request_snapshot FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0].request_snapshot.discardedDraft;
    expect(archived).toMatchObject({ id: f.invoice.id, folio_id: f.folioId, credit_reapplication_intent: pendingCredit });
    expect((await pool!.query("SELECT id FROM payments WHERE reservation_id=ANY($1)", [[f.reservationId, f.next.reservaId]])).rows).toHaveLength(0);
    expect((await emit(f.next)).id).toBe(result.id);
    expect(mocks.consult).toHaveBeenCalledTimes(1);
    expect(mocks.authorize).toHaveBeenCalledTimes(2); // original rejection + new reservation, never a retry of the old sale
  }, true));

  it.each([false, true])("una reserva nueva puede usar 254 tras verificar y archivar el rechazado (reserva original=%s)", async reservation => fixture(async f => {
    const result = await emit(f.next);
    expect(result.numero).toBe(254); expect(result.id).not.toBe(f.invoice.id);
    expect(result.reservaId).toBe(f.next.reservaId);
    expect((await pool!.query("SELECT id FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows).toHaveLength(0);
    const journal = (await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0];
    expect(journal.stage).toBe("corrected"); expect(journal.invoice_id).toBeNull();
    expect(journal.request_snapshot.discardedDraft).toMatchObject({ id: f.invoice.id, numero: 254, cae: null });
    if (reservation) {
      const { receptionOperationStatus } = await import("../billing/receptionOperations");
      expect(await receptionOperationStatus(journal)).toMatchObject({ stage: "corrected", safeToCorrect: true, canRetryNumberConflict: false });
    }
    expect((await pool!.query("SELECT id FROM audit_logs WHERE entity_id=$1 AND entity_type='billing_operation'", [f.oldOperation])).rows).toHaveLength(1);
    expect((await pool!.query("SELECT ultimo_numero FROM invoice_counters WHERE punto_venta=$1", [f.point])).rows[0].ultimo_numero).toBe(254);
    expect(mocks.consult).toHaveBeenCalledWith(expect.objectContaining({ numero: 254, puntoVenta: f.point }), "homologacion",
      expect.objectContaining({ total: 146400, docTipo: 80, docNro: "30717698130" }));
    await expect(emit(f.data)).rejects.toMatchObject({ code: "BILLING_CORRECTION_REQUIRED" });
    expect((await pool!.query("SELECT id FROM cash_movements WHERE source_id=$1 AND source_type='comprobante'", [String(f.invoice.id)])).rows).toHaveLength(0);
    expect((await pool!.query("SELECT id FROM payments WHERE reservation_id=ANY($1)", [[f.reservationId, f.next.reservaId]])).rows).toHaveLength(0);
    const replay = await emit(f.next); expect(replay.id).toBe(result.id); expect(mocks.authorize).toHaveBeenCalledTimes(2);
  }, reservation));

  it("archiva un borrador interrumpido antes de submitting, después de consultar ARCA", async () => fixture(async f => {
    await pool!.query("UPDATE billing_operations SET stage='numbered',error_code=NULL WHERE operation_id=$1", [f.oldOperation]);
    await pool!.query("UPDATE sales_invoices SET reconciliation_error=NULL WHERE id=$1", [f.invoice.id]);
    expect((await emit(f.next)).numero).toBe(254);
    expect((await pool!.query("SELECT error_code FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0].error_code).toBe("BILLING_UNSENT_DRAFT_RETIRED");
  }));

  it("recupera el hueco histórico entre la inserción del borrador y su vínculo al journal", async () => fixture(async f => {
    await pool!.query("UPDATE billing_operations SET stage='prepared',invoice_id=NULL,error_code=NULL WHERE operation_id=$1", [f.oldOperation]);
    await pool!.query("UPDATE sales_invoices SET reconciliation_error=NULL WHERE id=$1", [f.invoice.id]);
    expect((await emit(f.next)).numero).toBe(254);
    const operation = (await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0];
    expect(operation.error_code).toBe("BILLING_UNSENT_DRAFT_RETIRED");
    expect(operation.request_snapshot.discardedDraft.id).toBe(f.invoice.id);
  }));

  it("una falla al vincular el journal revierte también el borrador nuevo y permite reintentar", async () => fixture(async f => {
    const trigger = `draft_link_${randomUUID().replaceAll("-", "")}`;
    await pool!.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.operation_id='${f.newOperation}' AND NEW.stage='numbered' THEN RAISE EXCEPTION 'synthetic journal failure'; END IF; RETURN NEW; END $$`);
    await pool!.query(`CREATE TRIGGER ${trigger} BEFORE UPDATE ON billing_operations FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
    try {
      await expect(emit(f.next)).rejects.toThrow();
      expect((await pool!.query("SELECT id FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toHaveLength(0);
      expect((await pool!.query("SELECT stage,invoice_id FROM billing_operations WHERE operation_id=$1", [f.newOperation])).rows[0]).toEqual({ stage: "prepared", invoice_id: null });
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally { await pool!.query(`DROP TRIGGER ${trigger} ON billing_operations`); await pool!.query(`DROP FUNCTION ${trigger}()`); }
    expect((await emit(f.next)).numero).toBe(254);
  }));

  it.each(["uncertain", "submitting"])("conserva un resultado %s no encontrado, pero permite verificar otra vez el mismo pedido bloqueado", async stage => fixture(async f => {
    await pool!.query("UPDATE billing_operations SET stage=$2,error_code='ARCA_RESULT_UNCERTAIN' WHERE operation_id=$1", [f.oldOperation, stage]);
    for (let i = 0; i < 2; i++) await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT", conflictInvoiceId: f.invoice.id });
    const { receptionOperationStatus } = await import("../billing/receptionOperations");
    const blocked = (await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1", [f.newOperation])).rows[0];
    expect(await receptionOperationStatus(blocked)).toMatchObject({ stage: "blocked", canRetryNumberConflict: true, message: expect.stringContaining(`#${f.invoice.id}`) });
    await expect(emit({ ...f.next, requestSnapshot: { ...f.next.requestSnapshot, cashFormaPago: "transferencia" } })).rejects.toMatchObject({ code: "BILLING_OPERATION_MISMATCH" });
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual(f.invoice);
    // A later lookup can confirm the ORIGINAL authorization. Never adopt it
    // as the new customer's invoice, and never request it a second time.
    mocks.consult.mockImplementationOnce(async () => { mocks.last = 254; return authorization; });
    const result = await emit(f.next);
    expect(result.numero).toBe(255); expect(result.id).not.toBe(f.invoice.id);
    const original = (await pool!.query("SELECT estado,cae,reconciliation_status FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0];
    expect(original).toEqual({ estado: "emitida", cae: authorization.cae, reconciliation_status: "pendiente" });
    expect(mocks.authorize).toHaveBeenCalledTimes(2);
    expect((await emit(f.next)).id).toBe(result.id); expect(mocks.authorize).toHaveBeenCalledTimes(2);
  }));

  it("si la consulta contradice la última numeración, conserva el CAE original y no salta al 255", async () => fixture(async f => {
    mocks.consult.mockResolvedValue(authorization); // last-authorized still says 253
    await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect((await pool!.query("SELECT cae FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0].cae).toBe(authorization.cae);
    expect((await pool!.query("SELECT ultimo_numero FROM invoice_counters WHERE punto_venta=$1", [f.point])).rows[0].ultimo_numero).toBe(254);
  }));

  it.each(["payment", "cash", "account", "folio", "reapplied_payment"])("no archiva un rechazo de habitación con un vínculo de %s", async kind => fixture(async f => {
    const id = randomUUID();
    try {
      if (kind === "payment") await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,invoice_ref) VALUES($1,'synthetic',146400,'efectivo',CURRENT_DATE,$2)", [id, JSON.stringify({ id: f.invoice.id })]);
      if (kind === "cash") await pool!.query("INSERT INTO cash_movements(id,area,source_type,source_id,payment_method,amount) VALUES($1,'recepcion','comprobante',$2,'efectivo',146400)", [id, String(f.invoice.id)]);
      if (kind === "account") await pool!.query("INSERT INTO account_movements(entity_type,entity_id,date,type,description,amount,reference) VALUES('guest',$1,CURRENT_DATE,'cargo','Synthetic',146400,$2)", [id, `FB-${String(f.point).padStart(4, "0")}-00000254`]);
      if (kind === "folio") await pool!.query("INSERT INTO folio_movements(folio_id,type,amount,description,source_type,source_id) VALUES($1,'payment',146400,'Cobro vinculado','invoice',$2)", [f.folioId, String(f.invoice.id)]);
      if (kind === "reapplied_payment") await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,invoice_ref) VALUES($1,'synthetic',146400,'efectivo',CURRENT_DATE,$2)", [id, JSON.stringify({ id: Number(f.invoice.id) + 100000, reapplications: [{ invoiceId: f.invoice.id, amount: 146400 }] })]);
      await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
      expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual(f.invoice);
      expect((await pool!.query("SELECT stage FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0].stage).toBe("rejected");
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally {
      await pool!.query("DELETE FROM payments WHERE id=$1", [id]); await pool!.query("DELETE FROM cash_movements WHERE id=$1", [id]);
      await pool!.query("DELETE FROM account_movements WHERE entity_id=$1", [id]);
    }
  }, true));

  it.each(["missing", "other_reservation", "other_owner"])("conserva un folio de habitación no verificable: %s", async kind => fixture(async f => {
    if (kind === "missing") await pool!.query("DELETE FROM folios WHERE id=$1", [f.folioId]);
    if (kind === "other_reservation") await pool!.query("UPDATE folios SET entity_id=$2 WHERE id=$1", [f.folioId, randomUUID()]);
    if (kind === "other_owner") await pool!.query("UPDATE folios SET entity_type='group' WHERE id=$1", [f.folioId]);
    await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
    expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual(f.invoice);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }, true));

  it.each(["credit", "settlement"])("conserva un folio con conciliación de %s ya completada", async kind => fixture(async f => {
    const intent = kind === "credit" ? { status: "completed" } : { status: "pending", settlement: { status: "completed" } };
    await pool!.query("UPDATE sales_invoices SET credit_reapplication_intent=$2 WHERE id=$1", [f.invoice.id, JSON.stringify(intent)]);
    await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
    expect((await pool!.query("SELECT credit_reapplication_intent FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0].credit_reapplication_intent).toEqual(intent);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }, true));

  it("conserva la cuenta si su folio está siendo modificado, y recupera al liberarse", async () => fixture(async f => {
    const c = await pool!.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT id FROM folios WHERE id=$1 FOR UPDATE", [f.folioId]);
      await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
      expect((await pool!.query("SELECT id FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows).toHaveLength(1);
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally { await c.query("ROLLBACK"); c.release(); }
    expect((await emit(f.next)).numero).toBe(254);
  }, true));

  it("mantiene protegida una habitación adoptada por el motor de financiación", async () => fixture(async f => {
    const registry = (await pool!.query("SELECT to_regclass('payment_funding.scopes') AS name")).rows[0].name;
    await pool!.query("CREATE SCHEMA IF NOT EXISTS payment_funding");
    await pool!.query("CREATE TABLE IF NOT EXISTS payment_funding.scopes(kind text NOT NULL CHECK(kind IN ('reservation','spa')),id text NOT NULL,adopted_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(kind,id))");
    try {
      await pool!.query("INSERT INTO payment_funding.scopes(kind,id) VALUES('reservation',$1)", [f.reservationId]);
      await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
      expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual(f.invoice);
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally {
      await pool!.query("DELETE FROM payment_funding.scopes WHERE kind='reservation' AND id=$1", [f.reservationId]);
      if (!registry) await pool!.query("DROP TABLE payment_funding.scopes");
    }
  }, true));

  it("recupera un CAE existente de la habitación original sin trasladarlo a la nueva", async () => fixture(async f => {
    mocks.consult.mockImplementationOnce(async () => { mocks.last = 254; return authorization; });
    const next = await emit(f.next);
    expect(next.numero).toBe(255);
    expect(next.id).not.toBe(f.invoice.id);
    expect((await pool!.query("SELECT estado,cae,folio_id FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0])
      .toEqual({ estado: "emitida", cae: authorization.cae, folio_id: f.folioId });
    expect((await pool!.query("SELECT id FROM audit_logs WHERE entity_id=$1 AND entity_type='billing_operation'", [f.oldOperation])).rows).toHaveLength(1);
    expect(mocks.authorize).toHaveBeenCalledTimes(2);
  }, true));

  it("no confunde una coincidencia parcial de invoice_ref con un pago del borrador", async () => fixture(async f => {
    const id = randomUUID(), reference = JSON.stringify({ id: Number(f.invoice.id) + 100000, notes: `Referencia ${f.invoice.id}` });
    await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,invoice_ref) VALUES($1,'synthetic',5,'efectivo',CURRENT_DATE,$2)", [id, reference]);
    try {
      expect((await emit(f.next)).numero).toBe(254);
      expect((await pool!.query("SELECT invoice_ref FROM payments WHERE id=$1", [id])).rows[0].invoice_ref).toBe(reference);
    } finally { await pool!.query("DELETE FROM payments WHERE id=$1", [id]); }
  }));

  it.each(["issuer", "environment", "snapshot", "ficticio", "recipient"])("no consulta ni altera un borrador con evidencia incorrecta: %s", async kind => fixture(async f => {
    if (kind === "issuer" || kind === "environment") await pool!.query("UPDATE sales_invoices SET fiscal_identity=jsonb_set(fiscal_identity,ARRAY[$2],to_jsonb($3::text)) WHERE id=$1", [f.invoice.id, kind, kind === "issuer" ? "99999999999" : "produccion"]);
    if (kind === "snapshot") await pool!.query("UPDATE billing_operations SET request_snapshot=jsonb_set(request_snapshot,'{cliente,razonSocial}','\"Otra persona\"') WHERE operation_id=$1", [f.oldOperation]);
    if (kind === "ficticio") await pool!.query("UPDATE sales_invoices SET modo_ficticio=true WHERE id=$1", [f.invoice.id]);
    if (kind === "recipient") await pool!.query("UPDATE sales_invoices SET recipient_entity_type='company',recipient_entity_id='another-recipient' WHERE id=$1", [f.invoice.id]);
    await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
    expect(mocks.consult).not.toHaveBeenCalled(); expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect((await pool!.query("SELECT id FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows).toHaveLength(1);
  }));

  it("mantiene la serie y el borrador cuando ARCA no responde a la consulta", async () => fixture(async f => {
    mocks.consult.mockRejectedValue(new Error("Consulta agotó tiempo"));
    await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
    expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual(f.invoice);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }));

  it.each(['restaurant','spa','group'] as const)('recupera automáticamente un rechazo de %s y permite facturar a recepción', async area => fixture(async f => {
    const result = await emit(f.next);
    expect(result.numero).toBe(254);
    expect(result.reservaId).toBe(f.next.reservaId);
    expect((await pool!.query('SELECT stage,invoice_id FROM billing_operations WHERE operation_id=$1',[f.oldOperation])).rows[0]).toMatchObject({stage:'corrected',invoice_id:null});
    expect((await pool!.query('SELECT id FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows).toHaveLength(0);
    expect(mocks.consult).toHaveBeenCalledTimes(1);
    expect(mocks.authorize).toHaveBeenCalledTimes(2);
  },area));

  it.each(['restaurant','spa','group'] as const)('recupera el CAE de %s sin trasladarlo a la nueva reserva', async area => fixture(async f => {
    await pool!.query("UPDATE billing_operations SET stage='uncertain',error_code='ARCA_RESULT_UNCERTAIN' WHERE operation_id=$1",[f.oldOperation]);
    mocks.consult.mockImplementationOnce(async()=>{mocks.last=254;return authorization;});
    expect((await emit(f.next)).numero).toBe(255);
    const original=(await pool!.query('SELECT cae,estado,reconciliation_status FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows[0];
    expect(original).toMatchObject({cae:authorization.cae,estado:'emitida',reconciliation_status:'pendiente'});
    expect((await pool!.query('SELECT stage FROM billing_operations WHERE operation_id=$1',[f.oldOperation])).rows[0].stage).toBe('authorized');
    expect(mocks.authorize).toHaveBeenCalledTimes(2);
  },area));

  it.each(['restaurant','spa','group'] as const)('conserva el pendiente de %s cuando ARCA no puede verificarse', async area => fixture(async f => {
    mocks.consult.mockRejectedValue(new Error('ARCA unavailable'));
    await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
    expect((await pool!.query('SELECT * FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows[0]).toEqual(f.invoice);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  },area));

  it.each(['restaurant','spa','group'] as const)('no espera al sector %s mientras otra operación tiene su bloqueo', async area => fixture(async f => {
    const c=await pool!.connect();
    try {
      await c.query('SELECT pg_advisory_lock(hashtext($1))',[`${area==='group'?'group':area}-invoice:${f.reservationId}`]);
      await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
      expect(mocks.consult).not.toHaveBeenCalled();
    } finally {await c.query('SELECT pg_advisory_unlock_all()');c.release();}
    expect((await emit(f.next)).numero).toBe(254);
  },area));

  it('no descarta una factura enlazada a la cuenta SPA', async()=>fixture(async f=>{
    await pool!.query('UPDATE spa_accounts SET invoice_id=$2 WHERE id=$1',[f.reservationId,f.invoice.id]);
    await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
    expect((await pool!.query('SELECT invoice_id FROM spa_accounts WHERE id=$1',[f.reservationId])).rows[0].invoice_id).toBe(f.invoice.id);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  },'spa'));

  it.each(['restaurant','spa','group'] as const)('rechaza un snapshot de %s que identifica otra cuenta aunque su hash sea válido', async area=>fixture(async f=>{
    const {operationSnapshot,payloadHash}=await import('../billing/operationJournal');
    const field=area==='restaurant'?'restaurantOrderId':area==='spa'?'spaAccountId':'groupId';
    const snapshot={...f.data.requestSnapshot,[field]:randomUUID()};
    await pool!.query('UPDATE billing_operations SET request_snapshot=$2,payload_hash=$3 WHERE operation_id=$1',[f.oldOperation,JSON.stringify(snapshot),payloadHash(operationSnapshot(snapshot))]);
    await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
    expect(mocks.consult).not.toHaveBeenCalled();
    expect((await pool!.query('SELECT * FROM sales_invoices WHERE id=$1',[f.invoice.id])).rows[0]).toEqual(f.invoice);
  },area));

  it.each(['restaurant','spa','group'] as const)('reconoce el bloqueo de %s que ya pertenece a la misma operación', async area => fixture(async f=>{
    const {withFinancialScopeLock}=await import('../nightlyPricingGuard');
    const result=await withFinancialScopeLock(`${area}-invoice:${f.reservationId}`,()=>emit(f.next));
    expect(result.numero).toBe(254);
    expect(mocks.consult).toHaveBeenCalledTimes(1);
  },area));

  it('no espera sobre la fila de un pedido que está siendo cobrado', async()=>fixture(async f=>{
    const c=await pool!.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT id FROM restaurant_orders WHERE id=$1 FOR UPDATE',[f.reservationId]);
      await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
      expect(mocks.consult).not.toHaveBeenCalled();
    } finally {await c.query('ROLLBACK');c.release();}
    expect((await emit(f.next)).numero).toBe(254);
  },'restaurant'));

  it('reintenta un journal antiguo de restaurante sin cambiar su hash ni aceptar otros datos', async()=>fixture(async f=>{
    const {operationSnapshot,payloadHash}=await import('../billing/operationJournal');
    const snapshot={...f.data.requestSnapshot};delete snapshot.restaurantOrderId;
    const originalHash=payloadHash(operationSnapshot(snapshot));
    await pool!.query("UPDATE billing_operations SET stage='uncertain',request_snapshot=$2,payload_hash=$3 WHERE operation_id=$1",[f.oldOperation,JSON.stringify(snapshot),originalHash]);
    const changed={...f.data,requestSnapshot:{...f.data.requestSnapshot,cliente:{...f.data.cliente,razonSocial:'Otro receptor'}}};
    await expect(emit(changed)).rejects.toMatchObject({code:'BILLING_OPERATION_MISMATCH'});
    mocks.consult.mockResolvedValueOnce(authorization);
    expect((await emit(f.data)).id).toBe(f.invoice.id);
    expect((await pool!.query('SELECT payload_hash FROM billing_operations WHERE operation_id=$1',[f.oldOperation])).rows[0].payload_hash).toBe(originalHash);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  },'restaurant'));

  it('archiva un negativo histórico de restaurante solo con identidad, journal y consulta explícita; conserva la caja', async()=>fixture(async f=>{
    const {operationSnapshot,payloadHash}=await import('../billing/operationJournal');
    const line=(subtotal:number)=>({descripcion:'Consumo o descuento original',cantidad:1,precioUnitario:subtotal,subtotalNeto:subtotal,subtotal,alicuotaIva:'21'});
    const items=[line(4700),line(-5000)];
    // Legacy restaurant snapshots did not capture restaurantOrderId. The
    // immutable journal owner still identifies the exact original order.
    const snapshot={...f.data.requestSnapshot,items};delete snapshot.restaurantOrderId;
    await pool!.query("UPDATE sales_invoices SET items=$2,monto_total='-300' WHERE id=$1",[f.invoice.id,JSON.stringify(items)]);
    await pool!.query("UPDATE billing_operations SET stage='uncertain',error_code='ARCA_RESULT_UNCERTAIN',request_snapshot=$2,payload_hash=$3 WHERE operation_id=$1",[f.oldOperation,JSON.stringify(snapshot),payloadHash(operationSnapshot(snapshot))]);
    await pool!.query("UPDATE restaurant_orders SET total='0' WHERE id=$1",[f.reservationId]);
    const cash=(await pool!.query("INSERT INTO cash_movements(area,source_type,source_id,payment_method,amount) VALUES('restaurant','restaurant_order',$1,'efectivo',0) RETURNING *",[f.reservationId])).rows[0];
    try {
      mocks.consult.mockRejectedValueOnce(new Error('ARCA unavailable'));
      await expect(emit(f.next)).rejects.toMatchObject({code:'BILLING_NUMBER_CONFLICT'});
      expect((await pool!.query('SELECT id FROM sales_invoices WHERE id=$1',[f.invoice.id])).rowCount).toBe(1);
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
      expect((await emit(f.next)).numero).toBe(254);
      expect((await pool!.query('SELECT * FROM cash_movements WHERE id=$1',[cash.id])).rows[0]).toEqual(cash);
      expect((await pool!.query('SELECT status,total FROM restaurant_orders WHERE id=$1',[f.reservationId])).rows[0]).toEqual({status:'closed',total:'0.00'});
      const archived=(await pool!.query('SELECT request_snapshot FROM billing_operations WHERE operation_id=$1',[f.oldOperation])).rows[0].request_snapshot.discardedDraft;
      expect(archived).toMatchObject({id:f.invoice.id,restaurant_order_id:f.reservationId,monto_total:'-300.00'});
      expect(mocks.consult).toHaveBeenCalledWith(expect.anything(),'homologacion',expect.objectContaining({total:-300}));
      expect(mocks.authorize).toHaveBeenCalledTimes(2);
    } finally {await pool!.query('DELETE FROM cash_movements WHERE id=$1',[cash.id]);}
  },'restaurant'));

  it("no espera sobre una reserva que está procesando otra operación financiera", async () => fixture(async f => {
    const c = await pool!.connect();
    try {
      await c.query("SELECT pg_advisory_lock(hashtext($1))", [`folio-invoice:${f.reservationId}`]);
      await expect(emit(f.next)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT" });
      expect(mocks.consult).not.toHaveBeenCalled();
    } finally { await c.query("SELECT pg_advisory_unlock(hashtext($1))", [`folio-invoice:${f.reservationId}`]); c.release(); }
    expect((await emit(f.next)).numero).toBe(254);
  }, true));

  it("la eliminación y la auditoría son atómicas ante una falla al auditar", async () => fixture(async f => {
    const trigger = `series_recovery_${randomUUID().replaceAll("-", "")}`;
    await pool!.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${f.oldOperation}' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`);
    await pool!.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
    try {
      await expect(emit(f.next)).rejects.toThrow();
      expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [f.invoice.id])).rows[0]).toEqual(f.invoice);
      expect((await pool!.query("SELECT stage,invoice_id FROM billing_operations WHERE operation_id=$1", [f.oldOperation])).rows[0]).toEqual({ stage: "rejected", invoice_id: f.invoice.id });
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally { await pool!.query(`DROP TRIGGER ${trigger} ON audit_logs`); await pool!.query(`DROP FUNCTION ${trigger}()`); }
  }));

  it("dos reservas concurrentes archivan una sola vez y usan 254 y 255 sin duplicar CAE", async () => fixture(async f => {
    mocks.authorize.mockImplementation(async request => {
      mocks.last = request.numero;
      await new Promise(resolve => setTimeout(resolve, 20));
      return authorization;
    });
    const secondRequest = { ...f.next.requestSnapshot, reservaId: randomUUID() };
    const second = { ...secondRequest, operationId: randomUUID(), requestSnapshot: secondRequest };
    const inputs = [f.next, second];
    const replies = await Promise.allSettled(inputs.map(input => emit(input)));
    expect(replies.filter(reply => reply.status === "fulfilled")).toHaveLength(1);
    const retry = replies.findIndex(reply => reply.status === "rejected");
    expect((await emit(inputs[retry])).numero).toBe(255);
    expect((await pool!.query("SELECT numero FROM sales_invoices WHERE punto_venta=$1 ORDER BY numero", [f.point])).rows).toEqual([{ numero: 254 }, { numero: 255 }]);
    expect((await pool!.query("SELECT id FROM audit_logs WHERE entity_id=$1 AND entity_type='billing_operation'", [f.oldOperation])).rows).toHaveLength(1);
    expect(mocks.authorize).toHaveBeenCalledTimes(3);
  }));
});
