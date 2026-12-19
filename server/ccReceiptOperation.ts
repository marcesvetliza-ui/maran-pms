import { sql } from 'drizzle-orm';
import type { AccountEntityType } from '@shared/schema';
import { db, withDatabaseTransaction } from './db';
import type { ReservationPaymentRequest } from './reservationPaymentRequest';

type Scope = {
 request?:ReservationPaymentRequest;actorId:string;entityType:AccountEntityType;entityId:string;
 expectedCashShift?:{id:string;openedBy:string};
};
const failure=(message:string,statusCode=409)=>Object.assign(new Error(message),{statusCode});

/** Receipt, allocations, cash and replay identity commit or roll back together.
 * An old request is checked before its former shift or paid cargo is rechecked. */
export async function withCcReceiptOperation<T>(scope:Scope,operation:()=>Promise<T>):Promise<T>{
 return withDatabaseTransaction(async()=>{
  const request=scope.request;
  if(request){
   if(!scope.actorId)throw failure('Ingresá para registrar el recibo.',401);
   await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('cc-receipt-v1'),hashtext(${request.id}))`);
   const previous=(await db.execute(sql`SELECT actor_id,entity_type,entity_id,fingerprint,result
    FROM cc_receipt_operations WHERE request_id=${request.id}::uuid`)).rows[0] as any;
   if(previous){
    if(previous.actor_id!==scope.actorId||previous.entity_type!==scope.entityType||previous.entity_id!==scope.entityId||previous.fingerprint!==request.fingerprint)
     throw failure('Esta operación de recibo ya se utilizó con otros datos o por otro usuario.');
    return previous.result as T;
   }
  }
  if(scope.expectedCashShift){
   const shift=(await db.execute(sql`SELECT status,opened_by,auto_creado FROM cash_shifts
    WHERE id=${scope.expectedCashShift.id} FOR UPDATE`)).rows[0] as any;
   if(!shift||shift.status!=='open'||shift.auto_creado||shift.opened_by!==scope.expectedCashShift.openedBy)
    throw failure('El turno de Caja cambió. Actualizá su estado antes de registrar el recibo.');
  }
  const result=await operation();
  if(request)await db.execute(sql`INSERT INTO cc_receipt_operations(request_id,actor_id,entity_type,entity_id,fingerprint,result)
   VALUES(${request.id}::uuid,${scope.actorId},${scope.entityType},${scope.entityId},${request.fingerprint},${JSON.stringify(result)}::jsonb)`);
  return result;
 });
}
