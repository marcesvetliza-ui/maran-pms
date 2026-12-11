import express from "express";
import type { Server } from "node:http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setRolePermissionsCacheForTests } from "../permissions";

const state = vi.hoisted(() => ({
  reservation: {} as any,
}));

const storage = {
  generateReservationCode: vi.fn(async () => "RES-ZERO"),
  checkOverbooking: vi.fn(async () => false),
  evaluateReservationInventory: vi.fn(async () => null),
  createReservation: vi.fn(async (data: any, beforeCommit?: (r: any) => Promise<void>) => { const created = { id: "reservation-zero", ...data }; await beforeCommit?.(created); return created; }),
  getReservation: vi.fn(async () => state.reservation),
  updateReservation: vi.fn(async (_id: string, patch: any) => {
    state.reservation = { ...state.reservation, ...patch };
    return state.reservation;
  }),
  getRoom: vi.fn(),
  getRoomType: vi.fn(async () => ({ id: "room-type-1", name: "Premium" })),
  createCharge: vi.fn(),
};

vi.mock("../db-storage", () => ({
  storage,
  getArgentinaToday: () => "2026-09-11",
}));
vi.mock("../db", () => ({
  db: {
    insert: vi.fn(() => ({ values: vi.fn(() => Promise.resolve()) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(() => Promise.resolve()) })) })),
    execute: vi.fn(async () => ({ rows: [] })),
    select: vi.fn(),
    transaction: vi.fn(),
  },
  pool: { query: vi.fn(), connect: vi.fn() },
}));
vi.mock("../auth", () => ({
  requireAuth: (_req: any, _res: any, next: () => void) => next(),
  requirePermission: () => (_req: any, _res: any, next: () => void) => next(),
  requireRole: () => (_req: any, _res: any, next: () => void) => next(),
}));
vi.mock("../billing/invoiceService", () => ({
  emitirFactura: vi.fn(),
  buildComprobanteAsociado: (doc: any) => ({
    tipo: String(doc?.tipo_comprobante ?? doc?.tipoComprobante ?? ""),
    puntoVenta: Number(doc?.punto_venta ?? doc?.puntoVenta ?? 0),
    numero: Number(doc?.numero ?? 0),
    fecha: String(doc?.fecha_emision ?? doc?.fechaEmision ?? "").replace(/-/g, ""),
  }),
}));
vi.mock("../billing/invoicePdf", () => ({ generarResumenCuentaPDF: vi.fn() }));
vi.mock("../billing/billingConfig", () => ({ getBillingConfig: vi.fn() }));
vi.mock("../audit", () => ({ audit: vi.fn() }));
vi.mock("../email-service", () => ({ sendCheckoutEmail: vi.fn(async () => undefined), sendConfirmationEmail: vi.fn(async () => undefined) }));
vi.mock("../utils/assetPath", () => ({ assetPath: (value: string) => value }));
vi.mock("../migrate", () => ({ assertFinancialSchemaReady: vi.fn() }));

const { registerReservationsRoutes } = await import("../routes/reservations");

