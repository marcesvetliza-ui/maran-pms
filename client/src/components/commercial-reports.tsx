import { useQuery } from '@tanstack/react-query';
import type { Company } from '@shared/schema';
import type { CompanyCommercialSummary, CommercialCount, PackageSalesReport, ReservationSegmentsReport } from '@shared/commercialReports';
import { FISCAL_ENVIRONMENT_LABELS } from '@shared/commercialReports';
import { formatDisplayDate } from '@shared/date-display';
import { fetchReportJson } from '@/lib/report-request';
import { ReportQueryError } from './report-query-error';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';

const money = (amount: number) => amount.toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });

export function PackageSalesPanel({ data }: { data: PackageSalesReport }) {
  return <Card><CardHeader><CardTitle>Paquetes vendidos</CardTitle></CardHeader><CardContent className="space-y-4">
    <p className="text-sm text-muted-foreground">Período por creación de la reserva. Una venta por reserva/habitación con paquete, sin multiplicar por huéspedes ni noches. Confirmadas, con check-in, finalizadas y no show; pendientes y canceladas se muestran aparte.</p>
    <div className="flex flex-wrap gap-6"><p>Vendidos: <strong>{data.totals.sold}</strong></p><p>Pendientes / tentativas: <strong>{data.totals.pending}</strong></p><p>Canceladas: <strong>{data.totals.cancelled}</strong></p></div>
    <p className="text-xs text-muted-foreground">Se consulta el paquete actualmente vinculado. Si se agregó o cambió después, permanece en el mes de creación de la reserva; no se registra aquí la fecha de ese cambio.</p>
    {data.totals.unlinked > 0 && <p role="note" className="text-sm">Hay {data.totals.unlinked} reservas con una mención de paquete en notas sin vínculo a su ficha. No se incluyen en los vendidos.</p>}
    <Table><TableHeader><TableRow><TableHead>Mes de creación</TableHead><TableHead>Paquete</TableHead><TableHead>Vendidos</TableHead><TableHead>Pendientes</TableHead><TableHead>Canceladas</TableHead></TableRow></TableHeader><TableBody>
      {data.rows.map(row => <TableRow key={`${row.month}:${row.packageId}`}><TableCell>{row.month}</TableCell><TableCell>{row.name}</TableCell><TableCell>{row.sold}</TableCell><TableCell>{row.pending}</TableCell><TableCell>{row.cancelled}</TableCell></TableRow>)}
      {!data.rows.length && <TableRow><TableCell colSpan={5}>Sin paquetes vinculados en el período.</TableCell></TableRow>}
    </TableBody></Table>
  </CardContent></Card>;
}

function CountsTable({ title, rows }: { title: string; rows: CommercialCount[] }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent><Table>
    <TableHeader><TableRow><TableHead>Clasificación</TableHead><TableHead>Reservas</TableHead></TableRow></TableHeader>
    <TableBody>{rows.map(row => <TableRow key={row.label}><TableCell>{row.label}</TableCell><TableCell>{row.count}</TableCell></TableRow>)}</TableBody>
  </Table></CardContent></Card>;
}

export function ReservationSegmentsPanel({ data }: { data: ReservationSegmentsReport }) {
  return <div className="space-y-4">
    <p className="text-sm">Reservas creadas en el período: <strong>{data.total}</strong>. Canceladas, excluidas del desglose: <strong>{data.cancelled}</strong>.</p>
    <p className="text-sm text-muted-foreground">Cada reserva se cuenta una vez en cada tabla. Canal, perfil y modalidad son análisis distintos: sus totales no se suman entre sí.</p>
    <div className="grid gap-4 lg:grid-cols-2"><CountsTable title="Canal de origen" rows={data.channels} /><CountsTable title="Perfil actual del huésped" rows={data.profiles} /></div>
    <p className="text-xs text-muted-foreground">El perfil es el de la ficha actual, que puede cambiar y tener valores predeterminados. No representa un motivo de viaje declarado para cada estadía.</p>
    <CountsTable title="Modalidades y vínculos" rows={[{ label: 'Grupos', count: data.groups }, { label: 'Walk-in identificado', count: data.walkIns }, { label: 'Con empresa asociada', count: data.companies }]} />
    <p className="text-sm text-muted-foreground">Estas modalidades pueden coincidir en una reserva. Walk-in se identifica por la marca «Walk-in» de sus notas; los registros sin esa marca no pueden reconstruirse. De paso: sin dato específico registrado.</p>
  </div>;
}

export function CompanyCommercialPanel({ company }: { company: Company }) {
  const query = useQuery<CompanyCommercialSummary>({
    queryKey: ['/api/companies', company.id, 'commercial-summary'],
    queryFn: () => fetchReportJson(`/api/companies/${encodeURIComponent(company.id)}/commercial-summary`),
  });
  if (query.isError) return <ReportQueryError retry={query.refetch} />;
  if (!query.data) return <p role="status">Consultando resumen comercial…</p>;
  const data = query.data;
  return <div className="mb-5 space-y-3" data-testid="company-commercial-summary">
    <div className="grid grid-cols-2 gap-3"><Card><CardContent className="pt-4"><p className="text-sm text-muted-foreground">Reservas creadas</p><p className="text-xl font-semibold">{data.reservationCount}</p><p className="text-xs text-muted-foreground">Incluye {data.cancelledCount} canceladas</p></CardContent></Card>
      <Card><CardContent className="pt-4"><p className="text-sm text-muted-foreground">Última reserva creada</p><p className="font-semibold">{formatDisplayDate(data.latestCreatedDate)}</p></CardContent></Card></div>
    <div className="rounded border p-3 text-sm space-y-1"><p><strong>Contacto:</strong> {company.contactName || 'Sin registrar'}</p><p>{company.contactEmail || company.email || 'Sin email'}</p><p>{company.contactPhone || company.telefono || 'Sin teléfono'}</p></div>
    <Card><CardHeader><CardTitle>Facturación neta a la empresa</CardTitle></CardHeader><CardContent className="space-y-3">
      {data.billing.map(row => <div key={row.environment} className="rounded border p-3 text-sm"><p className="font-medium">{FISCAL_ENVIRONMENT_LABELS[row.environment] ?? row.environment}: {money(row.net)}</p><p className="text-xs text-muted-foreground">Facturas {money(row.invoices)} + ND {money(row.debitNotes)} − NC {money(row.creditNotes)} · {row.documents} comprobantes</p></div>)}
      {!data.billing.length && <p className="text-sm">Sin comprobantes fiscales atribuibles a esta empresa.</p>}
      <p className="text-xs text-muted-foreground">Histórico disponible, por destinatario del comprobante. No es cobro ni saldo de cuenta corriente. Excluye comprobantes archivados y borradores. Los antiguos sin destinatario identificado ni CUIT único no se atribuyen por nombre.</p>
    </CardContent></Card>
  </div>;
}
