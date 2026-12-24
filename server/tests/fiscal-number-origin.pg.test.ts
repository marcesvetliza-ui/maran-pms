import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lastAuthorizedForRequest } from "./helpers/wsfeLastAuthorizedFixture";

const mocks = vi.hoisted(() => ({ point: 5, last: 976, authorize: vi.fn(), consult: vi.fn() }));
vi.mock("../billing/billingConfig", () => ({ getBillingConfig: async () => ({
  arcaAmbiente: "homologacion", puntoVentaHomolog: mocks.point, puntoVenta: 1, arcaCuit: "30-12345678-9",
}) }));
vi.mock("../billing/wsaaClient", () => ({ getTokenAuth: async () => ({ token: "synthetic", sign: "synthetic" }) }));
vi.mock("../billing/wsfevClient", () => ({ feCAESolicitar: mocks.authorize, feCompConsultar: mocks.consult }));

const url = process.env.DATABASE_URL;
const enabled = !!url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname) && /test/i.test(new URL(url).pathname);
const suite = enabled ? describe : describe.skip;
const pool = enabled ? new pg.Pool({ connectionString: url }) : null;
const originalFetch = global.fetch;
let migration: string;
let emit: typeof import("../billing/invoiceService").emitirFactura;
const indexName = "sales_invoices_tipo_pv_numero_origin_unique";
const oldConstraint = "sales_invoices_tipo_comprobante_punto_venta_numero_key";

async function isolated(run: (client: pg.PoolClient) => Promise<void>) {
  const client = await pool!.connect();
  const schema = "number_origin_" + randomUUID().replaceAll("-", "");
  try {
    await client.query('CREATE SCHEMA "' + schema + '"');
    await client.query('SET search_path TO "' + schema + '",public');
    await client.query("CREATE TABLE sales_invoices(id serial PRIMARY KEY,tipo_comprobante text NOT NULL,punto_venta int NOT NULL,numero int NOT NULL,modo_ficticio boolean,historic jsonb,CONSTRAINT " + oldConstraint + " UNIQUE(tipo_comprobante,punto_venta,numero))");
    await run(client);
  } finally {
    await client.query("SET search_path TO public");
    await client.query('DROP SCHEMA "' + schema + '" CASCADE');
    client.release();
  }
}
const minimal = "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,modo_ficticio,historic) VALUES('FB',5,$1,$2,$3)";

suite("Synthetic/fiscal number migration", () => {
  beforeAll(async () => { migration = (await import("../migrate")).SALES_INVOICES_TIPO_PV_NUMERO_UNIQUE_MIGRATION_SQL; });

  it("preserves history and permits one fiscal and one synthetic document with the same number", async () => isolated(async client => {
    await client.query(minimal, [977, true, { source: "historical", linkedPayment: "synthetic-payment" }]);
    const before = (await client.query("SELECT row_to_json(s) AS value FROM sales_invoices s ORDER BY id")).rows;
    await client.query(migration);
    expect((await client.query("SELECT to_jsonb(s) - 'fiscal_identity' AS value FROM sales_invoices s ORDER BY id")).rows).toEqual(before);
    expect((await client.query("SELECT fiscal_identity FROM sales_invoices")).rows).toEqual([{ fiscal_identity: null }]);
    await client.query(minimal, [977, false, { source: "arca" }]);
    expect((await client.query("SELECT count(*)::int AS n FROM sales_invoices WHERE numero=977")).rows[0].n).toBe(2);
    await client.query("UPDATE sales_invoices SET modo_ficticio=true,fiscal_identity=$1 WHERE numero=977 AND modo_ficticio IS FALSE", [JSON.stringify({ environment: "homologacion" })]);
    await expect(client.query(minimal, [977, false, {}])).rejects.toMatchObject({ code: "23505" });
    await expect(client.query(minimal, [977, true, {}])).rejects.toMatchObject({ code: "23505" });
    await expect(client.query(minimal, [977, null, {}])).rejects.toMatchObject({ code: "23505" });
    await client.query(minimal, [978, null, { source: "unknown" }]);
    await expect(client.query(minimal, [978, false, {}])).rejects.toMatchObject({ code: "23505" });
    await client.query(minimal, [978, true, {}]);
    const notices: pg.NoticeMessage[] = [];
    const capture = (notice: pg.NoticeMessage) => notices.push(notice);
    client.on("notice", capture);
    try { await client.query(migration); } finally { client.off("notice", capture); }
    expect(notices.filter(n => /already exists|skipping/i.test(n.message))).toEqual([]);
    expect((await client.query("SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='sales_invoices'::regclass AND conname=$1", [oldConstraint])).rows[0].n).toBe(0);
  }));

  it("keeps the former protection when a replacement index has an incompatible definition", async () => isolated(async client => {
    await client.query(minimal, [977, true, { unchanged: true }]);
    await client.query("CREATE UNIQUE INDEX " + indexName + " ON sales_invoices(tipo_comprobante,punto_venta,numero)");
    await expect(client.query(migration)).rejects.toThrow(/definición esperada/);
    expect((await client.query("SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='sales_invoices'::regclass AND conname=$1", [oldConstraint])).rows[0].n).toBe(1);
    await expect(client.query(minimal, [977, false, {}])).rejects.toMatchObject({ code: "23505" });
  }));
});

