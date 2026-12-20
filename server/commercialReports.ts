import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { CommercialPeriod, CompanyCommercialSummary, PackageSalesReport, PackageSalesRow, ReservationSegmentsReport } from '@shared/commercialReports';
import { COMMERCIAL_CHANNELS, COMMERCIAL_PROFILES } from '@shared/commercialReports';
import { db, withReadOnlyDatabaseTransaction } from './db';
import { activeSalesRecord } from './salesArchive';

const periodSchema = z.object({ from: z.string().date(), to: z.string().date() }).strict();
export function validateCommercialPeriod(input: unknown): CommercialPeriod {
  const parsed = periodSchema.safeParse(input);
  if (!parsed.success || parsed.data.from > parsed.data.to) {
    throw Object.assign(new Error('Indicá un período válido: desde no puede ser posterior a hasta.'), { statusCode: 400 });
  }
  return parsed.data;
}
// created_at is a UTC instant stored in timestamp without time zone. Convert
// the boundaries, rather than the column, so the report can use its index.
const createdInPeriod = ({ from, to }: CommercialPeriod) => sql`
  r.created_at >= (${from}::date::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires') AT TIME ZONE 'UTC'
  AND r.created_at < ((${to}::date + 1)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires') AT TIME ZONE 'UTC'`;

export async function getPackageSalesReport(input: CommercialPeriod): Promise<PackageSalesReport> {
  const period = validateCommercialPeriod(input);
  return withReadOnlyDatabaseTransaction(async () => {
    const result = await db.execute(sql`
      SELECT to_char((r.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires','YYYY-MM') AS month,
        r.hospitality_package_id AS "packageId", COALESCE(p.name,'Paquete sin ficha') AS name,
        count(*) FILTER (WHERE r.status IN ('confirmed','web_checkin','checked_in','checked_out','no_show'))::int AS sold,
        count(*) FILTER (WHERE r.status IN ('pending','tentative'))::int AS pending,
        count(*) FILTER (WHERE r.status='cancelled')::int AS cancelled
      FROM reservations r LEFT JOIN packages p ON p.id=r.hospitality_package_id
      WHERE ${createdInPeriod(period)} AND NULLIF(r.hospitality_package_id,'') IS NOT NULL
      GROUP BY 1,2,3 ORDER BY 1,3,2`);
    const unlinked = await db.execute(sql`SELECT count(*)::int AS count FROM reservations r
      WHERE ${createdInPeriod(period)} AND NULLIF(r.hospitality_package_id,'') IS NULL
        AND r.notes ILIKE '%[Paquete:%'`);
    const rows = result.rows as PackageSalesRow[];
    const totals = rows.reduce((sum, row) => ({ sold: sum.sold + row.sold, pending: sum.pending + row.pending, cancelled: sum.cancelled + row.cancelled }), { sold: 0, pending: 0, cancelled: 0 });
    return { period, dateBasis: 'reservation_created', rows, totals: { ...totals, unlinked: Number(unlinked.rows[0]?.count ?? 0) } };
  });
}

export async function getReservationSegmentsReport(input: CommercialPeriod): Promise<ReservationSegmentsReport> {
  const period = validateCommercialPeriod(input);
  return withReadOnlyDatabaseTransaction(async () => {
    // EXISTS preserves one count per reservation even when multiple group links
    // exist. Channel, guest profile and modality are separate dimensions.
    const result = await db.execute(sql`SELECT
      CASE WHEN r.source IN ('booking','expedia','airbnb','despegar','hotelbeds','agoda','ota') OR NULLIF(r.ota_channel_id,'') IS NOT NULL THEN 'OTAs'
        WHEN r.source='agencia' OR NULLIF(r.agency_id,'') IS NOT NULL THEN 'Agencias de viajes'
        WHEN r.source='web' THEN 'Web' WHEN r.source='telefono' THEN 'Teléfono'
        WHEN r.source='empresa' THEN 'Empresa' WHEN r.source='directo' THEN 'Directo' ELSE 'Sin clasificar' END AS channel,
      g.segment AS profile, r.status,
      EXISTS(SELECT 1 FROM group_reservation_links gl WHERE gl.reservation_id=r.id) AS grouped,
      COALESCE(r.notes ~* '^Walk-in(:|[[:space:]]|$)',false) AS "walkIn",
      (NULLIF(r.company_id,'') IS NOT NULL) AS company, count(*)::int AS count
      FROM reservations r LEFT JOIN guests g ON g.id=r.guest_id WHERE ${createdInPeriod(period)}
      GROUP BY 1,2,3,4,5,6`);
    const channels = new Map(COMMERCIAL_CHANNELS.map(label => [label, 0]));
    const profiles = new Map([...Object.values(COMMERCIAL_PROFILES), 'Sin clasificar'].map(label => [label, 0]));
    let total = 0, cancelled = 0, groups = 0, walkIns = 0, companies = 0;
    for (const row of result.rows as any[]) {
      const count = Number(row.count);
      if (row.status === 'cancelled') { cancelled += count; continue; }
      total += count;
      channels.set(row.channel, (channels.get(row.channel) ?? 0) + count);
      const profile = COMMERCIAL_PROFILES[row.profile] ?? 'Sin clasificar';
      profiles.set(profile, (profiles.get(profile) ?? 0) + count);
      if (row.grouped) groups += count;
      if (row.walkIn) walkIns += count;
      if (row.company) companies += count;
    }
    const counts = (values: Map<string, number>) => [...values].map(([label, count]) => ({ label, count }));
    return { period, total, cancelled, channels: counts(channels), profiles: counts(profiles), groups, walkIns, companies, passingThrough: null };
  });
}

