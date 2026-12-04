import { printerDestinations, type PrinterTestPayload } from "@shared/printer-tests";
// This endpoint belongs to the computer running the browser, never the PMS server.
// Keep the probe read-only: do not reuse API helpers that include PMS credentials.
export const localPrinterUrl = 'http://localhost:8080/print/';
export const localPrinterDestinations = printerDestinations;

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

// Deliberately no API helper, cookies, retries, redirects, or arbitrary URL/destination.
export async function sendLocalPrinterTest(payload: PrinterTestPayload, signal: AbortSignal): Promise<void> {
  if (payload.esTicket !== true || !printerDestinations.some(item => item.windowsName === payload.nombreImpresora) ||
      !payload.ticket.startsWith('PRUEBA - NO PREPARAR\n') || payload.ticket.length > 1000) throw new Error('Prueba inválida');
  const response = await fetch(localPrinterUrl, {
    method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
    // The C# bridge deserializes the raw JSON body. A safelisted content type avoids
    // requiring an OPTIONS handler the installed legacy bridge does not guarantee.
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error('No se pudo confirmar el envío local');
  // An HTTP response is NOT proof of paper: the legacy bridge swallows driver errors.
}
