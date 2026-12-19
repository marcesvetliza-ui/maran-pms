import type { Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { insertAgencySchema,insertCompanySchema,insertGroupSchema,insertGroupRoomBlockSchema,insertQuoteCatalogItemSchema, insertPresupuestoSchema, insertPresupuestoItemSchema } from '@shared/schema';
import { hasPermission } from '../permissions';
import type { XeniaPmsConfig } from './config';
import type {} from './request-context';

const id='[^/]{1,100}';
const read=(method:string)=>['GET','HEAD'].includes(method);
export class CommercialAccessError extends Error {
 readonly statusCode:number;
 constructor(message:string,readonly status:number){super(message);this.statusCode=status;}
}
const error=(message:string,status=403)=>new CommercialAccessError(message,status);
const uuid=z.string().uuid();
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;});
const money=z.union([z.string().regex(/^\d+(?:\.\d{1,2})?$/),z.number().finite()]).refine(v=>Number(v)>0&&Number(v)<=99999999.99&&Math.abs(Number(v)*100-Math.round(Number(v)*100))<0.000001);
const company=insertCompanySchema.strict(),agency=insertAgencySchema.strict();
const group=insertGroupSchema.omit({groupCode:true,createdAt:true,createdBy:true}).strict();
const block=insertGroupRoomBlockSchema.omit({groupId:true}).strict();
const amount = z.coerce.number().finite().min(0).max(9999999999.99).transform(value => value.toFixed(2));
const percent = z.coerce.number().finite().min(0).max(100).transform(value => value.toFixed(2));
const quoteItem = insertPresupuestoItemSchema.omit({presupuestoId:true}).extend({
 id: z.string().optional(), sector:z.enum(['alojamiento','restaurant','spa','evento','otro']),
 descripcion:z.string().trim().min(1).max(5000), cantidad:amount, cantidadHabitaciones:amount.optional(),
 precioUnitario:amount, descuento:percent.optional(), subtotal:amount,
}).strict().transform(({id,...item})=>item);
const quoteHeader = insertPresupuestoSchema.omit({numero:true}).extend({
 para:z.string().trim().min(1).max(5000), estado:z.enum(['borrador','enviado','aceptado','vencido','cancelado']).optional(),
 fechaEmision:day,fechaVencimiento:day.nullable().optional(),fechaEvento:day.nullable().optional(),fechaFin:day.nullable().optional(),
 areaOrigen:z.enum(['recepcion','grupos','eventos','spa','restaurant']).optional(),
 subtotal:amount.optional(),total:amount.optional(),descuentoGlobal:percent.optional(),
}).strict();
export function validateCommercialQuote(method:string, body:unknown) {
 return method==='PATCH'
  ? quoteHeader.partial().extend({items:z.array(quoteItem).max(500).optional()}).parse(body)
  : quoteHeader.extend({items:z.array(quoteItem).max(500).default([])}).parse(body);
}
const manualMethods=new Set(['cash','efectivo','transfer','transferencia','cuenta_corriente']);

