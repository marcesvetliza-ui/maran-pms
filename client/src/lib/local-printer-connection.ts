// This endpoint belongs to the computer running the browser, never the PMS server.
// Keep the probe read-only: do not reuse API helpers that include PMS credentials.
export const localPrinterUrl = 'http://localhost:8080/print/';
export const localPrinterDestinations = [
  { label: 'Cocina fría', ip: '190.168.0.186', windowsName: 'EPSON TM-U220 - COCINA FRÍA' },
  { label: 'Cocina caliente', ip: '190.168.0.187', windowsName: 'EPSON TM-U220 - COCINA CALIENTE' },
  { label: 'Barra Justo', ip: '190.168.0.253', windowsName: 'Maran_Barra' },
] as const;

export async function readLocalPrinterNames(signal: AbortSignal): Promise<string[]> {
  const response = await fetch(localPrinterUrl, {
    method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', signal,
  });
  if (!response.ok) throw new Error('El programa local no pudo consultar las impresoras.');
  const names: unknown = await response.json();
  if (!Array.isArray(names) || names.length > 500 || names.some(name =>
    typeof name !== 'string' || !name.trim() || name.length > 250 || /[\r\n\0]/.test(name))) {
    throw new Error('El programa local devolvió una lista de impresoras inválida.');
  }
  return [...new Set(names as string[])];
}
