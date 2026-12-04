import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LocalPrinterConnection } from './local-printer-connection';
import { localPrinterDestinations, localPrinterUrl } from '@/lib/local-printer-connection';
import { printerTestPayload, type PrinterTest } from '@shared/printer-tests';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/lib/queryClient', () => ({ apiRequest: api }));
const job: PrinterTest = { id: 'd17e01c5-5490-4ae6-b026-18b5560c9afe', destination: 'cold', copyOf: null, status: 'uncertain', createdAt: '2026-12-04T12:00:00Z' };
let history: PrinterTest[], localFetch: ReturnType<typeof vi.fn>;
const card = () => within(screen.getByRole('generic', { name: 'Cocina fría' }));
async function ready() {
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await waitFor(() => expect(card().getByRole('button', { name: /Imprimir prueba|Reimprimir prueba/ })).toBeEnabled());
}
beforeEach(() => {
  history = [];
  api.mockReset().mockImplementation(async (method: string, url: string, data: any) => {
    if (method === 'GET') return Response.json(history);
    if (method === 'POST') {
      const next = { ...job, id: data.id, copyOf: data.copyOf, destination: data.destination };
      history = [next]; return Response.json({ job: next, payload: printerTestPayload(next) });
    }
    history = history.map(item => ({ ...item, status: data.status })); return Response.json(history[0]);
  });
  localFetch = vi.fn().mockImplementation(async (_url, options) => options.method === 'GET' ? Response.json(localPrinterDestinations.map(item => item.windowsName)) : new Response('OK'));
  vi.stubGlobal('fetch', localFetch);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('never dispatches on mount, recognition or physical confirmation; sends exactly one marked RAW test on a click', async () => {
  render(<LocalPrinterConnection />);
  await waitFor(() => expect(api).toHaveBeenCalledWith('GET', '/api/kitchen-printing/tests'));
  expect(localFetch).not.toHaveBeenCalled();
  await ready(); expect(localFetch).toHaveBeenCalledTimes(1);
  const button = card().getByRole('button', { name: 'Imprimir prueba' });
  fireEvent.click(button); fireEvent.click(button);
  await screen.findByText(/El programa local respondió. Falta confirmar/);
  const posts = localFetch.mock.calls.filter(call => call[1].method === 'POST');
  expect(posts).toHaveLength(1); expect(posts[0][0]).toBe(localPrinterUrl);
  expect(posts[0][1]).toMatchObject({ credentials: 'omit', redirect: 'error', mode: 'cors', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
  expect(JSON.parse(posts[0][1].body)).toMatchObject({ esTicket: true, nombreImpresora: 'EPSON TM-U220 - COCINA FRÍA', ticket: expect.stringContaining('PRUEBA - NO PREPARAR\nMARAN - COCINA FRIA\nSin pedido real.') });
  expect(api.mock.calls.filter(call => call[0] === 'POST')).toHaveLength(1);
  fireEvent.click(card().getByRole('button', { name: 'Sí, salió papel' }));
  await screen.findByText('Salida en papel confirmada por el operador.');
  expect(localFetch.mock.calls.filter(call => call[1].method === 'POST')).toHaveLength(1);
  expect(api.mock.calls.every(call => call[1].startsWith('/api/kitchen-printing/tests'))).toBe(true);
});

it('restores a prior uncertain attempt after remount without replaying it and labels an explicit repeat COPIA', async () => {
  history = [job]; render(<LocalPrinterConnection />); await ready();
  expect(card().getByText(/Envío sin confirmar/)).toBeInTheDocument();
  expect(localFetch.mock.calls.every(call => call[1].method === 'GET')).toBe(true);
  fireEvent.click(card().getByRole('button', { name: 'Reimprimir prueba (COPIA)' }));
  await screen.findByText(/Falta confirmar la salida/);
  expect(api.mock.calls.find(call => call[0] === 'POST')?.[2].copyOf).toBe(job.id);
  expect(JSON.parse(localFetch.mock.calls.find(call => call[1].method === 'POST')![1].body).ticket).toContain(`COPIA DE PRUEBA\nOriginal: ${job.id}`);
});

it('does not POST locally if the persistent intent response is lost and requires a history refresh', async () => {
  render(<LocalPrinterConnection />); await ready();
  api.mockImplementationOnce(async () => { throw new Error('Lost intent response'); });
  fireEvent.click(card().getByRole('button', { name: 'Imprimir prueba' }));
  await screen.findByText(/No se pudo preparar la prueba/);
  expect(localFetch.mock.calls.every(call => call[1].method === 'GET')).toBe(true);
  expect(card().getByRole('button', { name: 'Imprimir prueba' })).toBeDisabled();
  history = [job]; fireEvent.click(screen.getByRole('button', { name: 'Actualizar historial de pruebas' }));
  await waitFor(() => expect(card().getByRole('button', { name: 'Reimprimir prueba (COPIA)' })).toBeEnabled());
  expect(localFetch.mock.calls.every(call => call[1].method === 'GET')).toBe(true);
});

it('does not send to a queue that disappeared since the connection check', async () => {
  render(<LocalPrinterConnection />); await ready(); localFetch.mockResolvedValueOnce(Response.json(['Maran_Barra']));
  fireEvent.click(card().getByRole('button', { name: 'Imprimir prueba' })); await screen.findByText(/No se pudo preparar la prueba/);
  expect(api.mock.calls.filter(call => call[0] === 'POST')).toHaveLength(0);
});

it.each(['network', 'HTTP', 'acknowledgement'])('leaves delivery uncertain after %s failure and never retries', async failure => {
  render(<LocalPrinterConnection />); await ready();
  if (failure === 'network') localFetch.mockImplementation(async (_url, options) => { if (options.method === 'POST') throw Error('Network lost'); return Response.json(localPrinterDestinations.map(item => item.windowsName)); });
  if (failure === 'HTTP') localFetch.mockImplementation(async (_url, options) => options.method === 'POST' ? new Response('Error', { status: 500 }) : Response.json(localPrinterDestinations.map(item => item.windowsName)));
  if (failure === 'acknowledgement') api.mockImplementation(async (method, _url, data) => { if (method === 'PATCH') throw Error('Lost receipt'); if (method === 'POST') { const next = { ...job, id: data.id }; return Response.json({ job: next, payload: printerTestPayload(next) }); } return Response.json([]); });
  fireEvent.click(card().getByRole('button', { name: 'Imprimir prueba' })); await screen.findByText(/No se pudo confirmar el resultado/);
  expect(localFetch.mock.calls.filter(call => call[1].method === 'POST')).toHaveLength(1);
  expect(card().getByText(/Envío sin confirmar/)).toBeInTheDocument();
});

it.each(['timeout', 'closing'])('aborts a pending local POST on %s with no silent retry', async reason => {
  render(<LocalPrinterConnection />); await ready();
  let signal: AbortSignal | undefined;
  localFetch.mockImplementation(async (_url, options) => {
    if (options.method === 'GET') return Response.json(localPrinterDestinations.map(item => item.windowsName));
    signal = options.signal; return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(Error('Aborted'))));
  });
  vi.useFakeTimers();
  fireEvent.click(card().getByRole('button', { name: 'Imprimir prueba' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(signal).toBeDefined();
  if (reason === 'timeout') { await vi.advanceTimersByTimeAsync(8000); expect(screen.getByText(/No se pudo confirmar el resultado/)).toBeInTheDocument(); }
  else cleanup();
  expect(signal!.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(30000);
  expect(localFetch.mock.calls.filter(call => call[1].method === 'POST')).toHaveLength(1);
});
