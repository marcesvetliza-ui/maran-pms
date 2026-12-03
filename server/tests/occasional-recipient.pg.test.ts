import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { lastAuthorizedForRequest } from "./helpers/wsfeLastAuthorizedFixture";
import { operationSnapshot, payloadHash } from "../billing/operationJournal";
import { initAppEnv, resetAppEnvForTests } from "../app-env";

const mocks = vi.hoisted(() => ({
  point: 9900,
  role: "admin",
  authorize: vi.fn(),
  consult: vi.fn(),
}));
vi.mock("../billing/billingConfig", () => ({
  getBillingConfig: async () => ({
    arcaAmbiente: "homologacion",
    puntoVenta: mocks.point,
    puntoVentaHomolog: mocks.point,
    arcaCuit: "30717698130",
  }),
}));
vi.mock("../billing/wsaaClient", () => ({
  getTokenAuth: async () => ({ token: "test", sign: "test" }),
}));
vi.mock("../billing/wsfevClient", () => ({
  feCAESolicitar: mocks.authorize,
  feCompConsultar: mocks.consult,
}));
const suite =
  process.env.CI === "true" &&
  /(127\.0\.0\.1|localhost):5432\/maran_test$/.test(
    process.env.DATABASE_URL || "",
  )
    ? describe
    : describe.skip;
const pool =
  suite === describe
    ? new pg.Pool({ connectionString: process.env.DATABASE_URL })
    : null;
const originalFetch = global.fetch;
const authorization = {
  cae: "71234567890123",
  caeFechaVto: new Date("2026-12-12T15:00:00Z"),
};
let server: any, base: string;
const points: number[] = [],
  operations: string[] = [],
  directory: string[] = [];
