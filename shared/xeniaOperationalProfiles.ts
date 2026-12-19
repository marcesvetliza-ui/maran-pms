import {XENIA_OPERATIONAL_PROPERTY_ROLES,type XeniaPropertyRole} from './xeniaPropertyRoles';
export type ProfileSelection={operationalProfilesEnabled?:boolean;operationsEnabled:boolean;commercialModulesEnabled?:boolean;dailyReportEnabled?:boolean;housekeepingEnabled?:boolean;maintenanceEnabled?:boolean};
export function supportedOperationalProfiles(config:ProfileSelection):XeniaPropertyRole[]{
 if(!config.operationalProfilesEnabled||!config.operationsEnabled)return [];
 return XENIA_OPERATIONAL_PROPERTY_ROLES.filter(role=>{
  if(role==='jefe_recepcion')return true;
  if(['comercial','resp_administracion'].includes(role))return !!config.commercialModulesEnabled;
  if(['ama_de_llaves','housekeeping'].includes(role))return !!config.housekeepingEnabled;
  if(role==='maintenance')return !!config.maintenanceEnabled;
  if(role==='responsable_area')return !!config.housekeepingEnabled||!!config.maintenanceEnabled;
  return false;
 });
}
export const isHousekeepingProfile=(role:string)=>['ama_de_llaves','housekeeping','responsable_area'].includes(role);
