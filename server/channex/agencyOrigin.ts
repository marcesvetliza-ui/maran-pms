import type { Express } from 'express';
import type { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { requireChannex } from './access';
import { defaultOtaAgencyChannels, otaAgencyChannel, type OtaAgencyOrigin } from '@shared/otaAgencyOrigin';

export const originAgencyMappingSchema = z.object({
  channel: z.string().trim().min(1).max(160).refine(value => !!otaAgencyChannel(value)),
  agencyId: z.string().min(1).max(200).nullable(),
}).strict();

/** Called inside the inbound transaction: the snapshot never populates agencyId. */
export async function resolveOtaAgencyOrigin(connectionId: string, channelValue: unknown): Promise<OtaAgencyOrigin | null> {
  const channel = otaAgencyChannel(channelValue);
  if (!channel) return null;
  const rows = await db.execute(sql`SELECT a.id,COALESCE(NULLIF(a.nombre_fantasia,''),a.razon_social) AS name
    FROM channex_origin_agency_mappings m JOIN agencies a ON a.id=m.agency_id
    WHERE m.connection_id=${connectionId} AND m.channel_key=${channel.key} AND a.is_active IS DISTINCT FROM 'false'
    FOR SHARE OF m,a`);
  const agency = rows.rows[0] as { id: string; name: string } | undefined;
  return { provider: 'channex', channel: channel.name, agencyId: agency?.id || null, agencyName: agency?.name || null };
}

export async function listOtaOriginAgencyMappings(pool: Pool, connectionId: string) {
  if (!(await pool.query('SELECT id FROM channex_connections WHERE id=$1', [connectionId])).rowCount) return null;
  const [mapped, seen, agencies] = await Promise.all([
    pool.query('SELECT channel_key AS key,channel_name AS name,agency_id AS "agencyId" FROM channex_origin_agency_mappings WHERE connection_id=$1 ORDER BY channel_name', [connectionId]),
    pool.query(`SELECT DISTINCT payload#>>'{attributes,ota_name}' AS channel FROM channex_inbound_revisions WHERE connection_id=$1
      AND review_code IS DISTINCT FROM 'WRONG_PROPERTY' AND review_code IS DISTINCT FROM 'INVALID_REVISION'
      UNION SELECT DISTINCT ota_name FROM channex_bookings WHERE connection_id=$1`, [connectionId]),
    pool.query(`SELECT id,razon_social AS "razonSocial",nombre_fantasia AS "nombreFantasia",is_active AS "isActive" FROM agencies ORDER BY razon_social`),
  ]);
  const channels = new Map(defaultOtaAgencyChannels.map(channel => [channel.key, channel]));
  for (const row of seen.rows) { const channel = otaAgencyChannel(row.channel); if (channel) channels.set(channel.key, channel); }
  for (const row of mapped.rows) channels.set(row.key, { key: row.key, name: row.name });
  return { channels: [...channels.values()], mappings: mapped.rows, agencies: agencies.rows };
}

/** Changes future imports only. Existing reservation snapshots stay intact. */
export async function saveOtaOriginAgencyMapping(pool: Pool, connectionId: string, input: unknown, actor: { id?: string; name: string }) {
  const data = originAgencyMappingSchema.parse(input), channel = otaAgencyChannel(data.channel)!;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (!(await c.query('SELECT id FROM channex_connections WHERE id=$1 FOR UPDATE', [connectionId])).rowCount) throw new Error('Conexión no encontrada');
    if (data.agencyId && !(await c.query("SELECT id FROM agencies WHERE id=$1 AND is_active IS DISTINCT FROM 'false' FOR SHARE", [data.agencyId])).rowCount) throw new Error('Elegí una agencia activa existente');
    const previous = (await c.query('SELECT agency_id FROM channex_origin_agency_mappings WHERE connection_id=$1 AND channel_key=$2', [connectionId, channel.key])).rows[0];
    await c.query(`INSERT INTO channex_origin_agency_mappings(connection_id,channel_key,channel_name,agency_id) VALUES($1,$2,$3,$4)
      ON CONFLICT(connection_id,channel_key) DO UPDATE SET channel_name=EXCLUDED.channel_name,agency_id=EXCLUDED.agency_id,updated_at=now()`, [connectionId, channel.key, channel.name, data.agencyId]);
    await c.query(`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
      VALUES($1,$2,'update','ota','channex_origin_agency_mapping',$3,'Vinculación comercial de canal OTA con agencia',$4,now())`,
      [actor.id || null, actor.name, connectionId, JSON.stringify({ channel: channel.name, previousAgencyId: previous?.agency_id || null, agencyId: data.agencyId })]);
    await c.query('COMMIT');
    return { ok: true };
  } catch (error) { await c.query('ROLLBACK'); throw error; }
  finally { c.release(); }
}

export function registerOtaOriginAgencyRoutes(app: Express, pool: Pool) {
  const root = '/api/channex/connections/:id/agency-mappings';
  app.get(root, requireChannex('config'), async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const result = await listOtaOriginAgencyMappings(pool, req.params.id);
      if (!result) return res.status(404).json({ error: 'Conexión no encontrada' });
      res.json(result);
    } catch { res.status(503).json({ error: 'No se pudieron consultar las agencias de origen de los canales.' }); }
  });
  app.put(root, requireChannex('config'), async (req, res) => {
    const parsed = originAgencyMappingSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Elegí un canal y una ficha de agencia válida.' });
    try { res.json(await saveOtaOriginAgencyMapping(pool, req.params.id, parsed.data, { id: req.user?.id, name: req.user?.username || 'Sistema' })); }
    catch { res.status(409).json({ error: 'No se pudo guardar. Revisá la conexión y elegí una agencia activa existente.' }); }
  });
}
