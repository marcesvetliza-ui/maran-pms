import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, parseApiError } from '@/lib/queryClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type MappingData = {
  channels: { key: string; name: string }[];
  mappings: { key: string; name: string; agencyId: string | null }[];
  agencies: { id: string; razonSocial: string; nombreFantasia?: string | null; isActive: string | null }[];
};
export function ChannexAgencyMapping({ connectionId }: { connectionId: string }) {
  const client = useQueryClient(), path = `/api/channex/connections/${encodeURIComponent(connectionId)}/agency-mappings`;
  const query = useQuery<MappingData>({ queryKey: [path] });
  const save = useMutation({
    mutationFn: async (body: { channel: string; agencyId: string | null }) => (await apiRequest('PUT', path, body)).json(),
    onSuccess: () => client.invalidateQueries({ queryKey: [path], exact: true }),
  });
  return <Card><CardHeader><CardTitle className="text-lg">Agencia de origen de cada canal</CardTitle></CardHeader><CardContent className="space-y-4">
    <p className="text-sm text-muted-foreground">Vinculá cada canal con una ficha existente de Agencias. Se registra al asignar nuevas reservas, sin cambiar tarifas, cobros ni el responsable de facturación. Las reservas ya asignadas conservan su origen guardado.</p>
    {query.isLoading && <p>Consultando agencias de origen…</p>}
    {query.error && <p role="alert">No se pudieron consultar las agencias. Volvé a cargar esta sección.</p>}
    {save.error && <p role="alert" className="text-destructive">{parseApiError(save.error)}</p>}
    {save.isSuccess && !save.isPending && <p role="status" className="text-sm">Agencia de origen guardada para las próximas asignaciones.</p>}
    {query.data?.channels?.map(channel => {
      const selected = query.data.mappings.find(row => row.key === channel.key)?.agencyId || '';
      return <label key={channel.key} className="grid gap-2 sm:grid-cols-2 sm:items-center">
        <span className="font-medium text-sm">{channel.name}</span>
        <select aria-label={`Agencia de origen de ${channel.name}`} data-testid={`ota-origin-mapping-${channel.key}`} className="min-w-0 w-full rounded-md border bg-background p-2 text-sm" value={selected} disabled={save.isPending || query.isFetching}
          onChange={event => save.mutate({ channel: channel.name, agencyId: event.target.value || null })}>
          <option value="">Sin ficha vinculada</option>
          {query.data.agencies.filter(agency => agency.isActive !== 'false' || agency.id === selected).map(agency => <option key={agency.id} value={agency.id} disabled={agency.isActive === 'false'}>{agency.nombreFantasia || agency.razonSocial}{agency.isActive === 'false' ? ' (inactiva)' : ''}</option>)}
        </select>
      </label>;
    })}
    {query.data && !query.data.agencies.some(agency => agency.isActive !== 'false') && <p className="text-sm">Primero cargá la ficha del canal desde Agencias para poder vincularla aquí.</p>}
  </CardContent></Card>;
}
