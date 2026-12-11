import { sql } from "drizzle-orm";
import { db } from "./db";

/** References for new reservations only. nextval is atomic across app instances. */
export async function generateShortReservationCode(): Promise<string> {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const result = await db.execute(
      sql`SELECT nextval('reservation_short_code_seq')::text AS value`,
    );
    const value = String((result.rows[0] as { value: string }).value);
    if (!/^[1-9]\d*$/.test(value))
      throw new Error("Contador de reservas inválido");
    const code = `RES-${value.padStart(6, "0")}`;
    // Imported or manually assigned references are never renamed or reused.
    const existing = await db.execute(
      sql`SELECT id FROM reservations WHERE reservation_code=${code} LIMIT 1`,
    );
    if (!existing.rows.length) return code;
  }
  throw new Error("No se pudo asignar un código de reserva. Volvé a intentar.");
}
