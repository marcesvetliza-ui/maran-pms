import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/queryClient';
import { formatHotelDateTime } from '@/lib/hotelTime';

type Status = {
  available: boolean; configured: boolean; active: boolean; error: string | null; attemptsToday: number | null;
  automatic?: boolean; schedule?: {error: string | null};
  last: null | { state: string; startedAt: string; consistentAt?: string; error?: string };
};
type Check = { ok: boolean; estimatedBytes: number; files: { count: number }; error?: string };
const MiB = (bytes: number) => `${Math.ceil(bytes / 1024 ** 2)} MiB`;
const explain = (code?: string | null) => ({
  MANUAL_BACKUP_DISABLED: 'Pendiente de habilitación en el servidor.',
  BUCKET_CAPACITY_INSUFFICIENT: 'El almacenamiento se acerca al tope. Revisar capacidad antes de crear otra copia.',
  BUCKET_LIMIT_EXCEEDED: 'Se alcanzó el tope de almacenamiento. La carga quedó detenida.',
  DAILY_ATTEMPT_LIMIT: 'Se alcanzaron los tres intentos del día. Revisar el resultado antes de volver a intentar.',
  FILES_CHANGED: 'Los archivos cambiaron durante la captura. La copia no se dio por terminada.',
  TEMPORARY_DISK_INSUFFICIENT: 'Falta espacio temporal en el servidor para crear y verificar la copia.',
  BACKUP_ALREADY_RUNNING: 'Ya hay una comprobación o copia en curso.',
}[code || ''] || 'La comprobación no terminó. Soporte debe revisar la configuración o el último intento.');

export function MaranOffsiteBackup() {
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const { data, refetch } = useQuery<Status>({
    queryKey: ['/api/admin/backup/offsite'], retry: false, refetchInterval: 5000,
  });
  const check = useMutation({
    mutationFn: async (): Promise<Check> => (await apiRequest('POST', '/api/admin/backup/offsite/check', {})).json(),
    onSuccess: () => setMessage('Acceso, capacidad y herramientas comprobados. Todavía no se creó una copia.'),
    onError: (error: Error) => {
      let code;
      try { code = JSON.parse(error.message.replace(/^\d+:\s*/, '')).error; } catch {}
      setMessage(`${explain(code)} No se subió una copia.`); setConfirmed(false);
    },
  });
  const capture = useMutation({
    mutationFn: async () => (await apiRequest('POST', '/api/admin/backup/offsite/capture', { confirmation: 'create-maran-copy' })).json(),
    onSuccess: () => { setMessage('La copia se está preparando. Podés seguir su estado acá.'); setConfirmed(false); check.reset(); void refetch(); },
    onError: () => { setMessage('No se pudo confirmar el inicio. Actualizá el estado antes de volver a intentar.'); setConfirmed(false); void refetch(); },
  });
  if (!data?.available) return null;
  const busy = data.active || check.isPending || capture.isPending;
  const dailyLimit = (data.attemptsToday ?? 0) >= 3;
  const completed = data.last?.state === 'stored_verified' || data.last?.state === 'stored_state_unconfirmed';
  return <Card>
    <CardHeader>
      <CardTitle className="text-base">Copia externa cifrada de Maran</CardTitle>
      <CardDescription>Base de datos y volumen de archivos. {data.automatic ? 'Copias automáticas a las 03:00 y 15:00 de Argentina.' : 'Programación automática desactivada.'}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-3 text-sm">
      <p>Topes: 4 GiB por copia, 5 GiB acumulados observados en el bucket y 3 intentos al día de Argentina.
        La alerta de facturación avisa y no corta el gasto.</p>
      {data.automatic && <p>Las copias automáticas tienen un tope de 64 MiB. No se repiten los intentos fallidos ni se eliminan copias anteriores.</p>}
      {data.schedule?.error && <p role="status">No se pudo habilitar la programación. Soporte debe revisar la configuración y los avisos.</p>}
      {data.attemptsToday !== null && <p>Intentos de hoy: {data.attemptsToday}/3. Los intentos interrumpidos también cuentan.</p>}
      {dailyLimit && <p role="status">{explain('DAILY_ATTEMPT_LIMIT')}</p>}
      {!data.configured && <p role="status">{explain(data.error)}</p>}
      {busy && <p role="status">Comprobación o copia en curso. No vuelvas a iniciarla.</p>}
      {data.last && <div className="rounded border p-3 space-y-1" role="status">
        <p>{completed ? 'Copia almacenada; integridad y descifrado verificados.' :
          data.last.state === 'failed' ? explain(data.last.error) :
          data.active ? 'Preparando copia.' : 'El último intento quedó sin finalizar. Requiere revisión.'}</p>
        <p>Inicio: {formatHotelDateTime(data.last.startedAt)}</p>
        {data.last.consistentAt && <p>Punto de captura conservador: {formatHotelDateTime(data.last.consistentAt)}</p>}
        <p>Restauración aislada: pendiente.</p>
      </div>}
      <Button variant="outline" disabled={!data.configured || busy || dailyLimit} onClick={() => { setConfirmed(false); check.mutate(); }}>
        Comprobar acceso y capacidad
      </Button>
      {check.data?.ok && <p>Espacio estimado de la próxima carga: {MiB(check.data.estimatedBytes)}.
        Archivos encontrados: {check.data.files.count}. Se vuelve a controlar el tamaño al crear la copia.</p>}
      {message && <p role="status">{message}</p>}
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={confirmed} disabled={!data.configured || busy || dailyLimit || !check.data?.ok}
          onChange={event => setConfirmed(event.target.checked)} />
        <span>Crear una copia real de Maran en el almacenamiento externo. El intento cuenta aunque falle.</span>
      </label>
      <Button disabled={!data.configured || busy || dailyLimit || !check.data?.ok || !confirmed} onClick={() => capture.mutate()}>
        Crear una copia cifrada
      </Button>
    </CardContent>
  </Card>;
}
