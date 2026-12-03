import { feCAESolicitar } from "../billing/wsfevClient";
import { lastAuthorizedForRequest } from "./helpers/wsfeLastAuthorizedFixture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initAppEnv, resetAppEnvForTests } from "../app-env";

const originalFetch = global.fetch;

const state = vi.hoisted(() => ({
  events: [] as string[],
  insertValues: [] as any[],
  executeCount: 0,
  savedDraft: null as any,
  authorizationError: null as string | null,
  reconciliationUpdateCount: 0,
  billingConfig: { arcaAmbiente: "ficticio", puntoVenta: 1 } as any,
  schemaError: null as Error | null,
  schemaChecks: 0,
  database: null as any,
}));

vi.mock("drizzle-orm/node-postgres", () => ({drizzle: () => state.database}));
vi.mock("../db", () => {
 const mocked = {
  pool: { connect: async () => ({
    query: async () => ({ rows: [{ table_name: null, locked: true }], rowCount: 0 }),
    release: () => {},
  }) },
  db: {
    transaction: vi.fn(async (action: (tx: any) => Promise<any>) => action({
      execute: vi.fn(async () => ({ rows: [] })),
      insert: vi.fn(() => ({
        values: (values: any) => {
          state.events.push("insert-draft");
          state.insertValues.push(values);
          state.savedDraft = {
            id: 44,
            ...values,
            estado: "autorizacion_pendiente",
            reconciliationStatus: "pendiente",
            reconciliationError: null,
          };
          return { returning: async () => [{ ...state.savedDraft }] };
        },
      })),
    })),
    execute: vi.fn(async (query: any) => {
      const { PgDialect } = await import("drizzle-orm/pg-core");
      const text = new PgDialect().sqlToQuery(query).sql;
      if (text.includes("SELECT id,estado,modo_ficticio FROM sales_invoices")) return { rows: [] };
      state.events.push("execute");
      state.executeCount++;
      if (state.savedDraft && state.authorizationError) {
        state.reconciliationUpdateCount++;
        state.savedDraft.reconciliationError = state.authorizationError;
        return { rows: [] };
      }
      // The execution advances the fictitious invoice counter. Finalization
      // uses the Drizzle update builder mocked below.
      return { rows: [{ ultimo_numero: 7 }] };
    }),
    insert: vi.fn(() => ({
      values: (values: any) => {
        state.events.push("insert-draft");
        state.insertValues.push(values);
        state.savedDraft = {
          id: 44,
          ...values,
          estado: "autorizacion_pendiente",
          reconciliationStatus: "pendiente",
          reconciliationError: null,
        };
        return {
          returning: async () => [{
            ...state.savedDraft,
          }],
        };
      },
    })),
    update: vi.fn(() => ({
      set: (values: any) => {
        state.events.push("update");
        return {
          where: (_condition: unknown) => ({
            returning: async () => [{
              id: 44,
              ...values,
              reconciliationStatus: "pendiente",
            }],
          }),
        };
      },
    })),
  },
 };
 state.database = mocked.db;
 return mocked;
});

vi.mock("../billing/operationJournal", async original => ({ ...await original<typeof import("../billing/operationJournal")>(),
  beginBillingOperation: vi.fn(async (_db, data, identity) => ({ operation_id: data.operationId, fiscal_identity: identity, stage: "prepared", invoice_id: null })),
  operationForInvoice: vi.fn(async () => undefined), billingOperationNumber: vi.fn(async () => {}), billingOperationStage: vi.fn(async () => {}),
}));
vi.mock("../billing/billingConfig", () => ({
  getBillingConfig: vi.fn(async () => state.billingConfig),
}));

vi.mock("../migrate", () => ({
  assertFinancialSchemaReady: vi.fn(() => {
    state.schemaChecks++;
    if (state.schemaError) throw state.schemaError;
  }),
}));

vi.mock("../billing/wsaaClient", () => ({
  getTokenAuth: vi.fn(async () => ({ token: "token", sign: "sign" })),
}));

vi.mock("../billing/wsfevClient", () => ({
  feCAESolicitar: vi.fn(async () => {
    throw new Error("ARCA no responde");
  }),
  feCompConsultar: vi.fn(),
}));

