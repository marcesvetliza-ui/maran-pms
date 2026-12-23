import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { pool } from '../db';
import { ensureChannexAriSchema } from '../channex/ariSchema';
import { ensureChannexInboundSchema } from '../channex/inboundSchema';
import { registerBillingRoutes } from '../billing/routes';
import { registerReservationsRoutes } from '../routes/reservations';
import { loadRolePermissionsCache } from '../permissions';
import * as vatService from '../billing/tourismVat';

const socket = process.env.OTA_VAT_ISOLATED_SOCKET;
if (process.env.OTA_VAT_ISOLATED_TEST !== '1' || !socket?.startsWith('/tmp/ota-vat-isolated.') ||
    process.env.DATABASE_URL !== `postgresql://runner@localhost:55463/ota_vat_synthetic?host=${socket}`)
  throw Error('Ejecutar únicamente con script/test-ota-vat-isolated.mts; nunca con una base operativa.');
vi.mock('../billing/billingConfig', async original => {
  const module = await original<typeof import('../billing/billingConfig')>();
  return { ...module, getBillingConfig: async () => ({ ...(await module.getBillingConfig()), modoArca: false, arcaAmbiente: 'ficticio' }) };
});

let server: Server, base: string;
const connection = randomUUID();
const typeId = randomUUID(), roomId = randomUUID(), guestId = randomUUID();
const request = async (method: string, path: string, body?: any) => {
  const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() as any };
};
beforeAll(async () => {
  await ensureChannexAriSchema(pool);
  await ensureChannexInboundSchema(pool);
  await pool.query(`INSERT INTO channex_connections(id,label,environment,channex_property_id,base_url,is_active,created_at)
    VALUES($1,'Ensayo IVA','test','synthetic-iva','https://staging.channex.io/api/v1',false,now())`, [connection]);
  await pool.query("INSERT INTO room_types(id,code,name,base_occupancy,max_occupancy) VALUES($1,'IVA','Ensayo IVA',2,2)", [typeId]);
  await pool.query("INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES($1,'IVA-SYN',$2,1,'occupied')", [roomId, typeId]);
  await pool.query("INSERT INTO guests(id,first_name,last_name,document_type,document_number,nationality,nationality_code) VALUES($1,'Huésped','Sintético','passport','SYNTHETIC','Brasil','BRA')", [guestId]);
  await loadRolePermissionsCache();
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'ota-iva-lab', username: 'ota-iva-lab', fullName: 'Recepción sintética', role: 'admin' } as any; req.isAuthenticated = (() => true) as typeof req.isAuthenticated; next(); });
  registerReservationsRoutes(app); registerBillingRoutes(app);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  await pool.end();
});

