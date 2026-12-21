import { lazy, Suspense } from 'react';
import { useAuth } from '@/App';
import { isXeniaPmsQa, useXeniaInstallation } from './xenia-pms-context';
import { XENIA_FOLLOWUP } from '@shared/commercialFollowup';
import NotFound from '@/pages/not-found';

const Followup = lazy(() => import('./commercial-followup').then(m => ({ default: m.CommercialFollowup })));
/** Keep the entire workspace unmounted outside the explicitly enabled property. */
export function XeniaCommercialFollowupPage({ createOnly = false }: { createOnly?: boolean }) {
  const installation = useXeniaInstallation();
  const { user, hasPermission, permissionsReady } = useAuth();
  if (!isXeniaPmsQa) return <NotFound />;
  if (installation.isError) return <p role="alert">No se pudo consultar el establecimiento. Actualizá la pantalla para reintentar.</p>;
  if (!installation.data || !permissionsReady) return <p role="status">Consultando el establecimiento…</p>;
  const mayRead=hasPermission(XENIA_FOLLOWUP.view);
  const allowed=createOnly ? hasPermission(XENIA_FOLLOWUP.create)||(mayRead&&hasPermission(XENIA_FOLLOWUP.manage)) : mayRead;
  if (!installation.data.capabilities?.commercialFollowup || !user || user.role==='xenia_viewer' || !allowed)
    return <p role="alert">El seguimiento comercial no está disponible para tu acceso a este establecimiento.</p>;
  return <div className="min-w-0 p-4 sm:p-6"><Suspense fallback={<p role="status">Cargando seguimiento…</p>}><Followup /></Suspense></div>;
}
