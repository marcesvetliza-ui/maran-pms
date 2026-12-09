import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";
import {
  equipmentInput,
  type MaintenanceEquipment,
} from "@shared/maintenanceEquipment";

export class EquipmentError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function equipmentRow(row: any): MaintenanceEquipment {
  return {
    id: row.id,
    code: `EQ-${String(row.number).padStart(6, "0")}`,
    name: row.name,
    roomId: row.room_id,
    roomNumber: row.room_number ?? null,
    location: row.location,
    category: row.category,
    brand: row.brand,
    model: row.model,
    serialNumber: row.serial_number,
    status: row.status,
    notes: row.notes,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
export async function getEquipment(id: string, lock = false) {
  const result = lock
    ? await db.execute(
        sql`SELECT e.*,r.room_number FROM maintenance_equipment e LEFT JOIN rooms r ON r.id=e.room_id WHERE e.id=${id} FOR UPDATE OF e`,
      )
    : await db.execute(
        sql`SELECT e.*, r.room_number FROM maintenance_equipment e LEFT JOIN rooms r ON r.id=e.room_id WHERE e.id=${id}`,
      );
  if (!result.rows.length)
    throw new EquipmentError(404, "Equipo no encontrado");
  return equipmentRow(result.rows[0]);
}
export async function listEquipment() {
  const result = await db.execute(
    sql`SELECT e.*,r.room_number FROM maintenance_equipment e LEFT JOIN rooms r ON r.id=e.room_id ORDER BY e.number`,
  );
  return result.rows.map(equipmentRow);
}
export async function equipmentEvent(
  id: string,
  kind: string,
  actor: string | null,
  before: unknown,
  after: unknown,
) {
  await db.execute(sql`INSERT INTO maintenance_equipment_events(equipment_id,kind,actor,before_data,after_data)
    VALUES(${id},${kind},${actor},${before == null ? null : JSON.stringify(before)}::jsonb,${after == null ? null : JSON.stringify(after)}::jsonb)`);
}
export async function saveEquipment(
  id: string | null,
  input: unknown,
  actor: string,
  version?: number,
) {
  const parsed = equipmentInput.safeParse(input);
  if (!parsed.success)
    throw new EquipmentError(400, parsed.error.issues[0].message);
  const data = parsed.data;
  return withDatabaseTransaction(async () => {
    const old = id ? await getEquipment(id, true) : null;
    if (old && old.version !== version)
      throw new EquipmentError(
        409,
        "La ficha cambió. Actualizala antes de guardar.",
      );
    if (
      data.roomId &&
      !(await db.execute(sql`SELECT id FROM rooms WHERE id=${data.roomId}`))
        .rows.length
    )
      throw new EquipmentError(400, "Elegí una habitación existente");
    // Ignore a repeated identical save: no misleading movement or edit in history.
    if (
      old &&
      Object.entries(data).every(([key, value]) => (old as any)[key] === value)
    )
      return getEquipment(id!);
    const result = id
      ? await db.execute(sql`UPDATE maintenance_equipment SET name=${data.name},room_id=${data.roomId},location=${data.location},
      category=${data.category},brand=${data.brand},model=${data.model},serial_number=${data.serialNumber},status=${data.status},notes=${data.notes},
      version=version+1,updated_at=now() WHERE id=${id} RETURNING id`)
      : await db.execute(sql`INSERT INTO maintenance_equipment(name,room_id,location,category,brand,model,serial_number,status,notes)
        VALUES(${data.name},${data.roomId},${data.location},${data.category},${data.brand},${data.model},${data.serialNumber},${data.status},${data.notes}) RETURNING id`);
    const saved = await getEquipment(String(result.rows[0].id));
    await equipmentEvent(
      saved.id,
      old ? "edited" : "created",
      actor,
      old,
      saved,
    );
    return saved;
  });
}
export async function getOrderEquipment(orderId: string) {
  const result =
    await db.execute(sql`SELECT e.*, r.room_number FROM maintenance_equipment_orders l JOIN maintenance_equipment e ON e.id=l.equipment_id
    LEFT JOIN rooms r ON r.id=e.room_id WHERE l.work_order_id=${orderId}`);
  return result.rows.length ? equipmentRow(result.rows[0]) : null;
}
export async function linkEquipmentOrder(
  orderId: string,
  equipmentId: string | null,
  actor: string,
) {
  return withDatabaseTransaction(async () => {
    // Every link/unlink for an order takes this same lock. Retries cannot create duplicate associations/history.
    const result = await db.execute(
      sql`SELECT * FROM work_orders WHERE id=${orderId} FOR UPDATE`,
    );
    if (!result.rows.length)
      throw new EquipmentError(404, "Orden no encontrada");
    const old = await getOrderEquipment(orderId);
    if ((old?.id ?? null) === equipmentId) return old;
    const equipment = equipmentId
      ? await getEquipment(equipmentId, true)
      : null;
    if (equipment?.status === "retired")
      throw new EquipmentError(
        409,
        "El equipo está dado de baja. Reactivalo antes de vincular una orden.",
      );
    const order = result.rows[0];
    if (old) await equipmentEvent(old.id, "unlinked", actor, order, null);
    await db.execute(
      sql`DELETE FROM maintenance_equipment_orders WHERE work_order_id=${orderId}`,
    );
    if (equipment) {
      await db.execute(
        sql`INSERT INTO maintenance_equipment_orders(work_order_id,equipment_id) VALUES(${orderId},${equipment.id})`,
      );
      await equipmentEvent(equipment.id, "linked", actor, null, order);
    }
    return equipment;
  });
}
export async function equipmentDetail(id: string) {
  return withDatabaseTransaction(async () => {
    const equipment = await getEquipment(id);
    const orders =
      await db.execute(sql`SELECT o.id,o.order_code AS "orderCode",o.title,o.description,o.status,o.reported_by AS "reportedBy",
      o.reported_at AS "reportedAt",o.completed_at AS "completedAt",o.completed_by AS "completedBy",o.notes,o.actual_cost AS "actualCost",o.location,o.room_id AS "roomId"
      FROM maintenance_equipment_orders l JOIN work_orders o ON o.id=l.work_order_id WHERE l.equipment_id=${id} ORDER BY o.reported_at DESC,o.id`);
    const events =
      await db.execute(sql`SELECT id::text,kind,actor,created_at AS "createdAt",before_data AS "before",after_data AS "after"
      FROM maintenance_equipment_events WHERE equipment_id=${id} ORDER BY maintenance_equipment_events.id DESC`);
    return { equipment, orders: orders.rows, events: events.rows };
  });
}
