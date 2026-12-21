import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isProceduralQuestion,isProceduralReply,usageSteps,usageEvidence,validUsageReview} from './usage-guidance';
import type {SupportTicket} from '../../../shared/programming-support';
const question=(text:string,other:Partial<SupportTicket>={}):Pick<SupportTicket,'actual'|'messages'|'report'|'humanReviewReason'>=>({actual:text,report:other.report??null,humanReviewReason:other.humanReviewReason,messages:[{id:'fictitious',author:'user',kind:'observation',text,createdAt:'2026-12-20T00:00:00Z'}]});
const text='1. En Reservas, abrí Nueva reserva.\n2. Revisá huésped y fechas antes de guardar.';
const reply={text,cause:null,nextStep:null,technicalFollowUp:null,recommendedAction:null,proposedTests:[]};
const evidence=[{path:'client/src/pages/reservations.tsx',start:1,end:3,content:'1: <button>Nueva reserva</button>\n2: <p>Revisá huésped y fechas antes de guardar.</p>'}];
const review={approved:true,procedureOnly:true,diagnosesIncident:false,claimsExecution:false,unsafeRetry:false,
 checks:[{stepIndex:0,evidenceIndex:0,codeQuote:'<button>Nueva reserva</button>',supported:true},
 {stepIndex:1,evidenceIndex:0,codeQuote:'Revisá huésped y fechas antes de guardar.',supported:true}]};
test('explicit usage questions are eligible while actual incidents and repair requests are not',()=>{
 for(const value of ['¿Cómo registro una reserva y hago el check-in?','¿Dónde reviso el folio y cierro la caja sin duplicar movimientos?'])assert.equal(isProceduralQuestion(question(value)),true);
 for(const value of ['¿Cómo corrijo un cobro duplicado?','¿Cómo soluciono un error al ingresar?','No funciona la reserva. ¿Dónde la reviso?','¿Cómo reintentar un pago sin confirmar?'])assert.equal(isProceduralQuestion(question(value)),false);
 assert.equal(isProceduralQuestion(question('¿Cómo reviso el folio?',{humanReviewReason:'assistant_failed'})),false);
 const old=question('¿Cómo registro una reserva?');assert.ok(old.messages);old.messages.unshift({...old.messages[0],text:'Hubo un error en el cobro.'});assert.equal(isProceduralQuestion(old),false);
});
test('usage replies have bounded numbered steps and no diagnosis or technical proposal',()=>{
 assert.deepEqual(usageSteps(text),['En Reservas, abrí Nueva reserva.','Revisá huésped y fechas antes de guardar.']);
 for(const invalid of ['Revisá la reserva.','1. Revisá.\n3. Confirmá.','Introducción.\n1. Revisá.',Array.from({length:7},(_,i)=>`${i+1}. Paso`).join('\n')])assert.equal(usageSteps(invalid),null);
 assert.equal(isProceduralReply(reply),true);
 for(const change of [{cause:'Causa confirmada'},{nextStep:'Reparar'},{technicalFollowUp:'Cambiar código'},{recommendedAction:'code_change'},{proposedTests:['Probar cambio']},{text:'1. La causa es un error de datos.'},{text:'1. Ya cobré el importe.'}])assert.equal(isProceduralReply({...reply,...change}),false);
});
test('an independent approval must cover every step with literal read evidence',()=>{
 assert.equal(validUsageReview(review,usageSteps(text)!,evidence),true);
 for(const changed of [{approved:false},{procedureOnly:false},{diagnosesIncident:true},{claimsExecution:true},{unsafeRetry:true},
  {checks:review.checks.slice(0,1)}, {checks:[review.checks[0],review.checks[0]]},
  {checks:review.checks.map(c=>({...c,evidenceIndex:99}))},{checks:review.checks.map(c=>({...c,codeQuote:'Una cita inventada que no fue leída.'}))},
  {checks:review.checks.map(c=>({...c,supported:false}))}])assert.equal(validUsageReview({...review,...changed},usageSteps(text)!,evidence),false);
});
test('searches, backend files and test files do not become evidence for visible controls',async()=>{
 const calls:string[]=[];
 const source={readRanges:new Map<string,[number,number][]>([['server/routes.ts',[[1,15]]],['client/src/page.test.tsx',[[1,15]]],['client/src/pages/reservations.tsx',[[20,40]]]]),
 validates:(r:{path:string,start:number,end:number})=>r.path==='client/src/pages/reservations.tsx'&&r.start>=20&&r.end<=40,
 read:async(path:string,start:number,end:number)=>{calls.push(path);return{path,start,end,content:'20: <button>Nueva reserva</button>'};}};
 const result=await usageEvidence(source);assert.equal(result.length,1);assert.deepEqual(calls,['client/src/pages/reservations.tsx']);
 source.validates=()=>false;assert.deepEqual(await usageEvidence(source),[]);
});
test('evidence collection is limited to small ranges and a bounded payload',async()=>{
 const source={readRanges:new Map<string,[number,number][]>(Array.from({length:8},(_,i)=>[`docs/screen-${i}.md`,[[1,160]]])),validates:()=>true,
  read:async(path:string,start:number,end:number)=>({path,start,end,content:'x'.repeat(1800)})};
 const result=await usageEvidence(source);assert.equal(result.length,2);assert.ok(result.reduce((n,r)=>n+r.content.length,0)<=5000);assert.ok(result.every(r=>r.end-r.start<40));
});
