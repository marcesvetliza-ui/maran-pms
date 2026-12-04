import { PrinterTestActions, useLocalPrinterTests } from "./local-printer-tests";
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { localPrinterDestinations, readLocalPrinterNames } from '@/lib/local-printer-connection';

type Probe = { status: 'idle' | 'checking' | 'ready' | 'error'; names: string[]; error?: string };

export function LocalPrinterConnection() {
  const tests = useLocalPrinterTests();
  const [probe, setProbe] = useState<Probe>({ status: 'idle', names: [] });
  const pending = useRef<{ controller: AbortController; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => () => {
    if (pending.current) {
      clearTimeout(pending.current.timer);
      pending.current.controller.abort();
      pending.current = null;
    }
  }, []);

  const check = async () => {
    if (pending.current) return;
    const controller = new AbortController();
    const request = { controller, timer: setTimeout(() => controller.abort(), 8000) };
    pending.current = request;
    setProbe({ status: 'checking', names: [] });
    try {
      const names = await readLocalPrinterNames(controller.signal);
      if (controller.signal.aborted) throw new Error('La consulta local venció.');
      if (pending.current === request) setProbe({ status: 'ready', names });
    } catch {
      if (pending.current === request) setProbe({ status: 'error', names: [], error:
        'No se pudo leer la lista del programa local. Comprobá que ServicioDeImpresion esté abierto en esta computadora. Si Chrome solicita acceso a la red local para el PMS, revisá ese permiso y volvé a comprobar la conexión.' });
    } finally {
      clearTimeout(request.timer);
      if (pending.current === request) pending.current = null;
    }
  };

  return <section aria-label="Conexión local de impresoras" className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1"><h3 className="font-semibold">Conexión de esta computadora</h3>
        <p className="text-sm text-muted-foreground">Consulta las colas del programa local. Esta comprobación no imprime ni activa el envío de comandas.</p>
      </div>
      <Button type="button" variant="outline" onClick={check} disabled={probe.status === 'checking'}>
        {probe.status === 'checking' ? 'Comprobando…' : 'Comprobar conexión local'}
      </Button>
    </div>
    {probe.status === 'error' ? <p role="alert" className="text-sm text-destructive">{probe.error}</p> :
      <p role="status" className="text-sm text-muted-foreground">
        {probe.status === 'ready' ? `El programa local respondió con ${probe.names.length} colas. Resultado de esta comprobación; volvé a consultar si cambia la conexión.` :
          probe.status === 'checking' ? 'Consultando el programa de impresión…' : 'Conexión sin comprobar. Hacelo desde la computadora que tiene instalado el programa de impresión.'}
      </p>}
    <p className="text-sm text-muted-foreground">Imprimí una prueba por vez y confirmá el papel en el destino correcto. No genera pedidos ni activa las comandas automáticas. Si repetís, el ticket se marca COPIA.</p>
    {tests.error && <p role="alert" className="text-sm text-destructive">{tests.error}</p>}
    <Button type="button" variant="ghost" disabled={tests.busy} onClick={() => void tests.load()}>Actualizar historial de pruebas</Button>
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">{localPrinterDestinations.map(destination => {
      const found = probe.status === 'ready' && probe.names.includes(destination.windowsName);
      return <div key={destination.ip} className="min-w-0 rounded-lg border p-4 space-y-2" aria-label={destination.label}>
        <p className="font-medium">{destination.label}</p>
        <p className="text-sm text-muted-foreground">{destination.ip} · /16</p>
        <p className="break-words text-xs text-muted-foreground">Cola esperada: {destination.windowsName}</p>
        <Badge variant={found ? 'default' : 'secondary'}>{probe.status === 'ready' ? found ? 'Cola reconocida' : 'Cola no encontrada' : 'Sin comprobar'}</Badge>
        <PrinterTestActions destination={destination} recognized={found} tests={tests} />
      </div>;
    })}</div>
    {probe.status === 'ready' && <p className="text-sm text-muted-foreground">La lista confirma que Windows reconoce la cola; no comprueba papel, estado físico ni salida de un ticket. Si falta una cola, revisá su nombre en Windows.</p>}
  </section>;
}