async function post(path: string, body: unknown = {}) {
  const response = await originalFetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
}
function request(save?: any) {
  const point = (mocks.point = 10000 + Math.floor(Math.random() * 70000));
  const operationId = randomUUID();
  points.push(point);
  operations.push(operationId);
  directory.push(`billing-recipient-${operationId}`);
  return {
    operationId,
    tipoComprobante: "FB",
    recipientMode: "centro_comprobantes",
    recipientOccasional: true,
    ...(save ? { saveOccasionalRecipient: save } : {}),
    cliente: {
      razonSocial: "Fundación ocasional " + operationId,
      cuit: "30716219867",
      condicionIva: "Exento",
      domicilio: "Calle 123",
    },
    cashArea: "recepcion",
    cashFormaPago: "transferencia",
    cashFormaPagoDetalle: [{ method: "transferencia", amount: 708000 }],
    puntoVenta: point,
    items: [
      {
        descripcion: "Alojamiento en Hotel Maran",
        cantidad: 3,
        precioUnitario: 236000,
        alicuotaIva: "21",
        subtotalNeto: 585123.97,
        subtotal: 708000,
        catalogItem: { source: "accommodation", id: "alojamiento" },
      },
    ],
  };
}
suite(
  "Clientes ocasionales: factura, ficha opcional y recuperación fiscal",
  () => {
    beforeAll(async () => {
      await (await import("../permissions")).loadRolePermissionsCache();
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.user = {
          username: "Synthetic occasional",
          role: mocks.role,
        } as any;
        req.isAuthenticated = () => true;
        next();
      });
      (await import("../billing/routes")).registerBillingRoutes(app);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server.once("listening", resolve));
      base = `http://127.0.0.1:${server.address().port}`;
    });
    beforeEach(() => {
      // ARCA clients and fetch are simulated; preserve the pilot communication policy.
      resetAppEnvForTests();
      initAppEnv({ APP_ENV: "production", NODE_ENV: "production" });
      mocks.role = "admin";
      mocks.authorize.mockReset().mockResolvedValue(authorization);
      mocks.consult.mockReset().mockResolvedValue(null);
      global.fetch = vi.fn(
        async (_url, init) =>
          new Response(lastAuthorizedForRequest(244, init), { status: 200 }),
      ) as any;
    });
    afterEach(() => {
      resetAppEnvForTests();
      initAppEnv({ APP_ENV: "test", NODE_ENV: "test" });
      global.fetch = originalFetch;
    });
    afterAll(async () => {
      global.fetch = originalFetch;
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool!.query(
        "DELETE FROM cash_movements WHERE source_type='comprobante' AND source_id IN(SELECT id::text FROM sales_invoices WHERE punto_venta=ANY($1::int[]))",
        [points],
      );
      await pool!.query(
        "DELETE FROM billing_operations WHERE operation_id=ANY($1::text[])",
        [operations],
      );
      await pool!.query(
        "DELETE FROM sales_invoices WHERE punto_venta=ANY($1::int[])",
        [points],
      );
      await pool!.query(
        "DELETE FROM invoice_counters WHERE punto_venta=ANY($1::int[])",
        [points],
      );
      await pool!.query(
        "DELETE FROM audit_logs WHERE entity_id=ANY($1::text[])",
        [directory],
      );
      await pool!.query("DELETE FROM companies WHERE id=ANY($1::text[])", [
        directory,
      ]);
      await pool!.query("DELETE FROM guests WHERE id=ANY($1::text[])", [
        directory,
      ]);
      await pool?.end();
    });

    it("factura 708000 a una fundación exenta sin crear ficha y reintenta sin duplicar dinero ni autorización", async () => {
      const body = request();
      const before = (
        await pool!.query(
          "SELECT (SELECT COUNT(*) FROM companies) AS companies,(SELECT COUNT(*) FROM guests) AS guests",
        )
      ).rows[0];
      const result = await post("/api/billing/invoices", body);
      expect(result.status, JSON.stringify(result.body)).toBe(201);
      const invoice = (
        await pool!.query("SELECT * FROM sales_invoices WHERE id=$1", [
          result.body.id,
        ])
      ).rows[0];
      expect(invoice).toMatchObject({
        cliente_razon_social: body.cliente.razonSocial,
        cliente_cuit: body.cliente.cuit,
        cliente_condicion_iva: "Exento",
        cliente_domicilio: "Calle 123",
        recipient_entity_id: null,
        center_settlement_status: "settled",
      });
      expect(
        (
          await pool!.query(
            "SELECT (SELECT COUNT(*) FROM companies) AS companies,(SELECT COUNT(*) FROM guests) AS guests",
          )
        ).rows[0],
      ).toEqual(before);
      expect((await post("/api/billing/invoices", body)).body.id).toBe(
        result.body.id,
      );
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
      expect(
        (
          await pool!.query(
            "SELECT amount FROM cash_movements WHERE source_type='comprobante' AND source_id=$1",
            [String(invoice.id)],
          )
        ).rows,
      ).toEqual([{ amount: "708000.00" }]);
    });
    it("guarda una empresa sólo a pedido y conserva la prueba inmutable para recuperar el intento", async () => {
      const body = request({ type: "company" });
      mocks.authorize.mockRejectedValueOnce(
        new Error("Respuesta de ARCA no recibida"),
      );
      expect((await post("/api/billing/invoices", body)).status).toBe(500);
      const invoice = (
        await pool!.query("SELECT * FROM sales_invoices WHERE punto_venta=$1", [
          body.puntoVenta,
        ])
      ).rows[0];
      expect(invoice.recipient_entity_id).toBe(
        `billing-recipient-${body.operationId}`,
      );
      const journal = (
        await pool!.query(
          "SELECT * FROM billing_operations WHERE operation_id=$1",
          [body.operationId],
        )
      ).rows[0];
      expect(journal.request_snapshot).toMatchObject({
        recipientOccasional: true,
        saveOccasionalRecipient: { type: "company" },
        recipientEntity: { type: "company", id: invoice.recipient_entity_id },
      });
      expect(payloadHash(operationSnapshot(journal.request_snapshot))).toBe(
        journal.payload_hash,
      );
      const changed = {
        ...body,
        cliente: {
          ...body.cliente,
          cuit: "30717698130",
          razonSocial: "Otra fundación",
        },
      };
      expect((await post("/api/billing/invoices", changed)).status).toBe(409);
      expect(
        (
          await pool!.query("SELECT razon_social FROM companies WHERE id=$1", [
            invoice.recipient_entity_id,
          ])
        ).rows,
      ).toEqual([{ razon_social: body.cliente.razonSocial }]);
      mocks.consult.mockResolvedValue(authorization);
      const recovered = await post(
        `/api/billing/invoices/${invoice.id}/recover-center`,
      );
      expect(recovered.status, JSON.stringify(recovered.body)).toBe(201);
      expect(recovered.body.id).toBe(invoice.id);
      expect((await post("/api/billing/invoices", body)).body.id).toBe(
        invoice.id,
      );
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
      expect(
        (
          await pool!.query(
            "SELECT COUNT(*)::int AS n FROM companies WHERE id=$1",
            [invoice.recipient_entity_id],
          )
        ).rows[0].n,
      ).toBe(1);
      expect(
        (
          await pool!.query(
            "SELECT COUNT(*)::int AS n FROM cash_movements WHERE source_type='comprobante' AND source_id=$1",
            [String(invoice.id)],
          )
        ).rows[0].n,
      ).toBe(1);
    });
    it("reutiliza una ficha compatible sin modificarla y rechaza documentos con datos diferentes", async () => {
      const body = request({ type: "company" }),
        id = randomUUID();
      directory.push(id);
      // A distinct synthetic document isolates the existing record from other fixtures.
      body.cliente.cuit = "30717698130";
      await pool!.query(
        "INSERT INTO companies(id,razon_social,cuil_cuit,condicion_iva,direccion) VALUES($1,$2,$3,'exento','Domicilio original')",
        [id, body.cliente.razonSocial, body.cliente.cuit],
      );
      const result = await post("/api/billing/invoices", body);
      expect(result.status, JSON.stringify(result.body)).toBe(201);
      expect(
        (
          await pool!.query(
            "SELECT recipient_entity_id FROM sales_invoices WHERE id=$1",
            [result.body.id],
          )
        ).rows[0].recipient_entity_id,
      ).toBe(id);
      expect(
        (await pool!.query("SELECT direccion FROM companies WHERE id=$1", [id]))
          .rows[0].direccion,
      ).toBe("Domicilio original");
      const another = request({ type: "company" });
      another.cliente.cuit = body.cliente.cuit;
      const count = mocks.authorize.mock.calls.length;
      expect((await post("/api/billing/invoices", another)).status).toBe(409);
      expect(mocks.authorize).toHaveBeenCalledTimes(count);
    });
    it("guarda un huésped con nombre explícito y documento sin inventar ni separar nombres", async () => {
      const body = request({
        type: "guest",
        firstName: "Ana María",
        lastName: "Prueba",
      });
      body.cliente = {
        razonSocial: "Ana María Prueba",
        cuit: "",
        condicionIva: "Consumidor Final",
        domicilio: "Calle 123",
        dni: "45678912",
      } as any;
      const result = await post("/api/billing/invoices", body);
      expect(result.status, JSON.stringify(result.body)).toBe(201);
      expect(
        (
          await pool!.query(
            "SELECT first_name,last_name,document_type,document_number FROM guests WHERE id=$1",
            [`billing-recipient-${body.operationId}`],
          )
        ).rows[0],
      ).toEqual({
        first_name: "Ana María",
        last_name: "Prueba",
        document_type: "DNI",
        document_number: "45678912",
      });
    });
    it("dos confirmaciones simultáneas conservan una ficha, una factura y un solo cobro", async () => {
      const body = request({ type: "company" });
      body.cliente.cuit = "30999999990";
      const results = await Promise.all([
        post("/api/billing/invoices", body),
        post("/api/billing/invoices", body),
      ]);
      expect(
        results.some((result) => result.status === 201),
        JSON.stringify(results),
      ).toBe(true);
      expect(
        results.every((result) => [201, 409].includes(result.status)),
      ).toBe(true);
      const retry = await post("/api/billing/invoices", body);
      expect(retry.status, JSON.stringify(retry.body)).toBe(201);
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
      expect(
        (
          await pool!.query(
            "SELECT id FROM companies WHERE regexp_replace(cuil_cuit,'[^0-9]','','g')=$1",
            [body.cliente.cuit],
          )
        ).rows,
      ).toHaveLength(1);
      expect(
        (
          await pool!.query(
            "SELECT id FROM sales_invoices WHERE punto_venta=$1",
            [body.puntoVenta],
          )
        ).rows,
      ).toHaveLength(1);
      expect(
        (
          await pool!.query(
            "SELECT id FROM cash_movements WHERE source_type='comprobante' AND source_id=$1",
            [String(retry.body.id)],
          )
        ).rows,
      ).toHaveLength(1);
    });
    it.each([
      "no-permission",
      "cc",
      "missing-cuit",
      "bad-catalog",
      "missing-mode",
      "foreign-folio",
    ])(
      "rechaza %s antes de crear fichas, facturas o cobros",
      async (scenario) => {
        const body: any = request({ type: "company" });
        if (scenario === "no-permission") mocks.role = "housekeeping";
        if (scenario === "cc") {
          body.cashFormaPago = "cuenta_corriente";
          body.cashFormaPagoDetalle = [
            { method: "cuenta_corriente", amount: 708000 },
          ];
        }
        if (scenario === "missing-cuit") body.cliente.cuit = "";
        if (scenario === "bad-catalog") delete body.items[0].catalogItem;
        if (scenario === "missing-mode") delete body.recipientOccasional;
        if (scenario === "foreign-folio") body.folioId = randomUUID();
        const result = await post("/api/billing/invoices", body);
        expect(result.status, JSON.stringify(result.body)).toBe(
          scenario === "no-permission" ? 403 : 400,
        );
        expect(mocks.authorize).not.toHaveBeenCalled();
        expect(
          (
            await pool!.query("SELECT id FROM companies WHERE id=$1", [
              `billing-recipient-${body.operationId}`,
            ])
          ).rows,
        ).toEqual([]);
        expect(
          (
            await pool!.query(
              "SELECT id FROM sales_invoices WHERE punto_venta=$1",
              [body.puntoVenta],
            )
          ).rows,
        ).toEqual([]);
      },
    );
  },
);