type Request = Parameters<typeof import("../billing/invoiceService").emitirFactura>[0];
function request(point: number): Request {
  return {
    operationId: randomUUID(), tipoComprobante: "FB", puntoVentaOverride: point,
    reservaId: randomUUID(),
    cliente: { razonSocial: "Synthetic recipient", condicionIva: "Consumidor Final" },
    items: [{ descripcion: "Synthetic lodging", cantidad: 1, precioUnitario: 121, alicuotaIva: "21", subtotalNeto: 100, subtotal: 121 }],
    prefacturaRecovery: { version: 2, payments: [], checkoutRequested: false },
  } as Request;
}
async function oldInvoice(point: number, simulated: boolean | null) {
  const owner = randomUUID();
  const inserted = await pool!.query("INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_iva21,monto_total,estado,modo_ficticio,cae,reserva_id,items) VALUES('FB',$1,977,CURRENT_DATE,'Synthetic historical recipient','Consumidor Final',100,21,121,'emitida',$2,$3,$4,$5) RETURNING id", [
    point, simulated, simulated ? "79999999999999" : null, owner,
    JSON.stringify([{ descripcion: "Historical lodging", cantidad: 1, subtotal: 121 }]),
  ]);
  return { id: inserted.rows[0].id as number, owner };
}
async function monetaryCounts() {
  return (await pool!.query("SELECT (SELECT count(*) FROM payments)::int AS payments,(SELECT count(*) FROM cash_movements)::int AS cash,(SELECT count(*) FROM account_movements)::int AS accounts,(SELECT count(*) FROM folio_movements)::int AS folios")).rows[0];
}
async function cleanup(point: number) {
  await pool!.query("DELETE FROM billing_operations WHERE fiscal_identity->>'pointOfSale'=$1", [String(point)]);
  await pool!.query("DELETE FROM sales_invoices WHERE punto_venta=$1", [point]);
  await pool!.query("DELETE FROM invoice_counters WHERE punto_venta=$1", [point]);
}

suite("Fiscal numbering with historical synthetic vouchers", () => {
  beforeAll(async () => {
    migration = (await import("../migrate")).SALES_INVOICES_TIPO_PV_NUMERO_UNIQUE_MIGRATION_SQL;
    await pool!.query(migration);
    ({ emitirFactura: emit } = await import("../billing/invoiceService"));
  });
  beforeEach(() => {
    mocks.point = 20000 + (parseInt(randomUUID().slice(0, 6), 16) % 60000);
    mocks.last = 976;
    mocks.authorize.mockReset().mockImplementation(async (input: { numero: number }) => {
      mocks.last = input.numero;
      return { cae: "71234567890123", caeFechaVto: new Date("2026-12-31T12:00:00Z") };
    });
    mocks.consult.mockReset().mockResolvedValue(null);
    global.fetch = vi.fn(async (_url, init) => new Response(lastAuthorizedForRequest(mocks.last, init), { status: 200 })) as any;
  });

  it("issues the number returned by ARCA while preserving a historical synthetic invoice and its payment", async () => {
    const point = mocks.point;
    const old = await oldInvoice(point, true);
    const payment = randomUUID();
    await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,status,invoice_ref) VALUES($1,$2,121,'efectivo',CURRENT_DATE,'active',$3)", [payment, old.owner, JSON.stringify({ id: old.id, tipoComprobante: "FB", puntoVenta: point, numero: 977 })]);
    const beforeInvoice = (await pool!.query("SELECT row_to_json(s) AS value FROM sales_invoices s WHERE id=$1", [old.id])).rows[0].value;
    const beforePayment = (await pool!.query("SELECT row_to_json(p) AS value FROM payments p WHERE id=$1", [payment])).rows[0].value;
    const beforeMoney = await monetaryCounts();
    try {
      const input = request(point);
      const created = await emit(input);
      expect(created).toMatchObject({ tipoComprobante: "FB", puntoVenta: point, numero: 977, modoFicticio: false, estado: "emitida" });
      expect(created.id).not.toBe(old.id);
      expect((await emit(input)).id).toBe(created.id);
      expect(mocks.authorize).toHaveBeenCalledTimes(1);
      expect(mocks.consult).not.toHaveBeenCalled();
      expect((await pool!.query("SELECT row_to_json(s) AS value FROM sales_invoices s WHERE id=$1", [old.id])).rows[0].value).toEqual(beforeInvoice);
      expect((await pool!.query("SELECT row_to_json(p) AS value FROM payments p WHERE id=$1", [payment])).rows[0].value).toEqual(beforePayment);
      expect(await monetaryCounts()).toEqual(beforeMoney);
      expect((await pool!.query("SELECT count(*)::int AS n FROM sales_invoices WHERE punto_venta=$1 AND numero=977", [point])).rows[0].n).toBe(2);
    } finally {
      await pool!.query("DELETE FROM payments WHERE id=$1", [payment]);
      await cleanup(point);
    }
  });

  it.each([false, null, "flag-with-fiscal-identity"] as const)("never skips a non-synthetic or unknown historical voucher: %s", async simulated => {
    const point = mocks.point;
    const old = await oldInvoice(point, simulated === "flag-with-fiscal-identity" ? true : simulated);
    if (simulated === "flag-with-fiscal-identity") await pool!.query("UPDATE sales_invoices SET fiscal_identity=$2 WHERE id=$1", [old.id, JSON.stringify({ environment: "homologacion" })]);
    const before = (await pool!.query("SELECT row_to_json(s) AS value FROM sales_invoices s WHERE id=$1", [old.id])).rows[0].value;
    try {
      await expect(emit(request(point))).rejects.toMatchObject({ code: "BILLING_NUMBER_CONFLICT", authorizationRequested: false });
      expect(mocks.authorize).not.toHaveBeenCalled();
      expect((await pool!.query("SELECT row_to_json(s) AS value FROM sales_invoices s WHERE id=$1", [old.id])).rows[0].value).toEqual(before);
      expect((await pool!.query("SELECT count(*)::int AS n FROM sales_invoices WHERE punto_venta=$1", [point])).rows[0].n).toBe(1);
    } finally { await cleanup(point); }
  });
});

afterAll(async () => { global.fetch = originalFetch; await pool?.end(); });
