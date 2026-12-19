import type { Express, Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';

export const RECEPTION_PREPARATION_PATH = '/api/xenia/preparation/reception-cash';
export const receptionCashInput = z.object({
  areaLabel: z.string().trim().min(1).max(80),
  shiftsPerDay: z.number().int().min(1).max(3),
}).strict();
const amount = z.union([
  z.number().finite().positive().max(99999999.99).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001),
  z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0),
]);
const chargeType = z.object({
  label: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  defaultAmount: amount,
  category: z.enum(['otros', 'restaurant', 'spa', 'minibar', 'room', 'adjustment']),
  allowPriceEdit: z.boolean().optional(),
  allowRecurring: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  // The common form includes the field even when no hospitality service is
  // configured. Existing preparation profiles cannot enable that module yet.
  hospitalityRules: z.array(z.never()).max(0).optional(),
}).strict();
const patchChargeType = chargeType.partial().extend({active: z.boolean().optional()})
  .refine(value => Object.keys(value).length > 0);

export const commercialCatalogReadPath = (path: string) =>
  [RECEPTION_PREPARATION_PATH, '/api/charge-types', '/api/charge-types/all'].includes(path);
export const commercialCatalogWritePath = (method: string, path: string) =>
  method === 'PATCH' && path === RECEPTION_PREPARATION_PATH ||
  method === 'POST' && path === '/api/charge-types' ||
  ['PATCH', 'DELETE'].includes(method) && /^\/api\/charge-types\/(?!all$)[^/]+$/.test(path);

/** Only configuration: these inputs cannot open a shift, charge a folio or collect money. */
export function validateCommercialCatalog(req: Request, validation=false) {
  if (req.path === RECEPTION_PREPARATION_PATH) req.body = receptionCashInput.parse(req.body);
  else if (req.method === 'POST') req.body = chargeType.parse(req.body);
  else if (req.method === 'PATCH') req.body = patchChargeType.parse(req.body);
  if(validation && req.path.startsWith('/api/charge-types') && req.body?.category!==undefined)
    z.enum(['otros','restaurant','spa','minibar']).parse(req.body.category);
}

/** Registered after the isolated runtime's central-session, origin and permission checks. */
export function registerReceptionPreparation(app: Express, pool: pg.Pool) {
  app.get(RECEPTION_PREPARATION_PATH, (_req, res) => {
    void pool.query(`SELECT area_label AS "areaLabel",shifts_per_day AS "shiftsPerDay"
      FROM cash_register_configs WHERE area='reception'`).then(result => res.json(result.rows[0] ?? null))
      .catch(() => res.status(500).json({message: 'No se pudo leer la configuración de Caja.'}));
  });
  app.patch(RECEPTION_PREPARATION_PATH, (req, res) => {
    void pool.query(`INSERT INTO cash_register_configs(area,area_label,shifts_per_day)
      VALUES('reception',$1,$2) ON CONFLICT(area) DO UPDATE
      SET area_label=EXCLUDED.area_label,shifts_per_day=EXCLUDED.shifts_per_day,updated_at=now()
      RETURNING area_label AS "areaLabel",shifts_per_day AS "shiftsPerDay"`,
    [req.body.areaLabel, req.body.shiftsPerDay]).then(result => res.json(result.rows[0]))
      .catch(() => res.status(500).json({message: 'No se pudo guardar la configuración de Caja.'}));
  });
}
