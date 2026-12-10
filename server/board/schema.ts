import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";
import { NEWS_AREAS } from "@shared/internalNews";
export async function ensureBoardItemsSchema() {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS internal_board_items(
 id uuid PRIMARY KEY,area text NOT NULL,text text NOT NULL CHECK(length(text) BETWEEN 1 AND 2000),note text NOT NULL DEFAULT '' CHECK(length(note)<=2000),date_mode text NOT NULL CHECK(date_mode IN('none','day','range')),starts_on date,ends_on date,
 is_completed boolean NOT NULL DEFAULT false,completed_by varchar,completed_by_name text,completed_at timestamptz,
 created_by varchar NOT NULL,created_by_name text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_by_name text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1,
 legacy_source_id varchar UNIQUE,
 CHECK((date_mode='none' AND starts_on IS NULL AND ends_on IS NULL)OR(date_mode IN('day','range') AND starts_on IS NOT NULL AND ends_on IS NOT NULL AND ends_on>=starts_on AND (date_mode<>'day' OR ends_on=starts_on)))
 )`);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS internal_board_area_idx ON internal_board_items(area,is_completed,starts_on,ends_on,created_at,id)`,
  );
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS internal_board_operations(request_id uuid PRIMARY KEY,payload_hash text NOT NULL,actor_id varchar NOT NULL,area text NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`,
  );
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS internal_board_imports(area text PRIMARY KEY,imported_at timestamptz NOT NULL DEFAULT now(),legacy_source_id varchar)`,
  );
  // Preserve each old board as one item. Do not guess how its paragraphs should split.
  // The per-area marker prevents imports repeating after edits, completion or restarts.
  for (const area of Object.keys(NEWS_AREAS))
    await withDatabaseTransaction(async () => {
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${"internal-news:board:" + area}))`,
      );
      const claimed = await db.execute(
        sql`INSERT INTO internal_board_imports(area)VALUES(${area})ON CONFLICT DO NOTHING RETURNING area`,
      );
      if (!claimed.rows.length) return;
      const [old] = (
        await db.execute(
          sql`SELECT n.*,m.starts_on::text AS starts_on,m.ends_on::text AS ends_on FROM internal_news_metadata m JOIN reception_handover_notes n ON n.id=m.source_id WHERE m.source_type='general' AND m.entry_type='board' AND NOT m.withdrawn AND m.areas=ARRAY[${area}]::text[] ORDER BY n.created_at DESC,n.id LIMIT 1`,
        )
      ).rows as any[];
      if (!old || !old.description?.trim()) return;
      const lines = String(old.description).split("\n"),
        text = lines.shift() || "Indicación anterior",
        note = lines.join("\n");
      const mode =
        old.ends_on === null
          ? "none"
          : old.starts_on === old.ends_on
            ? "day"
            : "range";
      await db.execute(
        sql`INSERT INTO internal_board_items(id,area,text,note,date_mode,starts_on,ends_on,is_completed,completed_by_name,completed_at,created_by,created_by_name,created_at,updated_by_name,legacy_source_id) VALUES(${randomUUID()}::uuid,${area},${text},${note},${mode},${mode === "none" ? null : old.starts_on}::date,${old.ends_on}::date,${old.is_resolved},${old.resolved_by},${old.resolved_at},${old.created_by},${old.created_by_name},${old.created_at},${old.created_by_name},${old.id}) ON CONFLICT(legacy_source_id)DO NOTHING`,
      );
      await db.execute(
        sql`UPDATE internal_board_imports SET legacy_source_id=${old.id} WHERE area=${area}`,
      );
    });
}
