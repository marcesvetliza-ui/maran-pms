import { randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BILLING_OPERATION_SCHEMA_SQL } from "../billing/operationJournal";
import { lastAuthorizedForRequest } from "./helpers/wsfeLastAuthorizedFixture";
const mocks = vi.hoisted(() => ({ point: 9900, environment: "homologacion", authorize: vi.fn(), consult: vi.fn(), token: vi.fn() }));
vi.mock("../billing/billingConfig", () => ({ getBillingConfig: async () => ({ arcaAmbiente: mocks.environment, puntoVenta: mocks.point, puntoVentaHomolog: mocks.point, arcaCuit: "00000000000" }) }));
vi.mock("../billing/wsaaClient", () => ({ getTokenAuth: mocks.token }));
vi.mock("../billing/wsfevClient", () => ({ feCAESolicitar: mocks.authorize, feCompConsultar: mocks.consult }));
vi.mock("../auth", () => ({ requireAuth: (req: any, _res: any, next: any) => { req.user = { role: "admin" }; next(); }, requirePermission: () => (_req: any, _res: any, next: any) => next() }));
const suite = process.env.DATABASE_URL ? describe : describe.skip;
const pool = process.env.DATABASE_URL ? new pg.Pool({ connectionString: process.env.DATABASE_URL }) : null;
let emitirFactura: typeof import("../billing/invoiceService").emitirFactura;
let server: http.Server; let base: string;
const originalFetch = global.fetch;
const authorization = { cae: "00000000000000", caeFechaVto: new Date("2026-11-13T15:00:00Z") };
async function fixture(run: (f: any) => Promise<void>) {
  mocks.point = 10000 + Math.floor(Math.random() * 70000);
  const op = randomUUID(), reservation = randomUUID(), requestId = randomUUID();
  const request = { tipoComprobante: "FB", cliente: { razonSocial: "Cliente prueba", condicionIva: "Consumidor Final" }, items: [{ descripcion: "Alojamiento", cantidad: 1, precioUnitario: 100, alicuotaIva: "no_gravado", subtotalNeto: 0, subtotal: 100 }], reservaId: reservation, puntoVentaOverride: mocks.point, creditOperationId: op,
    prefacturaRecovery: { version: 2, payments: [{ reservationId: reservation, paymentRequestId: requestId, amount: "100.00", method: "efectivo", date: "2026-11-03", reference: null, notes: null }], checkoutRequested: true } };
  const data = { ...request, operationId: op, requestSnapshot: request } as any;
  const point = mocks.point;
  try { await run({ op, reservation, requestId, point, data, request }); }
  finally {
    const rows = (await pool!.query("SELECT id FROM sales_invoices WHERE punto_venta=$1", [point])).rows;
    await pool!.query("DELETE FROM audit_logs WHERE entity_type='billing_operation' AND entity_id=$1", [op]);
    await pool!.query("DELETE FROM billing_operations WHERE operation_id=$1 OR invoice_id=ANY($2::int[])", [op, rows.map(row => row.id)]);
    await pool!.query("DELETE FROM sales_invoices WHERE punto_venta=$1", [point]);
    await pool!.query("DELETE FROM invoice_counters WHERE punto_venta=$1", [point]);
  }
}
async function request(path: string, method = "GET") {
  const result = await originalFetch(base + path, { method, headers: { "Content-Type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) });
  return { status: result.status, body: await result.json() as any };
}
async function registeredAdvanceFixture(run: (f: any) => Promise<void>) {
  await fixture(async f => {
    const payment = randomUUID();
    await pool!.query("INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,status,created_at) VALUES($1::text,$1::text,$2,$3,$4,'2026-11-30','2026-12-02','checked_in',now())", [f.reservation, randomUUID(), randomUUID(), randomUUID()]);
    await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1,$2,100,'transferencia','2026-11-29','active')", [payment, f.reservation]);
    const { creditOperationId, prefacturaRecovery, ...base } = f.request;
    f.request = { ...base, paymentId: payment, cashFormaPago: 'transferencia', cashFormaPagoDetalle: [{ method: 'transferencia', amount: 100 }], cliente: { razonSocial: 'Exento de prueba', cuit: '30716944138', condicionIva: 'Exento' } };
    f.data = { ...f.request, operationId: f.op, requestSnapshot: f.request };
    f.payment = payment;
    f.reviewPath = `/api/reservations/${f.reservation}/payments/${payment}/invoice-review`;
    f.correctPath = `/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`;
    f.beforePayment = (await pool!.query('SELECT to_jsonb(p) AS value FROM payments p WHERE id=$1', [payment])).rows;
    f.beforeFinancial = (await pool!.query('SELECT (SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM account_movements) AS account,(SELECT count(*) FROM folio_movements) AS folio')).rows;
    try { await run(f); }
    finally {
      await pool!.query('DELETE FROM payments WHERE id=$1', [payment]);
      await pool!.query('DELETE FROM reservations WHERE id=$1', [f.reservation]);
    }
  });
}
suite("Estabilidad de facturación de Recepción con PostgreSQL y ARCA simulado", () => {
  beforeAll(async () => {
    await pool!.query(BILLING_OPERATION_SCHEMA_SQL);
    await pool!.query("CREATE UNIQUE INDEX IF NOT EXISTS invoice_counters_tipo_comprobante_punto_venta_unique ON invoice_counters(tipo_comprobante,punto_venta)");
    const { SALES_INVOICES_TIPO_PV_NUMERO_UNIQUE_MIGRATION_SQL } = await import("../migrate");
    await pool!.query(SALES_INVOICES_TIPO_PV_NUMERO_UNIQUE_MIGRATION_SQL);
    ({ emitirFactura } = await import("../billing/invoiceService"));
    const { registerReceptionOperationRoutes } = await import("../billing/receptionOperations");
    const { registerAdvanceInvoiceReviewRoute } = await import("../billing/registeredAdvanceInvoiceReview");
    const app = express(); app.use(express.json()); registerReceptionOperationRoutes(app);
    registerAdvanceInvoiceReviewRoute(app);
    server = http.createServer(app); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  }, 60000);
  beforeEach(() => {
    mocks.environment = "homologacion"; mocks.authorize.mockReset().mockResolvedValue(authorization); mocks.consult.mockReset().mockResolvedValue(null); mocks.token.mockReset().mockResolvedValue({ token: "mock", sign: "mock" });
    global.fetch = vi.fn(async (_url, init) => new Response(lastAuthorizedForRequest(0, init), { status: 200 })) as any;
  });
  afterAll(async () => { global.fetch = originalFetch; if (server) await new Promise<void>(resolve => server.close(() => resolve())); await pool?.end(); });

  it('registered advance status is read-only and belongs to one reservation', async () => registeredAdvanceFixture(async f => {
    expect(await request(f.reviewPath)).toMatchObject({status:200,body:{state:'ready',paymentId:f.payment,reservationId:f.reservation}});
    expect((await request(`/api/reservations/${randomUUID()}/payments/${f.payment}/invoice-review`)).status).toBe(404);
    expect(mocks.token).not.toHaveBeenCalled(); expect(mocks.authorize).not.toHaveBeenCalled();
    expect((await pool!.query('SELECT to_jsonb(p) AS value FROM payments p WHERE id=$1',[f.payment])).rows).toEqual(f.beforePayment);
  }));

  it('retires a confirmed rejected registered-advance draft and retains the payment and original ARCA reason', async () => registeredAdvanceFixture(async f => {
    mocks.authorize.mockRejectedValueOnce(Object.assign(new Error('10015: CUIT no registrado en los padrones de AFIP'), {code:'ARCA_AUTHORIZATION_REJECTED'}));
    await expect(emitirFactura(f.data)).rejects.toThrow('10015');
    const draft=(await pool!.query('SELECT id FROM sales_invoices WHERE payment_id=$1',[f.payment])).rows[0];
    await expect(emitirFactura({...f.data,recoveryInvoiceId:draft.id})).rejects.toThrow('10015');
    expect(await request(f.reviewPath)).toMatchObject({status:200,body:{state:'rejected',canVerifyRejection:true,rejection:{code:'10015',environment:'homologacion'}}});
    for (let i=0;i<2;i++) expect(await request(f.correctPath,'POST')).toMatchObject({status:200,body:{corrected:true}});
    expect(await request(f.reviewPath)).toMatchObject({status:200,body:{state:'ready',canVerifyRejection:false,rejection:{code:'10015',environment:'homologacion'}}});
    expect(mocks.consult).toHaveBeenCalledTimes(1);expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect((await pool!.query('SELECT to_jsonb(p) AS value FROM payments p WHERE id=$1',[f.payment])).rows).toEqual(f.beforePayment);
    expect((await pool!.query('SELECT id FROM sales_invoices WHERE payment_id=$1',[f.payment])).rows).toHaveLength(0);
    expect((await pool!.query('SELECT (SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM account_movements) AS account,(SELECT count(*) FROM folio_movements) AS folio')).rows).toEqual(f.beforeFinancial);
    const journal=(await pool!.query('SELECT * FROM billing_operations WHERE operation_id=$1',[f.op])).rows[0];
    expect(journal).toMatchObject({stage:'corrected',invoice_id:null,request_snapshot:{cliente:{cuit:'30716944138',condicionIva:'Exento'},discardedDraft:{payment_id:f.payment}}});
  }));

  it('recovers the same already authorized advance invoice without requesting a second CAE or changing the payment', async () => registeredAdvanceFixture(async f => {
    mocks.authorize.mockRejectedValueOnce(Object.assign(new Error('10015: rechazo informado'),{code:'ARCA_AUTHORIZATION_REJECTED'}));
    await expect(emitirFactura(f.data)).rejects.toThrow();
    const invoice=(await pool!.query('SELECT id FROM sales_invoices WHERE payment_id=$1',[f.payment])).rows[0];
    mocks.consult.mockResolvedValueOnce(authorization);
    expect(await request(f.correctPath,'POST')).toMatchObject({status:200,body:{recovered:true}});
    expect(await request(f.reviewPath)).toMatchObject({status:200,body:{state:'issued',invoice:{id:invoice.id,cae:authorization.cae}}});
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect((await pool!.query('SELECT to_jsonb(p) AS value FROM payments p WHERE id=$1',[f.payment])).rows).toEqual(f.beforePayment);
    expect((await pool!.query('SELECT id FROM sales_invoices WHERE payment_id=$1',[f.payment])).rows).toHaveLength(1);
  }));

  it.each(['unavailable','identity','linked-payment'])('preserves the registered advance draft when verification is unsafe: %s', async condition => registeredAdvanceFixture(async f => {
    mocks.authorize.mockRejectedValueOnce(Object.assign(new Error('10015: CUIT no registrado'),{code:'ARCA_AUTHORIZATION_REJECTED'}));
    await expect(emitirFactura(f.data)).rejects.toThrow();
    const invoice=(await pool!.query('SELECT id FROM sales_invoices WHERE payment_id=$1',[f.payment])).rows[0];
    if(condition==='unavailable') mocks.consult.mockRejectedValueOnce(new Error('ARCA no responde'));
    if(condition==='identity') mocks.environment='produccion';
    if(condition==='linked-payment') await pool!.query('UPDATE payments SET invoice_ref=$1 WHERE id=$2',[JSON.stringify({id:invoice.id}),f.payment]);
    const before=(await pool!.query('SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE id=$1',[invoice.id])).rows;
    expect((await request(f.correctPath,'POST')).status).toBe(condition==='unavailable'?502:409);
    expect((await pool!.query('SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE id=$1',[invoice.id])).rows).toEqual(before);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }));

  it('does not permit a new claim after a payment changed or an uncertain response', async () => registeredAdvanceFixture(async f => {
    mocks.authorize.mockRejectedValueOnce(new Error('Timeout'));
    await expect(emitirFactura(f.data)).rejects.toThrow();
    expect(await request(f.reviewPath)).toMatchObject({status:200,body:{state:'pending',canVerifyRejection:false}});
    await pool!.query("UPDATE payments SET method='efectivo' WHERE id=$1",[f.payment]);
    expect(await request(f.reviewPath)).toMatchObject({status:200,body:{state:'review',canVerifyRejection:false}});
    expect(mocks.consult).not.toHaveBeenCalled();expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }));

  it("un punto inválido no pide token, número, borrador ni autorización", async () => fixture(async f => {
    await expect(emitirFactura({ ...f.data, puntoVentaOverride: f.point + 1 })).rejects.toMatchObject({ code: "BILLING_PREFLIGHT_REJECTED" });
    expect(mocks.token).not.toHaveBeenCalled(); expect(mocks.authorize).not.toHaveBeenCalled();
    expect((await pool!.query("SELECT id FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toHaveLength(0);
    expect((await pool!.query("SELECT id FROM invoice_counters WHERE punto_venta=$1", [f.point])).rows).toHaveLength(0);
  }));

  it('reports an orphan pending authorization before departure without changing it or contacting ARCA',async()=>fixture(async f=>{
    await pool!.query("INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,reserva_id,items) VALUES('FB',$1,1,CURRENT_DATE,'Prueba','Consumidor Final',100,100,'autorizacion_pendiente',$2,'[]')",[f.point,f.reservation]);
    const before=(await pool!.query('SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE reserva_id=$1',[f.reservation])).rows;
    const found=await request(`/api/billing/reservations/${f.reservation}/pending-operation`);
    expect(found).toMatchObject({status:200,body:{pending:null,authorizationPending:true}});
    expect((await pool!.query('SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE reserva_id=$1',[f.reservation])).rows).toEqual(before);
    expect(mocks.token).not.toHaveBeenCalled();expect(mocks.authorize).not.toHaveBeenCalled();expect(mocks.consult).not.toHaveBeenCalled();
  }));

  it("conserva y bloquea una numeración histórica cuyo origen no está acreditado", async () => fixture(async f => {
    await pool!.query("INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,modo_ficticio) VALUES('FB',$1,1,'2026-11-03','Prueba','Consumidor Final',0,100,NULL)", [f.point]);
    const before=(await pool!.query("SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE punto_venta=$1", [f.point])).rows;
    await expect(emitirFactura(f.data)).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT", authorizationRequested: false });
    expect(mocks.authorize).not.toHaveBeenCalled(); expect(mocks.consult).not.toHaveBeenCalled();
    expect((await pool!.query("SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE punto_venta=$1", [f.point])).rows).toEqual(before);
    expect((await pool!.query("SELECT id FROM invoice_counters WHERE punto_venta=$1", [f.point])).rows).toHaveLength(0);
  }));

  it("autoriza el número fiscal sin reemplazar el comprobante histórico ficticio ni el intento original", async () => fixture(async f => {
    const old=(await pool!.query("INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,modo_ficticio) VALUES('FB',$1,1,'2026-11-03','Prueba','Consumidor Final',0,100,true) RETURNING id", [f.point])).rows[0];
    const before=(await pool!.query("SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE id=$1", [old.id])).rows;
    const funds=(await pool!.query("SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM account_movements) AS accounts,(SELECT count(*) FROM folio_movements) AS folios")).rows;
    const issued=await emitirFactura(f.data);
    expect(issued).toMatchObject({tipoComprobante:"FB",puntoVenta:f.point,numero:1,modoFicticio:false,estado:"emitida"});
    expect(issued.id).not.toBe(old.id);
    expect((await emitirFactura(f.data)).id).toBe(issued.id);
    expect(mocks.authorize).toHaveBeenCalledTimes(1); expect(mocks.consult).not.toHaveBeenCalled();
    expect((await pool!.query("SELECT to_jsonb(si) AS value FROM sales_invoices si WHERE id=$1", [old.id])).rows).toEqual(before);
    expect((await pool!.query("SELECT id FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toHaveLength(2);
    expect((await pool!.query("SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM account_movements) AS accounts,(SELECT count(*) FROM folio_movements) AS folios")).rows).toEqual(funds);
    const status=await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/reception-status`);
    expect(status).toMatchObject({status:200,body:{operationId:f.op,stage:"authorized",attempt:{invoiceRequest:{creditOperationId:f.op},payments:f.request.prefacturaRecovery.payments}}});
  }));

  it("conserva el borrador antes de ARCA y recupera una respuesta perdida sin segunda autorización", async () => fixture(async f => {
    mocks.authorize.mockImplementationOnce(async () => {
      const operation = (await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1", [f.op])).rows[0];
      expect(operation.stage).toBe("submitting"); expect(operation.invoice_id).toBeTruthy();
      expect((await pool!.query("SELECT fiscal_identity FROM sales_invoices WHERE id=$1", [operation.invoice_id])).rows[0].fiscal_identity).toMatchObject({ environment: "homologacion", pointOfSale: f.point });
      throw new Error("Respuesta perdida después de autorizar");
    });
    await expect(emitirFactura(f.data)).rejects.toThrow("Respuesta perdida");
    expect((await pool!.query("SELECT stage FROM billing_operations WHERE operation_id=$1", [f.op])).rows[0].stage).toBe("uncertain");
    mocks.consult.mockResolvedValueOnce(authorization);
    const result = await emitirFactura(f.data);
    expect(result.cae).toBe(authorization.cae); expect(mocks.authorize).toHaveBeenCalledTimes(1); expect(mocks.consult).toHaveBeenCalledTimes(1);
    expect((await pool!.query("SELECT id FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toHaveLength(1);
    expect((await request(`/api/billing/reservations/${f.reservation}/pending-operation`)).body.pending.attempt.invoiceRequest.creditOperationId).toBe(f.op);
  }));

  it("doble clic y reintento producen una sola factura", async () => fixture(async f => {
    mocks.authorize.mockImplementationOnce(async () => { await new Promise(resolve => setTimeout(resolve, 40)); return authorization; });
    const results = await Promise.allSettled([emitirFactura(f.data), emitirFactura(f.data)]);
    expect(results.some(result => result.status === "fulfilled")).toBe(true);
    await emitirFactura(f.data);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect((await pool!.query("SELECT id FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toHaveLength(1);
  }));

  it("recupera una salida pendiente desde otra sesión sin resucitarla después de reabrir la estadía", async () => fixture(async f => {
    await pool!.query("INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,status,created_at) VALUES($1::text,$1::text,$2,$3,$4,'2026-11-24','2026-11-25','checked_in',now())", [f.reservation,randomUUID(),randomUUID(),randomUUID()]);
    try {
      const snapshot={...f.request,prefacturaRecovery:{version:2,payments:[],checkoutRequested:true}};
      await emitirFactura({...f.data,requestSnapshot:snapshot});
      const found=await request(`/api/billing/reservations/${f.reservation}/pending-operation`);
      expect(found.status).toBe(200);
      expect(found.body.pending).toMatchObject({operationId:f.op,financiallyComplete:true,recoveryComplete:false});
      await pool!.query("UPDATE reservations SET status='checked_out',checked_out_at=now()+interval '1 second' WHERE id=$1",[f.reservation]);
      expect((await request(`/api/billing/reservations/${f.reservation}/pending-operation`)).body.pending).toBeNull();
      // The real reversal clears checked_out_at; its durable changelog must
      // still prevent recovery from silently closing that stay again.
      await pool!.query("UPDATE reservations SET status='checked_in',checked_out_at=NULL WHERE id=$1",[f.reservation]);
      await pool!.query("INSERT INTO reservation_changelog(reservation_id,tipo,descripcion) VALUES($1,'undo_checkout','Synthetic reversal fixture')",[f.reservation]);
      expect((await request(`/api/billing/reservations/${f.reservation}/pending-operation`)).body.pending).toBeNull();
      expect((await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/reception-status`)).body)
        .toMatchObject({recoveryComplete:true,departureReopened:true});
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
    } finally {
      await pool!.query('DELETE FROM reservation_changelog WHERE reservation_id=$1',[f.reservation]);
      await pool!.query('DELETE FROM reservations WHERE id=$1',[f.reservation]);
    }
  }));

  it("no reutiliza la operación con otros datos ni con otro ambiente", async () => fixture(async f => {
    await emitirFactura(f.data);
    await expect(emitirFactura({ ...f.data, requestSnapshot: { ...f.request, cliente: { razonSocial: "Otro" } } })).rejects.toMatchObject({ code: "BILLING_OPERATION_MISMATCH" });
    mocks.environment = "produccion";
    await expect(emitirFactura(f.data)).rejects.toMatchObject({ code: "BILLING_IDENTITY_CHANGED" });
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }));

  it("la corrección de un intento que no salió a ARCA es explícita y no emite ni cobra", async () => fixture(async f => {
    await expect(emitirFactura({ ...f.data, puntoVentaOverride: f.point + 1 })).rejects.toThrow();
    const status = await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/reception-status`);
    expect(status.body.safeToCorrect).toBe(true);
    expect((await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`, "POST")).body.corrected).toBe(true);
    expect(mocks.authorize).not.toHaveBeenCalled(); expect(mocks.consult).not.toHaveBeenCalled();
    expect((await request(`/api/billing/reservations/${f.reservation}/pending-operation`)).body.pending).toBeNull();
  }));

  it("un rechazo confirmado solo se corrige después de consultar ARCA y conserva evidencia", async () => fixture(async f => {
    mocks.authorize.mockRejectedValueOnce(Object.assign(new Error("Rechazo confirmado"), { code: "ARCA_AUTHORIZATION_REJECTED", statusCode: 400 }));
    await expect(emitirFactura(f.data)).rejects.toThrow("Rechazo confirmado");
    await expect(emitirFactura(f.data)).rejects.toMatchObject({ code: "BILLING_CORRECTION_REQUIRED" });
    const corrected = await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`, "POST");
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200); expect(mocks.consult).toHaveBeenCalledTimes(1); expect(mocks.authorize).toHaveBeenCalledTimes(1);
    const journal = (await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1", [f.op])).rows[0];
    expect(journal.stage).toBe("corrected"); expect(journal.request_snapshot.discardedDraft.estado).toBe("autorizacion_pendiente");
    expect((await pool!.query("SELECT id FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toHaveLength(0);
  }));

  it("no descarta incertidumbre, autorización confirmada ni un intento histórico desconocido", async () => fixture(async f => {
    mocks.authorize.mockRejectedValueOnce(new Error("Timeout")); await expect(emitirFactura(f.data)).rejects.toThrow();
    expect((await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`, "POST")).status).toBe(409);
    expect((await request(`/api/billing/reservations/${f.reservation}/operations/${randomUUID()}/reception-status`)).body.safeToCorrect).toBe(false);
    expect(mocks.consult).not.toHaveBeenCalled();
  }));

  it("si la verificación encuentra un CAE coincidente, recupera la factura y conserva el intento", async () => fixture(async f => {
    mocks.authorize.mockRejectedValueOnce(Object.assign(new Error("Rechazo informado"), { code: "ARCA_AUTHORIZATION_REJECTED", statusCode: 400 }));
    await expect(emitirFactura(f.data)).rejects.toThrow();
    const original = (await pool!.query("SELECT invoice_id FROM billing_operations WHERE operation_id=$1", [f.op])).rows[0].invoice_id;
    mocks.consult.mockResolvedValueOnce(authorization);
    const result = await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`, "POST");
    expect(result.status).toBe(200); expect(result.body).toMatchObject({ recovered: true });
    expect((await pool!.query("SELECT id,estado,cae FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toEqual([{ id: original, estado: "emitida", cae: authorization.cae }]);
    expect((await pool!.query("SELECT stage FROM billing_operations WHERE operation_id=$1", [f.op])).rows[0].stage).toBe("authorized");
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }));

  it("una respuesta de consulta contradictoria conserva borrador y operación", async () => fixture(async f => {
    mocks.authorize.mockRejectedValueOnce(Object.assign(new Error("Rechazo informado"), { code: "ARCA_AUTHORIZATION_REJECTED", statusCode: 400 }));
    await expect(emitirFactura(f.data)).rejects.toThrow();
    mocks.consult.mockRejectedValueOnce(new Error("ARCA: el comprobante consultado no coincide"));
    expect((await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`, "POST")).status).toBe(502);
    expect((await pool!.query("SELECT estado FROM sales_invoices WHERE punto_venta=$1", [f.point])).rows).toEqual([{ estado: "autorizacion_pendiente" }]);
    expect((await pool!.query("SELECT stage FROM billing_operations WHERE operation_id=$1", [f.op])).rows[0].stage).toBe("rejected");
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }));
  it.each(["conciliada", null])("closes only the stale cancelled CC intent, retaining invoice100, its NC and replacement125 (NC status %s)", async ncStatus => fixture(async f => {
    const requestSnapshot = { ...f.request, cashFormaPago: "cuenta_corriente", reservationSettlementMethod: "cuenta_corriente", prefacturaRecovery: { version: 2, payments: [], checkoutRequested: true } };
    const issued = await emitirFactura({ ...f.data, requestSnapshot });
    const id = Number(issued.id);
    await pool!.query("UPDATE sales_invoices SET estado='anulada',monto_acreditado=monto_total WHERE id=$1",[id]);
    await pool!.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,reserva_id,nota_credito_id,reconciliation_status) VALUES('NCB',$1,100,CURRENT_DATE,'Cancel fixture','Consumidor Final',100,100,'emitida',$2,$3,$4),('FB',$1,125,CURRENT_DATE,'Replacement fixture','Consumidor Final',100,100,'emitida',$2,NULL,'conciliada')`,[f.point,f.reservation,id,ncStatus]);
    const before=(await pool!.query("SELECT * FROM sales_invoices WHERE punto_venta=$1 ORDER BY id",[f.point])).rows;
    const status=await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/reception-status`);
    expect(status.body).toMatchObject({ stage: "cancelled", canCloseCancelled: true, safeToCorrect: false, invoice: null });
    const originalJournal=(await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1",[f.op])).rows[0];
    for(let i=0;i<2;i++) {
      const closed=await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`,"POST");
      expect(closed.status,JSON.stringify(closed.body)).toBe(200);
      expect(closed.body).toMatchObject({ corrected: true, closedCancelled: true });
    }
    expect((await request(`/api/billing/reservations/${f.reservation}/pending-operation`)).body.pending).toBeNull();
    expect((await pool!.query("SELECT * FROM sales_invoices WHERE punto_venta=$1 ORDER BY id",[f.point])).rows).toEqual(before);
    const journal=(await pool!.query("SELECT * FROM billing_operations WHERE operation_id=$1",[f.op])).rows[0];
    expect(journal).toMatchObject({ stage: "corrected", error_code: "BILLING_CANCELLED_OPERATION_CLOSED", invoice_id: id, payload_hash: originalJournal.payload_hash, request_snapshot: originalJournal.request_snapshot });
    expect((await pool!.query("SELECT id FROM audit_logs WHERE entity_type='billing_operation' AND entity_id=$1",[f.op])).rows).toHaveLength(1);
    expect((await pool!.query("SELECT id FROM payments WHERE reservation_id=$1",[f.reservation])).rows).toHaveLength(0);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);expect(mocks.consult).not.toHaveBeenCalled();
  }));

  it.each(["pending_nc", "partial_nc", "new_money"])("does not close a cancelled operation with unresolved evidence: %s", async condition => fixture(async f => {
    const snapshot={...f.request,cashFormaPago:"cuenta_corriente",prefacturaRecovery:{...f.request.prefacturaRecovery,payments:condition==='new_money'?f.request.prefacturaRecovery.payments:[]}};
    const issued=await emitirFactura({...f.data,requestSnapshot:snapshot});
    await pool!.query("UPDATE sales_invoices SET estado='anulada',monto_acreditado=monto_total WHERE id=$1",[issued.id]);
    await pool!.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,reserva_id,nota_credito_id,reconciliation_status) VALUES('NCB',$1,100,CURRENT_DATE,'Cancel fixture','Consumidor Final',100,$2,'emitida',$3,$4,$5)`,[f.point,condition==='partial_nc'?50:100,f.reservation,issued.id,condition==='pending_nc'?'pendiente':'conciliada']);
    expect((await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/reception-status`)).body.canCloseCancelled).toBe(false);
    expect((await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`,"POST")).status).toBe(409);
    expect((await pool!.query("SELECT stage FROM billing_operations WHERE operation_id=$1",[f.op])).rows[0].stage).toBe('authorized');
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  }));

  it("retires a fully completed legacy CC attempt after cancellation without requiring an invented NC or touching its ledger", async () => fixture(async f => {
    const snapshot={...f.request,cashFormaPago:"cuenta_corriente",prefacturaRecovery:{version:2,payments:[],checkoutRequested:true}};
    const issued=await emitirFactura({...f.data,requestSnapshot:snapshot});
    const intent={operationId:f.op,status:"completed",payments:[],invoiceTotal:100,settlement:{status:"completed",destination:"cuenta_corriente",amount:100}};
    await pool!.query("UPDATE sales_invoices SET estado='anulada',monto_acreditado=monto_total,reconciliation_status=NULL,credit_reapplication_intent=$2::jsonb WHERE id=$1",[issued.id,JSON.stringify(intent)]);
    const before=(await pool!.query("SELECT * FROM sales_invoices WHERE id=$1",[issued.id])).rows[0];
    expect((await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/reception-status`)).body.canCloseCancelled).toBe(true);
    const closed=await request(`/api/billing/reservations/${f.reservation}/operations/${f.op}/correct-reception`,"POST");
    expect(closed.status,JSON.stringify(closed.body)).toBe(200);expect(closed.body.closedCancelled).toBe(true);
    expect((await pool!.query("SELECT * FROM sales_invoices WHERE id=$1",[issued.id])).rows[0]).toEqual(before);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);expect(mocks.consult).not.toHaveBeenCalled();
  }));

});
