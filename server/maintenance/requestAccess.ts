import type { RequestHandler } from 'express';
import { isCustomRole } from '@shared/user-roles';
import { MAINTENANCE_REQUEST_CREATE, MAINTENANCE_VIEW, maintenanceRequestInput } from '@shared/maintenanceRequests';
import { hasPermission } from '../permissions';

// Historic roles keep their existing workflow. New roles can only report a
// pending request: never assign, complete, cost or block rooms through creation.
export const maintenanceRequestAccess: RequestHandler = (req, res, next) => {
  const role = req.user?.role;
  if (!role) return res.status(401).json({ message: 'No autenticado' });
  if (!hasPermission(role, MAINTENANCE_REQUEST_CREATE) || (isCustomRole(role) && !hasPermission(role, MAINTENANCE_VIEW))) {
    return res.status(403).json({ message: 'Tu rol necesita el permiso Crear solicitudes de mantenimiento.' });
  }
  if (!isCustomRole(role)) return next();
  const input = maintenanceRequestInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: 'Revisá la solicitud. Este permiso permite informar un problema sin asignar técnicos ni bloquear habitaciones.' });
  req.body = { ...input.data, status: 'pending', assignedToId: null };
  next();
};
