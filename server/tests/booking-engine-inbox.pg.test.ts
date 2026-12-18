import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../permissions', () => ({ hasPermission: (role: string, key: string) => ['admin', 'reception'].includes(role) && ['sidebar:/admin/booking-engine', 'sidebar:/reservations'].includes(key) }));
const mail = vi.hoisted(() => ({ send: vi.fn(), ready: vi.fn() }));
vi.mock('../email-service', () => ({ birthdayEmailReadiness: mail.ready, sendBookingEngineEmail: mail.send }));
import { pool } from '../db';
import { registerPublicBookingRoutes } from '../routes/publicBooking';
import { ensureBookingEngineSchema } from '../bookingEngineSchema';
import { ensureChannexAriSchema } from '../channex/ariSchema';
import { registerReservationsRoutes } from '../routes/reservations';
import { deliverNextBookingMessage } from '../bookingCommunications';

const enabled = process.env.ALLOW_DESTRUCTIVE_PG_TESTS === 'true' && !!process.env.DATABASE_URL;
describe.skipIf(!enabled)('booking engine permanent inbox · real PostgreSQL', () => {
  const type = randomUUID(), upgrade = randomUUID(), plan = randomUUID(), connection = randomUUID(), actor = randomUUID();
  const rooms = [randomUUID(), randomUUID(), randomUUID()], otherRoom = randomUUID();
  const emails = new Set<string>(), reservationIds = new Set<string>(), receiptIds = new Set<string>(), guestIds = new Set<string>();
  let server: Server, base: string, previousEnabled: boolean, previousSource: string | null;
  let previousCommunications: any;
  const stay = { checkIn: '2091-01-02', checkOut: '2091-01-05', adults: 2 };
  const request = (email: string) => ({ ...stay, roomTypeId: type, ratePlanId: plan, expectedTotalAmount: 1500, firstName: 'Ana', lastName: 'Solicitud original', email, phone: '555-123', notes: 'Enviar factura por email', bedPreference: 'Matrimonial' });
  const get = (path: string) => fetch(base + '/api/admin/booking-engine/' + path, { headers: { 'x-role': 'reception' } });
  const post = (path: string, body: unknown = {}, role = 'reception') => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-role': role }, body: JSON.stringify(body) });
  async function confirm(email = `${randomUUID()}@synthetic.invalid`) {
    emails.add(email);
    const response = await post('/api/public/booking/confirm', request(email));
    const body = await response.json(); expect(response.status, JSON.stringify(body)).toBe(200);
    const saved = (await pool.query('SELECT * FROM reservations WHERE reservation_code=$1', [body.reservationCode])).rows[0];
    reservationIds.add(saved.id); guestIds.add(saved.guest_id);
    const receipt = (await pool.query('SELECT * FROM booking_engine_receipts WHERE reservation_id=$1', [saved.id])).rows[0];
    receiptIds.add(receipt.id); return { saved, receipt, key: `receipt:${receipt.id}`, managePath: new URL(body.manageUrl).pathname.replace('/reservar/gestionar/', '/api/public/booking/manage/') };
  }
  async function cleanup() {
    if (reservationIds.size) {
      const ids = [...reservationIds];
      await pool.query('DELETE FROM account_movements WHERE reservation_id=ANY($1::varchar[])', [ids]);
      await pool.query('DELETE FROM charges WHERE reservation_id=ANY($1::varchar[])', [ids]);
      await pool.query('DELETE FROM payments WHERE reservation_id=ANY($1::varchar[])', [ids]);
      await pool.query('DELETE FROM sales_invoices WHERE reserva_id=ANY($1::varchar[])', [ids]);
      await pool.query('DELETE FROM reservation_changelog WHERE reservation_id=ANY($1::varchar[])', [ids]);
      await pool.query('DELETE FROM audit_logs WHERE entity_id=ANY($1::varchar[])', [ids]);
      await pool.query('DELETE FROM cancelled_reservation_logs WHERE reservation_id=ANY($1::varchar[])', [ids]);
      await pool.query("DELETE FROM folios WHERE entity_type='reservation' AND entity_id=ANY($1::varchar[])", [ids]);
      await pool.query('DELETE FROM booking_engine_receipts WHERE id=ANY($1::uuid[])', [[...receiptIds]]);
      await pool.query('DELETE FROM reservations WHERE id=ANY($1::varchar[])', [ids]);
    }
    for (const id of guestIds) await pool.query('DELETE FROM guests WHERE id=$1', [id]);
    for (const email of emails) await pool.query('DELETE FROM guests WHERE email=$1', [email]);
    reservationIds.clear(); receiptIds.clear(); guestIds.clear(); emails.clear();
  }
  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL!);
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/test/i.test(target.pathname)) throw Error('Local disposable test database required');
    await ensureBookingEngineSchema(); await ensureBookingEngineSchema(); await ensureChannexAriSchema(pool);
    previousCommunications = (await pool.query('SELECT * FROM booking_engine_communications')).rows[0];
    previousEnabled = (await pool.query('SELECT enabled FROM booking_engine_sales')).rows[0].enabled;
    previousSource = (await pool.query('SELECT connection_id FROM booking_engine_ota_source')).rows[0].connection_id;
    await pool.query("INSERT INTO system_users(id,username,password,email,full_name,role,created_at) VALUES($1::text,$1,'unused',$2,'Recepción de prueba','admin',now())", [actor, `${actor}@synthetic.invalid`]);
    await pool.query("INSERT INTO room_types(id,code,name,base_occupancy,max_occupancy,show_in_booking) VALUES($1::text,$1,'Ejecutiva original',2,4,true),($2::text,$2,'Premium actual',2,4,false)", [type, upgrade]);
    for (const [index, id] of rooms.entries()) await pool.query("INSERT INTO rooms(id,room_number,room_type_id,floor,status,is_active,is_virtual) VALUES($1,$2,$3,1,'available',true,false)", [id, `INBOX-${index}`, type]);
    await pool.query("INSERT INTO rooms(id,room_number,room_type_id,floor,status,is_active,is_virtual) VALUES($1,'INBOX-UPGRADE',$2,1,'available',true,false)", [otherRoom, upgrade]);
    await pool.query("INSERT INTO rate_plans(id,name,room_type_id,base_rate,rate_2pax,currency) VALUES($1,'Web original',$2,500,500,'ARS')", [plan, type]);
    await pool.query('INSERT INTO booking_engine_configs(room_type_id,rate_plan_id) VALUES($1,$2)', [type, plan]);
    await pool.query("INSERT INTO channex_connections(id,label,environment,channex_property_id,base_url,is_active,created_at) VALUES($1::text,'Synthetic inbox source','real',$1,'https://app.channex.io/api/v1',false,now())", [connection]);
    await pool.query("INSERT INTO channex_ari_settings(connection_id,enabled,floor,currency) VALUES($1,false,1,'ARS')", [connection]);
    await pool.query("INSERT INTO channex_room_type_mappings(connection_id,channex_room_type_id,channex_room_type_title,room_type_id,room_ids,created_at) VALUES($1,'inbox-type','Inbox type',$2,$3,now())", [connection, type, rooms]);
    await pool.query("INSERT INTO channex_rate_plan_mappings(connection_id,channex_room_type_id,channex_rate_plan_id,channex_rate_plan_title,rate_plan_id,sell_mode,rate_mode,created_at) VALUES($1,'inbox-type','inbox-plan','Inbox plan',$2,'per_room','manual',now())", [connection, plan]);
    await pool.query('UPDATE booking_engine_ota_source SET connection_id=$1', [connection]);
    await pool.query('UPDATE booking_engine_sales SET enabled=true');
    const app = express(); app.use(express.json());
    app.use((req: any, _res, next) => { req.user = { id: actor, role: req.headers['x-role'], fullName: 'Recepción de prueba' }; req.isAuthenticated = () => !!req.headers['x-role']; next(); });
    registerPublicBookingRoutes(app); registerReservationsRoutes(app); server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve)); base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  beforeEach(cleanup);
  beforeEach(async () => {
    mail.send.mockReset().mockResolvedValue({ status: 'sent', providerId: 'synthetic-provider' });
    mail.ready.mockReset().mockResolvedValue({ ok: true });
    await pool.query("UPDATE booking_engine_communications SET cancellation_mode='request',notify_hotel=true,notify_guest=true,hotel_email='reservas@maran.com.ar'");
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await cleanup();
    await pool.query('UPDATE booking_engine_communications SET hotel_email=$1,notify_hotel=$2,notify_guest=$3,cancellation_mode=$4',
      [previousCommunications.hotel_email, previousCommunications.notify_hotel, previousCommunications.notify_guest, previousCommunications.cancellation_mode]);
    await pool.query('UPDATE booking_engine_sales SET enabled=$1', [previousEnabled]);
    await pool.query('UPDATE booking_engine_ota_source SET connection_id=$1', [previousSource]);
    await pool.query('DELETE FROM channex_connections WHERE id=$1', [connection]);
    await pool.query('DELETE FROM booking_engine_configs WHERE room_type_id=$1', [type]);
    await pool.query('DELETE FROM rooms WHERE room_type_id=ANY($1::varchar[])', [[type, upgrade]]);
    await pool.query('DELETE FROM rate_plans WHERE id=$1', [plan]);
    await pool.query('DELETE FROM room_types WHERE id=ANY($1::varchar[])', [[type, upgrade]]);
    await pool.query('DELETE FROM system_users WHERE id=$1', [actor]); await pool.end();
  });
  it('keeps original guest data and the full total after assignment, upgrade and later PMS changes', async () => {
    const email = `${randomUUID()}@synthetic.invalid`, id = randomUUID(); emails.add(email); guestIds.add(id);
    await pool.query("INSERT INTO guests(id,first_name,last_name,email) VALUES($1,'Perfil guardado','Sin modificar',$2)", [id, email]);
    const beforeMoney = (await pool.query('SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM sales_invoices) AS invoices')).rows;
    const { saved, receipt, key } = await confirm(email);
    expect(receipt.original_request).toMatchObject({ guest: { firstName: 'Ana', email }, totalAmount: '1500.00', notes: 'Enviar factura por email' });
    let inbox = await (await get('inbox')).json(); expect(inbox.items.find((row: any) => row.reservationId === saved.id)).toMatchObject({ classification: 'pending', totalAmount: '1500.00', receivedAmount: '1500.00' });
    expect((await (await get('reservations')).json()).find((row: any) => row.id === saved.id).total_amount).toBe('1500.00');
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/assign`, { roomId: otherRoom })).status).toBe(200);
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/assign`, { roomId: otherRoom })).status).toBe(200);
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/reject`)).status).toBe(409);
    await pool.query("UPDATE reservations SET source='empresa',notes='Nota actual',total_room_amount=1800 WHERE id=$1", [saved.id]);
    inbox = await (await get('inbox?view=assigned')).json(); expect(inbox.items.find((row: any) => row.reservationId === saved.id)).toMatchObject({ classification: 'assigned', categoryName: 'Premium actual', requestedCategoryName: 'Ejecutiva original', totalAmount: '1800.00', receivedAmount: '1500.00' });
    const detail = await (await get(`inbox/${encodeURIComponent(key)}`)).json();
    expect(detail.original).toEqual(receipt.original_request); expect(detail.current).toMatchObject({ guestName: 'Perfil guardado Sin modificar', notes: 'Nota actual' });
    expect(detail.history.filter((event: any) => event.type === 'booking_engine')).toHaveLength(1);
    await expect(pool.query("UPDATE booking_engine_receipts SET original_request='{}'::jsonb WHERE id=$1", [receipt.id])).rejects.toThrow(/solo lectura/);
    expect((await pool.query('SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM sales_invoices) AS invoices')).rows).toEqual(beforeMoney);
  });
  it('retains cancellations and rejects stale attempts to assign or cancel a processed booking', async () => {
    const { saved, receipt } = await confirm();
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/reject`)).status).toBe(200);
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/reject`)).status).toBe(200);
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/assign`, { roomId: rooms[0] })).status).toBe(409);
    const cancelled = await (await get('inbox?view=cancelled')).json(); expect(cancelled.items.find((row: any) => row.reservationId === saved.id)).toMatchObject({ classification: 'cancelled', receivedAmount: '1500.00' });
    expect((await pool.query('SELECT original_request FROM booking_engine_receipts WHERE id=$1', [receipt.id])).rows[0].original_request).toEqual(receipt.original_request);
  });
  it('commits a booking and its receipt together or rolls back both on receipt failure', async () => {
    const email = 'fail-receipt@synthetic.invalid'; emails.add(email);
    await pool.query(`CREATE FUNCTION test_fail_booking_receipt() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.original_request#>>'{guest,email}'='fail-receipt@synthetic.invalid' THEN RAISE EXCEPTION 'synthetic receipt failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER test_fail_booking_receipt BEFORE INSERT ON booking_engine_receipts FOR EACH ROW EXECUTE FUNCTION test_fail_booking_receipt()`);
    try {
      const before = (await pool.query('SELECT (SELECT count(*) FROM reservations) AS reservations,(SELECT count(*) FROM booking_engine_receipts) AS receipts')).rows;
      expect((await post('/api/public/booking/confirm', request(email))).status).toBe(500);
      expect((await pool.query('SELECT (SELECT count(*) FROM reservations) AS reservations,(SELECT count(*) FROM booking_engine_receipts) AS receipts')).rows).toEqual(before);
      expect((await pool.query('SELECT 1 FROM guests WHERE email=$1', [email])).rows).toHaveLength(0);
    } finally { await pool.query('DROP TRIGGER test_fail_booking_receipt ON booking_engine_receipts; DROP FUNCTION test_fail_booking_receipt()'); }
  });
  it('keeps a receipt visible when the linked operational reservation is removed', async () => {
    const { saved, receipt, key } = await confirm();
    await pool.query('DELETE FROM reservations WHERE id=$1', [saved.id]);
    const inbox = await (await get('inbox')).json(); expect(inbox.items.find((row: any) => row.receiptId === receipt.id)).toMatchObject({ reservationId: null, classification: 'unlinked', receivedAmount: '1500.00' });
    const detail = await (await get(`inbox/${encodeURIComponent(key)}`)).json(); expect(detail.current).toBeNull(); expect(detail.original).toEqual(receipt.original_request);
  });
  it('serializes a simultaneous assignment and cancellation without reopening or duplicating the request', async () => {
    const { saved, receipt } = await confirm();
    const responses = await Promise.all([
      post(`/api/admin/booking-engine/reservations/${saved.id}/assign`, { roomId: rooms[1] }),
      post(`/api/admin/booking-engine/reservations/${saved.id}/reject`),
    ]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    const state = (await pool.query('SELECT status FROM reservations WHERE id=$1', [saved.id])).rows[0].status;
    expect(['confirmed', 'cancelled']).toContain(state);
    expect((await pool.query("SELECT 1 FROM reservation_changelog WHERE reservation_id=$1 AND tipo='booking_engine'", [saved.id])).rows).toHaveLength(1);
    expect((await pool.query('SELECT original_request FROM booking_engine_receipts WHERE reservation_id=$1', [saved.id])).rows).toEqual([{ original_request: receipt.original_request }]);
    expect((await (await get('inbox')).json()).items.some((row: any) => row.reservationId === saved.id)).toBe(true);
  });
  it('keeps a pending request with recorded charges for cancellation through the PMS', async () => {
    const { saved } = await confirm();
    await pool.query("INSERT INTO charges(reservation_id,description,amount,date,category,status) VALUES($1,'Cargo registrado',123.45,'2091-01-02','otros','active')", [saved.id]);
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/reject`)).status).toBe(409);
    expect((await pool.query('SELECT status FROM reservations WHERE id=$1', [saved.id])).rows[0].status).toBe('pending');
    expect((await pool.query('SELECT amount,status FROM charges WHERE reservation_id=$1', [saved.id])).rows).toEqual([{ amount: '123.45', status: 'active' }]);
  });
  it('paginates legacy records, filters before counting and uses Argentine reception dates', async () => {
    const guest = randomUUID(); guestIds.add(guest);
    await pool.query("INSERT INTO guests(id,first_name,last_name) VALUES($1,'Histórico','Motor')", [guest]);
    for (let index = 0; index < 31; index++) {
      const id = randomUUID(); reservationIds.add(id);
      await pool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,number_of_guests,source,status,base_rate_per_night,final_rate_per_night,total_room_amount,created_at)
        VALUES($1,$2,$3,$4,$5,'2091-01-02','2091-01-05',3,2,'web',$6,500,500,1500,'2026-12-03 02:30:00')`, [id, `LEGACY-${index}`, guest, type, rooms[0], index < 10 ? 'cancelled' : 'checked_out']);
    }
    const page1 = await (await get('inbox?from=2026-12-02&to=2026-12-02')).json(), page2 = await (await get('inbox?from=2026-12-02&to=2026-12-02&page=2')).json();
    expect(page1.counts).toEqual({ all: 31, pending: 0, assigned: 21, cancelled: 10 }); expect(page1.items).toHaveLength(25); expect(page2.items).toHaveLength(6);
    expect(new Set([...page1.items, ...page2.items].map((row: any) => row.key)).size).toBe(31);
    expect(page1.items.every((row: any) => row.totalAmount === '1500.00' && !row.hasOriginal)).toBe(true);
    expect((await (await get('inbox?from=2026-12-03&to=2026-12-03')).json()).total).toBe(0);
    const searched = await (await get('inbox?search=LEGACY-2')).json(); expect(searched.total).toBe(11);
    const legacy = await (await get(`inbox/${encodeURIComponent(page1.items[0].key)}`)).json(); expect(legacy.original).toBeNull();
    expect((await (await get('inbox?dateType=stay&from=2091-01-05&to=2091-01-05')).json()).total).toBe(0);
    const unrelated = randomUUID(); reservationIds.add(unrelated);
    await pool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,number_of_guests,source,status,created_at)
      VALUES($1,'OTHER-SOURCE',$2,$3,$4,'2091-01-02','2091-01-05',3,2,'directo','pending',now())`, [unrelated, guest, type, rooms[0]]);
    expect((await (await get('inbox')).json()).total).toBe(31);
    expect((await get(`inbox/reservation:${unrelated}`)).status).toBe(404);
    expect((await post(`/api/admin/booking-engine/reservations/${unrelated}/assign`, { roomId: rooms[0] })).status).toBe(404);
    expect((await post(`/api/admin/booking-engine/reservations/${unrelated}/reject`)).status).toBe(404);
  });
  it('saves category bed options, exposes them publicly and rejects stale selections before creating a request', async () => {
    const body = { ratePlanId: plan, discountPercent: 0, publicDescription: null, amenities: [], photos: [], sortOrder: 0, showInBooking: true };
    const patch = (data: unknown) => fetch(base + `/api/admin/room-types/${type}/booking-config`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-role': 'reception' }, body: JSON.stringify(data) });
    const available = async () => (await (await fetch(base + '/api/public/booking/availability?' + new URLSearchParams({ ...stay, adults: '2' }))).json()).results.find((row: any) => row.roomTypeId === type);
    try {
      let result = await patch({ ...body, bedPreferences: ['Doble matrimonial', 'Camas separadas'] });
      expect(result.status, await result.text()).toBe(200);
      expect(await available()).toMatchObject({ bedPreferences: ['Doble matrimonial', 'Camas separadas'], totalPrice: 1500 });
      result = await patch(body); expect(result.status, await result.text()).toBe(200);
      expect((await pool.query('SELECT bed_preferences FROM booking_engine_configs WHERE room_type_id=$1', [type])).rows[0].bed_preferences).toEqual(['Doble matrimonial', 'Camas separadas']);
      const email = `${randomUUID()}@synthetic.invalid`; emails.add(email);
      const rejected = await post('/api/public/booking/confirm', { ...request(email), bedPreference: 'Tres camas separadas' });
      expect(rejected.status).toBe(409); expect((await rejected.json()).error).toMatch(/camaje.*habilitado/);
      expect((await pool.query('SELECT id FROM guests WHERE email=$1', [email])).rows).toEqual([]);
      const accepted = await confirm(); expect(accepted.saved.bed_type_notes).toBe('Matrimonial');
      expect(accepted.receipt.original_request.bedPreference).toBe('Matrimonial');
      result = await patch({ ...body, bedPreferences: [] }); expect(result.status, await result.text()).toBe(200);
      expect((await available()).bedPreferences).toEqual([]);
    } finally { await pool.query('UPDATE booking_engine_configs SET bed_preferences=NULL WHERE room_type_id=$1', [type]); }
  });

  it('creates one durable notice per audience, a private link, and no retrospective notices on migration', async () => {
    const { saved, managePath } = await confirm();
    const notices = (await pool.query('SELECT * FROM booking_engine_messages WHERE reservation_id=$1', [saved.id])).rows;
    expect(notices).toHaveLength(2); expect(notices.every(n => n.event === 'received' && n.status === 'queued')).toBe(true);
    expect(managePath).toMatch(/\/[a-f0-9]{64}$/);
    const before = await pool.query('SELECT count(*) FROM booking_engine_messages');
    await ensureBookingEngineSchema();
    expect((await pool.query('SELECT count(*) FROM booking_engine_messages')).rows).toEqual(before.rows);
    const response = await fetch(base + managePath); expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ status: 'pending', action: 'request', hotelEmail: 'reservas@maran.com.ar' });
    expect((await pool.query('SELECT status FROM reservations WHERE id=$1', [saved.id])).rows[0].status).toBe('pending');
    expect((await pool.query('SELECT * FROM booking_engine_cancellation_requests WHERE reservation_id=$1', [saved.id])).rows).toHaveLength(0);
    expect((await fetch(base + '/api/public/booking/manage/' + 'b'.repeat(64))).status).toBe(404);
  });
  it('requests cancellation once without releasing inventory and keeps it visible to staff in history', async () => {
    const { saved, managePath, key } = await confirm();
    for (let n = 0; n < 2; n++) expect(await (await post(managePath + '/cancel', { reason: 'Prueba de solicitud', action: 'request' }, '')).json()).toEqual({ status: 'requested' });
    expect((await pool.query('SELECT status FROM reservations WHERE id=$1', [saved.id])).rows[0].status).toBe('pending');
    expect((await pool.query('SELECT * FROM booking_engine_cancellation_requests WHERE reservation_id=$1', [saved.id])).rows).toHaveLength(1);
    expect((await pool.query("SELECT * FROM booking_engine_messages WHERE reservation_id=$1 AND event='cancellation_requested'", [saved.id])).rows).toHaveLength(2);
    const detail = await (await get('inbox/' + key)).json(); expect(detail.history.some((h: any) => h.description.includes('Prueba de solicitud'))).toBe(true);
    expect((await post(`/api/admin/booking-engine/reservations/${saved.id}/assign`, { roomId: saved.room_id })).status).toBe(200);
    expect(await (await fetch(base + managePath)).json()).toMatchObject({ requested: true, status: 'confirmed' });
  });
  it('validates and protects the configurable destination and cancellation policy', async () => {
    const patch = (body: unknown, role: string) => fetch(base + '/api/admin/booking-engine/communications', { method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-role': role }, body: JSON.stringify(body) });
    const settings = { hotelEmail: 'hotel@synthetic.invalid', notifyHotel: true, notifyGuest: false, cancellationMode: 'request' };
    expect((await patch(settings, '')).status).toBe(401);
    expect((await patch(settings, 'housekeeping')).status).toBe(403);
    expect((await patch({ ...settings, hotelEmail: 'bad\r\nBcc: someone' }, 'reception')).status).toBe(400);
    expect((await patch(settings, 'reception')).status).toBe(200);
    expect(await (await get('communications')).json()).toMatchObject({ settings, readiness: { ok: true }, messages: [] });
    await pool.query("DELETE FROM audit_logs WHERE user_id=$1 AND module='booking_engine'", [actor]);
  });
  it.each(['pending', 'confirmed'])('cancels a native %s reservation using the actual Planning endpoint and frees availability', async status => {
    const { saved, managePath } = await confirm();
    if (status === 'confirmed') await post(`/api/admin/booking-engine/reservations/${saved.id}/assign`, { roomId: saved.room_id });
    const response = await post(`/api/reservations/${saved.id}/cancel`, { reason: 'Prueba Planning motor' });
    expect(response.status, await response.text()).toBe(200);
    expect((await pool.query('SELECT status FROM reservations WHERE id=$1', [saved.id])).rows[0].status).toBe('cancelled');
    expect((await pool.query('SELECT * FROM cancelled_reservation_logs WHERE reservation_id=$1', [saved.id])).rows).toHaveLength(1);
    expect((await pool.query("SELECT * FROM booking_engine_messages WHERE reservation_id=$1 AND event='cancelled'", [saved.id])).rows).toHaveLength(2);
    expect(await (await fetch(base + managePath)).json()).toMatchObject({ status: 'cancelled', action: null });
    const availability = await (await fetch(base + `/api/public/booking/availability?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&adults=2`)).json();
    expect(availability.results.some((r: any) => r.roomTypeId === type)).toBe(true);
  });
  it('direct cancellation checks current policy and movements, preserves history and is idempotent', async () => {
    const { saved, managePath } = await confirm();
    expect((await post(managePath + '/cancel', { reason: 'Prueba', action: 'cancel' }, '')).status).toBe(409);
    await pool.query("UPDATE booking_engine_communications SET cancellation_mode='self'");
    await pool.query("INSERT INTO charges(reservation_id,description,amount,date,category,status) VALUES($1,'Prueba',1,'2091-01-02','otros','active')", [saved.id]);
    expect(await (await fetch(base + managePath)).json()).toMatchObject({ action: 'request' });
    expect((await post(managePath + '/cancel', { reason: 'Prueba', action: 'cancel' }, '')).status).toBe(409);
    await pool.query('DELETE FROM charges WHERE reservation_id=$1', [saved.id]);
    const beforeMoney = (await pool.query('SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM sales_invoices) AS invoices')).rows;
    for (let n = 0; n < 2; n++) expect(await (await post(managePath + '/cancel', { reason: 'Prueba de cancelación', action: 'cancel' }, '')).json()).toEqual({ status: 'cancelled' });
    expect((await pool.query('SELECT * FROM cancelled_reservation_logs WHERE reservation_id=$1', [saved.id])).rows).toHaveLength(1);
    expect((await pool.query("SELECT * FROM booking_engine_messages WHERE reservation_id=$1 AND event='cancelled'", [saved.id])).rows).toHaveLength(2);
    expect((await pool.query('SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM sales_invoices) AS invoices')).rows).toEqual(beforeMoney);
  });
  it('never cancels a checked-in reservation or accepts an expired link', async () => {
    const { saved, managePath } = await confirm();
    await pool.query("UPDATE reservations SET status='checked_in' WHERE id=$1", [saved.id]);
    expect((await post(managePath + '/cancel', { reason: 'Prueba', action: 'request' }, '')).status).toBe(409);
    await pool.query("UPDATE booking_engine_guest_access SET expires_at=now()-interval '1 minute' WHERE reservation_id=$1", [saved.id]);
    expect((await fetch(base + managePath)).status).toBe(404);
    expect((await post(managePath + '/cancel', { reason: 'Prueba', action: 'request' }, '')).status).toBe(404);
  });
  it.each(['payment', 'invoice', 'account'])('requires staff review for a reservation with a %s', async kind => {
    const { saved, managePath } = await confirm();
    await pool.query("UPDATE booking_engine_communications SET cancellation_mode='self'");
    if (kind === 'payment') await pool.query("INSERT INTO payments(reservation_id,amount,method,date) VALUES($1,20,'efectivo','2091-01-02')", [saved.id]);
    if (kind === 'invoice') await pool.query("INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,reserva_id,modo_ficticio) VALUES('FB',99998,1,'2091-01-02','Prueba','Consumidor Final',20,20,$1,true)", [saved.id]);
    if (kind === 'account') await pool.query("INSERT INTO account_movements(entity_type,entity_id,date,type,description,amount,reservation_id) VALUES('guest',$1,'2091-01-02','debit','Prueba',20,$2)", [saved.guest_id, saved.id]);
    expect(await (await fetch(base + managePath)).json()).toMatchObject({ action: 'request' });
    expect((await post(managePath + '/cancel', { reason: 'Prueba', action: 'cancel' }, '')).status).toBe(409);
    expect((await pool.query('SELECT status FROM reservations WHERE id=$1', [saved.id])).rows[0].status).toBe('pending');
  });
  it('keeps failed deliveries visible and only retries them on an explicit staff action', async () => {
    const { saved } = await confirm();
    mail.ready.mockResolvedValue({ ok: false, reason: 'Synthetic missing configuration' });
    await deliverNextBookingMessage(); await deliverNextBookingMessage();
    expect(mail.send).not.toHaveBeenCalled();
    const failed = (await pool.query("SELECT id FROM booking_engine_messages WHERE reservation_id=$1 AND status='failed'", [saved.id])).rows;
    expect(failed).toHaveLength(2);
    expect((await post(`/api/admin/booking-engine/communications/${failed[0].id}/retry`, {}, '')).status).toBe(401);
    expect((await post(`/api/admin/booking-engine/communications/${failed[0].id}/retry`, {}, 'housekeeping')).status).toBe(403);
    expect((await post(`/api/admin/booking-engine/communications/${failed[0].id}/retry`)).status).toBe(200);
    mail.ready.mockResolvedValue({ ok: true }); await deliverNextBookingMessage();
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect((await pool.query('SELECT status FROM booking_engine_messages WHERE id=$1', [failed[0].id])).rows[0].status).toBe('sent');
  });
  it('uses configured hotel destination and original guest email, claims each notice once, and never retries uncertain sends', async () => {
    const { saved, receipt } = await confirm();
    await pool.query("UPDATE booking_engine_communications SET hotel_email='reservas-prueba@synthetic.invalid'");
    await pool.query("UPDATE guests SET email='perfil-cambiado@synthetic.invalid' WHERE id=$1", [saved.guest_id]);
    mail.send.mockResolvedValueOnce({ status: 'unknown', error: 'Synthetic uncertain delivery' });
    await Promise.all([deliverNextBookingMessage(), deliverNextBookingMessage()]);
    expect(mail.send).toHaveBeenCalledTimes(2);
    expect(new Set(mail.send.mock.calls.map(c => c[0].to))).toEqual(new Set(['reservas-prueba@synthetic.invalid', receipt.original_request.guest.email]));
    expect(mail.send.mock.calls.find(c => c[0].to === receipt.original_request.guest.email)![0].body).toContain('/reservar/gestionar/');
    expect(await deliverNextBookingMessage()).toBe(false);
    const uncertain = (await pool.query("SELECT id FROM booking_engine_messages WHERE reservation_id=$1 AND status='unknown'", [saved.id])).rows[0];
    expect((await post(`/api/admin/booking-engine/communications/${uncertain.id}/retry`)).status).toBe(409);
    expect(mail.send).toHaveBeenCalledTimes(2);
  });
});
