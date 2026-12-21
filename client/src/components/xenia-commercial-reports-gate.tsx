import type { ReactNode } from 'react';
import { useAuth } from '@/App';
import { useXeniaInstallation } from './xenia-pms-context';
import { ReportQueryError } from './report-query-error';

/** Wait for both property capability and native permissions before mounting
 * any report query. API authorization remains the definitive check. */
export function XeniaCommercialReportsGate({ children, resource = 'sidebar:/reports', quiet = false }: {
  children: ReactNode; resource?: string; quiet?: boolean;
}) {
  const installation = useXeniaInstallation();
  const { hasPermission, user } = useAuth();
  if (installation.isError) return quiet ? null : <ReportQueryError retry={installation.refetch} />;
  if (!installation.data) return quiet ? null : <p role="status">Consultando el establecimiento…</p>;
  if (!installation.data.capabilities?.commercialReports || !user || user.role === 'xenia_viewer' || !hasPermission(resource))
    return quiet ? null : <p role="alert">Los informes comerciales no están disponibles para tu acceso a este establecimiento.</p>;
  return <>{children}</>;
}
