import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '@/lib/queryClient';
import { readLocalPrinterNames, sendLocalPrinterTest } from '@/lib/local-printer-connection';
import type { PrinterTest, PrinterTestPayload, printerDestinations } from '@shared/printer-tests';
import { Button } from '@/components/ui/button';

type Destination = typeof printerDestinations[number];
const endpoint = '/api/kitchen-printing/tests';
const labels = {
  uncertain: 'Envío sin confirmar. Revisá la impresora antes de repetir.',
  responded: 'El programa local respondió. Falta confirmar la salida en papel.',
  printed: 'Salida en papel confirmada por el operador.',
  no_paper: 'El operador indicó que no salió papel.',
};
export function useLocalPrinterTests() {
  const [jobs, setJobs] = useState<PrinterTest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  const mounted = useRef(true);
  const local = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (mounted.current) { setLoaded(false); setError(''); }
    try {
      const response = await apiRequest('GET', endpoint);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error('Historial inválido');
      if (mounted.current) { setJobs(data); setLoaded(true); }
    } catch { if (mounted.current) { setLoaded(false); setError('No se pudo consultar el historial de pruebas. Actualizalo antes de imprimir.'); } }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; local.current?.abort(); };
  }, [load]);
  const save = async (job: PrinterTest, status: PrinterTest['status']) => {
    const updated: PrinterTest = await (await apiRequest('PATCH', `${endpoint}/${job.id}`, { status })).json();
    if (mounted.current) setJobs(current => [...current.filter(item => item.destination !== job.destination), updated]);
  };
  const print = async (destination: Destination, recognized: boolean) => {
    if (active.current || !recognized || !loaded) return;
    active.current = true; setBusy(true); setError('');
    const controller = new AbortController(); local.current = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let job: PrinterTest | undefined;
    try {
      timer = setTimeout(() => controller.abort(), 8000);
      const names = await readLocalPrinterNames(controller.signal);
      if (!names.includes(destination.windowsName) || controller.signal.aborted) throw new Error('No se reconoció la cola');
      clearTimeout(timer);
      const previous = jobs.find(item => item.destination === destination.id);
      const response = await apiRequest('POST', endpoint, { id: crypto.randomUUID(), destination: destination.id, copyOf: previous?.id || null });
      const prepared: { job: PrinterTest; payload: PrinterTestPayload } = await response.json();
      job = prepared.job;
      if (!mounted.current || controller.signal.aborted) return; // Never dispatch after leaving the panel.
      setJobs(current => [...current.filter(item => item.destination !== job!.destination), job!]);
      timer = setTimeout(() => controller.abort(), 8000);
      await sendLocalPrinterTest(prepared.payload, controller.signal);
      if (controller.signal.aborted) throw new Error('Envío sin confirmar');
      await save(job, 'responded');
    } catch {
      // Never retry a POST, even after an error, abort or lost acknowledgement.
      if (mounted.current) setError(job ? 'No se pudo confirmar el resultado. Revisá si salió papel; no se reenviará automáticamente.' : 'No se pudo preparar la prueba. Comprobá la conexión local y actualizá el historial antes de volver a intentar.');
      if (!job && mounted.current) { setLoaded(false); } // The server may have committed an intent whose response was lost.
    } finally {
      clearTimeout(timer);
      local.current = null;
      active.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const confirm = async (job: PrinterTest, status: 'printed' | 'no_paper') => {
    if (active.current) return;
    active.current = true; setBusy(true); setError('');
    try { await save(job, status); }
    catch { if (mounted.current) setError('No se pudo guardar la confirmación. Actualizá el historial; esta acción no reenvía el ticket.'); }
    finally { active.current = false; if (mounted.current) setBusy(false); }
  };
  return { jobs, loaded, busy, error, load, print, confirm };
}
export function PrinterTestActions({ destination, recognized, tests }: { destination: Destination; recognized: boolean; tests: ReturnType<typeof useLocalPrinterTests> }) {
  const job = tests.jobs.find(item => item.destination === destination.id);
  return <div className="space-y-2">
    <Button type="button" variant="outline" className="max-w-full h-auto whitespace-normal" disabled={!recognized || !tests.loaded || tests.busy} onClick={() => void tests.print(destination, recognized)}>
      {job ? 'Reimprimir prueba (COPIA)' : 'Imprimir prueba'}
    </Button>
    {job && <div className="space-y-2 text-sm" role="status">
      <p>{labels[job.status]}</p><p className="break-all text-xs text-muted-foreground">Prueba: {job.id}</p>
      {(job.status === 'responded' || job.status === 'uncertain') && <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={tests.busy} onClick={() => void tests.confirm(job, 'printed')}>Sí, salió papel</Button>
        <Button type="button" size="sm" variant="outline" disabled={tests.busy} onClick={() => void tests.confirm(job, 'no_paper')}>No salió papel</Button>
      </div>}
    </div>}
  </div>;
}
