import express from "express";
import * as http from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({
  requireAuth: (req: any, _res: any, next: () => void) => { req.user={id:"purchase-test",role:"admin"}; next(); },
  requireRole: (_roles: string[]) => (_req: any, _res: any, next: () => void) => next(),
  requirePermission: (_resourceKey: string) => (_req: any, _res: any, next: () => void) => next(),
}));
vi.mock("../audit", () => ({ audit: vi.fn() }));
vi.mock("../permissions", async (original) => ({...await original<typeof import("../permissions")>(),hasPermission:()=>true}));

const suite = process.env.DATABASE_URL ? describe : describe.skip;
const pool = process.env.DATABASE_URL ? new pg.Pool({ connectionString: process.env.DATABASE_URL }) : null;
let server: http.Server;
let baseUrl: string;
let vatAccountCreated: number | undefined;

async function request(method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text=await response.text();
  if(!text.startsWith("{")&&!text.startsWith("[")) throw new Error(text.slice(0,2000));
  return { status: response.status, body: JSON.parse(text) as any };
}

suite("PostgreSQL real: factura de compra y stock atómicos", () => {
  beforeAll(async () => {
    if (pool) vatAccountCreated=(await pool.query("INSERT INTO accounting_accounts(codigo,nombre,tipo) VALUES('1.1.4.07.01','IVA crédito prueba','activo') ON CONFLICT(codigo) DO NOTHING RETURNING id")).rows[0]?.id;
    const { registerRoutes } = await import("../routes");
    const app = express();
    app.use(express.json());
    server = http.createServer(app);
    await registerRoutes(server, app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Sin puerto de prueba");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (pool && vatAccountCreated) await pool.query("DELETE FROM accounting_accounts WHERE id=$1",[vatAccountCreated]);
    await pool?.end();
  });

  it.each(["FACT-A","FACT-B","FACT-C"])("descuento %s conserva trazabilidad al editar y reduce deuda y asiento",async tipo=>{
    if(!pool)return;const suffix=randomUUID();const supplier=(await pool.query("INSERT INTO accounting_suppliers(razon_social,cuit,condicion_iva) VALUES($1,$2,'responsable_inscripto') RETURNING id",['Descuento '+suffix,'30'+suffix.replaceAll('-','').slice(0,9)])).rows[0].id;
    let invoiceId:number|undefined;
    try{
      const expenseAccount=(await pool.query("SELECT id FROM accounting_accounts WHERE codigo='2.1.1.01'")).rows[0].id;
      const input={cuentaContableId:expenseAccount,tipoComprobante:tipo,supplierId:supplier,numeroComprobante:'DESC-'+suffix,fechaEmision:'2026-10-07',montoNeto:tipo==='FACT-B'?'121':'100',montoIva21:tipo==='FACT-A'?'21':'0',descuentoDescripcion:'Bonificación',descuentoTipo:tipo==='FACT-B'?'importe':'porcentaje',descuentoImporte:tipo==='FACT-B'?'12.10':'',descuentoPorcentaje:tipo==='FACT-B'?'':'10'};
      const created=await request('POST','/api/purchase-invoices',input);expect(created.status).toBe(201);invoiceId=created.body.id;expect(Number(created.body.monto_total)).toBe(tipo==='FACT-C'?90:108.9);expect(created.body.descuento.originales.montoNeto).toBe(tipo==='FACT-B'?'121.00':'100.00');
      const same=await request('PATCH',`/api/purchase-invoices/${invoiceId}`,input);expect(same.status).toBe(200);expect(same.body.monto_total).toBe(created.body.monto_total);
      const updated=await request('PATCH',`/api/purchase-invoices/${invoiceId}`,{...input,descuentoImporte:tipo==='FACT-B'?'24.20':'',descuentoPorcentaje:tipo==='FACT-B'?'':'20'});expect(updated.status).toBe(200);const total=tipo==='FACT-C'?80:96.8;expect(Number(updated.body.monto_total)).toBe(total);expect(Number(updated.body.saldo_pendiente)).toBe(total);
      const ledger=(await pool.query("SELECT COALESCE(sum(debe),0) AS debe,COALESCE(sum(haber),0) AS haber FROM accounting_entry_lines WHERE entry_id=$1",[updated.body.asiento_id])).rows[0];expect(Number(ledger.debe)).toBe(total);expect(Number(ledger.haber)).toBe(total);
      const detail=await request('GET',`/api/purchase-invoices/${invoiceId}`);expect(detail.body.descuento.importe).toBe(tipo==='FACT-B'?'24.20':'20.00');
    }finally{
      if(invoiceId){await pool.query("DELETE FROM accounting_entry_lines WHERE entry_id IN (SELECT id FROM accounting_entries WHERE origen_tipo='purchase_invoice' AND origen_id=$1)",[invoiceId]);await pool.query("DELETE FROM accounting_entries WHERE origen_tipo='purchase_invoice' AND origen_id=$1",[invoiceId]);await pool.query("DELETE FROM purchase_invoices WHERE id=$1",[invoiceId]);}
      await pool.query("DELETE FROM accounting_suppliers WHERE id=$1",[supplier]);
    }
  });

  it("carga una factura como deuda aunque un cliente antiguo envíe contado, y la cancela recién con una OP", async () => {
    if (!pool) return;
    const suffix = randomUUID();
    const supplier = await pool.query<{ id: number }>(
      "INSERT INTO accounting_suppliers (razon_social, cuit, condicion_iva) VALUES ($1, $2, 'responsable_inscripto') RETURNING id",
      [`Proveedor pago ${suffix}`, `30${suffix.replaceAll("-", "").slice(0, 9)}`],
    );
    const supplierId = supplier.rows[0].id;
    let invoiceId: number | undefined;
    let invoiceEntryId: number | undefined;
    let opId: number | undefined;
    try {
      const created = await request("POST", "/api/purchase-invoices", {
        tipoComprobante: "FACT-A", supplierId,
        numeroComprobante: `PAGO-${suffix}`, fechaEmision: "2026-09-23",
        condicionPago: "contado", montoNeto: "100.00",
      });
      expect(created.status).toBe(201);
      invoiceId = Number(created.body.id);
      invoiceEntryId = Number(created.body.asiento_id);
      expect(created.body).toMatchObject({ condicion_pago: "cuenta_corriente", estado: "pendiente" });
      const lines = await pool.query<{ codigo: string; haber: string }>(
        `SELECT aa.codigo, ael.haber FROM accounting_entry_lines ael
         JOIN accounting_accounts aa ON aa.id = ael.account_id
         WHERE ael.entry_id = $1`, [invoiceEntryId],
      );
      expect(lines.rows).toEqual(expect.arrayContaining([{ codigo: "2.1.1.01", haber: "100.00" }]));
      expect(lines.rows.some((line) => line.codigo === "1.1.1.01" && Number(line.haber) > 0)).toBe(false);
      expect((await pool.query("SELECT id FROM payment_order_items WHERE invoice_id = $1", [invoiceId])).rowCount).toBe(0);

      const op = await request("POST", "/api/payment-orders", {
        supplierId, facturaIds: [invoiceId], fecha: "2026-09-23", formaPago: "transferencia",
      });
      expect(op.status, JSON.stringify(op.body)).toBe(201);
      opId = Number(op.body.id);
      expect((await pool.query("SELECT estado FROM purchase_invoices WHERE id = $1", [invoiceId])).rows[0].estado).toBe("pagado");
      expect((await pool.query("SELECT importe_cancelado FROM payment_order_items WHERE invoice_id = $1", [invoiceId])).rows[0].importe_cancelado).toBe("100.00");
    } finally {
      if (opId) {
        const opEntry = await pool.query<{ asiento_id: number | null }>("SELECT asiento_id FROM payment_orders WHERE id = $1", [opId]);
        await pool.query("DELETE FROM payment_order_items WHERE payment_order_id = $1", [opId]);
        await pool.query("DELETE FROM payment_orders WHERE id = $1", [opId]);
        if (opEntry.rows[0]?.asiento_id) {
          await pool.query("DELETE FROM accounting_entry_lines WHERE entry_id = $1", [opEntry.rows[0].asiento_id]);
          await pool.query("DELETE FROM accounting_entries WHERE id = $1", [opEntry.rows[0].asiento_id]);
        }
      }
      if (invoiceEntryId) {
        await pool.query("DELETE FROM accounting_entry_lines WHERE entry_id = $1", [invoiceEntryId]);
        await pool.query("DELETE FROM accounting_entries WHERE id = $1", [invoiceEntryId]);
      }
      if (invoiceId) await pool.query("DELETE FROM purchase_invoices WHERE id = $1", [invoiceId]);
      await pool.query("DELETE FROM accounting_suppliers WHERE id = $1", [supplierId]);
    }
  });

  it("revierte factura, asiento y primera entrada si falla el segundo artículo", async () => {
    if (!pool) return;
    const suffix = randomUUID();
    const supplier = await pool.query<{ id: number }>(
      `INSERT INTO accounting_suppliers (razon_social, cuit, condicion_iva)
       VALUES ($1, $2, 'responsable_inscripto') RETURNING id`,
      [`Proveedor stock ${suffix}`, `30${suffix.replaceAll("-", "").slice(0, 9)}`],
    );
    const item = await pool.query<{ id: string }>(
      "INSERT INTO inventory_items (name, unit, current_stock, cost_price) VALUES ($1, 'unidad', 3, 9) RETURNING id",
      [`Artículo ${suffix}`],
    );
    const itemId = item.rows[0].id;
    const supplierId = supplier.rows[0].id;
    const numero = `STOCK-${suffix}`;
    const recipeId=randomUUID(),ingredientId=randomUUID();
    await pool.query("INSERT INTO recipes(id,name,is_base) VALUES($1,'Receta costo compra prueba',false)",[recipeId]);
    await pool.query("INSERT INTO recipe_ingredients(id,recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$2,$3,'Insumo',1,'unidad',9)",[ingredientId,recipeId,itemId]);
    const warehouse=(await pool.query("INSERT INTO inventory_warehouses(name) VALUES('Entrada prueba') RETURNING id")).rows[0].id;
    await pool.query("INSERT INTO warehouse_stock(item_id,warehouse_id,current_stock) VALUES($1,$2,3)",[itemId,warehouse]);
    const payload = {
      tipoComprobante: "FACT-A", supplierId, numeroComprobante: numero,
      fechaEmision: "2026-09-23", periodo: "09/2026", condicionPago: "cuenta_corriente",
      montoNeto: "100", stockItems: [
        { itemId, quantity: "2", unitCost: "15", vatRate: "21", warehouseId: warehouse },
        { itemId: randomUUID(), quantity: "1", unitCost: "12", warehouseId: warehouse },
      ],
    };
    try {
      const rejected = await request("POST", "/api/purchase-invoices", payload);
      expect(rejected.status).toBe(400);
      expect(String(rejected.body.error)).toMatch(/Artículo 2/);
      expect((await pool.query("SELECT id FROM purchase_invoices WHERE numero_comprobante = $1", [numero])).rowCount).toBe(0);
      expect((await pool.query("SELECT id FROM purchase_invoice_lines WHERE item_id = $1", [itemId])).rowCount).toBe(0);
      expect((await pool.query("SELECT id FROM stock_movements WHERE item_id = $1", [itemId])).rowCount).toBe(0);
      expect((await pool.query("SELECT id FROM item_price_history WHERE item_id = $1", [itemId])).rowCount).toBe(0);
      expect((await pool.query("SELECT item_id FROM inventory_item_suppliers WHERE item_id = $1", [itemId])).rowCount).toBe(0);
      const stock = await pool.query("SELECT current_stock, cost_price FROM inventory_items WHERE id = $1", [itemId]);
      expect(Number(stock.rows[0].current_stock)).toBe(3);
      expect(Number(stock.rows[0].cost_price)).toBe(9);

      const created = await request("POST", "/api/purchase-invoices", {
        ...payload, montoIva21:"21", descuentoDescripcion:"Bonificación", descuentoTipo:"porcentaje", descuentoPorcentaje:"10", stockItems: [payload.stockItems[0]],
      });
      expect(created.status).toBe(201);
      expect(created.body.asiento_id).toBeTruthy();
      expect(created.body).toMatchObject({monto_neto:"90.00",monto_iva21:"18.90",monto_total:"108.90",saldo_pendiente:"108.90",descuento:{importe:"10.00",base:"100.00",descripcion:"Bonificación"}});
      expect(Number((await pool.query("SELECT cost_price FROM inventory_items WHERE id=$1",[itemId])).rows[0].cost_price)).toBe(15);
      const payable=await pool.query("SELECT haber FROM accounting_entry_lines l JOIN accounting_accounts a ON a.id=l.account_id WHERE l.entry_id=$1 AND a.codigo='2.1.1.01'",[created.body.asiento_id]);expect(Number(payable.rows[0].haber)).toBe(108.9);
      expect((await request("PATCH",`/api/purchase-invoices/${created.body.id}`,{montoNeto:"100"})).status).toBe(409);
      expect((await request("PATCH",`/api/purchase-invoices/${created.body.id}`,{montoNeto:"100",descuentoTipo:"importe",descuentoImporte:"101",descuentoDescripcion:"Excesivo"})).status).toBe(400);
      const lines = await pool.query("SELECT line_number, quantity, unit_price, vat_rate, line_total FROM purchase_invoice_lines WHERE invoice_id = $1", [created.body.id]);
      expect(lines.rows).toMatchObject([{ line_number: 1, quantity: "2.000", unit_price: "15.00", vat_rate: "21", line_total: "30.00" }]);
      const detail = await request("GET", `/api/purchase-invoices/${created.body.id}`);
      expect(detail.body.articleLines).toHaveLength(1);
      const movement = await pool.query(
        "SELECT movement_type, source_type, source_id, new_stock, unit_cost FROM stock_movements WHERE item_id = $1",
        [itemId],
      );
      expect(movement.rows).toMatchObject([{
        movement_type: "entrada", source_type: "purchase_invoice", source_id: String(created.body.id),
        new_stock: "5.000", unit_cost: "15.00",
      }]);
      expect((await request("DELETE", `/api/purchase-invoices/${created.body.id}`)).status).toBe(409);
      expect((await pool.query("SELECT estado FROM purchase_invoices WHERE id = $1", [created.body.id])).rows[0].estado).toBe("pendiente");

      const free = await request("POST", "/api/purchase-invoices", {
        ...payload, numeroComprobante: numero+'-REGALO', stockItems: [{...payload.stockItems[0],unitCost:'0'}],
      });
      expect(free.status).toBe(201);
      const afterFree=(await pool.query("SELECT cost_price,current_stock FROM inventory_items WHERE id=$1",[itemId])).rows[0];
      expect(Number(afterFree.cost_price)).toBe(15);
      expect(Number((await pool.query("SELECT unit_cost FROM recipe_ingredients WHERE id=$1",[ingredientId])).rows[0].unit_cost)).toBe(15);
      expect(Number(afterFree.current_stock)).toBe(7);
      const comparison=await request('GET','/api/inventory/price-history-comparison');
      expect(comparison.status).toBe(200);
      expect(comparison.body.filter((r:any)=>r.item_id===itemId).map((r:any)=>Number(r.unit_price))).toEqual([15,0]);
      expect(Number((await pool.query("SELECT unit_price FROM purchase_invoice_lines WHERE invoice_id=$1",[free.body.id])).rows[0].unit_price)).toBe(0);
      await pool.query("DELETE FROM stock_movements WHERE source_type='purchase_invoice' AND source_id=$1",[String(free.body.id)]);
      await pool.query("DELETE FROM accounting_entry_lines WHERE entry_id=$1",[free.body.asiento_id]);
      await pool.query("DELETE FROM accounting_entries WHERE id=$1",[free.body.asiento_id]);
      await pool.query("DELETE FROM purchase_invoices WHERE id=$1",[free.body.id]);
      await pool.query("DELETE FROM stock_movements WHERE source_type = 'purchase_invoice' AND source_id = $1", [String(created.body.id)]);
      await pool.query("DELETE FROM item_price_history WHERE item_id = $1", [itemId]);
      await pool.query("DELETE FROM inventory_item_suppliers WHERE item_id = $1", [itemId]);
      await pool.query("DELETE FROM accounting_entry_lines WHERE entry_id = $1", [created.body.asiento_id]);
      await pool.query("DELETE FROM accounting_entries WHERE id = $1", [created.body.asiento_id]);
      await pool.query("DELETE FROM purchase_invoices WHERE id = $1", [created.body.id]);
    } finally {
      await pool.query("DELETE FROM recipe_ingredients WHERE id=$1",[ingredientId]);
      await pool.query("DELETE FROM recipes WHERE id=$1",[recipeId]);
      await pool.query("DELETE FROM stock_movements WHERE item_id=$1",[itemId]);
      await pool.query("DELETE FROM item_price_history WHERE item_id=$1",[itemId]);
      await pool.query("DELETE FROM inventory_item_suppliers WHERE item_id=$1",[itemId]);
      await pool.query("DELETE FROM accounting_entry_lines WHERE entry_id IN (SELECT asiento_id FROM purchase_invoices WHERE supplier_id=$1)",[supplierId]);
      await pool.query("DELETE FROM accounting_entries WHERE id IN (SELECT asiento_id FROM purchase_invoices WHERE supplier_id=$1)",[supplierId]);
      await pool.query("DELETE FROM purchase_invoices WHERE supplier_id=$1",[supplierId]);
      await pool.query("DELETE FROM warehouse_stock WHERE item_id=$1",[itemId]);
      await pool.query("DELETE FROM inventory_warehouses WHERE id=$1",[warehouse]);
      await pool.query("DELETE FROM inventory_items WHERE id = $1", [itemId]);
      await pool.query("DELETE FROM accounting_suppliers WHERE id = $1", [supplierId]);
    }
  });

  it("registra renglones repetidos con precios distintos y suma el stock de ambos", async () => {
    if (!pool) return;
    const suffix = randomUUID();
    const supplier = await pool.query<{ id: number }>(
      "INSERT INTO accounting_suppliers (razon_social, cuit, condicion_iva) VALUES ($1, $2, 'responsable_inscripto') RETURNING id",
      [`Proveedor remito ${suffix}`, `31${suffix.replaceAll("-", "").slice(0, 9)}`],
    );
    const item = await pool.query<{ id: string }>(
      "INSERT INTO inventory_items (name, unit, current_stock) VALUES ($1, 'unidad', 1) RETURNING id",
      [`Mercadería ${suffix}`],
    );
    const warehouse = await pool.query<{ id: string }>(
      "INSERT INTO inventory_warehouses (name) VALUES ($1) RETURNING id", [`Depósito ${suffix}`],
    );
    await pool.query("INSERT INTO inventory_unit_conversions(item_id,from_unit,factor) VALUES($1,'caja',6)",[item.rows[0].id]);
    let invoiceId: number | undefined;
    try {
      const created = await request("POST", "/api/purchase-invoices", {
        tipoComprobante: "REMITO", supplierId: supplier.rows[0].id,
        numeroComprobante: `R-${suffix}`, fechaEmision: "2026-09-23", montoNeto: "0",
        stockItems: [
          { itemId: item.rows[0].id, warehouseId: warehouse.rows[0].id, quantity: 2, unitCost: 12, unit:"caja" },
          { itemId: item.rows[0].id, warehouseId: warehouse.rows[0].id, quantity: 3, unitCost: 8 },
        ],
      });
      expect(created.status).toBe(201);
      invoiceId = created.body.id;
      const global = await pool.query("SELECT current_stock FROM inventory_items WHERE id = $1", [item.rows[0].id]);
      const inWarehouse = await pool.query("SELECT current_stock FROM warehouse_stock WHERE warehouse_id = $1 AND item_id = $2", [warehouse.rows[0].id, item.rows[0].id]);
      expect(Number(global.rows[0].current_stock)).toBe(16);
      expect(Number(inWarehouse.rows[0].current_stock)).toBe(15);
      const invoiceLines=await pool.query('SELECT line_number,item_id,quantity,unit_price,line_total,input_unit,stock_quantity,stock_unit FROM purchase_invoice_lines WHERE invoice_id=$1 ORDER BY line_number',[invoiceId]);
      expect(invoiceLines.rows).toHaveLength(2);
      expect(invoiceLines.rows[0]).toMatchObject({line_number:1,item_id:item.rows[0].id,quantity:'2.000',unit_price:'12.00',line_total:'24.00',input_unit:'caja',stock_quantity:'12.000',stock_unit:'unidad'});
      expect(invoiceLines.rows[1]).toMatchObject({line_number:2,item_id:item.rows[0].id,quantity:'3.000',unit_price:'8.00',line_total:'24.00',stock_quantity:'3.000',stock_unit:'unidad'});
      const movements = await pool.query("SELECT source_id, warehouse_id FROM stock_movements WHERE source_type = 'purchase_invoice' AND source_id = $1", [String(invoiceId)]);
      expect(movements.rows).toHaveLength(2);
      expect(movements.rows.some((row) => row.warehouse_id === warehouse.rows[0].id)).toBe(true);
      expect(movements.rows.every((row) => row.warehouse_id === warehouse.rows[0].id)).toBe(true);
    } finally {
      if (invoiceId) {
        await pool.query("DELETE FROM stock_movements WHERE source_type = 'purchase_invoice' AND source_id = $1", [String(invoiceId)]);
        await pool.query("DELETE FROM purchase_invoices WHERE id = $1", [invoiceId]);
      }
      await pool.query("DELETE FROM item_price_history WHERE item_id = $1", [item.rows[0].id]);
      await pool.query("DELETE FROM inventory_item_suppliers WHERE item_id = $1", [item.rows[0].id]);
      await pool.query("DELETE FROM warehouse_stock WHERE item_id = $1", [item.rows[0].id]);
      await pool.query("DELETE FROM inventory_unit_conversions WHERE item_id=$1",[item.rows[0].id]);
      await pool.query("DELETE FROM inventory_items WHERE id = $1", [item.rows[0].id]);
      await pool.query("DELETE FROM inventory_warehouses WHERE id = $1", [warehouse.rows[0].id]);
      await pool.query("DELETE FROM accounting_suppliers WHERE id = $1", [supplier.rows[0].id]);
    }
  });
  it.each([24,120])("convierte una caja de %i sobres sin alterar la equivalencia de otras presentaciones", async content=>{
    const suffix=randomUUID();
    const supplier=(await pool!.query("INSERT INTO accounting_suppliers(razon_social,cuit,condicion_iva) VALUES($1,$2,'responsable_inscripto') RETURNING id",['Azúcar '+suffix,'30'+suffix.replaceAll('-','').slice(0,9)])).rows[0].id;
    const item=(await pool!.query("INSERT INTO inventory_items(name,unit,current_stock,cost_price) VALUES($1,'unidad',0,0) RETURNING id",['Sobres '+suffix])).rows[0].id;
    const warehouse=(await pool!.query("INSERT INTO inventory_warehouses(name) VALUES($1) RETURNING id",['Depósito '+suffix])).rows[0].id;
    let invoiceId:number|undefined;
    try {
      await pool!.query("INSERT INTO inventory_unit_conversions(item_id,from_unit,factor) VALUES($1,'caja',48)",[item]);
      const response=await request('POST','/api/purchase-invoices',{tipoComprobante:'REMITO',supplierId:supplier,numeroComprobante:suffix,fechaEmision:'2026-10-10',montoNeto:'0',stockItems:[{itemId:item,warehouseId:warehouse,quantity:2,unit:'caja',unitCost:content*10,stockUnitsPerInput:content}]});
      expect(response.status,JSON.stringify(response.body)).toBe(201);invoiceId=response.body.id;
      const row=(await pool!.query('SELECT current_stock,cost_price FROM inventory_items WHERE id=$1',[item])).rows[0];
      expect(Number(row.current_stock)).toBe(content*2);expect(Number(row.cost_price)).toBe(10);
      const line=(await pool!.query('SELECT quantity,stock_quantity,input_unit,stock_unit FROM purchase_invoice_lines WHERE invoice_id=$1',[invoiceId])).rows[0];
      expect(Number(line.stock_quantity)/Number(line.quantity)).toBe(content);expect(line.input_unit).toBe('caja');expect(line.stock_unit).toBe('unidad');
      expect(Number((await pool!.query('SELECT factor FROM inventory_unit_conversions WHERE item_id=$1',[item])).rows[0].factor)).toBe(48);
    } finally {
      if(invoiceId){await pool!.query("DELETE FROM stock_movements WHERE source_type='purchase_invoice' AND source_id=$1",[String(invoiceId)]);await pool!.query('DELETE FROM purchase_invoices WHERE id=$1',[invoiceId]);}
      await pool!.query('DELETE FROM item_price_history WHERE item_id=$1',[item]);await pool!.query('DELETE FROM inventory_item_suppliers WHERE item_id=$1',[item]);await pool!.query('DELETE FROM warehouse_stock WHERE item_id=$1',[item]);await pool!.query('DELETE FROM inventory_unit_conversions WHERE item_id=$1',[item]);await pool!.query('DELETE FROM inventory_items WHERE id=$1',[item]);await pool!.query('DELETE FROM inventory_warehouses WHERE id=$1',[warehouse]);await pool!.query('DELETE FROM accounting_suppliers WHERE id=$1',[supplier]);
    }
  });

  it("registra factura, stock y deuda durante corrección de unidades sin alterar recetas incompatibles ni permitir duplicados",async()=>{
    if(!pool)return;
    const {inventoryUnitCorrectionWindow}=await import('../inventoryUnitCorrection');
    const suffix=randomUUID(),recipe=randomUUID();let invoiceId:number|undefined,entryId:number|undefined;
    const supplier=(await pool.query("INSERT INTO accounting_suppliers(razon_social,cuit,condicion_iva) VALUES('Proveedor unidades',$1,'responsable_inscripto') RETURNING id",[suffix])).rows[0].id;
    const item=(await pool.query("INSERT INTO inventory_items(name,unit,current_stock,cost_price) VALUES('Leche entera prueba','litro',3,9) RETURNING id")).rows[0].id;
    const warehouse=(await pool.query("INSERT INTO inventory_warehouses(name) VALUES('Depósito unidades prueba') RETURNING id")).rows[0].id;
    try {
      await pool.query("INSERT INTO recipes(id,name,is_base) VALUES($1,'Salsa panna prueba',false)",[recipe]);
      await pool.query("INSERT INTO recipe_ingredients(id,recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$1,$2,'Leche entera',1,'unidad',9)",[recipe,item]);
      const account=(await pool.query("SELECT id FROM accounting_accounts WHERE codigo='2.1.1.01'")).rows[0].id;
      const payload={cuentaContableId:account,tipoComprobante:'FACT-A',supplierId:supplier,numeroComprobante:suffix,fechaEmision:'2026-11-05',periodo:'11/2026',condicionPago:'cuenta_corriente',montoNeto:'30',montoIva21:'6.30',stockItems:[{itemId:item,warehouseId:warehouse,quantity:2,unit:'litro',unitCost:15,vatRate:'21'}]};
      inventoryUnitCorrectionWindow.enabled=false;
      const blocked=await request('POST','/api/purchase-invoices',payload);expect(blocked.status).toBe(409);
      expect((await pool.query('SELECT id FROM purchase_invoices WHERE numero_comprobante=$1',[suffix])).rows).toHaveLength(0);
      expect(Number((await pool.query('SELECT current_stock FROM inventory_items WHERE id=$1',[item])).rows[0].current_stock)).toBe(3);
      inventoryUnitCorrectionWindow.enabled=true;
      const saved=await request('POST','/api/purchase-invoices',payload);expect(saved.status,JSON.stringify(saved.body)).toBe(201);
      invoiceId=saved.body.id;entryId=saved.body.asiento_id;
      expect(Number(saved.body.saldo_pendiente)).toBe(36.3);expect(entryId).toBeTruthy();expect(saved.body.inventoryWarnings).toMatchObject([{id:item,name:'Leche entera prueba'}]);
      const stock=(await pool.query('SELECT current_stock,cost_price,unit_correction_pending FROM inventory_items WHERE id=$1',[item])).rows[0];
      expect(Number(stock.current_stock)).toBe(5);expect(Number(stock.cost_price)).toBe(15);expect(stock.unit_correction_pending).toBe(true);
      expect(Number((await pool.query('SELECT current_stock FROM warehouse_stock WHERE item_id=$1',[item])).rows[0].current_stock)).toBe(2);
      const ingredient=(await pool.query('SELECT quantity,unit,unit_cost FROM recipe_ingredients WHERE id=$1',[recipe])).rows[0];expect(ingredient.unit).toBe('unidad');expect(Number(ingredient.unit_cost)).toBe(9);expect(Number(ingredient.quantity)).toBe(1);
      const duplicate=await request('POST','/api/purchase-invoices',payload);expect(duplicate.status).toBe(409);expect(duplicate.body.error).toContain('duplicados');
      expect((await pool.query('SELECT id FROM stock_movements WHERE item_id=$1',[item])).rows).toHaveLength(1);
      const ledger=(await pool.query('SELECT sum(debe) AS debe,sum(haber) AS haber FROM accounting_entry_lines WHERE entry_id=$1',[entryId])).rows[0];expect(Number(ledger.debe)).toBe(36.3);expect(Number(ledger.haber)).toBe(36.3);
    } finally {
      inventoryUnitCorrectionWindow.enabled=true;
      if(entryId){await pool.query('DELETE FROM accounting_entry_lines WHERE entry_id=$1',[entryId]);await pool.query('DELETE FROM accounting_entries WHERE id=$1',[entryId]);}
      await pool.query('DELETE FROM stock_movements WHERE item_id=$1',[item]);
      if(invoiceId)await pool.query('DELETE FROM purchase_invoices WHERE id=$1',[invoiceId]);
      await pool.query('DELETE FROM recipe_ingredients WHERE recipe_id=$1',[recipe]);await pool.query('DELETE FROM recipes WHERE id=$1',[recipe]);
      await pool.query('DELETE FROM item_price_history WHERE item_id=$1',[item]);await pool.query('DELETE FROM inventory_item_suppliers WHERE item_id=$1',[item]);await pool.query('DELETE FROM warehouse_stock WHERE item_id=$1',[item]);await pool.query('DELETE FROM inventory_items WHERE id=$1',[item]);await pool.query('DELETE FROM inventory_warehouses WHERE id=$1',[warehouse]);await pool.query('DELETE FROM accounting_suppliers WHERE id=$1',[supplier]);
    }
  });

});
