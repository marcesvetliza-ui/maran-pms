import type { Request } from 'express';
import { hasPermission } from '../permissions';
import { XENIA_FOLLOWUP, xeniaFollowupRequest } from '../../shared/commercialFollowup';
import type { XeniaPmsConfig } from './config';

/** Runs after server-owned binding, session and recovery checks. */
export function commercialFollowupRequestAllowed(req: Request, config: XeniaPmsConfig): boolean {
  return !!config.commercialFollowupEnabled && !!req.user && req.user.role !== 'xenia_viewer'
    && req.xeniaPmsAccess?.propertyId === config.propertyId
    && xeniaFollowupRequest(req.method, req.path)
    && Object.values(XENIA_FOLLOWUP).some(key => hasPermission(req.user!.role, key));
}
