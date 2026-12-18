import express from "express";
import type { Server } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(), select: vi.fn(), update: vi.fn(), quote: vi.fn(), available: vi.fn(),
  create: vi.fn(), future: vi.fn(), insert: vi.fn(),
  sales: vi.fn(), settings: vi.fn(),
}));
vi.mock("../db", () => ({ db: { execute: mocks.execute, select: mocks.select, update: mocks.update, insert: mocks.insert },
  pool: {}, withDatabaseTransaction: (run: any) => run(), withReadOnlyDatabaseTransaction: (run: any) => run(), withRepeatableReadDatabaseTransaction: (run: any) => run() }));
vi.mock("../permissions", () => ({ hasPermission: (role: string, permission: string) =>
  ["admin", "comercial", "reception"].includes(role) && permission === "sidebar:/admin/booking-engine" }));
vi.mock("../db-storage", () => ({ storage: { createReservation: mocks.create, generateReservationCode: () => "WEB-test", getSystemSettings: mocks.settings } }));
vi.mock("../bookingEngineService", () => ({ loadBookingQuote: mocks.quote, bookingAvailableRooms: mocks.available, assertFutureStay: mocks.future }));
vi.mock("../inventoryMutationLock", () => ({ withLodgingInventoryMutationLock: (run: any) => run() }));
vi.mock("../bookingEngineSales", () => ({ assertBookingSalesEnabled: mocks.sales, bookingSalesEnabled: async () => true }));
vi.mock("../nightlyPricingGuard", () => ({ withInitialNightlyQuote: (_lines: any, run: any) => run(), withReservationFinancialLock: (_id: any, run: any) => run() }));
vi.mock('../bookingGuestAccess', () => ({ bookingManagementUrl: async () => 'https://hotel.invalid/reservar/gestionar/' + 'a'.repeat(64) }));
import { registerPublicBookingRoutes } from "../routes/publicBooking";
import { BookingRuleError } from "@shared/booking-engine";
let server: Server;
const dialect = new PgDialect();
let base: string;
const config = { ratePlanId: "rack", discountPercent: 10, publicDescription: null, amenities: null,
  photos: null, sortOrder: 0, showInBooking: true };