async function withServer(run: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: "zero-rate-admin", role: "admin", username: "synthetic-admin" } as any;
    next();
  });
  registerReservationsRoutes(app);
  const server = await new Promise<Server>((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

async function request(baseUrl: string, method: "POST" | "PATCH", body: Record<string, unknown>) {
  const url = method === "POST"
    ? `${baseUrl}/api/reservations`
    : `${baseUrl}/api/reservations/reservation-zero`;
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as any };
}

const baseReservation = {
  id: "reservation-zero",
  reservationCode: "RES-ZERO",
  guestId: "guest-1",
  roomId: "room-1",
  roomTypeId: "room-type-1",
  checkInDate: "2030-01-01",
  checkOutDate: "2030-01-02",
  nights: 1,
  finalRatePerNight: "1000",
  totalRoomAmount: "1000",
  status: "confirmed",
  notes: "Observación",
  specialRateReason: null,
};

beforeEach(() => {
  storage.getRoom.mockResolvedValue({ id: "room-1", isActive: true });
  vi.clearAllMocks();
  state.reservation = { ...baseReservation };
  setRolePermissionsCacheForTests([{role:"admin",resourceKey:"reservations:edit-accommodation"}]);
});

describe("reservation zero-rate API guard", () => {
  it("rejects a pricing change before writing when the actor lacks the role permission", async () => {
    setRolePermissionsCacheForTests([]);
    await withServer(async (baseUrl) => {
      const result = await request(baseUrl, "PATCH", {finalRatePerNight:"1200", totalRoomAmount:"1200"});
      expect(result.status).toBe(403);
      expect(storage.updateReservation).not.toHaveBeenCalled();
    });
  });
  it("does not use an incoming group flag to bypass the zero-rate guard",async()=>{
    await withServer(async(baseUrl)=>{
      const result=await request(baseUrl,'PATCH',{groupId:'claimed-group',isGroup:true,finalRatePerNight:'0'});
      expect(result.status).toBe(400);expect(result.body.error).toMatch(/motivo/i);
      expect(storage.updateReservation).not.toHaveBeenCalled();
    });
  });
  it("moves an existing zero-rate group reservation without requiring a courtesy reason",async()=>{
    state.reservation={...baseReservation,groupId:'group-master',finalRatePerNight:'0',totalRoomAmount:'0'};
    await withServer(async(baseUrl)=>{
      const result=await request(baseUrl,'PATCH',{roomId:'room-2'});
      expect(result.status).toBe(200);
      expect(storage.updateReservation).toHaveBeenCalledWith('reservation-zero',expect.objectContaining({roomId:'room-2'}));
      expect(state.reservation.finalRatePerNight).toBe('0');
      expect(state.reservation.specialRateReason).toBeNull();
    });
  });
  it("allows a linked group rate of zero but still rejects negative and invalid rates",async()=>{
    state.reservation={...baseReservation,groupId:'group-master'};
    await withServer(async(baseUrl)=>{
      expect((await request(baseUrl,'PATCH',{finalRatePerNight:'0',totalRoomAmount:'0'})).status).toBe(200);
      expect((await request(baseUrl,'PATCH',{finalRatePerNight:'-1'})).status).toBe(400);
      expect((await request(baseUrl,'PATCH',{finalRatePerNight:'not-a-rate'})).status).toBe(400);
    });
  });
  it("uses the persisted group link when extending from the generic reservation editor", async () => {
    state.reservation = {
      ...baseReservation,
      groupId: "group-intercoralia",
      checkInDate: "2026-09-25",
      checkOutDate: "2026-09-27",
    };

    await withServer(async (baseUrl) => {
      const result = await request(baseUrl, "PATCH", {
        checkOutDate: "2026-09-28",
        nights: 3,
        totalRoomAmount: "3000",
      });

      expect(result.status).toBe(200);
      expect(storage.evaluateReservationInventory).toHaveBeenCalledWith(expect.objectContaining({
        roomTypeId: "room-type-1",
        checkInDate: "2026-09-25",
        checkOutDate: "2026-09-28",
        excludeReservationId: "reservation-zero",
        contextGroupId: "group-intercoralia",
      }));
      expect(storage.updateReservation).toHaveBeenCalledWith(
        "reservation-zero",
        expect.objectContaining({ _inventoryContextGroupId: "group-intercoralia" }),
      );
    });
  });

  it("does not accept caller-supplied group inventory context for an unlinked reservation", async () => {
    state.reservation = { ...baseReservation, groupId: undefined };

    await withServer(async (baseUrl) => {
      const result = await request(baseUrl, "PATCH", {
        checkOutDate: "2030-01-03",
        contextGroupId: "unrelated-group",
      });

      expect(result.status).toBe(409);
      expect(result.body.error).toMatch(/no está vinculada/i);
      expect(storage.evaluateReservationInventory).not.toHaveBeenCalled();
      expect(storage.updateReservation).not.toHaveBeenCalled();
    });
  });

  it("rejects a group context that conflicts with the persisted link", async () => {
    state.reservation = { ...baseReservation, groupId: "actual-group" };

    await withServer(async (baseUrl) => {
      const result = await request(baseUrl, "PATCH", {
        checkOutDate: "2030-01-03",
        contextGroupId: "other-group",
      });

      expect(result.status).toBe(409);
      expect(result.body.error).toMatch(/otro grupo/i);
      expect(storage.evaluateReservationInventory).not.toHaveBeenCalled();
      expect(storage.updateReservation).not.toHaveBeenCalled();
    });
  });

  it("rejects POST and PATCH with a zero rate but no reason before writing", async () => {
    await withServer(async (baseUrl) => {
      const post = await request(baseUrl, "POST", {
        ...baseReservation,
        id: undefined,
        finalRatePerNight: "0",
        totalRoomAmount: "0",
        specialRateReason: "",
        status: "pending",
      });
      expect(post.status).toBe(400);
      expect(post.body.error).toMatch(/motivo/i);
      expect(storage.createReservation).not.toHaveBeenCalled();

      const patch = await request(baseUrl, "PATCH", {
        finalRatePerNight: "0",
        totalRoomAmount: "0",
      });
      expect(patch.status).toBe(400);
      expect(patch.body.error).toMatch(/motivo/i);
      expect(storage.updateReservation).not.toHaveBeenCalled();
    });
  });

  it("preserves an explicit custom import reference", async () => {
    await withServer(async (baseUrl) => {
      const post = await request(baseUrl, "POST", { ...baseReservation, id: undefined, status: "pending", reservationCode: "IMPORT-2026-ABC" });
      expect(post.status).toBe(201);
      expect(post.body.reservationCode).toBe("IMPORT-2026-ABC");
      expect(storage.generateReservationCode).not.toHaveBeenCalled();
    });
  });

  it("persists a trimmed reason and one visible tag for POST and PATCH", async () => {
    await withServer(async (baseUrl) => {
      const post = await request(baseUrl, "POST", {
        ...baseReservation,
        id: undefined,
        finalRatePerNight: "0",
        totalRoomAmount: "0",
        specialRateReason: "  Cortesía gerencia  ",
        notes: "[Tarifa $0: Anterior] Observación",
        status: "pending",
        reservationCode: "RES-1796994588655-588",
      });
      expect(post.status).toBe(201);
      expect(post.body.reservationCode).toBe("RES-ZERO");
      expect(storage.createReservation).toHaveBeenCalledWith(expect.objectContaining({
        reservationCode: "RES-ZERO",
        specialRateReason: "Cortesía gerencia",
        notes: "[Tarifa $0: Cortesía gerencia] Observación",
      }), expect.any(Function));

      const patch = await request(baseUrl, "PATCH", {
        finalRatePerNight: "0",
        totalRoomAmount: "0",
        specialRateReason: " Canje comercial ",
      });
      expect(patch.status).toBe(200);
      expect(storage.updateReservation).toHaveBeenCalledWith(
        "reservation-zero",
        expect.objectContaining({
          specialRateReason: "Canje comercial",
          notes: "[Tarifa $0: Canje comercial] Observación",
        }),
      );
    });
  });

  it("rejects explicit null rate and explicit null reason before updating", async () => {
    await withServer(async (baseUrl) => {
      const nullRate = await request(baseUrl, "PATCH", { finalRatePerNight: null });
      expect(nullRate.status).toBe(400);
      expect(storage.updateReservation).not.toHaveBeenCalled();

      state.reservation = { ...baseReservation, finalRatePerNight: "0", specialRateReason: "Viejo motivo" };
      const nullReason = await request(baseUrl, "PATCH", { specialRateReason: null });
      expect(nullReason.status).toBe(400);
      expect(storage.updateReservation).not.toHaveBeenCalled();
    });
  });

  it("validates a reason-only patch against the persisted effective rate", async () => {
    await withServer(async (baseUrl) => {
      state.reservation = { ...baseReservation, finalRatePerNight: "0", specialRateReason: null };
      const missing = await request(baseUrl, "PATCH", { notes: "sin motivo" });
      expect(missing.status).toBe(400);
      expect(storage.updateReservation).not.toHaveBeenCalled();

      const valid = await request(baseUrl, "PATCH", { specialRateReason: " Cortesía " });
      expect(valid.status).toBe(200);
      expect(storage.updateReservation).toHaveBeenCalled();
    });
  });
});


describe("inventory confirmation carried to transactional storage",()=>{
 it("warns on a grouped room change and carries acceptance without changing the rate",async()=>{
  state.reservation={...baseReservation,groupId:"johnson",finalRatePerNight:"133000",totalRoomAmount:"266000"};
  storage.getRoom.mockResolvedValue({id:"room-901",roomTypeId:"room-type-1",roomNumber:"901",isActive:true,isVirtual:false,status:"available"});
  const warning={code:"GROUP_BLOCK_WARNING",canOverride:true,warnings:[],hardDemand:20,operationalInventory:19,date:"2030-01-01"};
  storage.evaluateReservationInventory.mockResolvedValueOnce(warning as any).mockResolvedValueOnce(warning as any);
  await withServer(async baseUrl=>{
   const patch={roomId:"room-901",roomTypeId:"room-type-1",contextGroupId:"johnson"};
   const first=await request(baseUrl,"PATCH",patch);
   expect(first).toMatchObject({status:409,body:{code:"GROUP_BLOCK_WARNING",canOverride:true}});expect(storage.updateReservation).not.toHaveBeenCalled();
   const accepted=await request(baseUrl,"PATCH",{...patch,overrideTentativeGroupWarning:true});
   expect(accepted).toMatchObject({status:200,body:{roomId:"room-901",finalRatePerNight:"133000",totalRoomAmount:"266000"}});
   expect(storage.updateReservation).toHaveBeenCalledWith("reservation-zero",expect.objectContaining({_inventoryContextGroupId:"johnson",_inventoryOverrideTentativeGroupWarning:true}));
  });
 });
 it("carries the explicit confirmation and group context on create",async()=>{
  await withServer(async baseUrl=>{
   const result=await request(baseUrl,"POST",{...baseReservation,overrideTentativeGroupWarning:true,contextGroupId:"group-context"});
   expect(result.status).toBe(201);
   expect(storage.createReservation).toHaveBeenCalledWith(expect.objectContaining({_inventoryOverrideTentativeGroupWarning:true,_inventoryContextGroupId:"group-context"}),expect.any(Function));
  });
 });
 it("never downgrades a confirmed group shortage to a confirmable warning",async()=>{
  storage.evaluateReservationInventory.mockResolvedValueOnce({code:"GROUP_BLOCK_SHORTAGE",canOverride:false,warnings:[],hardDemand:29,operationalInventory:28} as any);
  await withServer(async baseUrl=>{
   const result=await request(baseUrl,"POST",{...baseReservation,overrideTentativeGroupWarning:true});
   expect(result.status).toBe(409);expect(result.body.canOverride).toBe(false);expect(storage.createReservation).not.toHaveBeenCalled();
  });
 });
});
