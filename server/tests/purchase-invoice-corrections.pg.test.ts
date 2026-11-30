import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
let db: typeof import("../db").db;
let enter: typeof import("../purchase-invoice-stock").enterPurchaseInvoiceStock;
let correct: typeof import("../purchase-invoice-corrections").correctPurchaseInvoiceStock;
let annul: typeof import("../purchase-invoice-corrections").annulPurchaseInvoice;
const url = process.env.DATABASE_URL;
if (url && !/test/i.test(new URL(url).pathname))
  throw Error("Disposable test database required");
const actor = {
  id: "synthetic-purchase-stock-admin",
  name: "Administración de prueba",
};
const read = async (tx: any, id: number) =>
  (
    await tx.execute(
      sql`SELECT *,updated_at::text AS metadata_version FROM purchase_invoices WHERE id=${id}`,
    )
  ).rows[0] as any;
const stock = async (tx: any, item: string) =>
  Number(
    (
      await tx.execute(
        sql`SELECT current_stock FROM inventory_items WHERE id=${item}`,
      )
    ).rows[0].current_stock,
  );
async function fixture(
  run: (tx: any, f: any) => Promise<void>,
  packaged = false,
) {
  const rollback = Error("rollback disposable fixture");
  try {
    await db.transaction(async (tx) => {
      const supplier = Number(
        (
          await tx.execute(
            sql`INSERT INTO accounting_suppliers(razon_social,cuit,condicion_iva) VALUES('Proveedor de prueba',${randomUUID()},'responsable_inscripto') RETURNING id`,
          )
        ).rows[0].id,
      );
      const item = String(
        (
          await tx.execute(
            sql`INSERT INTO inventory_items(name,unit,cost_price) VALUES('Artículo de prueba','unidad',10) RETURNING id`,
          )
        ).rows[0].id,
      );
      const warehouse = String(
        (
          await tx.execute(
            sql`INSERT INTO inventory_warehouses(name) VALUES('Depósito de prueba') RETURNING id`,
          )
        ).rows[0].id,
      );
      const id = Number(
        (
          await tx.execute(sql`INSERT INTO purchase_invoices(tipo_comprobante,supplier_id,proveedor_nombre,numero_comprobante,fecha_emision,periodo,monto_neto,monto_total,saldo_pendiente,estado,condicion_pago)
        VALUES('FACT-C',${supplier},'Proveedor de prueba','00000510','2026-11-30','11/2026',50,50,50,'pendiente','cuenta_corriente') RETURNING id`)
        ).rows[0].id,
      );
      await enter(
        tx as any,
        id,
        supplier,
        [
          {
            itemId: item,
            warehouseId: warehouse,
            quantity: 5,
            unitCost: 10,
            vatRate: null,
            ...(packaged ? { unit: "paquete", stockUnitsPerInput: 6 } : {}),
          },
        ],
        "Ingreso original",
        actor.id,
        "FACT-C",
      );
      const line = (
        await tx.execute(
          sql`SELECT * FROM purchase_invoice_lines WHERE invoice_id=${id}`,
        )
      ).rows[0];
      const row = {
        originalLineId: Number(line.id),
        itemId: item,
        warehouseId: warehouse,
        quantity: 5,
        unit: packaged ? "paquete" : "unidad",
        unitCost: 10,
        vatRate: null,
      };
      const input = async (stockAction: string, quantity?: number) => ({
        stockAction,
        reason: "Corrección solicitada por Administración",
        expectedPurchaseVersion: (await read(tx, id)).metadata_version,
        ...(quantity === undefined
          ? {}
          : { stockItems: [{ ...row, quantity }] }),
      });
      await run(tx, { id, item, warehouse, row, input });
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
describe.skipIf(!url)(
  "Compra con stock: corrección y anulación auditadas",
  () => {
    beforeAll(async () => {
      ({ db } = await import("../db"));
      ({ enterPurchaseInvoiceStock: enter } =
        await import("../purchase-invoice-stock"));
      ({ correctPurchaseInvoiceStock: correct, annulPurchaseInvoice: annul } =
        await import("../purchase-invoice-corrections"));
    });
    it("annuls while preserving stock, original lines and ledger, and cannot reverse it on a repeated request", async () =>
      fixture(async (tx, f) => {
        const before = (
          await tx.execute(
            sql`SELECT * FROM stock_movements WHERE source_id=${String(f.id)} AND source_type='purchase_invoice'`,
          )
        ).rows;
        await annul(tx, f.id, await f.input("keep"), actor, true);
        expect((await read(tx, f.id)).estado).toBe("anulado");
        expect(await stock(tx, f.item)).toBe(5);
        expect(
          (
            await tx.execute(
              sql`SELECT * FROM stock_movements WHERE source_id=${String(f.id)} AND source_type='purchase_invoice'`,
            )
          ).rows,
        ).toEqual(before);
        expect(
          (
            await tx.execute(
              sql`SELECT * FROM purchase_invoice_lines WHERE invoice_id=${f.id}`,
            )
          ).rows,
        ).toHaveLength(1);
        expect(
          await annul(tx, f.id, await f.input("reverse"), actor, true),
        ).toMatchObject({ alreadyAnnulled: true });
        expect(await stock(tx, f.item)).toBe(5);
      }));
    it("reverses the actual received quantity and identifies the invoice, supplier and reason in the new movement", async () =>
      fixture(async (tx, f) => {
        await annul(tx, f.id, await f.input("reverse"), actor, true);
        expect(await stock(tx, f.item)).toBe(0);
        expect(
          Number(
            (
              await tx.execute(
                sql`SELECT current_stock FROM warehouse_stock WHERE item_id=${f.item} AND warehouse_id=${f.warehouse}`,
              )
            ).rows[0].current_stock,
          ),
        ).toBe(0);
        const movements = (
          await tx.execute(
            sql`SELECT * FROM stock_movements WHERE item_id=${f.item} ORDER BY created_at,id`,
          )
        ).rows as any[];
        expect(movements).toHaveLength(2);
        const reversal = movements.find(
          (m) => m.source_type === "source_stock_reversal",
        );
        expect(reversal.notes).toContain(
          "eliminación de factura de compra FACT-C 00000510 — Proveedor de prueba",
        );
        expect(reversal.notes).toContain("Corrección solicitada");
        expect(
          Number(reversal.previous_stock) - Number(reversal.new_stock),
        ).toBe(5);
        await annul(tx, f.id, await f.input("reverse"), actor, true);
        expect(await stock(tx, f.item)).toBe(0);
      }));
    it("rolls back a consumed-stock reversal and still permits preserving stock", async () =>
      fixture(async (tx, f) => {
        await tx.execute(
          sql`UPDATE warehouse_stock SET current_stock=1 WHERE item_id=${f.item}`,
        );
        await tx.execute(
          sql`UPDATE inventory_items SET current_stock=1 WHERE id=${f.item}`,
        );
        const input = await f.input("reverse");
        await expect(
          tx.transaction((save: any) => annul(save, f.id, input, actor, true)),
        ).rejects.toThrow("consumió");
        expect((await read(tx, f.id)).estado).toBe("pendiente");
        expect(await stock(tx, f.item)).toBe(1);
        expect(
          (
            await tx.execute(
              sql`SELECT id FROM inventory_source_reversals WHERE source_type='purchase_invoice' AND source_id=${String(f.id)}`,
            )
          ).rows,
        ).toHaveLength(0);
        await annul(tx, f.id, await f.input("keep"), actor, true);
        expect((await read(tx, f.id)).estado).toBe("anulado");
        expect(await stock(tx, f.item)).toBe(1);
      }));
    it("requires a stock decision, a current version, a reason and the stock permission", async () =>
      fixture(async (tx, f) => {
        await expect(
          annul(tx, f.id, await f.input("keep"), actor, false),
        ).rejects.toMatchObject({ statusCode: 403 });
        await expect(annul(tx, f.id, {}, actor, true)).rejects.toMatchObject({
          statusCode: 409,
        });
        await expect(
          annul(
            tx,
            f.id,
            { ...(await f.input("keep")), reason: "" },
            actor,
            true,
          ),
        ).rejects.toMatchObject({ statusCode: 400 });
        await expect(
          annul(
            tx,
            f.id,
            { ...(await f.input("keep")), expectedPurchaseVersion: "stale" },
            actor,
            true,
          ),
        ).rejects.toMatchObject({ statusCode: 409 });
        expect(await stock(tx, f.item)).toBe(5);
        expect((await read(tx, f.id)).estado).toBe("pendiente");
      }));
    it("preserves paid purchases and stock until their settlements are resolved", async () =>
      fixture(async (tx, f) => {
        await tx.execute(
          sql`UPDATE purchase_invoices SET estado='pagado',saldo_pendiente=0 WHERE id=${f.id}`,
        );
        const before = await read(tx, f.id);
        await expect(
          annul(tx, f.id, await f.input("reverse"), actor, true),
        ).rejects.toThrow("pagos o compensaciones");
        expect(await read(tx, f.id)).toEqual(before);
        expect(await stock(tx, f.item)).toBe(5);
      }));
    it("applies only the increase, preserving catalog cost and the original entry", async () =>
      fixture(async (tx, f) => {
        await correct(
          tx,
          await read(tx, f.id),
          await f.input("adjust", 8),
          actor,
        );
        expect(await stock(tx, f.item)).toBe(8);
        const movements = (
          await tx.execute(
            sql`SELECT * FROM stock_movements WHERE item_id=${f.item}`,
          )
        ).rows as any[];
        expect(movements).toHaveLength(2);
        expect(
          movements.find((m) => m.notes.startsWith("Corrección")).quantity,
        ).toBe("3.000");
        expect(
          Number(
            (
              await tx.execute(
                sql`SELECT cost_price FROM inventory_items WHERE id=${f.item}`,
              )
            ).rows[0].cost_price,
          ),
        ).toBe(10);
      }));
    it("can correct the detail without moving stock, then reconciles a later edit against the actual ledger", async () =>
      fixture(async (tx, f) => {
        await correct(
          tx,
          await read(tx, f.id),
          await f.input("keep", 7),
          actor,
        );
        expect(await stock(tx, f.item)).toBe(5);
        const line = (
          await tx.execute(
            sql`SELECT id FROM purchase_invoice_lines WHERE invoice_id=${f.id}`,
          )
        ).rows[0];
        const input = await f.input("adjust", 8);
        input.stockItems[0].originalLineId = Number(line.id);
        await correct(tx, await read(tx, f.id), input, actor);
        expect(await stock(tx, f.item)).toBe(8);
        expect(
          (await read(tx, f.id)).special_details.purchaseStockDetached,
        ).toBe(false);
        await annul(tx, f.id, await f.input("reverse"), actor, true);
        expect(await stock(tx, f.item)).toBe(0);
      }));
    it("rejects a reduction of consumed stock atomically", async () =>
      fixture(async (tx, f) => {
        await tx.execute(
          sql`UPDATE warehouse_stock SET current_stock=1 WHERE item_id=${f.item}`,
        );
        await tx.execute(
          sql`UPDATE inventory_items SET current_stock=1 WHERE id=${f.item}`,
        );
        const input = await f.input("adjust", 1);
        await expect(
          tx.transaction(async (save: any) =>
            correct(save, await read(save, f.id), input, actor),
          ),
        ).rejects.toThrow("Stock insuficiente");
        expect(await stock(tx, f.item)).toBe(1);
        expect(
          Number(
            (
              await tx.execute(
                sql`SELECT quantity FROM purchase_invoice_lines WHERE invoice_id=${f.id}`,
              )
            ).rows[0].quantity,
          ),
        ).toBe(5);
      }));
    it.each(["keep", "adjust"])(
      "can remove all incorrect article lines with %s and later reconciles the actual stock",
      async (action) =>
        fixture(async (tx, f) => {
          const input = await f.input(action);
          input.stockItems = [];
          await correct(tx, await read(tx, f.id), input, actor);
          expect(
            (
              await tx.execute(
                sql`SELECT id FROM purchase_invoice_lines WHERE invoice_id=${f.id}`,
              )
            ).rows,
          ).toHaveLength(0);
          expect(await stock(tx, f.item)).toBe(action === "keep" ? 5 : 0);
          const next = await f.input("adjust", 3);
          delete next.stockItems[0].originalLineId;
          await correct(tx, await read(tx, f.id), next, actor);
          expect(await stock(tx, f.item)).toBe(3);
        }),
    );
    it("retains the original package conversion when editing quantities", async () =>
      fixture(async (tx, f) => {
        await correct(
          tx,
          await read(tx, f.id),
          await f.input("adjust", 4),
          actor,
        );
        expect(await stock(tx, f.item)).toBe(24);
      }, true));
  },
);
