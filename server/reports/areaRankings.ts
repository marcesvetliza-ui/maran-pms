import { sql, type SQL } from "drizzle-orm";
import { db } from "../db";

/** Shared report sources. Legacy modes retain each existing report's meaning;
 * monthly reviews request completed activity explicitly, never catalogue-price sales. */
export function restaurantRankingWindow(from: string, to: string, completed = false): SQL {
  return sql`ro.closed_at::date BETWEEN ${from}::date AND ${to}::date
    AND ${completed ? sql`ro.status='closed' AND oi.status <> 'cancelled'` : sql`ro.status <> 'cancelled'`}`;
}
export async function restaurantDishRanking(from: string, to: string, completed = false) {
  return db.execute(sql`
    SELECT mi.id,mi.name AS plato,SUM(oi.quantity) AS cantidad_vendida,
      COALESCE(SUM(oi.subtotal::numeric),0) AS ingresos,
      COALESCE(SUM(oi.quantity * ric.costo_receta),0) AS costo
    FROM order_items oi JOIN restaurant_orders ro ON ro.id=oi.order_id
    JOIN menu_items mi ON mi.id=oi.menu_item_id
    LEFT JOIN (SELECT r.menu_item_id,SUM(ri.quantity::numeric*ri.unit_cost::numeric) AS costo_receta
      FROM recipes r JOIN recipe_ingredients ri ON ri.recipe_id=r.id GROUP BY r.menu_item_id
    ) ric ON ric.menu_item_id=oi.menu_item_id
    WHERE ${restaurantRankingWindow(from,to,completed)}
    GROUP BY mi.id,mi.name ORDER BY ingresos DESC,mi.id
  `);
}
export async function spaTreatmentRanking(from: string, to: string, completed = false) {
  return db.execute(sql`
    SELECT t.name AS tratamiento,COUNT(a.id) AS cantidad,
      ${completed ? sql`NULL::numeric` : sql`COALESCE(SUM(t.price::numeric),0)`} AS ingresoestimado
    FROM spa_appointments a JOIN spa_treatments t ON t.id=a.treatment_id
    WHERE a.appointment_date BETWEEN ${from}::date AND ${to}::date
      AND ${completed ? sql`a.status='completed'` : sql`a.status IN ('completed','confirmed','in_progress')`}
    GROUP BY t.name ORDER BY cantidad DESC,t.name
  `);
}
export async function eventTypeRanking(from: string, to: string, completed = false) {
  return db.execute(sql`
    SELECT event_type,COUNT(*) AS cantidad,COALESCE(SUM(total_amount::numeric),0) AS total
    FROM events WHERE start_date BETWEEN ${from}::date AND ${to}::date
      ${completed ? sql`AND status IN ('completed','invoiced')` : sql``}
    GROUP BY event_type ORDER BY total DESC,event_type
  `);
}
/** Same account-code grouping as Costos por Departamento; unmatched remains shared. */
export const expenseDepartments = [
 { id: "restaurant", nombre: "Restaurant / Cocina", prefixes: ["4.2.1.08.27","4.2.1.08.28","4.2.1.08.29","4.2.1.08.30","4.2.1.08.31","4.2.1.08.32","4.2.1.08.33","4.2.1.08.34","4.2.1.08.35","4.2.1.08.36","4.2.1.08.37","4.2.1.08.38"] },
 { id: "housekeeping", nombre: "Housekeeping", prefixes: ["4.2.1.08.23"] },
 { id: "administration", nombre: "Administración", prefixes: ["4.2.1.08.06","4.2.1.08.07","4.2.1.08.08","4.2.1.08.09","4.2.1.08.10","4.2.1.08.13","4.2.1.08.14","4.2.1.08.15","4.2.1.08.18"] },
 { id: "maintenance", nombre: "Mantenimiento", prefixes: ["4.2.1.08.16","4.2.1.08.22"] },
 { id: "utilities", nombre: "Servicios Públicos", prefixes: ["4.2.1.08.11"] },
 { id: "commercial", nombre: "Comercial / Publicidad", prefixes: ["4.2.1.08.05","4.2.1.08.12"] },
 { id: "events", nombre: "Eventos", prefixes: ["4.2.1.08.40"] },
 { id: "spa", nombre: "SPA", prefixes: ["4.2.1.08.39"] },
] as const;
export function expenseDepartment(code: string | null) {
 return expenseDepartments.find(d => d.prefixes.some(prefix => (code || "").startsWith(prefix)))?.id ?? "shared";
}
