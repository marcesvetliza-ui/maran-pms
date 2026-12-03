import { z } from 'zod';

export const MAINTENANCE_REQUEST_CREATE = 'api:maintenance:requests-create';
export const MAINTENANCE_VIEW = 'sidebar:/maintenance';
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform(value => value || null);
export const maintenanceRequestInput = z.object({
  title: z.string().trim().min(1, 'Ingresá el título de la solicitud').max(200),
  description: optionalText(4000),
  roomId: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]*$/).nullish().transform(value => value || null),
  location: optionalText(250),
  category: z.enum(['plumbing', 'electrical', 'hvac', 'furniture', 'cleaning', 'appliances', 'structure', 'general']).default('general'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  notes: optionalText(4000),
}).strict();