const confirmation = { checkIn: "2027-01-02", checkOut: "2027-01-04", adults: 2, roomTypeId: "double",
  ratePlanId: "rack", expectedTotalAmount: 180000, firstName: "Test", lastName: "Synthetic", email: "synthetic@example.invalid" };
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.sales.mockResolvedValue(undefined);
  mocks.settings.mockResolvedValue([]);
  mocks.execute.mockResolvedValue({ rows: [] });
  mocks.quote.mockResolvedValue({ plan: { id: "rack" }, nights: 2, pricePerNight: 90000, totalAmount: 180000,
    discountPercent: 10, nightlyPricing: [{ date: "2027-01-02", rateCents: 10000000, discountCents: 1000000 }] });
  mocks.available.mockResolvedValue([{ id: "room", roomTypeId: "double" }]);
  const existing = { id: "existing-guest", firstName: "Original", lastName: "Unchanged" };
  mocks.select.mockImplementation(() => ({ from: () => ({ where: async () => [existing] }) }));
  mocks.create.mockResolvedValue({ id: 'web-test', reservationCode: "WEB-test", createdAt: new Date('2026-12-03T12:00:00Z') });
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { id: "user", role: req.headers["x-role"] };
    req.isAuthenticated = () => Boolean(req.headers["x-role"]);
    next();
  });
  registerPublicBookingRoutes(app);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterEach(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
const send = (path: string, body: unknown, role?: string, method = "POST") => fetch(base + path, {
  method, headers: { "content-type": "application/json", ...(role ? { "x-role": role } : {}) }, body: JSON.stringify(body),
});

it("protects configuration and uploads with real authentication and permission middleware", async () => {
  for (const role of [undefined, "housekeeping"]) {
    expect((await fetch(base + "/api/admin/booking-engine/config", { headers: role ? { "x-role": role } : {} })).status).toBe(role ? 403 : 401);
    expect((await send("/api/admin/room-types/double/booking-config", config, role, "PATCH")).status).toBe(role ? 403 : 401);
    expect((await send("/api/admin/room-types/double/booking-photos", { imageData: "invalid" }, role)).status).toBe(role ? 403 : 401);
  }
  expect(mocks.execute).not.toHaveBeenCalled();
});
it('protects the inbox, original requests and processing endpoints with the existing motor permission', async () => {
  for (const role of [undefined, 'housekeeping']) {
    for (const path of ['/api/admin/booking-engine/inbox', '/api/admin/booking-engine/inbox/reservation:web-test', '/api/admin/booking-engine/reservations', '/api/admin/booking-engine/available-rooms']) {
      expect((await fetch(base + path, { headers: role ? { 'x-role': role } : {} })).status).toBe(role ? 403 : 401);
    }
    for (const action of ['assign', 'reject']) expect((await send(`/api/admin/booking-engine/reservations/web-test/${action}`, { roomId: 'room' }, role)).status).toBe(role ? 403 : 401);
  }
  expect(mocks.execute).not.toHaveBeenCalled();
});
it('rejects invalid inbox filters before querying any personal data', async () => {
  for (const query of ['page=0', 'view=invalid', 'from=2027-02-30', 'from=2027-02-02&to=2027-02-01', 'search=' + 'a'.repeat(121)]) {
    expect((await fetch(base + '/api/admin/booking-engine/inbox?' + query, { headers: { 'x-role': 'reception' } })).status).toBe(400);
  }
  expect(mocks.execute).not.toHaveBeenCalled();
});
it('captures the submitted guest and full stay total without replacing a saved guest profile', async () => {
  const response = await send('/api/public/booking/confirm', { ...confirmation, notes: 'Pedido de factura', bedPreference: 'Matrimonial', phone: '12345' });
  expect(response.status).toBe(200);
  const queries = mocks.execute.mock.calls.map(([query]: any[]) => dialect.sqlToQuery(query));
  const receipt = queries.find(query => query.sql.includes('INSERT INTO booking_engine_receipts'));
  expect(receipt).toBeDefined();
  const snapshot = JSON.parse(receipt!.params.find(value => typeof value === 'string' && value.startsWith('{')) as string);
  expect(snapshot).toMatchObject({ guest: { firstName: 'Test', lastName: 'Synthetic', email: confirmation.email }, totalAmount: '180000.00', notes: 'Pedido de factura', bedPreference: 'Matrimonial' });
  expect(mocks.update).not.toHaveBeenCalled();
});
it("rejects invalid discounts and image content before database writes", async () => {
  expect((await send("/api/admin/room-types/double/booking-config", { ...config, discountPercent: 100 }, "admin", "PATCH")).status).toBe(400);
  expect((await send("/api/admin/room-types/double/booking-photos", { imageData: "data:image/jpeg;base64,PHN2Zz4=" }, "admin")).status).toBe(400);
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("does not accept a plan from another category", async () => {
  mocks.execute.mockImplementation(async (query: any) => ({
    rows: dialect.sqlToQuery(query).sql.includes("FROM room_types") ? [{ id: "double" }] : [],
  }));
  expect((await send("/api/admin/room-types/double/booking-config", config, "admin", "PATCH")).status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();
});
it.each([{ ratePlanId: "other-plan" }, { expectedTotalAmount: 1 }])("rejects a manipulated or stale confirmation %j", async patch => {
  const response = await send("/api/public/booking/confirm", { ...confirmation, ...patch });
  expect(response.status).toBe(409);
  expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
it("rechecks calendar restrictions at confirmation, before creating a guest or reservation", async () => {
  mocks.quote.mockRejectedValue(new BookingRuleError("Cierre de ventas"));
  expect((await send("/api/public/booking/confirm", confirmation)).status).toBe(409);
  expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
it("rejects sold-out dates without creating or modifying guests", async () => {
  mocks.available.mockResolvedValue([]);
  expect((await send("/api/public/booking/confirm", confirmation)).status).toBe(409);
  expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
it("confirms with the server quote and never overwrites an existing guest", async () => {
  const response = await send("/api/public/booking/confirm", confirmation);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, totalAmount: 180000 });
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
    ratePlanId: "rack", totalRoomAmount: "180000.00", finalRatePerNight: "90000.00",
    guestId: "existing-guest", discountType: "percent", discountValue: "10",
  }));
  expect(mocks.update).not.toHaveBeenCalled();
});
it.each([{ checkOut: confirmation.checkIn }, { checkIn: "2027-02-30" }, { adults: 1.5 }, { expectedTotalAmount: undefined }])(
  "rejects invalid confirmation data %j", async patch => {
    expect((await send("/api/public/booking/confirm", { ...confirmation, ...patch })).status).toBe(400);
    expect(mocks.quote).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
it('returns a retryable availability conflict when the confirmation snapshot becomes stale',async()=>{
 mocks.quote.mockRejectedValue(Object.assign(new Error('synthetic serialization'),{code:'40001'}));
 const response=await send('/api/public/booking/confirm',confirmation);expect(response.status).toBe(409);
 expect((await response.json()).error).toContain('Volvé a consultar');expect(mocks.create).not.toHaveBeenCalled();
});
it('requires authentication and motor configuration permission for changing its OTA reference',async()=>{
 for(const role of [undefined,'housekeeping'])expect((await send('/api/admin/booking-engine/ota-source',{connectionId:null},role,'PATCH')).status).toBe(role?403:401);
 expect(mocks.execute).not.toHaveBeenCalled();
 expect((await send('/api/admin/booking-engine/ota-source',{connectionId:null,salesEnabled:true},'admin','PATCH')).status).toBe(400);
 expect(mocks.execute).not.toHaveBeenCalled();
});

it('returns the corrected public hotel defaults and respects explicitly saved settings', async () => {
  let response = await fetch(base + '/api/public/booking/hotel-info');
  expect(await response.json()).toMatchObject({ checkOutTime: '10:00', address: 'Alameda de la Federación 698, Paraná, Entre Ríos' });
  mocks.settings.mockResolvedValue([{ key: 'check_out_time', value: '12:00' }, { key: 'hotel_address', value: 'Dirección configurada' }]);
  response = await fetch(base + '/api/public/booking/hotel-info');
  expect(await response.json()).toMatchObject({ checkOutTime: '12:00', address: 'Dirección configurada' });
});
it('rejects a bed preference removed from the category before creating a guest or booking', async () => {
  mocks.quote.mockResolvedValue({ plan: { id: 'rack', max_occupancy: 2, bed_preferences: ['Doble matrimonial', 'Camas separadas'] }, nights: 2, totalAmount: 180000 });
  const response = await send('/api/public/booking/confirm', { ...confirmation, bedPreference: 'Tres camas separadas' });
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatch(/camaje.*habilitado/);
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
