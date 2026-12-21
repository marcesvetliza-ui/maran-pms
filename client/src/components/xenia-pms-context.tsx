import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { XeniaPmsCapabilities } from '@shared/xeniaCommercial';

export const isXeniaPmsQa = import.meta.env.VITE_XENIA_PMS_QA === "true";
type Installation = {
  mode: "qa" | 'commercial_setup' | 'commercial_validation';
  name: string;
  propertyId: string;
  controlOrigin: string;
  startPath: string;
  operationsEnabled: boolean;
  capabilities?: XeniaPmsCapabilities;
};
export function useXeniaInstallation() {
  return useQuery<Installation>({
    queryKey: ["/api/xenia/installation"],
    enabled: isXeniaPmsQa,
    staleTime: Infinity,
    queryFn: async () => {
      const response = await fetch("/api/xenia/installation", {
        credentials: "same-origin",
      });
      if (!response.ok)
        throw new Error("No se pudo identificar este establecimiento.");
      return response.json();
    },
  });
}
export function XeniaPmsLogin() {
  const installation = useXeniaInstallation();
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
      <section className="w-full max-w-md rounded-xl border bg-background p-8 space-y-5 shadow-sm">
        <p className="font-semibold tracking-widest text-teal-700">XENIA</p>
        <h1 className="text-2xl font-semibold">
          {installation.data?.name ?? "Xenia PMS"}
        </h1>
        <p>
          Ingresá con tu cuenta de Xenia. El panel verifica tu acceso a este
          establecimiento.
        </p>
        <p className="text-sm text-muted-foreground">
          {installation.data?.mode === 'commercial_validation' ? 'Validación comercial: configurá tu circuito y probá reservas, estadías, cobros manuales y Caja de recepción con datos ficticios.' : installation.data?.mode === 'commercial_setup' ? 'Preparación comercial: configurá habitaciones, tarifas, Caja de recepción y conceptos de consumo. Las operaciones de recepción todavía no están habilitadas.' : installation.data?.operationsEnabled
            ? "Prueba de estadías: reservas, ingreso, consumos, cobros y Caja de recepción con datos ficticios."
            : "Prueba de Alojamiento: planning, habitaciones, huéspedes y reservas con datos ficticios."}
          {installation.data?.capabilities?.commercialAccounts && ' También podés probar grupos, empresas, agencias, presupuestos y cuentas corrientes.'}
          {installation.data?.capabilities?.commercialFollowup && ' Seguimiento de consultas y presupuestos disponible según tus permisos.'}
          {installation.data?.capabilities?.housekeeping && ' Gobernanta disponible según tus permisos.'}
          {installation.data?.capabilities?.maintenance && ' Mantenimiento disponible según tus permisos.'}
          {installation.data?.capabilities?.housekeepingDailyReport && ' Planilla diaria de Housekeeping disponible según tus permisos.'}
          {" "}Facturación e integraciones externas pendientes de habilitación.
        </p>
        {installation.isError ? (
          <div role="alert" className="space-y-3">
            <p>No se pudo identificar la instalación.</p>
            <Button onClick={() => void installation.refetch()}>
              Reintentar
            </Button>
          </div>
        ) : (
          <Button asChild disabled={!installation.data}>
            <a href={installation.data ? "/xenia/start" : undefined}>
              Ingresar con Xenia
            </a>
          </Button>
        )}
      </section>
    </main>
  );
}
export function XeniaPmsBanner() {
  const { data } = useXeniaInstallation();
  if (!isXeniaPmsQa) return null;
  return (
    <aside
      data-testid="xenia-pms-context"
      className="shrink-0 border-b border-teal-200 bg-teal-50 text-teal-950 px-4 py-2 text-sm flex flex-wrap items-center justify-between gap-2"
    >
      <div>
        <strong>{data?.name ?? "Xenia"}</strong> · {data?.mode === 'commercial_validation' ? 'Validación comercial · DATOS FICTICIOS' : data?.mode === 'commercial_setup' ? 'Preparación comercial · Configuración del establecimiento' : <>{data?.operationsEnabled ? "Estadías y Caja" : "Alojamiento"} · Pruebas con datos ficticios</>}
        <p className="text-xs mt-1">
          {data?.capabilities?.commercialAccounts && 'Grupos, empresas, agencias, presupuestos y cuentas corrientes habilitados para este ensayo. '}
          {data?.capabilities?.housekeeping && 'Gobernanta habilitada según tus permisos. '}
          {data?.capabilities?.maintenance && 'Mantenimiento habilitado según tus permisos. '}
          {data?.capabilities?.housekeepingDailyReport && 'Planilla diaria de Housekeeping disponible según tus permisos. '}
          {data?.mode === 'commercial_validation' ? 'Circuito propio de estadías y Caja. Efectivo y transferencia por registro manual; facturación e integraciones externas pendientes.' : data?.mode === 'commercial_setup' ? 'Configurá tu establecimiento. Reservas, estadías, Caja e integraciones pendientes de habilitación.' : data?.operationsEnabled
            ? "Cobros de prueba sin emisión fiscal. Integraciones externas desactivadas."
            : "Consumos, pagos y facturación pendientes de habilitación en esta prueba."}
        </p>
      </div>
      {data && (
        <a className="underline font-medium" href={data.controlOrigin}>
          Mis establecimientos
        </a>
      )}
    </aside>
  );
}
