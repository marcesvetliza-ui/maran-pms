import express from "express";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import ExcelJS from "exceljs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { MONTHLY_CLOSE_PERMISSION } from "@shared/monthlyFinancialClose";
const enabled =
    !!process.env.DATABASE_URL &&
    process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true",
  prefix = "close-" + randomUUID(),
  id = (s: string) => prefix + "-" + s,
  period = "2026-11";
let pool: typeof import("../db").pool, server: Server, base: string, first: any;
const users = {
  admin: id("admin"),
  custom: id("custom"),
  reception: id("reception"),
};
const at = (p: any, key: string) =>
  p.data.sections.find((s: any) => s.id === key);
async function api(
  path: string,
  method = "GET",
  body?: unknown,
  role = "admin",
) {
  return fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(role ? { "x-fixture-role": role } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function ok(
  path: string,
  method = "GET",
  body?: unknown,
  role = "admin",
) {
  const r = await api(path, method, body, role);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
const preview = (p = period) => ok("/preview?period=" + p);
function approval(p: any, overrides: any = {}) {
  return {
    requestId: randomUUID(),
    period: p.data.period,
    fingerprint: p.fingerprint,
    expectedVersion: p.latest?.version ?? 0,
    reviewed: true,
    note: "Se conservan pendientes para revisar",
    reason: p.latest ? "Corrección posterior al cierre" : "",
    ...overrides,
  };
}
async function originalFinance() {
  return (
    await pool.query(
      "SELECT jsonb_build_object('cash',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM cash_movements c WHERE id LIKE $1),'documents',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM purchase_invoices p WHERE numero_comprobante LIKE $1),'cc',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id)FROM account_movements m WHERE id LIKE $1),'sales',(SELECT jsonb_agg(to_jsonb(si) ORDER BY id) FROM sales_invoices si WHERE cliente_razon_social LIKE $1),'reservations',(SELECT jsonb_agg(to_jsonb(r)ORDER BY id)FROM reservations r WHERE id LIKE $1),'payments',(SELECT count(*) FROM payments),'groups',(SELECT count(*) FROM group_payments),'entries',(SELECT count(*) FROM accounting_entries),'shifts',(SELECT count(*) FROM cash_shifts))AS data",
      [prefix + "%"],
    )
  ).rows[0].data;
}
describe.skipIf(!enabled)(
  "Cierre mensual · fuentes existentes, versiones inmutables y operación libre",
  () => {
    beforeAll(async () => {
      const u = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !/test/.test(u.pathname)
      )
        throw Error("Isolated local test database required");
      ({ pool } = await import("../db"));
      await (
        await import("../monthlyFinancialCloseSchema")
      ).ensureMonthlyFinancialCloseSchema();
      await (
        await import("../monthlyFinancialCloseSchema")
      ).ensureMonthlyFinancialCloseSchema();
      await pool.query(
        "INSERT INTO role_permissions(role,resource_key)VALUES($1,$2)ON CONFLICT DO NOTHING",
        [id("role"), MONTHLY_CLOSE_PERMISSION],
      );
      for (const [role, userId] of Object.entries(users))
        await pool.query(
          "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at)VALUES($1::text,$1::text,'synthetic',$1::text,'synthetic@example.invalid',$2,'true',now())",
          [userId, role === "custom" ? id("role") : role],
        );
      await (await import("../permissions")).loadRolePermissionsCache();
      await pool.query(
        "INSERT INTO cash_movements(id,area,source_type,source_label,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','manual',$1::text,'transferencia',90,'income','2026-11-05 15:00',false),($2::text,'reception','manual',$2::text,'current_account',500,'informational','2026-11-05 15:00',false),($3::text,'reception','manual',$3::text,'transferencia',70,'income','2026-12-01 02:00',false),($4::text,'reception','manual',$4::text,'efectivo',99,'income','2026-12-01 04:00',false)",
        [id("cash"), id("internal"), id("midnight-nov"), id("midnight-dec")],
      );
      await pool.query(
        "INSERT INTO cash_movements(id,area,source_type,source_label,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','manual',$1::text,'efectivo',11,'income','2026-11-05 15:00',false)",
        [id("archived-cash")],
      );
      await pool.query(
        "INSERT INTO sales_control_archive(kind,record_id,batch_id)VALUES('cash_movement',$1,$2)",
        [id("archived-cash"), prefix],
      );
      for (const [key, type, amount, issue, assigned] of [
        ["non-fiscal", "REMITO-NF", "20", "2026-11-05", "11/2026"],
        ["purchase", "FACT-A", "100", "2026-11-05", "11/2026"],
        ["assigned", "FACT-A", "50", "2026-12-05", "11/2026"],
        ["othermonth", "FACT-A", "60", "2026-11-05", "12/2026"],
        ["credit-positive", "NC-A", "10", "2026-11-05", "11/2026"],
        ["credit-negative", "NC-A", "-5", "2026-11-05", "11/2026"],
      ] as const)
        await pool.query(
          "INSERT INTO purchase_invoices(tipo_comprobante,numero_comprobante,fecha_emision,periodo,monto_neto,monto_total,saldo_pendiente,estado)VALUES($1,$2,$3,$4,$5,$5,$5,'pendiente')",
          [type, id(key), issue, assigned, amount],
        );
      await pool.query("UPDATE purchase_invoices SET estado='pagado' WHERE numero_comprobante=$1",[id('credit-negative')]);
      await pool.query(
        "INSERT INTO companies(id,razon_social,cuil_cuit,is_active)VALUES($1,$2,'synthetic','true')",
        [id("company"), id("Company")],
      );
      for (const [key, value, day, type] of [
        ["cargo", 100, "2026-11-01", "cargo"],
        ["payment", -20, "2026-11-10", "pago"],
        ["later", -30, "2026-12-02", "pago"],
      ] as const)
        await pool.query(
          "INSERT INTO account_movements(id,entity_type,entity_id,date,type,description,amount)VALUES($1,'company',$2,$3,$4,'Sintético',$5)",
          [id(key), id("company"), day, type, value],
        );
      for (const [key, type, total, status, issue] of [
        ["fa", "FA", 100, "emitida", "2026-11-03"],
        ["nc", "NCA", 10, "emitida", "2026-11-04"],
        ["nc-neg", "NCB", -5, "emitida", "2026-11-04"],
        ["pending", "FB", 88, "borrador", "2026-11-04"],
        ["old-fa", "FA", 22, "acreditada", "2026-10-30"],
      ] as const)
        await pool.query(
          "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,modo_ficticio)VALUES($1,999,(SELECT COALESCE(MAX(numero),0)+1 FROM sales_invoices WHERE punto_venta=999),$2,$3,'Consumidor Final',$4,$4,$5,true)",
          [type, issue, id(key), total, status],
        );
      await pool.query(
        "INSERT INTO room_types(id,code,name)VALUES($1::text,$1::text,'Tipo sintético')",
        [id("room-type")],
      );
      await pool.query(
        "INSERT INTO rooms(id,room_number,room_type_id,floor,is_active,is_virtual,status)VALUES($1,$2,$3,99,true,false,'available')",
        [id("room"), id("room-number"), id("room-type")],
      );
      await pool.query(
        "INSERT INTO guests(id,first_name,last_name)VALUES($1,'Persona','Sintética')",
        [id("guest")],
      );
      await pool.query(
        "INSERT INTO rate_plans(id,name,room_type_id,base_rate,currency)VALUES($1,'Plan sintético',$2,100,'ARS')",
        [id("rate"), id("room-type")],
      );
      await pool.query(
        "INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,rate_plan_id,check_in_date,check_out_date,nights,status,total_room_amount,final_rate_per_night,pricing_scheme,nightly_pricing,created_at)VALUES($1::text,$1::text,$2,$3,$4,$5,'2026-11-05','2026-11-06',1,'checked_out',100,100,'nightly_v1',$6,now())",
        [
          id("stay"),
          id("guest"),
          id("room-type"),
          id("room"),
          id("rate"),
          JSON.stringify([
            { date: "2026-11-05", rateCents: 10000, discountCents: 0 },
          ]),
        ],
      );
      const app = express();
      app.use(express.json({ limit: "2mb" }));
      app.use((req, _res, next) => {
        const role = req.header("x-fixture-role");
        req.isAuthenticated = (() => !!role) as any;
        if (role)
          req.user = {
            id: users[role as keyof typeof users],
            username: role,
            fullName: "Responsable sintético",
            role: role === "custom" ? id("role") : role,
            isActive: "true",
          } as any;
        next();
      });
      (await import("../monthlyFinancialClose")).registerMonthlyFinancialClose(
        app,
      );
      server = await new Promise((r) => {
        const s = app.listen(0, "127.0.0.1", () => r(s));
      });
      base =
        "http://127.0.0.1:" +
        (server.address() as any).port +
        "/api/monthly-financial-close";
    }, 60000);
    afterAll(async () => {
      if (server) await new Promise<void>((r) => server.close(() => r()));
      if (!pool) return;
      await pool.query(
        "DELETE FROM monthly_financial_closes WHERE created_by_id=ANY($1)",
        [Object.values(users)],
      );
      await pool.query(
        "DELETE FROM audit_logs WHERE module='monthly_financial_close' AND user_id=ANY($1)",
        [Object.values(users)],
      );
      await pool.query("DELETE FROM sales_control_archive WHERE batch_id=$1", [
        prefix,
      ]);
      await pool.query("DELETE FROM reservations WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM rate_plans WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM rooms WHERE id LIKE $1", [prefix + "%"]);
      await pool.query("DELETE FROM room_types WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM guests WHERE id LIKE $1", [prefix + "%"]);
      await pool.query("DELETE FROM cash_movements WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query(
        "DELETE FROM purchase_invoices WHERE numero_comprobante LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM sales_invoices WHERE cliente_razon_social LIKE $1",
        [prefix + "%"],
      );
      await pool.query("DELETE FROM account_movements WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM companies WHERE id=$1", [id("company")]);
      await pool.query("DELETE FROM role_permissions WHERE role=$1", [
        id("role"),
      ]);
      await pool.query("DELETE FROM system_users WHERE id=ANY($1)", [
        Object.values(users),
      ]);
      await pool.end();
    });
    it("exige sesión y permiso explícito; admite un rol personalizado", async () => {
      expect(
        (await api("/versions?period=" + period, "GET", undefined, "")).status,
      ).toBe(401);
      expect(
        (await api("/versions?period=" + period, "GET", undefined, "reception"))
          .status,
      ).toBe(403);
      await ok("/versions?period=" + period, "GET", undefined, "custom");
      expect((await api("/preview?period=2026-13")).status).toBe(400);
    });
    it("separa Caja, facturación, compras por período y deudas, con fechas de Argentina y NC de cualquier signo", async () => {
      const p = await preview(),
        cash = at(p, "collections"),
        sales = at(p, "sales"),
        purchases = at(p, "purchases"),
        cc = at(p, "receivables");
      expect(
        at(p, "payables").evidence.some((r: any) =>
          r.label.includes(id("non-fiscal")),
        ),
      ).toBe(true);
      expect(cash.evidence.some((r: any) => r.id === id("internal"))).toBe(
        false,
      );
      expect(cash.evidence.some((r: any) => r.id === id("archived-cash"))).toBe(
        false,
      );
      expect(at(p,'payables').evidence.some((r:any)=>r.label.includes(id('credit-negative')))).toBe(false);
      expect(
        cash.evidence.find((r: any) => r.id === id("midnight-nov")).date,
      ).toBe("2026-11-30");
      expect(cash.evidence.some((r: any) => r.id === id("midnight-dec"))).toBe(
        false,
      );
      expect(
        sales.evidence.find((r: any) => r.label.includes(id("nc-neg"))).amount,
      ).toBe("-5.00");
      expect(
        sales.evidence.find((r: any) => r.label.includes(id("pending"))).amount,
      ).toBe("0.00");
      expect(
        purchases.evidence.some((r: any) => r.label.includes(id("assigned"))),
      ).toBe(true);
      expect(
        purchases.evidence.some((r: any) => r.label.includes(id("othermonth"))),
      ).toBe(false);
      const normalizedDocumentTotal = purchases.evidence
        .filter(
          (r: any) =>
            r.status !== "anulado" &&
            r.details.tipo_comprobante !== "RETENCION",
        )
        .reduce(
          (n: number, r: any) =>
            n +
            (r.details.tipo_comprobante.startsWith("NC-")
              ? -Math.abs(Number(r.amount))
              : Number(r.amount)),
          0,
        );
      expect(
        Number(purchases.metrics.find((m: any) => m.key === "total").value),
      ).toBeCloseTo(normalizedDocumentTotal, 2);
      expect(
        purchases.evidence
          .filter((r: any) => r.label.includes(prefix))
          .reduce(
            (n: number, r: any) =>
              n +
              (r.details.tipo_comprobante.startsWith("NC-")
                ? -Math.abs(Number(r.amount))
                : Number(r.amount)),
            0,
          ),
      ).toBe(155);
      expect(
        cc.evidence.find((r: any) => r.id === "company:" + id("company"))
          .amount,
      ).toBe("80.00");
      expect(p.data.sections.map((s: any) => s.id)).toEqual([
        "management",
        "collections",
        "sales",
        "purchases",
        "receivables",
        "payables",
        "reconciliation",
        "area-lodging",
        "area-restaurant",
        "area-spa",
        "area-events",
        "expense-shared",
      ]);
    });
    it("mantiene estable la huella ante consultas repetidas y exige revisión explícita", async () => {
      const p = await preview(),
        q = await preview();
      expect(q.fingerprint).toBe(p.fingerprint);
      expect(
        (await api("/approve", "POST", { ...approval(p), reviewed: false }))
          .status,
      ).toBe(400);
    });
    it("aprueba aun con observaciones pendientes; es idempotente y no cambia finanzas ni Caja", async () => {
      const p = await preview(),
        before = await originalFinance(),
        body = approval(p);
      first = await ok("/approve", "POST", body);
      expect(first.version).toBe(1);
      expect(first.note).toBe(body.note);
      expect((await ok("/approve", "POST", body)).id).toBe(first.id);
      expect(
        (await api("/approve", "POST", { ...body, note: "Otro cuerpo" }))
          .status,
      ).toBe(409);
      expect(await originalFinance()).toEqual(before);
      expect((await ok("/versions/" + first.id + "/compare")).changed).toBe(
        false,
      );
    });
    it("detecta cambios que no alteran el total y rechaza aprobar una vista antigua", async () => {
      const before = await preview();
      await pool.query(
        "UPDATE cash_movements SET amount=amount+1 WHERE id=$1",
        [id("cash")],
      );
      await pool.query(
        "UPDATE cash_movements SET amount=amount-1 WHERE id=$1",
        [id("midnight-nov")],
      );
      const next = await preview(),
        diff = await ok("/versions/" + first.id + "/compare");
      expect(next.changed).toBe(true);
      expect(
        diff.differences.find((d: any) => d.section === "collections").records,
      ).toHaveLength(2);
      expect(
        diff.differences.find((d: any) => d.section === "collections").metrics,
      ).toHaveLength(0);
      expect((await api("/approve", "POST", approval(before))).status).toBe(
        409,
      );
      expect(
        (await api("/approve", "POST", approval(next, { reason: "" }))).status,
      ).toBe(400);
    });
    it("guarda una nueva versión sin reescribir la anterior y exporta solo el informe guardado", async () => {
      const p = await preview(),
        v2 = await ok("/approve", "POST", approval(p));
      expect(v2.version).toBe(2);
      const old = await ok("/versions/" + first.id);
      expect(old.payload).toEqual(first.payload);
      expect(
        (await ok("/versions/" + first.id + "/export.json")).payload,
      ).toEqual(first.payload);
      const pdfResponse=await api("/versions/"+first.id+"/export.pdf");
      expect(pdfResponse.status).toBe(200);
      expect(pdfResponse.headers.get("content-type")).toContain("application/pdf");
      expect(Buffer.from(await pdfResponse.arrayBuffer()).subarray(0,5).toString()).toBe("%PDF-");
      const response = await api("/versions/" + first.id + "/export.xlsx");
      expect(response.status).toBe(200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(
        Buffer.from(await response.arrayBuffer()) as any,
      );
      expect(workbook.getWorksheet("Revisión")!.getCell("B3").value).toBe(1);
      const sheet = workbook.worksheets.find((s) =>
        s.name.endsWith("collections"),
      )!;
      let amount: number | undefined;
      sheet.eachRow((r) => {
        if (r.getCell(1).value === id("cash"))
          amount = Number(r.getCell(4).value);
      });
      expect(amount).toBe(90);
      expect((await api("/versions/" + first.id, "PATCH", {})).status).toBe(
        404,
      );
    });
    it("permite que los cobros y correcciones continúen después de aprobar", async () => {
      const p = await preview();
      await pool.query(
        "INSERT INTO cash_movements(id,area,source_type,source_label,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','manual',$1::text,'efectivo',7,'income','2026-11-20 15:00',false)",
        [id("after-approval")],
      );
      expect((await preview()).fingerprint).not.toBe(p.fingerprint);
      expect((await ok("/versions/" + first.id)).payload).toEqual(
        first.payload,
      );
    });
    it("conserva noches guardadas ante tarifas nuevas y muestra correcciones reales sin reescribir versiones", async () => {
      const p = await preview();
      await pool.query("UPDATE rate_plans SET base_rate=900 WHERE id=$1", [
        id("rate"),
      ]);
      expect((await preview()).fingerprint).toBe(p.fingerprint);
      await pool.query(
        "UPDATE reservations SET total_room_amount=110,final_rate_per_night=110,nightly_pricing=$2 WHERE id=$1",
        [
          id("stay"),
          JSON.stringify([
            { date: "2026-11-05", rateCents: 11000, discountCents: 0 },
          ]),
        ],
      );
      const next = await preview();
      expect(next.fingerprint).not.toBe(p.fingerprint);
      expect(
        at(next, "management").evidence.find((r: any) =>
          r.id.startsWith("night:" + id("stay")),
        ).amount,
      ).toBe("110.00");
      expect(
        first.payload.sections
          .find((s: any) => s.id === "management")
          .evidence.find((r: any) => r.id.startsWith("night:" + id("stay")))
          .amount,
      ).toBe("100.00");
    });
    it("mantiene el saldo firmado del ledger cuando un recibo se anula con contraasiento", async () => {
      await pool.query("UPDATE account_movements SET voided=true WHERE id=$1", [
        id("payment"),
      ]);
      await pool.query(
        "INSERT INTO account_movements(id,entity_type,entity_id,date,type,description,amount,reversal_of_movement_id)VALUES($1,'company',$2,'2026-11-25','ajuste','Contraasiento sintético',20,$3)",
        [id("reversal"), id("company"), id("payment")],
      );
      const p = await preview();
      expect(
        at(p, "receivables").evidence.find(
          (r: any) => r.id === "company:" + id("company"),
        ).amount,
      ).toBe("100.00");
    });
    it("serializa aprobaciones del mismo mes sin duplicar números de versión", async () => {
      const p = await preview("2026-10"),
        body = approval(p);
      const responses = await Promise.all(
        [0, 1, 2].map(() =>
          api("/approve", "POST", { ...body, requestId: randomUUID() }),
        ),
      );
      expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
      expect(responses.every((r) => [200, 409, 423].includes(r.status))).toBe(
        true,
      );
      expect(await ok("/versions?period=2026-10")).toHaveLength(1);
    });
    it("guarda la comparación con el mes anterior sin recalcular su versión al exportar",async()=>{
      const current=await preview();
      expect(current.data.comparison).toMatchObject({period:"2026-10",version:1});
      const saved=await ok("/approve","POST",approval(current));
      const baseline=structuredClone(saved.payload.comparison);
      await pool.query("INSERT INTO cash_movements(id,area,source_type,source_label,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','manual',$1::text,'efectivo',13,'income','2026-10-20 15:00',false)",[id("previous-month-correction")]);
      expect((await preview()).data.comparison).toEqual(baseline);
      const previous=await preview("2026-10");
      await ok("/approve","POST",approval(previous));
      const next=await preview();
      expect(next.data.comparison).toMatchObject({period:"2026-10",version:2});
      expect((await ok("/versions/"+saved.id)).payload.comparison).toEqual(baseline);
      expect((await ok("/versions/"+saved.id+"/export.json")).payload.comparison).toEqual(baseline);
      const diff=await ok("/versions/"+saved.id+"/compare");
      expect(diff.differences.some((d:any)=>d.section==="comparison")).toBe(true);
    });
    it("revierte la versión si falla su auditoría y conserva las operaciones originales", async () => {
      const p = await preview("2026-09"),
        before = await originalFinance(),
        fn = "monthly_audit_" + randomUUID().replace(/-/g, "");
      await pool.query(
        `CREATE FUNCTION ${fn}()RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.module='monthly_financial_close' THEN RAISE EXCEPTION 'synthetic audit failure';END IF;RETURN NEW;END $$`,
      );
      await pool.query(
        `CREATE TRIGGER ${fn} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        expect((await api("/approve", "POST", approval(p))).status).toBe(500);
      } finally {
        await pool.query(`DROP TRIGGER ${fn} ON audit_logs`);
        await pool.query(`DROP FUNCTION ${fn}()`);
      }
      expect(await ok("/versions?period=2026-09")).toEqual([]);
      expect(await originalFinance()).toEqual(before);
    });
  },
);
