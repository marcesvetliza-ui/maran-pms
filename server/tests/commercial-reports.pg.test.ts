import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';

const state = vi.hoisted(() => ({ db: null as any, readOnly: '' }));
vi.mock('../db', () => ({
  db: new Proxy({}, { get(_target, key) { const value = state.db[key]; return typeof value === 'function' ? value.bind(state.db) : value; } }),
  withReadOnlyDatabaseTransaction: (action: any) => state.db.transaction(async (tx: any) => {
    const original = state.db; state.db = tx;
    try { state.readOnly = (await tx.execute(sql`SHOW transaction_read_only`)).rows[0].transaction_read_only; return await action(); }
    finally { state.db = original; }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' }),
}));
import { getCompanyCommercialSummary, getPackageSalesReport, getReservationSegmentsReport } from '../commercialReports';

const url = process.env.DATABASE_URL;
describe.skipIf(!url || process.env.ALLOW_DESTRUCTIVE_PG_TESTS !== 'true')('commercial reports · isolated temporary PostgreSQL tables', () => {
  let client: Client;
  const period = { from: '2026-12-01', to: '2026-12-31' };
  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/test/i.test(target.pathname)) throw Error('Disposable local test database required');
    client = new Client({ connectionString: url }); await client.connect(); state.db = drizzle(client);
    for (const table of ['companies', 'reservations', 'packages', 'guests', 'group_reservation_links', 'sales_invoices', 'sales_control_archive']) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS)`);
    }
  });
  afterAll(async () => { if (client) await client.end(); });
  beforeEach(async () => {
    await client.query('TRUNCATE pg_temp.companies,pg_temp.reservations,pg_temp.packages,pg_temp.guests,pg_temp.group_reservation_links,pg_temp.sales_invoices,pg_temp.sales_control_archive');
    await client.query("INSERT INTO companies(id,razon_social,cuil_cuit) VALUES('a','Synthetic A','30-12345678-1'),('b','Synthetic B','30-99999999-9'); INSERT INTO packages(id,code,name,base_price,created_at) VALUES('pkg','SYNTHETIC','Synthetic package',100,now()); INSERT INTO guests(id,first_name,last_name,segment) VALUES('g','Synthetic','Guest','CORP')");
  });
  async function reservation(id: string, date: string, status = 'confirmed', source = 'directo', notes: string | null = null, packageId: string | null = 'pkg') {
    await client.query("INSERT INTO reservations(id,reservation_code,guest_id,room_id,room_type_id,company_id,check_in_date,check_out_date,status,source,notes,hospitality_package_id,created_at) VALUES($1::text,$1::text,'g','room','type','a','2027-02-01','2027-02-02',$3,$4,$5,$6,$2)", [id, date, status, source, notes, packageId]);
  }
  async function invoice(id: number, type: string, total: number, extra: { recipient?: string; cuit?: string | null; original?: number; state?: string; env?: string; ficticio?: boolean } = {}) {
    await client.query(`INSERT INTO sales_invoices(id,tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,recipient_entity_type,recipient_entity_id,cliente_cuit,nota_credito_id,estado,cae,modo_ficticio,fiscal_identity,reserva_id)
      VALUES($1,$2,5,$1,'2026-12-10','Synthetic','consumidor_final',$3,$3,$4,$5,$6,$7,$8,'SYNTHETIC-CAE',$9,$10,'stay')`,
    [id, type, total, extra.recipient ? 'company' : null, extra.recipient ?? null, extra.cuit ?? null, extra.original ?? null, extra.state ?? 'emitida', extra.ficticio ?? false, extra.env ? JSON.stringify({ environment: extra.env }) : null]);
  }
  it('counts sales by Argentina creation date, not arrival; separates pending, cancelled, orphaned notes and inactive package catalog entries', async () => {
    await reservation('before', '2026-12-01 02:59:59');
    await reservation('first', '2026-12-01 03:00:00');
    await reservation('last', '2027-01-01 02:59:59', 'checked_out');
    await reservation('after', '2027-01-01 03:00:00');
    await reservation('pending', '2026-12-05 12:00:00', 'tentative');
    await reservation('cancelled', '2026-12-06 12:00:00', 'cancelled');
    await reservation('unlinked', '2026-12-07 12:00:00', 'confirmed', 'directo', '[Paquete: legacy]', null);
    await client.query("UPDATE packages SET status='inactive'");
    const before = (await client.query('SELECT row_to_json(r) AS data FROM reservations r ORDER BY id')).rows;
    const report = await getPackageSalesReport(period);
    expect(report.totals).toEqual({ sold: 2, pending: 1, cancelled: 1, unlinked: 1 });
    expect(report.rows).toEqual([{ month: '2026-12', packageId: 'pkg', name: 'Synthetic package', sold: 2, pending: 1, cancelled: 1 }]);
    const acrossMonths = await getPackageSalesReport({ from: '2026-11-01', to: '2027-01-31' });
    expect(acrossMonths.rows.map(row => [row.month, row.sold])).toEqual([['2026-11', 1], ['2026-12', 2], ['2027-01', 1]]);
    expect(state.readOnly).toBe('on');
    expect((await client.query('SELECT row_to_json(r) AS data FROM reservations r ORDER BY id')).rows).toEqual(before);
  });
  it('keeps channel and profile partitions exhaustive without duplicating group links or misclassifying OTA financial agencies', async () => {
    await reservation('ota', '2026-12-05 12:00:00', 'confirmed', 'booking');
    await reservation('walk', '2026-12-05 12:00:00', 'checked_out', 'directo', 'Walk-in: synthetic');
    await reservation('not-walk', '2026-12-05 12:00:00', 'pending', 'agencia', 'asked about Walk-in');
    await reservation('cancelled', '2026-12-05 12:00:00', 'cancelled');
    await client.query("UPDATE reservations SET agency_id='financial-agency' WHERE id='ota'; INSERT INTO group_reservation_links(id,group_id,reservation_id) VALUES('l1','group','ota'),('l2','group','ota')");
    const report = await getReservationSegmentsReport(period);
    expect(report).toMatchObject({ total: 3, cancelled: 1, groups: 1, walkIns: 1, companies: 3, passingThrough: null });
    expect(report.channels.find(r => r.label === 'OTAs')?.count).toBe(1);
    expect(report.channels.find(r => r.label === 'Agencias de viajes')?.count).toBe(1);
    expect(report.profiles.find(r => r.label === 'Corporativo')?.count).toBe(3);
    expect(report.channels.reduce((sum, r) => sum + r.count, 0)).toBe(report.total);
    expect(report.profiles.reduce((sum, r) => sum + r.count, 0)).toBe(report.total);
  });
  it('nets original plus credit note exactly once and attributes replacement to its recipient despite a different reservation company', async () => {
    await reservation('stay', '2026-12-03 02:00:00');
    await reservation('later', '2026-12-10 02:00:00', 'cancelled');
    await invoice(1, 'FB', 347000, { recipient: 'a', state: 'anulada', original: 2, env: 'homologacion' });
    await invoice(2, 'NCB', 347000, { original: 1, env: 'homologacion' });
    await invoice(3, 'FB', 347000, { recipient: 'b', env: 'homologacion' });
    await client.query("UPDATE sales_invoices SET monto_acreditado=347000 WHERE id=1");
    const a = await getCompanyCommercialSummary('a'), b = await getCompanyCommercialSummary('b');
    expect(a).toMatchObject({ reservationCount: 2, cancelledCount: 1, latestCreatedDate: '2026-12-09' });
    expect(a?.billing).toEqual([{ environment: 'homologacion', invoices: 347000, debitNotes: 0, creditNotes: 347000, net: 0, documents: 2 }]);
    expect(b?.billing[0].net).toBe(347000); expect(b?.reservationCount).toBe(0);
    await invoice(4, 'FB', 1000, { recipient: 'b', state: 'parcialmente_acreditada', env: 'produccion' });
    await invoice(5, 'NCB', 200, { original: 4, env: 'produccion' });
    await client.query('UPDATE sales_invoices SET monto_acreditado=200 WHERE id=4');
    expect((await getCompanyCommercialSummary('b'))?.billing.find(row => row.environment === 'produccion')?.net).toBe(800);
  });
  it('matches only unique legacy CUITs, honors explicit recipients, separates fiscal environments and omits drafts and archives', async () => {
    await invoice(1, 'FB', 100, { cuit: '30123456781', env: 'produccion' });
    await invoice(2, 'NDB', 10, { recipient: 'a', env: 'produccion' });
    await invoice(3, 'FB', 500, { recipient: 'b', cuit: '30123456781', env: 'produccion' });
    await invoice(4, 'FB', 1000, { recipient: 'a', state: 'pendiente', env: 'produccion' });
    await invoice(5, 'FB', 1000, { recipient: 'a', env: 'produccion' });
    await invoice(6, 'FB', 200, { recipient: 'a', env: 'homologacion' });
    await invoice(7, 'cierre_habitacion', 900, { recipient: 'a' });
    await client.query("INSERT INTO sales_control_archive(kind,record_id,batch_id) VALUES('invoice','5','synthetic'); UPDATE sales_invoices SET recipient_entity_type='guest',recipient_entity_id='g' WHERE id=3");
    expect((await getCompanyCommercialSummary('a'))?.billing).toEqual([
      { environment: 'homologacion', invoices: 200, debitNotes: 0, creditNotes: 0, net: 200, documents: 1 },
      { environment: 'produccion', invoices: 100, debitNotes: 10, creditNotes: 0, net: 110, documents: 2 },
    ]);
    await client.query("INSERT INTO companies(id,razon_social,cuil_cuit) VALUES('duplicate','Synthetic duplicate','30123456781')");
    expect((await getCompanyCommercialSummary('a'))?.billing.find(r => r.environment === 'produccion')?.net).toBe(10);
    expect(await getCompanyCommercialSummary('missing')).toBeNull();
  });
});
