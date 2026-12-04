import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalPrinterConnection } from './local-printer-connection';
import { localPrinterUrl, localPrinterDestinations } from '@/lib/local-printer-connection';

vi.mock('./local-printer-tests', async importOriginal => {
  const actual = await importOriginal<typeof import('./local-printer-tests')>();
  return { ...actual, useLocalPrinterTests: () => ({ jobs: [], loaded: true, busy: false, error: '', load: vi.fn(), print: vi.fn(), confirm: vi.fn() }) };
});

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('only reads the local list on an explicit click, omits PMS credentials and never enables printing', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json(localPrinterDestinations.map(item => item.windowsName)));
  vi.stubGlobal('fetch', fetch);
  render(<StrictMode><LocalPrinterConnection /></StrictMode>);
  expect(fetch).not.toHaveBeenCalled();
  for (const button of screen.getAllByRole('button', { name: 'Imprimir prueba' })) expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await screen.findByText('El programa local respondió con 3 colas. Resultado de esta comprobación; volvé a consultar si cambia la conexión.');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(localPrinterUrl, expect.objectContaining({
    method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: expect.any(AbortSignal),
  }));
  const options = fetch.mock.calls[0][1];
  expect(options.body).toBeUndefined(); expect(options.headers).toBeUndefined();
  for (const destination of localPrinterDestinations) expect(within(screen.getByRole('generic', { name: destination.label })).getByText('Cola reconocida')).toBeInTheDocument();
  for (const button of screen.getAllByRole('button', { name: 'Imprimir prueba' })) expect(button).toBeEnabled();
  expect(screen.getByText(/no comprueba papel, estado físico/)).toBeInTheDocument();
});

it('distinguishes an exact Windows queue from another queue and a missing destination', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(['Maran_Barra', 'COCINA FRIA', 'Microsoft Print to PDF'])));
  render(<LocalPrinterConnection />);
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await screen.findByText('Cola reconocida');
  expect(screen.getAllByText('Cola no encontrada')).toHaveLength(2);
  expect(within(screen.getByRole('generic', { name: 'Barra Justo' })).getByText('Cola reconocida')).toBeInTheDocument();
});

it('accepts an empty list as a reachable bridge without claiming a printer was found', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([])));
  render(<LocalPrinterConnection />);
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await screen.findByText(/respondió con 0 colas/);
  expect(screen.getAllByText('Cola no encontrada')).toHaveLength(3);
});

it('clears previous recognition after a blocked connection and only retries when clicked', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(['Maran_Barra']))
    .mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(Response.json(['Maran_Barra']));
  vi.stubGlobal('fetch', fetch); render(<LocalPrinterConnection />);
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await screen.findByText('Cola reconocida');
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('permiso');
  expect(screen.queryByText('Cola reconocida')).not.toBeInTheDocument();
  expect(screen.getAllByText('Sin comprobar')).toHaveLength(3);
  await Promise.resolve(); expect(fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await screen.findByText('Cola reconocida'); expect(fetch).toHaveBeenCalledTimes(3);
});

it.each([
  () => new Response('unavailable', { status: 503 }),
  () => new Response('<html>not the bridge</html>'),
  () => Response.json({ printers: ['Maran_Barra'] }),
  () => Response.json(['Maran_Barra', null]),
  () => Response.json(['']),
  () => Response.json(['name\nspoofed']),
  () => Response.json(Array(501).fill('Maran_Barra')),
])('rejects a failing or incompatible local response without printing', async response => {
  const fetch = vi.fn().mockResolvedValue(response()); vi.stubGlobal('fetch', fetch);
  render(<LocalPrinterConnection />);
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('Cola reconocida')).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
});

function abortableFetch() {
  return vi.fn((_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => {
    options.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
}

it('does not overlap clicks and aborts the local read when the panel closes', async () => {
  const fetch = abortableFetch(); vi.stubGlobal('fetch', fetch);
  const { unmount } = render(<LocalPrinterConnection />);
  const button = screen.getByRole('button', { name: 'Comprobar conexión local' });
  fireEvent.click(button); fireEvent.click(button);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].signal!.aborted).toBe(false);
  unmount(); expect(fetch.mock.calls[0][1].signal!.aborted).toBe(true);
  await Promise.resolve(); expect(fetch).toHaveBeenCalledTimes(1);
});

it('bounds the request to eight seconds and leaves retries under operator control', async () => {
  vi.useFakeTimers(); const fetch = abortableFetch(); vi.stubGlobal('fetch', fetch);
  render(<LocalPrinterConnection />);
  fireEvent.click(screen.getByRole('button', { name: 'Comprobar conexión local' }));
  await vi.advanceTimersByTimeAsync(8000);
  expect(fetch.mock.calls[0][1].signal!.aborted).toBe(true);
  expect(screen.getByRole('alert')).toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(30000); expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Comprobar conexión local' })).toBeEnabled();
});
