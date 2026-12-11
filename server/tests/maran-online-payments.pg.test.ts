import express from "express";
import { createHmac, randomUUID } from "node:crypto";
import {
  beforeAll,
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { pool } from "../db";
import { storage } from "../db-storage";
import { setRolePermissionsCacheForTests } from "../permissions";
import { ONLINE_PAYMENT_PERMISSION } from "@shared/onlinePayments";
import { ONLINE_PAYMENT_INBOX_PERMISSION } from "@shared/onlinePaymentMovements";
import { readOnlinePaymentMovements } from "../onlinePayments/movements";
import {
  encryptPaymentSecret,
  MercadoPagoClient,
  OnlinePaymentError,
} from "../onlinePayments/provider";
import { ensureOnlinePaymentsSchema } from "../onlinePayments/schema";
import * as service from "../onlinePayments/service";
import {
  registerOnlinePaymentWebhook,
  registerOnlinePayments,
} from "../onlinePayments/routes";
const url = process.env.DATABASE_URL;
const enabled =
  !!url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!enabled)(
  "Maran production Mercado Pago · simulated provider and real local ledger",
  () => {
    let server: any,
      endpoint: string,
      configId: string,
      role = "admin",
      counter = 900000;
    const ids: string[] = [],
      configs: string[] = [];
    const actor = "mp-test-" + randomUUID(),
      shift = "mp-shift-" + randomUUID(),
      signatureSecret = "synthetic-webhook-secret-never-live";
    const accountByToken = new Map<string, number>();
    const preferences = new Map<string, any>(),
      payments = new Map<string, any>(),
      orders = new Map<string, any>();
    let discoveryCalls = 0,
      discoveryUnavailable = false,
      invalidDiscovery = false;
    let pauseDiscovery: (() => Promise<void>) | null = null;
    let createCalls = 0,
      lost = false,
      testUser = false,
      loseVerification = false,
      accountUnavailable = false,
      accountId = 12345;
    let merchantOrderStatus: number | null = null,
      preferenceUnavailable = false,
      malformedOrder = false;
    const request = (
      path: string,
      method = "GET",
      body?: unknown,
      headers: Record<string, string> = {},
    ) =>
      fetch(endpoint + path, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const count = async () =>
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM payments WHERE reservation_id=ANY($1::varchar[])",
            [ids],
          )
        ).rows[0].count,
      );
    async function fixture(amount = "123.45") {
      const id = randomUUID();
      ids.push(id);
      await pool.query(
        `INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,status,created_at)
   VALUES($1,$2,$3,$4,$5,CURRENT_DATE,CURRENT_DATE+2,'confirmed',now())`,
        [id, "MPTEST-" + id, "guest-" + id, "type-" + id, "room-" + id],
      );
      const input = {
        id: randomUUID(),
        reservationId: id,
        amount,
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      };
      return { input, link: await service.createPaymentLink(input, actor) };
    }
    function payment(link: any, status = "approved", changes: any = {}) {
      const id = String(++counter),
        order = String(++counter),
        pref = preferences.get(link.id);
      const value = {
        id: Number(id),
        status,
        collector_id: 12345,
        live_mode: true,
        currency_id: "ARS",
        transaction_amount: Number(link.amount),
        transaction_amount_refunded: 0,
        external_reference: link.id,
        date_approved: status === "approved" ? new Date().toISOString() : null,
        order: { id: Number(order), type: "mercadopago" },
        ...changes,
      };
      payments.set(id, value);
      orders.set(order, {
        preference_id: pref.id,
        external_reference: link.id,
        collector: { id: 12345 },
        payments: [{ id: Number(id) }],
      });
      return id;
    }
    beforeAll(async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv(
        "ONLINE_PAYMENTS_ENCRYPTION_KEY",
        "synthetic-master-".repeat(5),
      );
      await ensureOnlinePaymentsSchema();
      vi.spyOn(MercadoPagoClient.prototype, "call").mockImplementation(
        async function (path, method = "GET", body?: any) {
          if (path === "/users/me") {
            if (accountUnavailable)
              throw new OnlinePaymentError(
                "Cuenta temporalmente no disponible",
                503,
              );
            return {
              id: accountByToken.get((this as any).token) ?? accountId,
              site_id: "MLA",
              tags: testUser ? ["test_user"] : [],
            };
          }
          if (path === "/checkout/preferences" && method === "POST") {
            createCalls++;
            const p = {
              ...body,
              id: "test-pref-" + body.external_reference,
              collector_id: 12345,
              init_point:
                "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=test-pref-" +
                body.external_reference,
              sandbox_init_point:
                "https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=test-pref-" +
                body.external_reference,
            };
            preferences.set(body.external_reference, p);
            if (lost) {
              lost = false;
              throw new OnlinePaymentError("Respuesta perdida", 503);
            }
            if (loseVerification) {
              loseVerification = false;
              testUser = false;
            }
            return p;
          }
          const q = new URL("https://local" + path);
          if (q.pathname === "/checkout/preferences/search") {
            const p = preferences.get(
              q.searchParams.get("external_reference")!,
            );
            return { elements: p ? [{ id: p.id }] : [], total: p ? 1 : 0 };
          }
          if (q.pathname.startsWith("/checkout/preferences/")) {
            if (preferenceUnavailable)
              throw new OnlinePaymentError(
                "Preference temporarily unavailable",
                503,
              );
            return [...preferences.values()].find(
              (p) => p.id === q.pathname.split("/").pop(),
            );
          }
          if (q.pathname === "/v1/payments/search") {
            discoveryCalls++;
            if (pauseDiscovery) await pauseDiscovery();
            if (discoveryUnavailable)
              throw new OnlinePaymentError(
                "Synthetic provider unavailable",
                503,
              );
            if (invalidDiscovery)
              return {
                results: [{ id: 999, external_reference: "unrelated" }],
                paging: { total: 1 },
              };
            const results = [...payments.values()].filter(
              (p) =>
                p.external_reference ===
                q.searchParams.get("external_reference"),
            );
            return { results, paging: { total: results.length } };
          }
          if (q.pathname.startsWith("/v1/payments/"))
            return payments.get(q.pathname.split("/").pop()!);
          if (q.pathname.startsWith("/merchant_orders/")) {
            if (merchantOrderStatus)
              throw new OnlinePaymentError(
                "Provider legacy order policy",
                merchantOrderStatus === 503 ? 503 : 422,
                merchantOrderStatus,
              );
            if (malformedOrder) return null;
            return orders.get(q.pathname.split("/").pop()!);
          }
          throw Error("Unexpected provider path " + path);
        },
      );
      await service.configurePayments(
        "APP_USR-synthetic-credentials-only",
        signatureSecret,
        actor,
      );
      configId = (
        await pool.query(
          "SELECT id FROM maran_online_payment_configs WHERE enabled",
        )
      ).rows[0].id;
      configs.push(configId);
      await pool.query(
        "INSERT INTO cash_shifts(id,area,shift_number,opened_at,status)VALUES($1,'reception',987654,now(),'open')",
        [shift],
      );
      setRolePermissionsCacheForTests([
        { role: "admin", resourceKey: ONLINE_PAYMENT_PERMISSION },
        { role: "reader", resourceKey: ONLINE_PAYMENT_INBOX_PERMISSION },
      ]);
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.user = {
          id: actor,
          role,
          username: "online-test",
          fullName: "Synthetic",
        } as any;
        req.isAuthenticated = () => true;
        next();
      });
      registerOnlinePaymentWebhook(app);
      registerOnlinePayments(app);
      server = await new Promise<any>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      endpoint = "http://127.0.0.1:" + server.address().port;
    });
    afterEach(() => {
      accountByToken.clear();
      pauseDiscovery = null;
      discoveryUnavailable = false;
      invalidDiscovery = false;
      role = "admin";
      testUser = false;
      accountUnavailable = false;
      accountId = 12345;
      merchantOrderStatus = null;
      preferenceUnavailable = false;
      malformedOrder = false;
    });
    afterAll(async () => {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      const pids = (
        await pool.query(
          "SELECT id FROM payments WHERE reservation_id=ANY($1::varchar[])",
          [ids],
        )
      ).rows.map((p) => p.id);
      await pool.query(
        "DELETE FROM maran_online_payment_notifications WHERE config_id=ANY($1::uuid[])",
        [configs],
      );
      await pool.query(
        "DELETE FROM maran_online_payment_receipts WHERE link_id IN(SELECT id FROM maran_online_payment_links WHERE reservation_id=ANY($1::varchar[]))",
        [ids],
      );
      await pool.query(
        "DELETE FROM maran_online_payment_links WHERE reservation_id=ANY($1::varchar[])",
        [ids],
      );
      await pool.query(
        "DELETE FROM maran_online_payment_configs WHERE id=ANY($1::uuid[])",
        [configs],
      );
      await pool.query(
        "DELETE FROM audit_logs WHERE entity_id=ANY($1::text[])",
        [pids],
      );
      await pool.query(
        "DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=ANY($1::varchar[]))",
        [ids],
      );
      await pool.query(
        "DELETE FROM folios WHERE entity_type='reservation' AND entity_id=ANY($1::varchar[])",
        [ids],
      );
      await pool.query(
        "DELETE FROM cash_movements WHERE payment_id=ANY($1::varchar[])",
        [pids],
      );
      await pool.query(
        "DELETE FROM payments WHERE reservation_id=ANY($1::varchar[])",
        [ids],
      );
      await pool.query("DELETE FROM reservations WHERE id=ANY($1::varchar[])", [
        ids,
      ]);
      await pool.query("DELETE FROM cash_shifts WHERE id=$1", [shift]);
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      await pool.end();
    });
    it("creates one preference for repeated clicks and conserves the immutable amount", async () => {
      const f = await fixture(),
        before = createCalls;
      const [a, b] = await Promise.all([
        service.createPaymentLink(f.input, actor),
        service.createPaymentLink(f.input, actor),
      ]);
      expect(a.id).toBe(b.id);
      expect(createCalls).toBe(before);
      expect(a.checkoutUrl).toContain("https://www.mercadopago.com.ar/");
      await expect(
        service.createPaymentLink({ ...f.input, amount: "999" }, actor),
      ).rejects.toThrow("otros datos");
    });

    it("recovers an uncertain creation without a second POST to the provider", async () => {
      lost = true;
      const before = createCalls,
        f = await fixture();
      expect(f.link.status).toBe("uncertain");
      const recovered = await service.createPaymentLink(f.input, actor);
      expect(recovered.status).toBe("ready");
      expect(createCalls - before).toBe(1);
    });

    it("recovers an unpaid uncertain attempt through payment lookup using GET of the same preference", async () => {
      lost = true;
      const before = createCalls,
        f = await fixture();
      expect(f.link.status).toBe("uncertain");
      const recovered = await service.refreshPaymentLink(f.link.id);
      expect(recovered.status).toBe("ready");
      expect(recovered.checkoutUrl).toBe(preferences.get(f.link.id).init_point);
      expect(createCalls - before).toBe(1);
    });

    it("claims a new concurrent request once and can recover a lost preference from its paid order", async () => {
      const f = await fixture(),
        input = { ...f.input, id: randomUUID() },
        before = createCalls;
      const [a, b] = await Promise.all([
        service.createPaymentLink(input, actor),
        service.createPaymentLink(input, actor),
      ]);
      expect(a.id).toBe(b.id);
      expect(createCalls - before).toBe(1);
      lost = true;
      const uncertain = await fixture(),
        pid = payment(uncertain.link),
        paidBefore = await count();
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(paidBefore + 1);
      expect(
        (await service.readPaymentLinks(uncertain.input.reservationId))[0]
          .status,
      ).toBe("posted");
    });

    it("posts an approved payment once through payments, Caja and folio, including concurrent notifications", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count();
      await Promise.all([
        service.processProviderPayment(configId, pid),
        service.processProviderPayment(configId, pid),
      ]);
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before + 1);
      const receipt = (
        await pool.query(
          "SELECT * FROM maran_online_payment_receipts WHERE provider_payment_id=$1",
          [pid],
        )
      ).rows[0];
      expect(receipt.posting_status).toBe("posted");
      expect(
        (
          await pool.query(
            "SELECT amount,payment_method FROM cash_movements WHERE payment_id=$1",
            [receipt.payment_id],
          )
        ).rows,
      ).toEqual([{ amount: "123.45", payment_method: "mercadopago" }]);
      expect(
        (
          await pool.query(
            "SELECT amount FROM folio_movements WHERE source_type='payment' AND source_id=$1",
            [receipt.payment_id],
          )
        ).rows,
      ).toEqual([{ amount: "123.45" }]);
      expect(
        (
          await pool.query("SELECT status FROM reservations WHERE id=$1", [
            f.input.reservationId,
          ])
        ).rows[0].status,
      ).toBe("confirmed");
    });

    it("retains approved evidence after a local failure, rolls back ledger changes, and retries once", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count(),
        suffix = randomUUID().replaceAll("-", ""),
        trigger = "mp_fail_" + suffix;
      await pool.query(
        `CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.link_id='${f.link.id}'::uuid AND NEW.payment_id IS NOT NULL THEN RAISE EXCEPTION 'synthetic posting failure'; END IF; RETURN NEW; END $$;CREATE TRIGGER ${trigger} BEFORE UPDATE ON maran_online_payment_receipts FOR EACH ROW EXECUTE FUNCTION ${trigger}()`,
      );
      try {
        await service.processProviderPayment(configId, pid);
        expect(await count()).toBe(before);
        expect(
          (
            await pool.query(
              "SELECT provider_status,posting_status FROM maran_online_payment_receipts WHERE provider_payment_id=$1",
              [pid],
            )
          ).rows[0],
        ).toEqual({ provider_status: "approved", posting_status: "pending" });
      } finally {
        await pool.query(
          `DROP TRIGGER ${trigger} ON maran_online_payment_receipts;DROP FUNCTION ${trigger}()`,
        );
      }
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before + 1);
    });

    it("accepts a delayed notification for an approval made before expiry", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count();
      const clock = vi
        .spyOn(Date, "now")
        .mockReturnValue(Date.now() + 2 * 3600000);
      try {
        await service.processProviderPayment(configId, pid);
        expect(await count()).toBe(before + 1);
      } finally {
        clock.mockRestore();
      }
    });

    it("does not attribute a payment with another preference or a changed external reference", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count();
      orders.get(String(payments.get(pid).order.id)).preference_id =
        "another-preference";
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before);
      const first = await fixture(),
        same = payment(first.link, "pending");
      await service.processProviderPayment(configId, same);
      const second = await fixture(),
        p = payments.get(same);
      p.status = "approved";
      p.date_approved = new Date().toISOString();
      p.external_reference = second.link.id;
      const order = orders.get(String(p.order.id));
      order.external_reference = second.link.id;
      order.preference_id = preferences.get(second.link.id).id;
      await service.processProviderPayment(configId, same);
      expect(await count()).toBe(before);
      expect(
        (await service.readPaymentLinks(first.input.reservationId))[0].status,
      ).toBe("review");
    });

    it("does not lose approvals after cancellation or expiry and identifies a second payment", async () => {
      const cancelled = await fixture();
      await pool.query(
        "UPDATE reservations SET status='cancelled' WHERE id=$1",
        [cancelled.input.reservationId],
      );
      let pid = payment(cancelled.link),
        before = await count();
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before);
      const expired = await fixture();
      pid = payment(expired.link, "approved", {
        date_approved: new Date(
          Date.parse(expired.input.expiresAt) + 60000,
        ).toISOString(),
      });
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before);
      const f = await fixture();
      const first = payment(f.link),
        second = payment(f.link);
      await service.processProviderPayment(configId, first);
      await service.processProviderPayment(configId, second);
      expect(await count()).toBe(before + 1);
      expect(
        (await service.readPaymentLinks(f.input.reservationId))[0].status,
      ).toBe("review");
    });

    it("shows refunds and chargebacks for review without creating or silently annulling another collection", async () => {
      const f = await fixture(),
        pid = payment(f.link);
      await service.processProviderPayment(configId, pid);
      const before = await count();
      payments.get(pid).status = "refunded";
      payments.get(pid).transaction_amount_refunded = 123.45;
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before);
      expect(
        (await service.readPaymentLinks(f.input.reservationId))[0].status,
      ).toBe("review");
      expect(
        (
          await pool.query(
            "SELECT p.status FROM payments p JOIN maran_online_payment_receipts e ON e.payment_id=p.id WHERE e.provider_payment_id=$1",
            [pid],
          )
        ).rows[0].status,
      ).toBe("active");
    });

    it("acknowledges only signed notifications, queues before processing, and ignores forged status fields", async () => {
      const f = await fixture(),
        pid = payment(f.link, "pending"),
        ts = String(Math.floor(Date.now() / 1000)),
        rid = "test-request-123";
      const body = { type: "payment", data: { id: pid }, status: "approved" },
        path = `/api/public/online-payments/mercadopago/${configId}?data.id=${pid}`;
      expect((await request(path, "POST", body)).status).toBe(401);
      const headers = {
        "x-request-id": rid,
        "x-signature": `ts=${ts},v1=${createHmac("sha256", signatureSecret).update(`id:${pid};request-id:${rid};ts:${ts};`).digest("hex")}`,
      };
      const before = await count();
      expect((await request(path, "POST", body, headers)).status).toBe(200);
      expect(await count()).toBe(before);
      expect(
        (
          await pool.query(
            "SELECT requested,processed FROM maran_online_payment_notifications WHERE config_id=$1 AND provider_payment_id=$2",
            [configId, pid],
          )
        ).rows[0],
      ).toEqual({ requested: "1", processed: "0" });
      await service.consumePaymentNotification();
      expect(await count()).toBe(before);
    });

    async function discoveryFixture() {
      await pool.query(
        "UPDATE maran_online_payment_links SET reconcile_next_at=now()+interval '1 day' WHERE reservation_id=ANY($1::varchar[])",
        [ids],
      );
      return fixture();
    }

    it("finds and posts an approval when neither the first nor the subsequent webhook arrives", async () => {
      const f = await discoveryFixture(),
        pid = payment(f.link, "pending"),
        before = await count(),
        beforeCreate = createCalls;
      expect(await service.discoverUnnotifiedPayment()).toBe(true);
      expect(await count()).toBe(before); // Discovery queues IDs, not money.
      await service.consumePaymentNotification();
      expect(await count()).toBe(before);
      payments.get(pid).status = "approved";
      payments.get(pid).date_approved = new Date().toISOString();
      await pool.query(
        "UPDATE maran_online_payment_links SET reconcile_next_at=now()-interval '1 second' WHERE id=$1",
        [f.link.id],
      );
      expect(await service.discoverUnnotifiedPayment()).toBe(true);
      await service.consumePaymentNotification();
      expect(await count()).toBe(before + 1);
      expect(createCalls).toBe(beforeCreate);
      const receipt = (
        await pool.query(
          "SELECT * FROM maran_online_payment_receipts WHERE provider_payment_id=$1",
          [pid],
        )
      ).rows[0];
      expect(receipt.posting_status).toBe("posted");
      expect(
        (
          await pool.query(
            "SELECT amount FROM cash_movements WHERE payment_id=$1",
            [receipt.payment_id],
          )
        ).rows,
      ).toEqual([{ amount: "123.45" }]);
      expect(
        (
          await pool.query(
            "SELECT amount FROM folio_movements WHERE source_type='payment' AND source_id=$1",
            [receipt.payment_id],
          )
        ).rows,
      ).toEqual([{ amount: "123.45" }]);
      await service.queuePaymentNotification(configId, pid);
      await service.consumePaymentNotification();
      expect(await count()).toBe(before + 1);
      await pool.query(
        "UPDATE maran_online_payment_links SET reconcile_next_at=now()-interval '1 second' WHERE id=$1",
        [f.link.id],
      );
      expect(await service.discoverUnnotifiedPayment()).toBe(false);
    });

    it("claims a silent checkout once across workers and backs off an unavailable provider", async () => {
      const f = await discoveryFixture(),
        beforeSearch = discoveryCalls,
        beforeCreate = createCalls;
      discoveryUnavailable = true;
      const result = await Promise.all([
        service.discoverUnnotifiedPayment(),
        service.discoverUnnotifiedPayment(),
      ]);
      expect(result.filter(Boolean)).toHaveLength(1);
      expect(discoveryCalls - beforeSearch).toBe(1);
      expect(createCalls).toBe(beforeCreate);
      const failed = (
        await pool.query(
          "SELECT reconcile_failures,reconcile_next_at>now()+interval '1 minute' AS delayed,reconcile_claim_id FROM maran_online_payment_links WHERE id=$1",
          [f.link.id],
        )
      ).rows[0];
      expect(failed).toEqual({
        reconcile_failures: 1,
        delayed: true,
        reconcile_claim_id: null,
      });
      expect(await service.discoverUnnotifiedPayment()).toBe(false);
      discoveryUnavailable = false;
      await pool.query(
        "UPDATE maran_online_payment_links SET reconcile_next_at=now()-interval '1 second' WHERE id=$1",
        [f.link.id],
      );
      expect(await service.discoverUnnotifiedPayment()).toBe(true);
      const recovered = (
        await pool.query(
          "SELECT reconcile_failures,reconcile_checked_at IS NOT NULL AS checked,reconcile_next_at>now()+interval '4 minutes' AS delayed FROM maran_online_payment_links WHERE id=$1",
          [f.link.id],
        )
      ).rows[0];
      expect(recovered).toEqual({
        reconcile_failures: 0,
        checked: true,
        delayed: true,
      });
    });

    it("rejects an unrelated discovery result without queuing it or blocking other durable jobs", async () => {
      const f = await discoveryFixture(),
        pid = payment(f.link),
        before = await count();
      invalidDiscovery = true;
      await service.discoverUnnotifiedPayment();
      invalidDiscovery = false;
      expect(
        (
          await pool.query(
            "SELECT * FROM maran_online_payment_notifications WHERE provider_payment_id='999'",
          )
        ).rows,
      ).toHaveLength(0);
      expect(await count()).toBe(before);
      await service.queuePaymentNotification(configId, pid);
      await service.consumePaymentNotification();
      expect(await count()).toBe(before + 1);
    });

    it("discovers a payment approved before expiry during the seven-day grace window", async () => {
      const f = await discoveryFixture();
      const expiration = new Date(Date.now() - 3600000),
        created = new Date(Date.now() - 7200000);
      await pool.query(
        "UPDATE maran_online_payment_links SET expires_at=$2,created_at=$3 WHERE id=$1",
        [f.link.id, expiration, created],
      );
      const pid = payment(f.link, "approved", {
          date_approved: new Date(expiration.getTime() - 60000).toISOString(),
        }),
        before = await count();
      await service.discoverUnnotifiedPayment();
      await service.consumePaymentNotification();
      expect(await count()).toBe(before + 1);
      expect(
        (
          await pool.query(
            "SELECT payment_id FROM maran_online_payment_receipts WHERE provider_payment_id=$1",
            [pid],
          )
        ).rows[0].payment_id,
      ).toBeTruthy();
    });

    it("keeps historical, reviewed and definitely failed links outside automatic discovery", async () => {
      const f = await discoveryFixture(),
        before = discoveryCalls;
      await pool.query(
        "UPDATE maran_online_payment_links SET expires_at=now()-interval '8 days' WHERE id=$1",
        [f.link.id],
      );
      expect(await service.discoverUnnotifiedPayment()).toBe(false);
      await pool.query(
        "UPDATE maran_online_payment_links SET expires_at=now()+interval '1 day',status='failed' WHERE id=$1",
        [f.link.id],
      );
      expect(await service.discoverUnnotifiedPayment()).toBe(false);
      await pool.query(
        "UPDATE maran_online_payment_links SET status='ready' WHERE id=$1",
        [f.link.id],
      );
      const pid = payment(f.link, "approved", { transaction_amount: 999 });
      await service.processProviderPayment(configId, pid);
      expect(await service.discoverUnnotifiedPayment()).toBe(false);
      expect(discoveryCalls).toBe(before);
    });

    it("does not let a late discovery response release a newer worker claim", async () => {
      const f = await discoveryFixture();
      let release!: () => void, entered!: () => void;
      const paused = new Promise<void>((resolve) => (release = resolve)),
        started = new Promise<void>((resolve) => (entered = resolve));
      pauseDiscovery = async () => {
        entered();
        await paused;
      };
      const old = service.discoverUnnotifiedPayment();
      await started;
      const nextClaim = randomUUID();
      await pool.query(
        "UPDATE maran_online_payment_links SET reconcile_claim_id=$2,reconcile_leased_until=now()+interval '2 minutes' WHERE id=$1",
        [f.link.id, nextClaim],
      );
      release();
      await old;
      accountByToken.clear();
      pauseDiscovery = null;
      const row = (
        await pool.query(
          "SELECT reconcile_claim_id,reconcile_leased_until>now() AS leased FROM maran_online_payment_links WHERE id=$1",
          [f.link.id],
        )
      ).rows[0];
      expect(row).toEqual({ reconcile_claim_id: nextClaim, leased: true });
      await pool.query(
        "UPDATE maran_online_payment_links SET reconcile_leased_until='-infinity',reconcile_claim_id=NULL WHERE id=$1",
        [f.link.id],
      );
    });

    it("keeps new links unavailable without a configured account and does not call the provider", async () => {
      await pool.query(
        "UPDATE maran_online_payment_configs SET enabled=false WHERE id=$1",
        [configId],
      );
      const beforeCreate = createCalls;
      try {
        expect(await service.paymentStatus()).toEqual({
          configured: false,
          mode: "production",
        });
        await expect(fixture()).rejects.toMatchObject({ notCreated: true });
        expect(createCalls).toBe(beforeCreate);
      } finally {
        await pool.query(
          "UPDATE maran_online_payment_configs SET enabled=true WHERE id=$1",
          [configId],
        );
      }
    });
    it("cannot replace a real wallet with a test account or TEST credentials", async () => {
      testUser = true;
      await expect(
        service.configurePayments(
          "APP_USR-virtual-synthetic-token",
          signatureSecret,
          actor,
        ),
      ).rejects.toThrow("cuenta real");
      testUser = false;
      await expect(
        service.configurePayments(
          "TEST-synthetic-credentials",
          signatureSecret,
          actor,
        ),
      ).rejects.toThrow("cuenta real");
      expect(
        (
          await pool.query(
            "SELECT id FROM maran_online_payment_configs WHERE enabled",
          )
        ).rows,
      ).toEqual([{ id: configId }]);
    });
    it.each([
      { live_mode: false },
      { live_mode: null },
      { live_mode: undefined },
      { live_mode: "true" },
      { collector_id: 999 },
      { currency_id: "USD" },
      { transaction_amount: 999 },
    ])("retains invalid evidence without crediting it: %j", async (change) => {
      const f = await fixture(),
        pid = payment(f.link, "approved", change),
        before = await count();
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before);
      expect(
        (await service.readPaymentLinks(f.input.reservationId))[0].status,
      ).toBe("review");
    });
    it("does not release a virtual-payment review automatically when a later read looks real", async () => {
      const f = await fixture(),
        pid = payment(f.link, "approved", { live_mode: false }),
        before = await count();
      await service.processProviderPayment(configId, pid);
      payments.get(pid).live_mode = true;
      await service.processProviderPayment(configId, pid);
      await service.requeuePendingPaymentReceipts();
      expect(await count()).toBe(before);
      expect(
        (await service.readPaymentLinks(f.input.reservationId))[0].status,
      ).toBe("review");
    });
    it("retains an approval when receiver verification is unavailable and retries the same payment", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count();
      accountUnavailable = true;
      await expect(
        service.processProviderPayment(configId, pid),
      ).rejects.toMatchObject({ status: 503 });
      accountUnavailable = false;
      expect(await count()).toBe(before);
      await service.processProviderPayment(configId, pid);
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before + 1);
    });
    it("does not post a payment after its real receiver is reclassified as a test account", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count();
      testUser = true;
      await service.processProviderPayment(configId, pid);
      testUser = false;
      expect(await count()).toBe(before);
      expect(
        (await service.readPaymentLinks(f.input.reservationId))[0].status,
      ).toBe("review");
    });
    it("verifies the original preference and both metadata nonces when legacy orders return 403", async () => {
      const f = await fixture("2.00"),
        before = await count();
      const pid = payment(f.link, "approved", {
        metadata: { maran_link_id: f.link.id, environment: "production" },
      });
      merchantOrderStatus = 403;
      await Promise.all([
        service.processProviderPayment(configId, pid),
        service.processProviderPayment(configId, pid),
      ]);
      expect(await count()).toBe(before + 1);
      expect(
        (await service.readPaymentLinks(f.input.reservationId))[0].status,
      ).toBe("posted");
      expect(
        vi
          .mocked(MercadoPagoClient.prototype.call)
          .mock.calls.some(
            ([path]) =>
              path === `/checkout/preferences/${preferences.get(f.link.id).id}`,
          ),
      ).toBe(true);
    });
    it.each([
      "payment_nonce",
      "payment_environment",
      "order_type",
      "preference_id",
      "preference_nonce",
      "preference_environment",
      "preference_amount",
      "preference_receiver",
    ])(
      "does not credit forbidden-order evidence with an invalid %s",
      async (change) => {
        const f = await fixture(),
          before = await count(),
          metadata = { maran_link_id: f.link.id, environment: "production" };
        const pid = payment(f.link, "approved", { metadata });
        const pref = preferences.get(f.link.id);
        if (change === "payment_nonce") metadata.maran_link_id = randomUUID();
        if (change === "payment_environment") metadata.environment = "pilot";
        if (change === "order_type") payments.get(pid).order.type = "other";
        if (change === "preference_id") pref.id = "another-preference";
        if (change === "preference_nonce")
          pref.metadata = { ...pref.metadata, maran_link_id: randomUUID() };
        if (change === "preference_environment")
          pref.metadata = { ...pref.metadata, environment: "pilot" };
        if (change === "preference_amount") pref.items[0].unit_price = 999;
        if (change === "preference_receiver") pref.collector_id = 999;
        merchantOrderStatus = 403;
        await service.processProviderPayment(configId, pid);
        expect(await count()).toBe(before);
        expect(
          (await service.readPaymentLinks(f.input.reservationId))[0].status,
        ).toBe("review");
      },
    );
    it.each([401, 503])(
      "does not use the preference alternative for a legacy-order HTTP %s",
      async (status) => {
        const f = await fixture(),
          before = await count(),
          pid = payment(f.link, "approved", {
            metadata: { maran_link_id: f.link.id, environment: "production" },
          });
        merchantOrderStatus = status;
        await expect(
          service.processProviderPayment(configId, pid),
        ).rejects.toThrow("legacy order policy");
        expect(await count()).toBe(before);
      },
    );
    it("retries unavailable preference reads without crediting money and rejects malformed successful orders", async () => {
      const f = await fixture(),
        before = await count(),
        pid = payment(f.link, "approved", {
          metadata: { maran_link_id: f.link.id, environment: "production" },
        });
      merchantOrderStatus = 403;
      preferenceUnavailable = true;
      await expect(
        service.processProviderPayment(configId, pid),
      ).rejects.toThrow("temporarily unavailable");
      expect(await count()).toBe(before);
      preferenceUnavailable = false;
      await service.processProviderPayment(configId, pid);
      expect(await count()).toBe(before + 1);
      const g = await fixture(),
        other = payment(g.link);
      merchantOrderStatus = null;
      malformedOrder = true;
      await service.processProviderPayment(configId, other);
      expect(await count()).toBe(before + 1);
      expect(
        (await service.readPaymentLinks(g.input.reservationId))[0].status,
      ).toBe("review");
    });
    it("recovers an existing payment by ID without search and refuses an ID from another link", async () => {
      const a = await fixture(),
        b = await fixture();
      const pid = payment(a.link),
        before = await count(),
        searches = discoveryCalls;
      discoveryUnavailable = true;
      const wrong = await request(
        `/api/online-payments/links/${b.link.id}/payment`,
        "POST",
        { paymentId: pid },
      );
      expect(wrong.status).toBe(409);
      expect(await count()).toBe(before);
      const result = await request(
        `/api/online-payments/links/${a.link.id}/payment`,
        "POST",
        { paymentId: pid },
      );
      expect(result.status).toBe(200);
      expect((await result.json()).status).toBe("posted");
      expect(
        (
          await request(
            `/api/online-payments/links/${a.link.id}/payment`,
            "POST",
            { paymentId: pid },
          )
        ).status,
      ).toBe(200);
      expect(await count()).toBe(before + 1);
      expect(discoveryCalls).toBe(searches);
      const pending = payment(b.link, "pending");
      expect(
        (
          await request(
            `/api/online-payments/links/${b.link.id}/payment`,
            "POST",
            { paymentId: pending },
          )
        ).status,
      ).toBe(200);
      expect(await count()).toBe(before + 1);
      expect(
        (
          await request(
            `/api/online-payments/links/${b.link.id}/payment`,
            "POST",
            { paymentId: "not-a-payment" },
          )
        ).status,
      ).toBe(400);
      role = "reader";
      expect(
        (
          await request(
            `/api/online-payments/links/${a.link.id}/payment`,
            "POST",
            { paymentId: pid },
          )
        ).status,
      ).toBe(403);
    });
    it("lists separate provider receipts without duplicating the posted amount or calling the provider", async () => {
      const f = await fixture();
      const approved = payment(f.link);
      await service.processProviderPayment(configId, approved);
      const pending = payment(f.link, "pending");
      await service.processProviderPayment(configId, pending);
      const mismatch = payment(f.link, "approved", { transaction_amount: 999 });
      await service.processProviderPayment(configId, mismatch);
      const calls = vi.mocked(MercadoPagoClient.prototype.call).mock.calls
          .length,
        before = await count();
      const result = await readOnlinePaymentMovements({
        search: f.input.reservationId,
        pageSize: 1,
      });
      expect(result.total).toBe(3);
      expect(result.rows).toHaveLength(1);
      expect(result.summary).toMatchObject({
        registeredAmount: "123.45",
        registeredCount: 1,
        review: 1,
      });
      const next = await readOnlinePaymentMovements({
        search: f.input.reservationId,
        pageSize: 1,
        page: 2,
      });
      expect(next.rows[0].rowId).not.toBe(result.rows[0].rowId);
      expect(next.summary).toEqual(result.summary);
      const beyond = await readOnlinePaymentMovements({
        search: f.input.reservationId,
        page: 99,
      });
      expect(beyond.rows).toEqual([]);
      expect(beyond.total).toBe(3);
      expect(beyond.summary).toEqual(result.summary);
      expect(await count()).toBe(before);
      expect(
        vi.mocked(MercadoPagoClient.prototype.call).mock.calls.length,
      ).toBe(calls);
      expect(JSON.stringify(result)).not.toMatch(
        /APP_USR|synthetic-webhook|token_encrypted|signature_encrypted|checkout_url/,
      );
      const record = await readOnlinePaymentMovements({
        search: approved,
        provider: "approved",
        registration: "registered",
      });
      expect(record.rows[0]).toMatchObject({
        providerPaymentId: approved,
        providerStatus: "approved",
        registration: "registered",
        registeredAmount: "123.45",
      });
      await pool.query("UPDATE payments SET status='anulado' WHERE id=$1", [
        record.rows[0].paymentId,
      ]);
      const annulled = await readOnlinePaymentMovements({ search: approved });
      expect(annulled.rows[0].registration).toBe("annulled");
      expect(Number(annulled.summary.registeredAmount)).toBe(0);
      expect(annulled.summary.review).toBe(1);
    });
    it("separates approved but unposted receipts and preserves existing review records", async () => {
      const f = await fixture();
      await pool.query(
        "INSERT INTO maran_online_payment_receipts(collector_id,provider_payment_id,link_id,provider_status,amount_cents,currency,approved_at) VALUES('12345',$1,$2,'approved',12345,'ARS',now())",
        [String(++counter), f.link.id],
      );
      const result = await readOnlinePaymentMovements({
        search: f.input.reservationId,
        registration: "approved_pending",
      });
      expect(result.summary.approvedPending).toBe(1);
      expect(result.rows[0].paymentId).toBeNull();
      expect(Number(result.summary.registeredAmount)).toBe(0);
      await pool.query(
        "UPDATE maran_online_payment_receipts SET posting_status='review',review_reason='Synthetic review' WHERE link_id=$1",
        [f.link.id],
      );
      const review = await readOnlinePaymentMovements({
        search: f.input.reservationId,
      });
      expect(review.rows[0]).toMatchObject({
        registration: "review",
        message: "Synthetic review",
      });
      expect(review.summary.approvedPending).toBe(0);
    });
    it("uses inclusive Argentina dates, exact literal searches and guest names even without receipts", async () => {
      const a = await fixture(),
        b = await fixture();
      const guest = "guest-" + a.input.reservationId;
      await pool.query(
        "INSERT INTO guests(id,first_name,last_name)VALUES($1,'Nombre%_Literal','Prueba')",
        [guest],
      );
      try {
        await pool.query(
          "UPDATE reservations SET reservation_code=$2 WHERE id=ANY($1::varchar[])",
          [
            [a.input.reservationId, b.input.reservationId],
            a.input.reservationId,
          ],
        );
        await pool.query(
          "UPDATE maran_online_payment_links SET created_at='2031-03-01T02:59:59.999Z' WHERE id=$1",
          [a.link.id],
        );
        await pool.query(
          "UPDATE maran_online_payment_links SET created_at='2031-03-01T03:00:00Z' WHERE id=$1",
          [b.link.id],
        );
        const feb = await readOnlinePaymentMovements({
          from: "2031-02-28",
          to: "2031-02-28",
          search: a.input.reservationId,
        });
        expect(feb.rows).toHaveLength(1);
        expect(feb.rows[0]).toMatchObject({
          linkId: a.link.id,
          registration: "no_payment",
          guestName: "Nombre%_Literal Prueba",
        });
        expect(feb.summary.withoutPayment).toBe(1);
        const march = await readOnlinePaymentMovements({
          from: "2031-03-01",
          to: "2031-03-01",
          search: a.input.reservationId,
        });
        expect(march.rows.map((r) => r.linkId)).toEqual([b.link.id]);
        const literal = await readOnlinePaymentMovements({
          search: "Nombre%_Literal",
        });
        expect(literal.rows.map((r) => r.linkId)).toEqual([a.link.id]);
        const empty = await readOnlinePaymentMovements({
          search: randomUUID(),
        });
        expect(empty).toMatchObject({
          rows: [],
          total: 0,
          summary: {
            registeredCount: 0,
            approvedPending: 0,
            review: 0,
            withoutPayment: 0,
          },
        });
      } finally {
        await pool.query("DELETE FROM guests WHERE id=$1", [guest]);
      }
    });
    it("protects the inbox separately from configuration and rejects malformed queries", async () => {
      role = "reader";
      const result = await request(
        "/api/online-payments/movements?search=synthetic-no-match",
      );
      expect(result.status).toBe(200);
      expect((await request("/api/online-payments/settings")).status).toBe(403);
      expect(
        (await request("/api/online-payments/links", "POST", {})).status,
      ).toBe(403);
      for (const query of [
        "from=2026-02-30",
        "from=2026-12-11&to=2026-12-01",
        "page=-1",
        "pageSize=101",
        "provider=fake",
        "search=a&search=b",
        "extra=1",
      ]) {
        expect(
          (await request("/api/online-payments/movements?" + query)).status,
        ).toBe(400);
      }
      role = "spa";
      expect((await request("/api/online-payments/movements")).status).toBe(
        403,
      );
      process.env.APP_ENV = "pilot";
      try {
        expect((await request("/api/online-payments/movements")).status).toBe(
          404,
        );
      } finally {
        delete process.env.APP_ENV;
      }
    });

    it("requires fiscal-area permissions, masks credentials, and reports only connection state to reception", async () => {
      const settings = await (
        await request("/api/online-payments/settings")
      ).json();
      expect(settings).toMatchObject({
        mode: "production",
        configured: true,
        collectorId: "12345",
        webhookUrl:
          "https://maranpms.com.ar/api/public/online-payments/mercadopago",
      });
      expect(JSON.stringify(settings)).not.toContain("APP_USR");
      const inspection = await (
        await request("/api/online-payments/settings/inspect", "POST")
      ).json();
      expect(inspection).toMatchObject({
        testUser: false,
        credentialKind: "live",
      });
      role = "spa";
      expect((await request("/api/online-payments/settings")).status).toBe(403);
      expect((await request("/api/online-payments/status")).status).toBe(403);
      expect(
        (await request("/api/online-payments/links?reservationId=any")).status,
      ).toBe(403);
      role = "admin";
      const status = await (
        await request("/api/online-payments/status")
      ).json();
      expect(status).toEqual({ configured: true, mode: "production" });
      expect(status).not.toHaveProperty("collectorId");
    });
    it("keeps an existing link on its original wallet after configuring another receiver", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count();
      const token = "APP_USR-second-synthetic-wallet";
      accountByToken.set(token, 777);
      await service.configurePayments(token, signatureSecret, actor);
      const next = (
        await pool.query(
          "SELECT id FROM maran_online_payment_configs WHERE enabled",
        )
      ).rows[0].id;
      configs.push(next);
      try {
        expect((await service.inspectPaymentAccount()).collectorId).toBe("777");
        await service.processProviderPayment(configId, pid);
        expect(await count()).toBe(before + 1);
        expect(
          (
            await pool.query(
              "SELECT collector_id,payment_id FROM maran_online_payment_receipts WHERE provider_payment_id=$1",
              [pid],
            )
          ).rows[0],
        ).toMatchObject({
          collector_id: "12345",
          payment_id: expect.any(String),
        });
        expect(
          (
            await pool.query(
              "SELECT reconcile_next_at='infinity'::timestamptz AS stopped FROM maran_online_payment_links WHERE id=$1",
              [f.link.id],
            )
          ).rows[0].stopped,
        ).toBe(true);
      } finally {
        await pool.query(
          "UPDATE maran_online_payment_configs SET enabled=false WHERE id=$1",
          [next],
        );
        await pool.query(
          "UPDATE maran_online_payment_configs SET enabled=true WHERE id=$1",
          [configId],
        );
      }
    });

    it.each(["pending", "in_process", "rejected", "authorized"])(
      "does not post %s or trust the browser callback",
      async (status) => {
        const f = await fixture(),
          pid = payment(f.link, status),
          before = await count();
        await service.processProviderPayment(configId, pid);
        expect(await count()).toBe(before);
        expect(
          (
            await request(
              "/api/public/online-payments/result?status=approved&payment_id=" +
                pid,
            )
          ).status,
        ).toBe(200);
        expect(await count()).toBe(before);
      },
    );

    it("cannot process or post a payment from the explicit Xenia pilot profile", async () => {
      const f = await fixture(),
        pid = payment(f.link),
        before = await count(),
        profile = process.env.APP_ENV;
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("APP_ENV", "pilot");
      try {
        await expect(
          service.processProviderPayment(configId, pid),
        ).rejects.toThrow("no están habilitados");
        await expect(service.postApprovedReceipt("12345", pid)).rejects.toThrow(
          "no están habilitados",
        );
        expect((await request("/api/online-payments/settings")).status).toBe(
          404,
        );
        expect(await service.discoverUnnotifiedPayment()).toBe(false);
        expect(await count()).toBe(before);
      } finally {
        vi.stubEnv("NODE_ENV", "test");
        vi.stubEnv("APP_ENV", profile);
      }
    });
  },
);
