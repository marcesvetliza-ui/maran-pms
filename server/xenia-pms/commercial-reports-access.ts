import type { Request } from 'express';
import { hasPermission } from '../permissions';
import { commercialReportResource } from '../../shared/xeniaCommercialReports';
import type { XeniaPmsConfig } from './config';

/** Binding and recovery checks run first in the installation middleware.
 * Never widen the general /api/reports allowlist: its other handlers have
 * different permissions and dependencies. */
export function commercialReportRequestAllowed(req: Request, config: XeniaPmsConfig): boolean {
  const resource = commercialReportResource(req.method, req.path);
  return !!resource && !!config.commercialReportsEnabled && req.user?.role !== 'xenia_viewer'
    && hasPermission(req.user?.role || '', resource);
}