const { emitirFactura,buildComprobanteAsociado } = await import("../billing/invoiceService");

describe("recoverable reservation credit-note emission", () => {
  // Este archivo mockea wsaaClient/wsfevClient por completo pero ejercita el
  // camino real de invoiceService.ts (incluida su llamada directa a AFIP en
  // getNextInvoiceNumberFromAfip cuando arcaAmbiente="homologacion"/
  // "produccion"). El default global de test es APP_ENV=test (fail-closed),
  // así que acá se simula production explícitamente para llegar al fetch
  // mockeado — ver server/tests/setup.ts.
  beforeEach(() => {
    resetAppEnvForTests();
    initAppEnv({ APP_ENV: "production", NODE_ENV: "production" });
    state.events = [];
    state.insertValues = [];
    state.executeCount = 0;
    state.savedDraft = null;
    state.authorizationError = null;
    state.reconciliationUpdateCount = 0;
    state.billingConfig = { arcaAmbiente: "ficticio", puntoVenta: 1 };
    state.schemaError = null;
    state.schemaChecks = 0;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
    resetAppEnvForTests();
  });
  it.each(['ficticio','homologacion','produccion'])('rejects negative or invalid fiscal amounts before numbering in %s', async environment => {
    state.billingConfig.arcaAmbiente = environment;
    const callsBefore = vi.mocked(feCAESolicitar).mock.calls.length;
    const line = (subtotal: number, alicuotaIva: '21' | 'exento' = '21') => ({
      descripcion: 'Consumo o descuento', cantidad: 1, precioUnitario: subtotal,
      subtotalNeto: subtotal, subtotal, alicuotaIva,
    });
    for (const items of [
      [line(4700), line(-5000)],
      [line(-1), line(100, 'exento')], // Positive overall total, negative taxable bucket.
      [line(Number.NaN)],
    ]) {
      await expect(emitirFactura({ tipoComprobante: 'FB', cliente: { razonSocial: 'Prueba', condicionIva: 'Consumidor Final' }, items }))
        .rejects.toMatchObject({ code: 'BILLING_PREFLIGHT_REJECTED', statusCode: 400, authorizationRequested: false });
    }
    expect(state.events).toEqual([]);
    expect(state.insertValues).toHaveLength(0);
    expect(state.schemaChecks).toBe(0);
    expect(vi.mocked(feCAESolicitar).mock.calls.length).toBe(callsBefore);
  });

  it('allows discount lines when the resulting fiscal amounts stay positive', async () => {
    const invoice = await emitirFactura({ tipoComprobante: 'FB', cliente: { razonSocial: 'Prueba', condicionIva: 'Consumidor Final' }, items: [
      { descripcion: 'Consumo', cantidad: 1, precioUnitario: 100, subtotalNeto: 100, subtotal: 121, alicuotaIva: '21' },
      { descripcion: 'Descuento', cantidad: 1, precioUnitario: -10, subtotalNeto: -10, subtotal: -12.1, alicuotaIva: '21' },
    ] });
    expect(Number(invoice.montoTotal)).toBe(108.9);
    expect(Number(invoice.montoNeto)).toBe(90);
    expect(Number(invoice.montoIva21)).toBe(18.9);
  });

  it.each(['ficticio','homologacion','produccion'])('blocks an internal original before counters, drafts or ARCA in %s',async environment=>{
    state.billingConfig.arcaAmbiente=environment;
    const callsBefore=vi.mocked(feCAESolicitar).mock.calls.length;
    await expect(emitirFactura({tipoComprobante:'NCB',cliente:{razonSocial:'Prueba',condicionIva:'Consumidor Final'},items:[{descripcion:'Descuento',cantidad:1,precioUnitario:100,subtotal:100,subtotalNeto:0,alicuotaIva:'no_gravado'}],facturaOriginalId:12,comprobanteAsociado:{tipo:'cierre_habitacion',puntoVenta:5,numero:14}})).rejects.toMatchObject({code:'BILLING_INVALID_FISCAL_TYPE',statusCode:400});
    expect(()=>buildComprobanteAsociado({tipo_comprobante:'cierre_habitacion',punto_venta:5,numero:14})).toThrow(/voucher interno/);
    expect(state.events).toEqual([]);expect(state.insertValues).toHaveLength(0);expect(state.schemaChecks).toBe(0);expect(vi.mocked(feCAESolicitar).mock.calls.length).toBe(callsBefore);
  });

  it("persists an authorization-pending NC with its charge map before finalizing it", async () => {
    const invoice = await emitirFactura({
      tipoComprobante: "NCB",
      cliente: { razonSocial: "Consumidor Final", condicionIva: "Consumidor Final" },
      items: [{
        descripcion: "Alojamiento",
        cantidad: 1,
        precioUnitario: 100,
        alicuotaIva: "no_gravado",
        subtotalNeto: 0,
        subtotal: 100,
      }],
      reservaId: "reservation-1",
      facturaOriginalId: 12,
      sourceChargeIds: ["charge-1"],
      sourceChargeAmounts: { "charge-1": 100 },
      recoverableCreditNote: true,
    });

    expect(state.events).toEqual(["execute", "insert-draft", "update"]);
    expect(state.insertValues[0]).toMatchObject({
      estado: "autorizacion_pendiente",
      reconciliationStatus: "pendiente",
      notaCreditoId: 12,
      // jsonb columns must receive the raw object — drizzle-orm serializes it
      // itself. Pre-stringifying here previously stored a double-encoded
      // jsonb scalar string, which silently broke jsonb_agg() rollups (e.g.
      // the group invoice snapshot's credit computation).
      sourceChargeAmounts: { "charge-1": 100 },
    });
    expect(invoice).toMatchObject({ id: 44, estado: "emitida" });
  });

  it("runs the draft hook in the insert transaction and aborts before authorization on failure", async () => {
    const input = {
      tipoComprobante: "FB" as const,
      cliente: { razonSocial: "Consumidor Final", condicionIva: "Consumidor Final" },
      items: [{
        descripcion: "Alojamiento",
        cantidad: 1,
        precioUnitario: 100,
        alicuotaIva: "no_gravado" as const,
        subtotalNeto: 0,
        subtotal: 100,
      }],
      reservaId: "reservation-1",
      creditReapplicationIntent: { operationId: "operation-12345678901234567890" },
    };
    const hook = vi.fn(async (_tx: any, draft: any) => {
      state.events.push("draft-hook");
      draft.creditReapplicationIntent = { operationId: "durable" };
    });
    await emitirFactura({ ...input, beforeDraftInsert: hook });
    expect(state.events).toEqual(["execute", "draft-hook", "insert-draft", "update"]);
    expect(state.insertValues[0].creditReapplicationIntent).toEqual({ operationId: "durable" });

    state.events = [];
    state.insertValues = [];
    state.savedDraft = null;
    await expect(emitirFactura({
      ...input,
      beforeDraftInsert: async () => {
        state.events.push("draft-hook-failed");
        throw new Error("credit changed");
      },
    })).rejects.toThrow("credit changed");
    expect(state.events).toEqual(["execute", "draft-hook-failed"]);
    expect(state.insertValues).toHaveLength(0);
  });

  it("persists a group-payment recovery instruction before ARCA authorization", async () => {
    const groupPaymentIntent = {
      endpoint: "/api/groups/group-canonical/payment",
      body: {
        paymentRows: [{ method: "cash", amount: "300000.00", reference: "CANON-300" }],
        distributionDetail: { "room-1": 100000, "room-2": 100000, "room-3": 100000 },
        settlementBreakdown: {
          documentTotal: 360000,
          appliedAdvances: 60000,
          newCollection: 300000,
        },
      },
    };

    const invoice = await emitirFactura({
      tipoComprobante: "FB",
      cliente: { razonSocial: "Empresa canónica", cuit: "30712345678", condicionIva: "Responsable Inscripto" },
      items: [{
        descripcion: "Alojamiento grupal",
        cantidad: 1,
        precioUnitario: 360000,
        alicuotaIva: "no_gravado",
        subtotalNeto: 0,
        subtotal: 360000,
      }],
      groupId: "group-canonical",
      groupPaymentIntent,
    });

    expect(state.events).toEqual(["execute", "insert-draft", "update"]);
    expect(state.insertValues[0]).toMatchObject({
      groupId: "group-canonical",
      groupPaymentIntent,
      estado: "autorizacion_pendiente",
      reconciliationStatus: "pendiente",
    });
    expect(invoice).toMatchObject({ id: 44, estado: "emitida" });
  });

  it("keeps the pending draft and stores the ARCA error when authorization fails after saving it", async () => {
    state.billingConfig = {
      arcaAmbiente: "homologacion",
      puntoVenta: 1,
      puntoVentaHomolog: 99,
      arcaCuit: "30-12345678-9",
    };
    state.authorizationError = "ARCA no responde";
    global.fetch = vi.fn(async (_url, init) => new Response(
      lastAuthorizedForRequest(6, init),
      { status: 200 },
    )) as any;

    await expect(emitirFactura({
      tipoComprobante: "NCB",
      cliente: { razonSocial: "Consumidor Final", condicionIva: "Consumidor Final" },
      items: [{
        descripcion: "Alojamiento",
        cantidad: 1,
        precioUnitario: 100,
        alicuotaIva: "no_gravado",
        subtotalNeto: 0,
        subtotal: 100,
      }],
      reservaId: "reservation-1",
      facturaOriginalId: 12,
      sourceChargeIds: ["charge-1"],
      sourceChargeAmounts: { "charge-1": 100 },
      recoverableCreditNote: true,
    })).rejects.toThrow("ARCA no responde");

    expect(state.events).toEqual(["execute", "insert-draft", "execute"]);
    expect(state.reconciliationUpdateCount).toBe(1);
    expect(state.savedDraft).toMatchObject({
      estado: "autorizacion_pendiente",
      reconciliationStatus: "pendiente",
      reconciliationError: "ARCA no responde",
      notaCreditoId: 12,
      sourceChargeAmounts: { "charge-1": 100 },
    });
  });

  it("rejects a recoverable invoice before numbering or persistence when the financial schema is outdated", async () => {
    state.schemaError = Object.assign(
      new Error("El esquema financiero no está actualizado."),
      { statusCode: 503, code: "FINANCIAL_SCHEMA_NOT_READY" },
    );

    await expect(emitirFactura({
      tipoComprobante: "FB",
      cliente: { razonSocial: "Empresa", condicionIva: "Consumidor Final" },
      items: [{
        descripcion: "Alojamiento grupal",
        cantidad: 1,
        precioUnitario: 100,
        alicuotaIva: "no_gravado",
        subtotalNeto: 0,
        subtotal: 100,
      }],
      groupId: "group-1",
      groupPaymentIntent: {
        endpoint: "/api/groups/group-1/payment",
        body: { paymentRows: [{ method: "cash", amount: "100.00" }] },
      },
    })).rejects.toMatchObject({
      statusCode: 503,
      code: "FINANCIAL_SCHEMA_NOT_READY",
    });

    expect(state.schemaChecks).toBe(1);
    expect(state.events).toEqual([]);
    expect(state.insertValues).toEqual([]);
  });
  it.each(["missing-number", "http-error", "timeout"])("stops before counter/draft/authorization writes when numbering fails: %s", async failure => {
    state.billingConfig={arcaAmbiente:"homologacion",puntoVenta:5,puntoVentaHomolog:5,arcaCuit:"30-12345678-9"};
    vi.mocked(feCAESolicitar).mockClear();
    global.fetch=vi.fn(async () => {
      if (failure === "timeout") throw new DOMException("Timed out", "TimeoutError");
      return new Response("<soap:Envelope><soap:Body>Servicio no disponible</soap:Body></soap:Envelope>", {status:failure === "http-error" ? 503 : 200});
    }) as any;
    await expect(emitirFactura({
      tipoComprobante:"FB",cliente:{razonSocial:"Synthetic recipient",condicionIva:"Consumidor Final"},
      items:[{descripcion:"Synthetic lodging",cantidad:1,precioUnitario:100,alicuotaIva:"no_gravado",subtotalNeto:0,subtotal:100}],
      reservaId:"synthetic-reservation",paymentId:"synthetic-payment",
    })).rejects.toMatchObject({code:"FISCAL_NUMBER_LOOKUP_FAILED",statusCode:failure === "timeout" ? 504 : 502});
    expect(state.events).toEqual([]);
    expect(state.insertValues).toEqual([]);
    expect(feCAESolicitar).not.toHaveBeenCalled();
  });

});
