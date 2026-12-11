import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
const owner = "short-codes-" + randomUUID();
let pool: typeof import("../db").pool;
let generate: typeof import("../reservationCodes").generateShortReservationCode;
const created: string[] = [];
describe.skipIf(!enabled)(
  "Códigos cortos nuevos con contador PostgreSQL",
  () => {
    beforeAll(async () => {
      const u = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !u.pathname.includes("test")
      )
        throw Error("Disposable local test database required");
      ({ pool } = await import("../db"));
      ({ generateShortReservationCode: generate } =
        await import("../reservationCodes"));
      expect(
        (
          await pool.query(
            "SELECT to_regclass('reservation_short_code_seq') AS sequence",
          )
        ).rows[0].sequence,
      ).not.toBeNull();
      await pool.query(
        "INSERT INTO guests(id,first_name,last_name) VALUES($1,'Código','Sintético')",
        [owner],
      );
      await pool.query(
        "INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Prueba de códigos')",
        [owner],
      );
      await pool.query(
        "INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1::text,$1::text,$1::text,'available')",
        [owner],
      );
    });
    afterAll(async () => {
      if (!pool) return;
      await pool.query("DELETE FROM reservations WHERE id=ANY($1::varchar[])", [
        created,
      ]);
      await pool.query("DELETE FROM rooms WHERE id=$1", [owner]);
      await pool.query("DELETE FROM guests WHERE id=$1", [owner]);
      await pool.query("DELETE FROM room_types WHERE id=$1", [owner]);
      await pool.end();
    });
    async function saveReference(code: string) {
      const id = randomUUID();
      created.push(id);
      await pool.query(
        "INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,status,created_at,external_reservation_id) VALUES($1,$2,$3,$3,$3,'2027-01-01','2027-01-02','confirmed',now(),'OTA-original')",
        [id, code, owner],
      );
      return id;
    }
    it("asigna referencias distintas a treinta y dos solicitudes simultáneas desde conexiones compartidas", async () => {
      const codes = await Promise.all(
        Array.from({ length: 32 }, () => generate()),
      );
      expect(new Set(codes).size).toBe(32);
      expect(codes.every((code) => /^RES-\d{6,}$/.test(code))).toBe(true);
      const next = await (
        await import("../db-storage")
      ).storage.generateReservationCode();
      expect(codes).not.toContain(next);
      expect(next).toMatch(/^RES-\d{6,}$/);
    });
    it("omite un código ya importado y conserva las referencias antiguas y externas", async () => {
      const legacy = "RES-1796994588655-588";
      const legacyId = await saveReference(legacy);
      const state = (
        await pool.query(
          "SELECT last_value::text,is_called FROM reservation_short_code_seq",
        )
      ).rows[0];
      const next = BigInt(state.last_value) + (state.is_called ? 1n : 0n);
      const occupied = `RES-${String(next).padStart(6, "0")}`;
      const occupiedId = await saveReference(occupied);
      const result = await generate();
      expect(result).toBe(`RES-${String(next + 1n).padStart(6, "0")}`);
      expect(
        (
          await pool.query(
            "SELECT reservation_code,external_reservation_id FROM reservations WHERE id=$1",
            [legacyId],
          )
        ).rows[0],
      ).toEqual({
        reservation_code: legacy,
        external_reservation_id: "OTA-original",
      });
      expect(
        (
          await pool.query(
            "SELECT reservation_code FROM reservations WHERE id=$1",
            [occupiedId],
          )
        ).rows[0].reservation_code,
      ).toBe(occupied);
    });
  },
);
