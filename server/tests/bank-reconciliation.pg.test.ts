import express from "express";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import {
  RECONCILIATION_MENU,
  RECONCILIATION_PERMISSION,
  type BankImportInput,
} from "@shared/bankReconciliation";
const enabled =
    !!process.env.DATABASE_URL &&
    process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true",
  prefix = "bank-" + randomUUID(),
  id = (x: string) => prefix + "-" + x;
let pool: typeof import("../db").pool,
  server: Server,
  base: string,
  initial: any;
const users = {
  admin: id("admin"),
  reception: id("reception"),
  custom: id("custom"),
};
const account = id("account");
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
function file(csv: string, acc = account): BankImportInput {
  return {
    requestId: randomUUID(),
    account: acc,
    currency: "ARS",
    filename: "sintético.csv",
    csv: "Fecha;Detalle;Ref;Importe\n" + csv,
    delimiter: ";",
    decimal: ",",
    dateFormat: "dmy",
    columns: {
      date: 0,
      description: 1,
      reference: 2,
      amount: 3,
      credit: null,
      debit: null,
    },
  };
}
async function sources() {
  return (await ok("/sources?from=2026-11-01&to=2026-11-30&search=" + prefix))
    .items;
}
async function addCash(key: string, amount: string, extra = "") {
  await pool.query(
    `INSERT INTO cash_movements(id,area,source_type,source_label,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','manual',$1::text,'tarjeta_credito',$2,'income','2026-11-05 15:00',false)${extra}`,
    [id(key), amount],
  );
}
async function importLine(key: string, value: string) {
  await ok(
    "/imports",
    "POST",
    file(`05/11/2026;${prefix} ${key};${key};${value}`),
  );
  return (
    await ok("/lines?search=" + encodeURIComponent(prefix + " " + key))
  ).items.find((r: any) => r.description === prefix + " " + key);
}
async function finances() {
  return (
    await pool.query(
      `SELECT jsonb_build_object('cash',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM cash_movements c WHERE id LIKE $1),'documents',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM purchase_invoices p WHERE numero_comprobante LIKE $1),'payments',(SELECT count(*) FROM payments),'groups',(SELECT count(*) FROM group_payments),'entries',(SELECT count(*) FROM accounting_entries),'shifts',(SELECT count(*) FROM cash_shifts)) AS result`,
      [prefix + "%"],
    )
  ).rows[0].result;
}
describe.skipIf(!enabled)(
  "Conciliación supervisada · no altera registros financieros",
  () => {
    beforeAll(async () => {
      const u = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !/test/.test(u.pathname)
      )
        throw Error("Isolated local test database required");
      ({ pool } = await import("../db"));
      const { ensureBankReconciliationSchema } = await import(
        "../bankReconciliationSchema"
      );
      await ensureBankReconciliationSchema();
      await ensureBankReconciliationSchema();
      for (const key of [RECONCILIATION_MENU, RECONCILIATION_PERMISSION])
        await pool.query(
          "INSERT INTO role_permissions(role,resource_key)VALUES($1,$2) ON CONFLICT DO NOTHING",
          [id("role"), key],
        );
      for (const [role, userId] of Object.entries(users))
        await pool.query(
          "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at)VALUES($1::text,$1::text,'synthetic',$1::text,'test@example.invalid',$2,'true',now())",
          [userId, role === "custom" ? id("role") : role],
        );
      await (await import("../permissions")).loadRolePermissionsCache();
      for (const [key, value] of [
        ["a", "60.00"],
        ["b", "50.00"],
        ["partial", "100.00"],
        ["race", "100.00"],
        ["stale", "80.00"],
        ["audit", "25.00"],
        ["void", "30.00"],
      ])
        await addCash(key, value);
      await pool.query(
        "INSERT INTO purchase_invoices(tipo_comprobante,numero_comprobante,fecha_emision,monto_neto,monto_total,retencion_iibb,estado)VALUES('LIQ-TARJETA',$1,'2026-11-05',8,10,2,'pagado')",
        [id("fee")],
      );
      await pool.query(
        "INSERT INTO purchase_invoices(tipo_comprobante,numero_comprobante,fecha_emision,monto_neto,monto_total,estado)VALUES('RESUMEN-BANCO',$1,'2026-11-05',5,5,'pagado')",
        [id("bank-fee")],
      );
      await pool.query(
        "INSERT INTO group_payments(id,group_id,amount,method,date)VALUES($1,$2,20,'tarjeta_credito','2026-11-05')",
        [id("gp"), id("group")],
      );
      await pool.query(
        "INSERT INTO payments(id,reservation_id,amount,method,date,group_payment_id)VALUES($1,$2,20,'tarjeta_credito','2026-11-05',$3)",
        [id("allocation"), id("reservation"), id("gp")],
      );
      await pool.query(
        "INSERT INTO cash_movements(id,area,source_type,source_id,source_label,payment_id,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','group_payment',$2,$1::text,$2,'tarjeta_credito',20,'income','2026-11-05 15:00',false)",
        [id("gp-cash"), id("gp")],
      );
      await pool.query(
        "INSERT INTO cash_movements(id,area,source_type,source_id,source_label,payment_id,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','reservation',$2,$1::text,$3,'tarjeta_credito',20,'income','2026-11-05 15:00',false)",
        [id("allocation-cash"), id("reservation"), id("allocation")],
      );
      await pool.query(
        "INSERT INTO cash_movements(id,area,source_type,source_id,source_label,payment_id,payment_method,amount,movement_type,created_at,anulado)VALUES($1::text,'reception','reservation',$2,$1::text,'missing','tarjeta_credito',20,'income','2026-11-05 15:00',false)",
        [id("orphan"), id("reservation")],
      );
      initial = await finances();
      const app = express();
      app.use(express.json({ limit: "2mb" }));
      app.use((req, _res, next) => {
        const role = req.header("x-fixture-role");
        req.isAuthenticated = (() => !!role) as any;
        if (role)
          req.user = {
            id: users[role as keyof typeof users],
            username: role,
            fullName: "Persona sintética",
            role: role === "custom" ? id("role") : role,
            isActive: "true",
          } as any;
        next();
      });
      (await import("../bankReconciliation")).registerBankReconciliation(app);
      server = await new Promise((r) => {
        const s = app.listen(0, "127.0.0.1", () => r(s));
      });
      base =
        "http://127.0.0.1:" +
        (server.address() as any).port +
        "/api/bank-reconciliation";
    }, 60000);
    afterAll(async () => {
      if (server) await new Promise<void>((r) => server.close(() => r()));
      if (!pool) return;
      await pool.query(
        "DELETE FROM bank_reconciliation_sources WHERE reconciliation_id IN(SELECT r.id FROM bank_reconciliations r JOIN bank_statement_lines l ON l.id=r.line_id WHERE l.account_key LIKE $1)",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM bank_reconciliations WHERE line_id IN(SELECT id FROM bank_statement_lines WHERE account_key LIKE $1)",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM bank_statement_lines WHERE account_key LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM bank_statement_imports WHERE account_key LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM audit_logs WHERE module='bank_reconciliation' AND user_id=ANY($1)",
        [Object.values(users)],
      );
      await pool.query("DELETE FROM cash_movements WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM payments WHERE id LIKE $1", [prefix + "%"]);
      await pool.query("DELETE FROM group_payments WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query(
        "DELETE FROM purchase_invoices WHERE numero_comprobante LIKE $1",
        [prefix + "%"],
      );
      await pool.query("DELETE FROM system_users WHERE id=ANY($1)", [
        Object.values(users),
      ]);
      await pool.query("DELETE FROM role_permissions WHERE role=$1", [
        id("role"),
      ]);
      await pool.end();
    });
    it("restringe importación y lectura; admite un rol personalizado con ambos permisos", async () => {
      expect((await api("/lines", "GET", undefined, "")).status).toBe(401);
      expect((await api("/lines", "GET", undefined, "reception")).status).toBe(
        403,
      );
      await ok("/lines", "GET", undefined, "custom");
    });
    it("usa el cobro maestro del grupo y excluye sus distribuciones y enlaces huérfanos", async () => {
      const data = await sources();
      expect(data.some((s: any) => s.id === id("gp-cash"))).toBe(true);
      expect(
        data.some((s: any) =>
          [id("allocation-cash"), id("orphan")].includes(s.id),
        ),
      ).toBe(false);
    });
    it("previsualiza errores sin escribir, rechaza el archivo completo y protege reintentos", async () => {
      const bad = file(
        "31/02/2026;Inválido;X;10,00\n05/11/2026;Válido;Y;20,00",
      );
      const p = await ok("/preview", "POST", bad);
      expect(p.errors).toHaveLength(1);
      expect((await api("/imports", "POST", bad)).status).toBe(400);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM bank_statement_imports WHERE account_key=$1",
            [account],
          )
        ).rows[0].n,
      ).toBe(0);
      const f = file(`05/11/2026;${prefix} import;X;10,00`);
      const a = await ok("/imports", "POST", f),
        b = await ok("/imports", "POST", f);
      expect(b.id).toBe(a.id);
      expect(
        (await api("/imports", "POST", { ...f, filename: "changed.csv" }))
          .status,
      ).toBe(409);
      const original = await ok("/imports/" + a.id);
      expect(original.csv).toBe(f.csv);
    });
    it("omite archivos repetidos y filas solapadas, conserva ocurrencias idénticas y cuentas distintas", async () => {
      const content = `05/11/2026;${prefix} duplicate;D;11,00\n05/11/2026;${prefix} duplicate;D;11,00`;
      expect((await ok("/imports", "POST", file(content))).newCount).toBe(2);
      const b = await ok("/imports", "POST", file(content));
      expect([b.newCount, b.duplicateCount]).toEqual([0, 2]);
      expect(
        (
          await ok(
            "/imports",
            "POST",
            file(content + "\n06/11/2026;Otro;E;12,00"),
          )
        ).newCount,
      ).toBe(1);
      expect(
        (await ok("/imports", "POST", file(content, account + " 2"))).newCount,
      ).toBe(2);
    });
    it("vincula varios cobros y gastos sin sumar retenciones dos veces ni crear ingresos", async () => {
      const l = await importLine("net", "100,00"),
        s = await sources(),
        fee = s.find(
          (x: any) => x.kind === "document" && x.reference === id("fee"),
        );
      expect(fee.deductions).toEqual({ expenses: "8.00", taxCredits: "2.00" });
      const parts = [
        s.find((x: any) => x.id === id("a")),
        s.find((x: any) => x.id === id("b")),
        fee,
      ];
      const body = {
        requestId: randomUUID(),
        lineId: l.id,
        amount: "100.00",
        note: "Liquidación revisada",
        sources: parts.map((x) => ({
          kind: x.kind,
          id: x.id,
          amount: x.remaining,
          fingerprint: x.fingerprint,
        })),
      };
      const a = await ok("/reconcile", "POST", body),
        b = await ok("/reconcile", "POST", body);
      expect(b.id).toBe(a.id);
      expect((await ok("/lines/" + l.id)).line.status).toBe("reconciled");
      expect(await finances()).toEqual(initial);
    });
    it("aplica parcialmente el mismo cobro a dos acreditaciones sin excederlo", async () => {
      const l1 = await importLine("partial-1", "40,00"),
        l2 = await importLine("partial-2", "60,00"),
        s = (await sources()).find((s: any) => s.id === id("partial"));
      for (const [l, a] of [
        [l1, "40.00"],
        [l2, "60.00"],
      ] as any)
        await ok("/reconcile", "POST", {
          requestId: randomUUID(),
          lineId: l.id,
          amount: a,
          note: "Parcial",
          sources: [
            { kind: "cash", id: s.id, amount: a, fingerprint: s.fingerprint },
          ],
        });
      const next = await importLine("over", "1,00");
      expect(
        (
          await api("/reconcile", "POST", {
            requestId: randomUUID(),
            lineId: next.id,
            amount: "1.00",
            note: "",
            sources: [
              {
                kind: "cash",
                id: s.id,
                amount: "1.00",
                fingerprint: s.fingerprint,
              },
            ],
          })
        ).status,
      ).toBe(409);
    });
    it("serializa dos confirmaciones sobre el mismo cobro", async () => {
      const a = await importLine("race-1", "100,00"),
        b = await importLine("race-2", "100,00"),
        s = (await sources()).find((s: any) => s.id === id("race"));
      const responses = await Promise.all(
        [a, b].map((l) =>
          api("/reconcile", "POST", {
            requestId: randomUUID(),
            lineId: l.id,
            amount: "100.00",
            note: "",
            sources: [
              {
                kind: "cash",
                id: s.id,
                amount: "100.00",
                fingerprint: s.fingerprint,
              },
            ],
          }),
        ),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    });
    it("deja parcial el extracto, permite observaciones y deshacer conserva el historial", async () => {
      const l = await importLine("void", "100,00"),
        s = (await sources()).find((s: any) => s.id === id("void")),
        r = await ok("/reconcile", "POST", {
          requestId: randomUUID(),
          lineId: l.id,
          amount: "30.00",
          note: "Solo una parte",
          sources: [
            {
              kind: "cash",
              id: s.id,
              amount: "30.00",
              fingerprint: s.fingerprint,
            },
          ],
        });
      expect((await ok("/lines/" + l.id)).line.status).toBe("partial");
      expect(
        (
          await api("/lines/" + l.id, "PATCH", {
            version: l.version,
            note: "Esperar comprobante",
            excludedReason: "Fuera de alcance",
          })
        ).status,
      ).toBe(409);
      await ok("/reconciliations/" + r.id + "/void", "POST", {
        reason: "Seleccionado por error",
      });
      await ok("/reconciliations/" + r.id + "/void", "POST", {
        reason: "Seleccionado por error",
      });
      const d = await ok("/lines/" + l.id);
      expect(d.line.status).toBe("pending");
      expect(d.groups[0].voidReason).toBe("Seleccionado por error");
      expect((await sources()).find((x: any) => x.id === s.id).remaining).toBe(
        "30.00",
      );
    });
    it("señala una anulación posterior sin modificarla ni fingir que sigue conciliada", async () => {
      const l = await importLine("stale", "80,00"),
        s = (await sources()).find((s: any) => s.id === id("stale"));
      await ok("/reconcile", "POST", {
        requestId: randomUUID(),
        lineId: l.id,
        amount: "80.00",
        note: "",
        sources: [
          {
            kind: "cash",
            id: s.id,
            amount: "80.00",
            fingerprint: s.fingerprint,
          },
        ],
      });
      await pool.query("UPDATE cash_movements SET anulado=true WHERE id=$1", [
        s.id,
      ]);
      expect((await ok("/lines/" + l.id)).line.status).toBe("review");
      const batch=await (await import('../bankReconciliation')).bankReconciliationPeriod('2026-11-01','2026-11-30');
      const same=batch.find(r=>r.line.id===l.id)!;
      expect(same.line.status).toBe('review');expect(same.groups[0].stale).toBe(true);

      await pool.query("UPDATE cash_movements SET anulado=false WHERE id=$1", [
        s.id,
      ]);
    });
    it("rechaza diferencias, huellas desactualizadas y selección duplicada", async () => {
      const l = await importLine("invalid", "50,00"),
        s = (await sources()).find((s: any) => s.id === id("audit")),
        part = {
          kind: "cash",
          id: s.id,
          amount: "25.00",
          fingerprint: s.fingerprint,
        },
        body = {
          requestId: randomUUID(),
          lineId: l.id,
          amount: "50.00",
          note: "",
          sources: [part],
        };
      expect((await api("/reconcile", "POST", body)).status).toBe(400);
      expect(
        (await api("/reconcile", "POST", { ...body, sources: [part, part] }))
          .status,
      ).toBe(400);
      expect(
        (
          await api("/reconcile", "POST", {
            ...body,
            amount: "25.00",
            sources: [{ ...part, fingerprint: "0".repeat(64) }],
          })
        ).status,
      ).toBe(409);
    });
    it("admite débitos contra un gasto ya registrado, excluye y vuelve a incluir un movimiento con control de versión", async () => {
      const l = await importLine("debit", "-5,00"),
        s = (await sources()).find(
          (s: any) => s.kind === "document" && s.reference === id("bank-fee"),
        );
      await ok("/reconcile", "POST", {
        requestId: randomUUID(),
        lineId: l.id,
        amount: "-5.00",
        note: "Gasto bancario existente",
        sources: [
          {
            kind: s.kind,
            id: s.id,
            amount: "5.00",
            fingerprint: s.fingerprint,
          },
        ],
      });
      expect((await ok("/lines/" + l.id)).line.status).toBe("reconciled");
      const another = await importLine("excluded", "9,00");
      const change = {
        version: another.version,
        note: "Revisar luego",
        excludedReason: "Fuera de alcance",
      };
      const updated = await ok("/lines/" + another.id, "PATCH", change);
      expect(updated.status).toBe("excluded");
      expect(
        (
          await api("/lines/" + another.id, "PATCH", {
            ...change,
            note: "Otra edición",
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await ok("/lines/" + another.id, "PATCH", {
            ...change,
            version: updated.version,
            excludedReason: null,
          })
        ).status,
      ).toBe("pending");
    });
    it("revierte toda la vinculación si falla la auditoría, sin reservar importes ni alterar finanzas", async () => {
      const l = await importLine("audit", "25,00"),
        s = (await sources()).find((s: any) => s.id === id("audit")),
        fn = "bank_audit_" + randomUUID().replace(/-/g, "");
      await pool.query(
        `CREATE FUNCTION ${fn}()RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.module='bank_reconciliation' AND NEW.description LIKE 'Conciliación supervisada%' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`,
      );
      await pool.query(
        `CREATE TRIGGER ${fn} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        expect(
          (
            await api("/reconcile", "POST", {
              requestId: randomUUID(),
              lineId: l.id,
              amount: "25.00",
              note: "",
              sources: [
                {
                  kind: "cash",
                  id: s.id,
                  amount: "25.00",
                  fingerprint: s.fingerprint,
                },
              ],
            })
          ).status,
        ).toBe(500);
      } finally {
        await pool.query(`DROP TRIGGER ${fn} ON audit_logs`);
        await pool.query(`DROP FUNCTION ${fn}()`);
      }
      expect((await ok("/lines/" + l.id)).groups).toHaveLength(0);
      expect((await sources()).find((x: any) => x.id === s.id).remaining).toBe(
        "25.00",
      );
      expect(await finances()).toEqual(initial);
    });
  },
);
