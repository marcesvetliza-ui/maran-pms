import { z } from 'zod';

export const printerDestinations = [
  { id: 'cold', label: 'Cocina fría', ticketLabel: 'COCINA FRIA', ip: '190.168.0.186', windowsName: 'EPSON TM-U220 - COCINA FRÍA' },
  { id: 'hot', label: 'Cocina caliente', ticketLabel: 'COCINA CALIENTE', ip: '190.168.0.187', windowsName: 'EPSON TM-U220 - COCINA CALIENTE' },
  { id: 'bar', label: 'Barra Justo', ticketLabel: 'BARRA JUSTO', ip: '190.168.0.253', windowsName: 'Maran_Barra' },
] as const;
export const printerTestInput = z.object({
  id: z.string().uuid(), destination: z.enum(['cold', 'hot', 'bar']), copyOf: z.string().uuid().nullable(),
}).strict();
export const printerTestOutcome = z.object({ status: z.enum(['responded', 'uncertain', 'printed', 'no_paper']) }).strict();
export type PrinterTest = {
  id: string; destination: typeof printerDestinations[number]['id']; copyOf: string | null;
  status: 'uncertain' | 'responded' | 'printed' | 'no_paper'; createdAt: string;
};
export type PrinterTestPayload = { esTicket: true; nombreImpresora: string; ticket: string };
export function printerTestPayload(job: PrinterTest): PrinterTestPayload {
  const destination = printerDestinations.find(item => item.id === job.destination);
  if (!destination) throw new Error('Destino inválido');
  // The installed bridge encodes RAW tickets as ASCII. Keep test text compatible.
  return { esTicket: true, nombreImpresora: destination.windowsName, ticket: [
    'PRUEBA - NO PREPARAR', ...(job.copyOf ? ['COPIA DE PRUEBA', `Original: ${job.copyOf}`] : []),
    `MARAN - ${destination.ticketLabel}`, 'Sin pedido real.', `Prueba: ${job.id}`, '', '', '',
  ].join('\n') };
}
