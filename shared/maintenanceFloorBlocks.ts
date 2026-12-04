import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}, 'Fecha inválida');

export const maintenanceFloorBlocksInput = z.object({
  blockRoomIds: z.array(z.string().trim().min(1).max(128)).min(1).max(1000)
    .refine(ids => new Set(ids).size === ids.length, 'Hay habitaciones repetidas'),
  blockFrom: date,
  blockTo: date,
}).refine(value => value.blockTo >= value.blockFrom, 'La fecha de fin debe ser posterior al inicio');
