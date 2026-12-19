import { createHash, randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type pg from 'pg';
import { z } from 'zod';

const schema = `
  CREATE TABLE xenia_pms.validation_cash_requests (
    operation_id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('open','close')),
    actor_id uuid NOT NULL, request_digest text NOT NULL, shift_id varchar NOT NULL REFERENCES cash_shifts(id),
    response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
  CREATE UNIQUE INDEX validation_cash_close_once ON xenia_pms.validation_cash_requests(shift_id) WHERE kind='close';
`;
const digest=createHash('sha256').update(schema).digest('hex');
type Executor=Pick<pg.PoolClient,'query'>;
export async function prepareValidationCashSchema(connection: Executor) {
  await connection.query(`CREATE TABLE IF NOT EXISTS xenia_pms.validation_schema(version integer PRIMARY KEY,digest text NOT NULL)`);
  const previous=(await connection.query('SELECT digest FROM xenia_pms.validation_schema WHERE version=1')).rows[0];
  if(previous) {if(previous.digest!==digest)throw Error('La validación de Caja requiere una migración explícita.');return;}
  await connection.query(schema);
  await connection.query('INSERT INTO xenia_pms.validation_schema(version,digest) VALUES(1,$1)',[digest]);
}
export async function assertValidationCashSchema(connection: Executor) {
  const row=(await connection.query(`SELECT digest,to_regclass('xenia_pms.validation_cash_requests') IS NOT NULL AS ready
    FROM xenia_pms.validation_schema WHERE version=1`)).rows[0];
  if(!row?.ready||row.digest!==digest)throw Error('Falta preparar la validación de Caja.');
}
const nonnegative=z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/);
export const validationCashOpenInput=z.object({
  operationId:z.string().uuid(),area:z.literal('reception'),openingFund:nonnegative,
  openedBy:z.string().optional(),turnoTipo:z.enum(['diario','mañana','tarde','noche']),notes:z.string().max(1000).optional(),
}).strict();
export const validationCashCloseInput=z.object({
  operationId:z.string().uuid(),closedBy:z.string().optional(),
  efectivoContado:z.number().finite().min(0).max(99999999.99).refine(n=>Math.abs(n*100-Math.round(n*100))<0.000001),
  operadorSiguiente:z.null().optional(),enviarAAdministracion:z.literal(false).optional(),
  notes:z.string().max(1000).optional(),turnoTipo:z.string().max(100).optional(),
}).strict();
const cents=(value:string|number)=>{
  if(typeof value==='number')return BigInt(Math.round(value*100));
  const negative=value.startsWith('-'),[whole,fraction='']=(negative?value.slice(1):value).split('.');
  return (BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0')))*(negative?-1n:1n);
};
const money=(value:bigint)=>{const sign=value<0n?'-':'';const n=value<0n?-value:value;return sign+String(n/100n)+'.'+String(n%100n).padStart(2,'0');};
const fail=(message:string,status=409)=>Object.assign(new Error(message),{status});
export const validationTurnTypes=(shifts:number)=>shifts===1?['diario']:shifts===2?['mañana','tarde']:['mañana','tarde','noche'];
const shiftJson=(row:any)=>({id:row.id,area:row.area,shiftNumber:row.shift_number,openedBy:row.opened_by,
  closedBy:row.closed_by,openedAt:row.opened_at,closedAt:row.closed_at,status:row.status,notes:row.notes,
  autoCreado:row.auto_creado,turnoAnteriorId:row.turno_anterior_id,turnoTipo:row.turno_tipo,createdAt:row.created_at});

/** Own-pool transaction: never enabled for QA, commercial preparation or an existing hotel. */
export async function validationCashOperation(pool:pg.Pool,kind:'open'|'close',body:unknown,
  actor:{principalId:string;username:string;localUserId:string},shiftId?:string) {
  const parsed=kind==='open'?validationCashOpenInput.parse(body):validationCashCloseInput.parse(body);
  // Display/operator fields are never an authority for identity or routing.
  const canonical=kind==='open'?{...parsed,openingFund:money(cents((parsed as z.infer<typeof validationCashOpenInput>).openingFund)),openedBy:actor.username}
    : {...parsed,efectivoContado:money(cents((parsed as z.infer<typeof validationCashCloseInput>).efectivoContado)),closedBy:actor.username};
  const fingerprint=createHash('sha256').update(JSON.stringify({kind,shiftId:shiftId??null,actor:actor.principalId,
    values:Object.fromEntries(Object.entries(canonical).sort(([a],[b])=>a.localeCompare(b)))})).digest('hex');
  const tx=await pool.connect();
  try {
    await tx.query('BEGIN');
    // One reception lifecycle at a time, in this database only.
    await tx.query('SELECT pg_advisory_xact_lock(87934253)');
    const previous=(await tx.query('SELECT request_digest,response FROM xenia_pms.validation_cash_requests WHERE operation_id=$1',[parsed.operationId])).rows[0];
    if(previous) {
      if(previous.request_digest!==fingerprint)throw fail('La operación pendiente tiene otros datos. Revisá Caja antes de continuar.');
      await tx.query('COMMIT');return {replayed:true,response:previous.response};
    }
    const config=(await tx.query("SELECT shifts_per_day FROM cash_register_configs WHERE area='reception' AND is_active FOR SHARE")).rows[0];
    if(!config)throw fail('Configurá primero la Caja de recepción de este establecimiento.');
    const types=validationTurnTypes(config.shifts_per_day);
    let response:any,shift:any;
    const openingMovement=async(id:string,fund:bigint,label:string)=>{
      if(fund===0n)return;
      await tx.query(`INSERT INTO cash_movements(shift_id,area,source_type,source_id,source_label,payment_method,amount,movement_type,registered_by)
        VALUES($1,'reception','opening_balance',$2,$3,'cash',$4,'income',$5)`,[id,parsed.operationId,label,money(fund),actor.username]);
    };
    if(kind==='open') {
      const input=parsed as z.infer<typeof validationCashOpenInput>;
      if(!types.includes(input.turnoTipo))throw fail('Elegí un turno de los configurados para este establecimiento.',400);
      if((await tx.query("SELECT 1 FROM cash_shifts WHERE area IN ('reception','recepcion') AND status='open' FOR UPDATE")).rows.length)
        throw fail('Ya hay un turno abierto. Revisá la Caja existente.');
      shift=(await tx.query(`INSERT INTO cash_shifts(area,shift_number,opened_by,turno_tipo,notes)
        VALUES('reception',(SELECT COALESCE(MAX(shift_number),0)+1 FROM cash_shifts WHERE area='reception'),$1,$2,$3) RETURNING *`,
      [actor.username,input.turnoTipo,input.notes??null])).rows[0];
      await openingMovement(shift.id,cents(input.openingFund),'Fondo inicial de Caja');
      response=shiftJson(shift);
    } else {
      const input=parsed as z.infer<typeof validationCashCloseInput>;
      shift=(await tx.query('SELECT * FROM cash_shifts WHERE id=$1 FOR UPDATE',[shiftId])).rows[0];
      if(!shift||shift.area!=='reception')throw fail('Turno no encontrado en Caja de recepción.',404);
      if(shift.status!=='open')throw fail('Este turno ya está cerrado. Revisá el cierre registrado.');
      if(shift.auto_creado || shift.opened_by!==actor.username)throw fail('Tomá primero el turno de Caja con tu usuario para cerrarlo.');
      const movements=(await tx.query('SELECT payment_method,amount,movement_type FROM cash_movements WHERE shift_id=$1 AND anulado=false',[shift.id])).rows;
      let cash=0n,transfer=0n,total=0n,count=0;
      for(const m of movements) {
        if(m.movement_type==='informational')continue;
        if(!['income','expense'].includes(m.movement_type))throw fail('Hay un movimiento que requiere revisión antes del cierre.');
        const amount=cents(m.amount)*(m.movement_type==='expense'?-1n:1n);
        if(['cash','efectivo'].includes(m.payment_method))cash+=amount;
        else if(['transfer','transferencia'].includes(m.payment_method))transfer+=amount;
        else throw fail('Hay un medio de cobro fuera del alcance de esta validación.');
        total+=amount;count++;
      }
      const counted=cents(input.efectivoContado),difference=counted-cash;
      const note=[input.notes,`Efectivo esperado: ${money(cash)}; contado: ${money(counted)}; diferencia: ${money(difference)}.`].filter(Boolean).join('\n');
      const summary=(await tx.query(`INSERT INTO cash_closing_summaries(shift_id,area,total_cash,total_transfer,total_general,transaction_count,closed_by,notes)
        VALUES($1,'reception',$2,$3,$4,$5,$6,$7) RETURNING id`,[shift.id,money(cash),money(transfer),money(total),count,actor.username,note])).rows[0];
      const closed=(await tx.query("UPDATE cash_shifts SET status='closed',closed_at=now(),closed_by=$2 WHERE id=$1 RETURNING *",[shift.id,actor.username])).rows[0];
      const nextType=types[(Math.max(0,types.indexOf(shift.turno_tipo))+1)%types.length];
      const next=(await tx.query(`INSERT INTO cash_shifts(area,shift_number,auto_creado,turno_anterior_id,turno_tipo)
        VALUES('reception',$1,true,$2,$3) RETURNING *`,[shift.shift_number+1,shift.id,nextType])).rows[0];
      await openingMovement(next.id,counted,'Efectivo recibido del turno anterior');
      response={shift:shiftJson(closed),turnoNuevo:shiftJson(next),summary:{id:summary.id,shiftId:shift.id,totalCash:money(cash),
        totalTransfer:money(transfer),totalGeneral:money(total),transactionCount:count,closedBy:actor.username,notes:note},
        reconciliation:{expectedCash:money(cash),countedCash:money(counted),difference:money(difference)}};
    }
    await tx.query(`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
      VALUES($1,$2,$3,'cash','cash_shift',$4,$5,$6,now())`,[actor.localUserId,actor.username,kind==='open'?'create':'update',shift.id,
      kind==='open'?'Apertura de Caja con fondo inicial':'Cierre y entrega de Caja',JSON.stringify(response)]);
    await tx.query(`INSERT INTO xenia_pms.validation_cash_requests(operation_id,kind,actor_id,request_digest,shift_id,response)
      VALUES($1,$2,$3,$4,$5,$6)`,[parsed.operationId,kind,actor.principalId,fingerprint,shift.id,JSON.stringify(response)]);
    await tx.query('COMMIT');return {replayed:false,response};
  } catch(error) {await tx.query('ROLLBACK');throw error;} finally {tx.release();}
}

export const validationCashReadPath=(path:string)=>/^\/api\/xenia\/validation\/cash-reconciliations\/[^/]+$/.test(path);
export function registerValidationCash(app:Express,pool:pg.Pool) {
  for(const kind of ['open','close'] as const) app.post(kind==='open'?'/api/cash/shifts/open':'/api/cash/shifts/:id/close',(req,res)=>{
    void validationCashOperation(pool,kind,req.body,{principalId:req.xeniaPmsAccess!.principalId,username:req.user!.username,localUserId:req.user!.id},(req.params as {id?:string}).id)
      .then(result=>res.status(kind==='open'&&!result.replayed?201:200).json(result.response))
      .catch(error=>res.status(error instanceof z.ZodError?400:[400,404,409].includes(error?.status)?error.status:500)
        .json({error:[400,404,409].includes(error?.status)?error.message:'No se pudo completar la operación. Revisá Caja antes de reintentar.'}));
  });
  app.patch('/api/cash/shifts/:id/tomar',(req,res)=>{
    void (async()=>{
      const tx=await pool.connect();
      try {
        await tx.query('BEGIN');
        const shift=(await tx.query('SELECT * FROM cash_shifts WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
        if(!shift||shift.area!=='reception')throw fail('Turno no encontrado.',404);
        if(shift.status!=='open')throw fail('Este turno ya está cerrado.');
        if(!shift.auto_creado&&shift.opened_by&&shift.opened_by!==req.user!.username)throw fail('El turno está a cargo de otro operador. Cerralo antes de entregar Caja.');
        if(shift.auto_creado||!shift.opened_by) {
          await tx.query('UPDATE cash_shifts SET opened_by=$2,auto_creado=false WHERE id=$1',[shift.id,req.user!.username]);
          await tx.query(`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,timestamp)
            VALUES($1,$2,'update','cash','cash_shift',$3,'Toma del turno de Caja',now())`,[req.user!.id,req.user!.username,shift.id]);
        }
        const result=(await tx.query('SELECT * FROM cash_shifts WHERE id=$1',[shift.id])).rows[0];
        await tx.query('COMMIT');res.json(shiftJson(result));
      } catch(error){await tx.query('ROLLBACK');throw error;}finally{tx.release();}
    })().catch(error=>res.status([404,409].includes(error?.status)?error.status:500).json({error:[404,409].includes(error?.status)?error.message:'No se pudo tomar el turno.'}));
  });
  app.get('/api/xenia/validation/cash-reconciliations/:id',(req,res)=>{
    void pool.query(`SELECT response->'reconciliation' AS reconciliation FROM xenia_pms.validation_cash_requests WHERE shift_id=$1 AND kind='close'`,[req.params.id])
      .then(result=>result.rows.length?res.json(result.rows[0].reconciliation):res.status(404).json({error:'Cierre no encontrado.'}))
      .catch(()=>res.status(500).json({error:'No se pudo leer el cierre.'}));
  });
}