export async function getCompanyCommercialSummary(companyId: string): Promise<CompanyCommercialSummary | null> {
  return withReadOnlyDatabaseTransaction(async () => {
    const exists = await db.execute(sql`SELECT id FROM companies WHERE id=${companyId}`);
    if (!exists.rows.length) return null;
    const reservations = await db.execute(sql`SELECT count(*)::int AS count,
      count(*) FILTER (WHERE status='cancelled')::int AS cancelled,
      (((max(created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)::text AS latest
      FROM reservations WHERE company_id=${companyId}`);
    // Ownership follows the invoice recipient, never the reservation company.
    // Legacy CUIT matching is allowed only when unique and no explicit recipient
    // exists. A credit/debit note without recipient data can inherit its original.
    // Count original + NC once: do not also subtract monto_acreditado.
    const billing = await db.execute(sql`WITH unique_cuits AS (
      SELECT regexp_replace(cuil_cuit,'[^0-9]','','g') AS cuit,min(id) AS id FROM companies
      GROUP BY 1 HAVING count(*)=1 AND length(regexp_replace(cuil_cuit,'[^0-9]','','g'))=11
        AND regexp_replace(cuil_cuit,'[^0-9]','','g')<>'00000000000'
    ), recipients AS (
      SELECT si.id,si.tipo_comprobante,si.numero,si.estado,si.cae,si.nota_credito_id,si.monto_total,
        si.fiscal_identity,si.modo_ficticio,si.recipient_entity_type,si.recipient_entity_id,si.cliente_cuit,
        CASE WHEN NULLIF(si.recipient_entity_type,'') IS NOT NULL OR NULLIF(si.recipient_entity_id,'') IS NOT NULL
          THEN CASE WHEN si.recipient_entity_type='company' THEN si.recipient_entity_id END
          ELSE u.id END AS company
      FROM sales_invoices si LEFT JOIN unique_cuits u ON u.cuit=regexp_replace(si.cliente_cuit,'[^0-9]','','g')
    ), owned AS (
      SELECT si.*,
        COALESCE(si.company,CASE WHEN si.tipo_comprobante ~ '^(NC|ND)' AND NULLIF(si.recipient_entity_type,'') IS NULL
          AND NULLIF(si.recipient_entity_id,'') IS NULL AND NULLIF(si.cliente_cuit,'') IS NULL THEN original.company END) AS owner
      FROM recipients si LEFT JOIN recipients original ON original.id=si.nota_credito_id
    ) SELECT
      CASE WHEN si.fiscal_identity->>'environment' IN ('produccion','homologacion','ficticio') THEN si.fiscal_identity->>'environment'
        WHEN si.modo_ficticio THEN 'ficticio' ELSE 'unknown' END AS environment,
      COALESCE(sum(abs(si.monto_total)) FILTER (WHERE si.tipo_comprobante LIKE 'F%'),0)::text AS invoices,
      COALESCE(sum(abs(si.monto_total)) FILTER (WHERE si.tipo_comprobante LIKE 'ND%'),0)::text AS "debitNotes",
      COALESCE(sum(abs(si.monto_total)) FILTER (WHERE si.tipo_comprobante LIKE 'NC%'),0)::text AS "creditNotes",
      count(*)::int AS documents
      FROM owned si WHERE si.owner=${companyId} AND ${activeSalesRecord('invoice', sql`si.id`)}
        AND si.tipo_comprobante ~ '^(F|NC|ND)(A|B|C|T|M|MB)$' AND si.numero>0
        AND (si.estado IN ('emitida','autorizada','parcialmente_acreditada','acreditada')
          OR (si.estado='anulada' AND (NULLIF(si.cae,'') IS NOT NULL OR si.nota_credito_id IS NOT NULL)))
      GROUP BY 1 ORDER BY 1`);
    const row = reservations.rows[0] as any;
    return {
      reservationCount: Number(row.count), cancelledCount: Number(row.cancelled), latestCreatedDate: row.latest,
      billing: billing.rows.map((r: any) => ({ environment: r.environment, invoices: Number(r.invoices), debitNotes: Number(r.debitNotes), creditNotes: Number(r.creditNotes), documents: Number(r.documents), net: Number((Number(r.invoices) + Number(r.debitNotes) - Number(r.creditNotes)).toFixed(2)) })),
    };
  });
}
