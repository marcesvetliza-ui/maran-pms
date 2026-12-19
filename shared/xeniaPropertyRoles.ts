import {SYSTEM_ROLE_LABELS} from './user-roles';

export const XENIA_LEGACY_PROPERTY_ROLES=['reception','manager','viewer'] as const;
export const XENIA_OPERATIONAL_PROPERTY_ROLES=['jefe_recepcion','ama_de_llaves','housekeeping','maintenance','responsable_area','resp_administracion','comercial','restaurant','spa','events','resp_deposito'] as const;
export const XENIA_PROPERTY_ROLES=[...XENIA_LEGACY_PROPERTY_ROLES,...XENIA_OPERATIONAL_PROPERTY_ROLES] as const;
export type XeniaPropertyRole=typeof XENIA_PROPERTY_ROLES[number];
export const XENIA_PMS_ROLES=['owner','customer_admin',...XENIA_PROPERTY_ROLES] as const;
export const isOperationalPropertyRole=(role:string):role is typeof XENIA_OPERATIONAL_PROPERTY_ROLES[number]=>XENIA_OPERATIONAL_PROPERTY_ROLES.some(value=>value===role);
const descriptions:Record<XeniaPropertyRole,string>={
 reception:'Recepción y operaciones de estadía habilitadas.',manager:'Responsable del establecimiento.',viewer:'Consulta sin operaciones de escritura.',
 jefe_recepcion:'Supervisión del circuito de recepción.',ama_de_llaves:'Planificación y supervisión de gobernanta.',housekeeping:'Ejecución de las tareas de limpieza asignadas.',maintenance:'Órdenes, equipos y preventivas de mantenimiento.',
 responsable_area:'Supervisión de las áreas operativas disponibles.',resp_administracion:'Cuentas y administración comercial del establecimiento.',comercial:'Reservas y módulos comerciales disponibles.',
 restaurant:'Operación del restaurante cuando esté habilitado.',spa:'Operación del spa cuando esté habilitado.',events:'Operación de eventos cuando esté habilitada.',resp_deposito:'Inventario y depósito cuando estén habilitados.',
};
export const XENIA_PROPERTY_ROLE_CATALOG=XENIA_PROPERTY_ROLES.map(id=>({id,name:id==='viewer'?'Sólo consulta':id==='manager'?'Responsable':SYSTEM_ROLE_LABELS[id],description:descriptions[id]}));
export function xeniaProfileHome(role:string,housekeeping=true){
 if(role==='responsable_area'&&!housekeeping)return '/maintenance';
 if(['housekeeping','ama_de_llaves','responsable_area'].includes(role))return '/housekeeping';
 if(role==='maintenance')return '/maintenance';
 if(role==='resp_administracion')return '/admin/cuentas';
 return '/planning';
}
