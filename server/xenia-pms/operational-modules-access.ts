import type {Request} from 'express';
import {hasPermission} from '../permissions';
import {operationalModuleRequest,operationalBlockWrite} from '../../shared/xeniaOperationalModules';
import type {XeniaPmsConfig} from './config';
import {operationalModuleEnabled} from './operational-modules-schema';
export class OperationalModuleAccessError extends Error{constructor(readonly status:number,message:string){super(message);}}
export function authorizeOperationalModuleRequest(req:Request,config:XeniaPmsConfig){
 const module=operationalModuleRequest(req.method,req.path);
 if(module){
  if(!operationalModuleEnabled(config,module))return false;
  if(!req.user||!hasPermission(req.user.role,'sidebar:/'+(module==='maintenance'?'maintenance':'housekeeping')))
   throw new OperationalModuleAccessError(403,'Tu perfil no permite usar este módulo del establecimiento.');
  return true;
 }
 if(operationalBlockWrite(req.method,req.path)){
  if(config.maintenanceEnabled&&req.user&&hasPermission(req.user.role,'sidebar:/maintenance'))return true;
  if(config.housekeepingEnabled&&req.user&&hasPermission(req.user.role,'sidebar:/housekeeping')&&hasPermission(req.user.role,'api:housekeeping:supervisor-view'))return true;
 }
 return false;
}