export type CommercialRoute={resource:string;baseLookup?:boolean;kind?:'entity'|'group'|'block'|'group-payment'|'account-payment'|'quote'|'catalog'|'conditions'|'receipt'};
export function commercialRoute(method:string,path:string):CommercialRoute|undefined{
 const catalog=/^\/api\/(companies|agencies)(?:\/([^/]+))?$/.exec(path);
 if(catalog&&(read(method)||method==='POST'&&!catalog[2]||['PATCH','DELETE'].includes(method)&&!!catalog[2]))
  return {resource:'sidebar:/'+catalog[1],baseLookup:true,kind:'entity'};
 const account=new RegExp('^/api/(companies|agencies|guests)/'+id+'/account(?:/(pending-charges|payment))?$').exec(path);
 if(account&&(read(method)&&account[2]!=='payment'||method==='POST'&&account[2]==='payment'))
  return {resource:account[1]==='guests'?'sidebar:/admin/cuentas':'sidebar:/'+account[1],kind:account[2]==='payment'?'account-payment':undefined};
 if(read(method)&&/^\/api\/agencies\/(?:report|[^/]+\/stats)$/.test(path))return {resource:'sidebar:/agencies'};
 if(path==='/api/account-summary'&&read(method))return {resource:'commercial:summary'};
 if(read(method)&&/^\/api\/account-movements\/(?:receipts|report|(?:company|agency|guest)\/[^/]+)$/.test(path))return {resource:'sidebar:/admin/cuentas'};
 if(read(method)&&new RegExp('^/api/account-movements/'+id+'/receipt-pdf$').test(path))return {resource:'commercial:receipt',kind:'receipt'};
 if(method==='POST'&&new RegExp('^/api/account-movements/'+id+'/void$').test(path))return {resource:'api:account-movements:void'};
 if(new RegExp('^/api/account-movements/'+id+'/allocation-correction$').test(path)&&(read(method)||method==='POST'))return {resource:'api:account-movements:reallocate'};
 if(read(method)&&/^\/api\/groups(?:\/.*)?$/.test(path))return {resource:'sidebar:/groups',baseLookup:true};
 if(path==='/api/groups'&&method==='POST'||new RegExp('^/api/groups/'+id+'$').test(path)&&['PATCH','DELETE'].includes(method))return {resource:'sidebar:/groups',kind:'group'};
 if(new RegExp('^/api/groups/'+id+'/blocks$').test(path)&&method==='POST'||new RegExp('^/api/group-blocks/'+id+'$').test(path)&&method==='PATCH')return {resource:'sidebar:/groups',kind:'block'};
 if(new RegExp('^/api/groups/'+id+'/(?:payment|payment/v2|master-payment)$').test(path)&&method==='POST')return {resource:'sidebar:/groups',kind:'group-payment'};
 if(new RegExp('^/api/groups/'+id+'/(?:assign-room|check-in-all|check-out-all|date-change-preview|import-reservation(?:/preview)?|transfer-charge|reverse-transfer-charge|charges)$').test(path)&&method==='POST')return {resource:'sidebar:/groups'};
 if(new RegExp('^/api/groups/'+id+'/(?:placeholder-reservations/'+id+'|reservations/'+id+'/(?:rate|block))$').test(path)&&['PATCH','POST'].includes(method))return {resource:'sidebar:/groups'};
 if(new RegExp('^/api/group-blocks/'+id+'(?:/(?:delete-preview|release-slot-preview))?$').test(path)&&(read(method)||method==='DELETE'))return {resource:'sidebar:/groups'};
 if(new RegExp('^/api/group-blocks/'+id+'/release-slot$').test(path)&&method==='POST')return {resource:'sidebar:/groups'};
 if(new RegExp('^/api/groups/'+id+'/(?:restore-reservations|allocate-advance)$').test(path)&&method==='POST')return {resource:'sidebar:/groups'};
 if(new RegExp('^/api/groups/'+id+'/reservations/'+id+'/(?:release-assignment|occupant)$').test(path)&&['POST','PATCH'].includes(method))return {resource:'sidebar:/groups'};
 if(new RegExp('^/api/groups/'+id+'/(?:charges|reservations|master-payments)/'+id+'$').test(path)&&method==='DELETE')return {resource:'sidebar:/groups'};
 if((path==='/api/presupuestos'&&(read(method)||method==='POST'))||(new RegExp('^/api/presupuestos/'+id+'$').test(path)&&(read(method)||['PATCH','DELETE'].includes(method)))||(new RegExp('^/api/presupuestos/'+id+'/pdf$').test(path)&&read(method)))return {resource:'sidebar:/presupuestos',kind:'quote'};
 if(new RegExp('^/api/quote-catalog(?:/'+id+')?$').test(path)&&(read(method)||['POST','PATCH','DELETE'].includes(method)))return {resource:read(method)?'sidebar:/presupuestos':'sidebar:/config/presupuestos',kind:'catalog'};
 if(new RegExp('^/api/quote-conditions(?:/'+id+')?$').test(path)&&(read(method)||method==='PATCH'))return {resource:read(method)?'sidebar:/presupuestos':'sidebar:/config/presupuestos',kind:'conditions'};
 return undefined;
}

