export type CommercialPeriod = { from: string; to: string };
export type PackageSalesRow = {
  month: string; packageId: string; name: string;
  sold: number; pending: number; cancelled: number;
};
export type PackageSalesReport = {
  period: CommercialPeriod;
  dateBasis: 'reservation_created';
  rows: PackageSalesRow[];
  totals: { sold: number; pending: number; cancelled: number; unlinked: number };
};
export type CommercialCount = { label: string; count: number };
export type ReservationSegmentsReport = {
  period: CommercialPeriod; total: number; cancelled: number;
  channels: CommercialCount[]; profiles: CommercialCount[];
  groups: number; walkIns: number; companies: number;
  passingThrough: null;
};
export type CompanyCommercialSummary = {
  reservationCount: number; cancelledCount: number; latestCreatedDate: string | null;
  billing: { environment: string; invoices: number; debitNotes: number; creditNotes: number; net: number; documents: number }[];
};

export const COMMERCIAL_CHANNELS = ['Agencias de viajes', 'OTAs', 'Web', 'Teléfono', 'Empresa', 'Directo', 'Sin clasificar'];
export const COMMERCIAL_PROFILES: Record<string, string> = {
  LEISURE: 'Placer', CORP: 'Corporativo', SPORT: 'Deporte', CONGRESS: 'Congresos', OTHER: 'Otro',
};
export const FISCAL_ENVIRONMENT_LABELS: Record<string, string> = {
  produccion: 'Producción', homologacion: 'Homologación', ficticio: 'Simulación', unknown: 'Ambiente sin identificar',
};
