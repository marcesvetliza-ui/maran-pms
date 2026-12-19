import {sql} from "drizzle-orm";
import {db,withDatabaseTransaction} from "../db";
import {MAINTENANCE_EQUIPMENT_SQL} from "./schema-ddl";

/** The common catalog and order history; no financial posting. */
export async function ensureMaintenanceEquipmentSchema(){
 await withDatabaseTransaction(async()=>{for(const statement of MAINTENANCE_EQUIPMENT_SQL)await db.execute(sql.raw(statement));});
}