/** Runs only after property binding, lease and local principal agree. */
export async function authorizeCommercialRequest(req:Request,pool:pg.Pool,config:XeniaPmsConfig):Promise<boolean>{
 const route=commercialRoute(req.method,req.path);if(!route)return false;
 // Planning and reservation selectors keep their existing, read-only lookups.
 if(read(req.method)&&route.baseLookup&&/^\/api\/(groups|companies|agencies)(?:\/search)?$/.test(req.path))return false;
 if(!config.commercialModulesEnabled){
  if(read(req.method)&&route.baseLookup)return false;
  throw error('Este módulo comercial todavía no está habilitado en este establecimiento.');
 }
 if(req.user?.role==='xenia_viewer')throw error('Tu perfil no tiene acceso a estos módulos comerciales.');
 let resource=route.resource;
 if(resource==='commercial:summary'){
  if(!['sidebar:/companies','sidebar:/agencies','sidebar:/admin/cuentas'].some(key=>hasPermission(req.user!.role,key)))throw error('Tu perfil no permite consultar las cuentas.');
 }else{
  if(resource==='commercial:receipt'){
   const movement=(await pool.query('SELECT entity_type FROM account_movements WHERE id=$1',[req.path.split('/')[3]])).rows[0];
   if(!movement)throw error('Recibo no encontrado.',404);
   resource=movement.entity_type==='company'?'sidebar:/companies':movement.entity_type==='agency'?'sidebar:/agencies':'sidebar:/admin/cuentas';
  }
  if(!hasPermission(req.user?.role||'',resource))throw error('Tu perfil no permite esta operación comercial.');
 }
 if(read(req.method)||req.method==='DELETE')return true;
 try{
  if(route.kind==='entity'){
   const schema=req.path.startsWith('/api/companies')?company:agency;
   req.body=req.method==='PATCH'?schema.partial().parse(req.body):schema.parse(req.body);
  }else if(route.kind==='group'){
   req.body=req.method==='PATCH'?group.partial().parse(req.body):group.parse(req.body);
  }else if(route.kind==='block')req.body=req.method==='PATCH'?block.partial().parse(req.body):block.parse(req.body);
  else if(route.kind==='catalog'){
   const schema=insertQuoteCatalogItemSchema.strict();req.body=req.method==='PATCH'?schema.partial().parse(req.body):schema.parse(req.body);
  }else if(route.kind==='quote') req.body=validateCommercialQuote(req.method,req.body);
  else if(route.kind==='conditions')req.body=z.object({content:z.string().max(50000)}).strict().parse(req.body);
  if(route.kind==='group-payment'||route.kind==='account-payment'){
   uuid.parse(req.body.paymentRequestId);
   if(req.body.invoiceData||req.body.invoiceId||req.body.invoiceType)
    throw error('La emisión y vinculación fiscal requieren su propia habilitación.');
   if(route.kind==='group-payment'&&!['none','sin_comprobante'].includes(req.body.receiptType))
    throw error('Usá un registro sin comprobante fiscal en esta validación.');
   const rows=route.kind==='account-payment'?(req.body.payments??[{method:req.body.paymentMethod,amount:req.body.amount}]):(req.body.paymentRows??[{method:req.body.method,amount:req.body.amount}]);
   z.array(z.object({method:z.string(),amount:money}).passthrough()).min(1).max(20).parse(rows);
   if(rows.some((row:any)=>!manualMethods.has(row.method)||(route.kind==='account-payment'&&row.method==='cuenta_corriente')))
    throw error('Esta validación usa cobros manuales en efectivo o transferencia y cargos a cuenta corriente.',400);
   if(req.body.date!==undefined)day.parse(req.body.date);
   if(route.kind==='account-payment'&&req.body.area!=='recepcion')throw error('Elegí la Caja de recepción de este establecimiento.');
   const journal=route.kind==='group-payment'?'group_account_operations':'cc_receipt_operations';
   const field=route.kind==='group-payment'?'id':'request_id';
   const completed=(await pool.query(`SELECT 1 FROM public.${journal} WHERE ${field}=$1`,[req.body.paymentRequestId])).rows.length>0;
   if(!completed){
    const shift=(await pool.query("SELECT id,opened_by,auto_creado FROM cash_shifts WHERE area IN ('reception','recepcion') AND status='open' ORDER BY opened_at DESC,id LIMIT 1")).rows[0];
    if(!shift||shift.auto_creado||shift.opened_by!==req.user!.username)throw error('Abrí o tomá el turno de Caja con tu usuario antes de registrar el cobro.',409);
    req.xeniaPmsAccess!.cashShift={id:shift.id,openedBy:req.user!.username};
   }
  }
 }catch(cause){if(cause instanceof z.ZodError)throw error('Revisá los datos y la identificación de la operación. No se aplicó el cambio.',400);throw cause;}
 return true;
}