async function booking(gross: number, vat: number | null) {
  const id = randomUUID(), revision = randomUUID();
  const nights = [{ date: '2027-02-26', rateCents: Math.round(gross * 100), discountCents: 0 }];
  await pool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,total_room_amount,status,source,pricing_scheme,nightly_pricing,created_at)
    VALUES($1,$2,$3,$4,$5,'2027-02-26','2027-02-27',$6,'checked_in','ota','nightly_v1',$7,now())`,
    [id, `IVA-${id}`, guestId, typeId, roomId, gross.toFixed(2), JSON.stringify(nights)]);
  await pool.query("INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1,$2,$3,'efectivo','2027-02-26','active')", [randomUUID(), id, (gross - (vat || 0)).toFixed(2)]);
  const payload = { id: revision, attributes: { property_id: 'synthetic-iva', booking_id: id, ota_name: 'Booking.com', status: 'new',
    arrival_date: '2027-02-26', departure_date: '2027-02-27', currency: 'ARS', amount: gross.toFixed(2),
    rooms: [{ booking_room_id: id, amount: gross.toFixed(2), days: { '2027-02-26': (gross - (vat || 0)).toFixed(2) },
      taxes: vat === null ? [] : [{ type: 'Value Added Tax (VAT)', is_inclusive: false, total_price: vat.toFixed(2) }] }] } };
  await pool.query("INSERT INTO channex_inbound_revisions(connection_id,revision_id,payload,payload_hash,booking_id,status) VALUES($1,$2,$3,'synthetic',$4,'applied')", [connection, revision, JSON.stringify(payload), id]);
  await pool.query(`INSERT INTO channex_inbound_settlements(connection_id,revision_id,remote_room_id,reservation_id,source_currency,source_total,source_nights,exchange_rate,settlement_total,settlement_nights)
    VALUES($1,$2,$3::text,$3::varchar,'ARS',$4,$5,1,$4,$5)`, [connection, revision, id, gross.toFixed(2), JSON.stringify(nights)]);
  return id;
}
const invoiceBody = (id: string, amount: number, extra: any = {}) => ({
  tipoComprobante: 'FT', reservaId: id,
  cliente: { razonSocial: 'Huésped Sintético', dni: 'SYNTHETIC', documentType: 'passport', condicionIva: 'no_categorizado' },
  items: [{ descripcion: 'Alojamiento', cantidad: 1, precioUnitario: amount, alicuotaIva: 'no_gravado', subtotalNeto: 0, subtotal: amount }],
  sourceChargeIds: ['accommodation'], sourceChargeAmounts: { accommodation: amount },
  cashFormaPago: 'efectivo', cashFormaPagoDetalle: [{ method: 'efectivo', amount }],
  folioContext: { billingTarget: 'guest', nationality: 'Brasil', nationalityCode: 'BRA', hasAccommodation: true }, ...extra,
});

it('IVA informado: factura, saldo y NC parciales conservan los importes exactos', async () => {
  const id = await booking(85.18, 14.78);
  const before = await request('GET', `/api/reservations/${id}/folio`);
  expect(before.body.tourismVat).toMatchObject({ status: 'reported', sources: { accommodation: { vatCents: 1478 } } });
  const emitted = await request('POST', '/api/billing/invoices', invoiceBody(id, 70.4));
  expect(emitted.status, JSON.stringify(emitted.body)).toBe(201);
  expect(Number(emitted.body.montoTotal)).toBe(70.4);
  const stored = (await pool.query('SELECT * FROM sales_invoices WHERE id=$1', [emitted.body.id])).rows[0];
  expect(stored.items[0].tourismVat.sources.accommodation).toEqual({ grossCents: 8518, netCents: 7040, waivedCents: 1478 });
  expect((await request('GET', `/api/reservations/${id}/folio`)).body.balance).toBe(0);
  const duplicateVat = await request('POST', '/api/billing/invoices', invoiceBody(id, 14.78, { tipoComprobante: 'FB' }));
  expect(duplicateVat.status).toBe(409);
  for (const amount of [35.2, 35.2]) {
    const nc = await request('POST', `/api/billing/invoices/${emitted.body.id}/nota-credito`, { items: [{ sourceId: 'accommodation', amount }], motivo: 'Ensayo parcial' });
    expect(nc.status, JSON.stringify(nc.body)).toBe(201);
  }
  const waivers = (await pool.query("SELECT amount FROM charges WHERE reservation_id=$1 AND description LIKE '%[ft-nc:%'", [id])).rows;
  expect(waivers.map(row => Number(row.amount))).toEqual([7.39, 7.39]);
  expect(Math.round((await request('GET', `/api/reservations/${id}/folio`)).body.balance * 100)).toBe(1478);
});
it('IVA cero: rechaza el doble descuento y no inventa reintegros ni reversiones', async () => {
  const id = await booking(187.76, 0);
  const wrong = await request('POST', '/api/billing/invoices', invoiceBody(id, 155.17));
  expect(wrong.status).toBe(409);
  const wrongPair = await request('POST', '/api/billing/invoices', invoiceBody(id, 155.17, { tourismVatGrossAmounts: { accommodation: 187.76 } }));
  expect(wrongPair.status).toBe(409);
  expect((await pool.query('SELECT count(*) FROM sales_invoices WHERE reserva_id=$1', [id])).rows[0].count).toBe('0');
  const emitted = await request('POST', '/api/billing/invoices', invoiceBody(id, 187.76));
  expect(emitted.status, JSON.stringify(emitted.body)).toBe(201);
  expect((await request('GET', `/api/reservations/${id}/folio`)).body.balance).toBe(0);
  const nc = await request('POST', `/api/billing/invoices/${emitted.body.id}/nota-credito`, { motivo: 'Ensayo sin IVA' });
  expect(nc.status, JSON.stringify(nc.body)).toBe(201);
  const adjustments = (await pool.query("SELECT amount FROM charges WHERE reservation_id=$1 AND (description LIKE '%[ft:%' OR description LIKE '%[ft-nc:%')", [id])).rows;
  expect(adjustments).toEqual([]);
  expect((await request('GET', `/api/reservations/${id}/folio`)).body.balance).toBe(0);
});
it('sin desglose: exige confirmación, ignora evidencia fabricada y conserva la decisión auditada', async () => {
  const id = await booking(187.76, null);
  const invented = invoiceBody(id, 155.17);
  (invented.items[0] as any).tourismVat = { version: 1, sources: { accommodation: { grossCents: 18776, netCents: 15517, waivedCents: 3259 } } };
  const denied = await request('POST', '/api/billing/invoices', invented);
  expect(denied.status).toBe(409);
  const emitted = await request('POST', '/api/billing/invoices', invoiceBody(id, 187.76, {
    tourismVatConfirmation: { treatment: 'already_net', reason: 'Verificado en extranet de prueba' },
  }));
  expect(emitted.status, JSON.stringify(emitted.body)).toBe(201);
  const stored = (await pool.query('SELECT items FROM sales_invoices WHERE id=$1', [emitted.body.id])).rows[0];
  expect(stored.items[0].tourismVat).toMatchObject({ actor: 'ota-iva-lab', basis: 'confirmed',
    confirmation: { treatment: 'already_net', reason: 'Verificado en extranet de prueba' }, sources: { accommodation: { waivedCents: 0 } } });
  expect((await request('GET', `/api/reservations/${id}/folio`)).body.balance).toBe(0);
});
it('reintentar la operación recuperable conserva la factura y no duplica cobros ni reintegro', async () => {
  const id = await booking(85.18, 14.78);
  const payment = (await pool.query('SELECT id FROM payments WHERE reservation_id=$1', [id])).rows[0];
  const body = invoiceBody(id, 70.4, { creditOperationId: randomUUID(), ordinaryAdvanceApplications: [{ paymentId: payment.id, amount: 70.4 }], creditReapplications: [] });
  const first = await request('POST', '/api/billing/invoices', body);
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const second = await request('POST', '/api/billing/invoices', body);
  expect(second.status, JSON.stringify(second.body)).toBe(201);
  expect(second.body.id).toBe(first.body.id);
  expect((await pool.query('SELECT count(*) FROM sales_invoices WHERE reserva_id=$1', [id])).rows[0].count).toBe('1');
  expect((await pool.query('SELECT count(*) FROM payments WHERE reservation_id=$1', [id])).rows[0].count).toBe('1');
  expect((await pool.query("SELECT count(*) FROM charges WHERE reservation_id=$1 AND description LIKE '%[ft:%'", [id])).rows[0].count).toBe('1');
  expect((await request('GET', `/api/reservations/${id}/folio`)).body.balance).toBe(0);
});
it('recupera el ajuste si el proceso falla después de autorizar y antes de conciliar el folio', async () => {
  const id = await booking(85.18, 14.78);
  const payment = (await pool.query('SELECT id FROM payments WHERE reservation_id=$1', [id])).rows[0];
  const body = invoiceBody(id, 70.4, { creditOperationId: randomUUID(), ordinaryAdvanceApplications: [{ paymentId: payment.id, amount: 70.4 }], creditReapplications: [] });
  const interruption = vi.spyOn(vatService, 'applyTourismVatWaiver').mockRejectedValueOnce(new Error('Interrupción sintética después de emitir'));
  const first = await request('POST', '/api/billing/invoices', body);
  interruption.mockRestore();
  expect(first.status).toBe(500);
  const original = (await pool.query('SELECT id,estado FROM sales_invoices WHERE reserva_id=$1', [id])).rows;
  expect(original).toHaveLength(1); expect(original[0].estado).toBe('emitida');
  const recovered = await request('POST', '/api/billing/invoices', body);
  expect(recovered.status, JSON.stringify(recovered.body)).toBe(201);
  expect(Number(recovered.body.id)).toBe(Number(original[0].id));
  expect((await request('GET', `/api/reservations/${id}/folio`)).body.balance).toBe(0);
  expect((await pool.query('SELECT count(*) FROM sales_invoices WHERE reserva_id=$1', [id])).rows[0].count).toBe('1');
  expect((await pool.query("SELECT count(*) FROM charges WHERE reservation_id=$1 AND description LIKE '%[ft:%'", [id])).rows[0].count).toBe('1');
});
it('dos facturas parciales retiran el IVA una sola vez, sin consumir el saldo completo en la primera', async () => {
  const id = await booking(85.18, 14.78);
  await pool.query('UPDATE payments SET amount=35.20 WHERE reservation_id=$1', [id]);
  const partial = invoiceBody(id, 35.2, { tourismVatGrossAmounts: { accommodation: 42.59 } });
  const first = await request('POST', '/api/billing/invoices', partial);
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const stored = (await pool.query('SELECT items FROM sales_invoices WHERE id=$1', [first.body.id])).rows[0];
  expect(stored.items[0].tourismVat.sources.accommodation).toEqual({ grossCents: 4259, netCents: 3520, waivedCents: 739 });
  await pool.query("INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1,$2,35.20,'efectivo','2027-02-26','active')", [randomUUID(), id]);
  const second = await request('POST', '/api/billing/invoices', partial);
  expect(second.status, JSON.stringify(second.body)).toBe(201);
  const charges = (await pool.query("SELECT amount FROM charges WHERE reservation_id=$1 AND description LIKE '%[ft:%'", [id])).rows;
  expect(charges.map(c => Number(c.amount))).toEqual([-7.39, -7.39]);
  expect((await request('GET', `/api/reservations/${id}/folio`)).body.balance).toBe(0);
});
