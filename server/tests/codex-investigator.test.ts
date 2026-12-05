import { supportInvestigatorMode } from '../../shared/support-investigator-mode';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { CodeSource } from '../../services/programming-assistant/source';
import { investigateWithCodex,shouldCloseInvestigation } from '../../services/programming-assistant/codex-investigator';
import { readTurn } from '../../services/programming-assistant/codex-transport';
import type { SupportTicket } from '../../shared/programming-support';
const version='a'.repeat(40),options={apiKey:'synthetic-not-a-key',model:'synthetic-test-model'};
const ticket={version,title:'Error de equivalencia',actual:'La pantalla muestra un mensaje genérico',expected:'Ver la equivalencia faltante',module:'inventario',messages:[]} as unknown as SupportTicket;
let root:string,source:CodeSource;
beforeEach(async()=>{root=await mkdtemp(path.join(tmpdir(),'codex-investigator-test-'));await mkdir(path.join(root,'server'));await writeFile(path.join(root,'server/example.ts'),'throw new Error("Falta equivalencia");\n// fixture, never executed\n');source=new CodeSource(root,version);});
afterEach(async()=>{await rm(root,{recursive:true,force:true});});
const step=(action:string,fields:Record<string,unknown>={})=>({action,path:null,term:null,prefix:null,start:null,end:null,missing:null,report:null,...fields});
const report={summary:'El código lanza un mensaje de equivalencia.',certainty:'sustentado_en_codigo',cause:'La validación construye el error.',proposal:'Revisar la presentación del error sin modificar datos.',proposedTests:['Comprobar en un entorno de pruebas'],questions:[],dataRepair:'',limitations:['No se verificó la pantalla real'],evidence:[{path:'server/example.ts',start:1,end:1,explanation:'Construye el error.'}]};
const causalFit=(fact:string)=>({coversReportedBehavior:true,checks:[{reportedFact:fact.slice(0,240),prediction:'La explicación es compatible con el mensaje informado.',assessment:'compatible'}]});
function fake(replies:unknown[]){
 const run=vi.fn(async(prompt:string)=>{
  if(!replies.length)throw Error('Unexpected provider turn');let value=replies.shift();
  // These pre-existing tests simulate a conforming reviewer. Causal-contract
  // failures and ownership are exercised explicitly in causal-review.test.ts.
  if(value&&typeof value==='object'&&'approved' in value&&'issues' in value&&!('causalFit' in value)){
   const payload=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"case":'))!);
   value={...value,causalFit:causalFit(payload.case.actual||payload.case.title)};
  }
  return {text:typeof value==='string'?value:JSON.stringify(value),usage:{input:100,cachedInput:20,output:50}};
 });
 const close=vi.fn(async()=>{}),session=vi.fn(()=>({run}));
 return {run,close,session,factory:vi.fn(async()=>({session,close}))};
}
const read=step('read_code',{path:'server/example.ts',start:1,end:2});
const questionApproved={approved:true,reasonCode:'needed_operational_fact',explanation:'Falta un dato operativo indispensable.'};
it('uses real source reads and a separate review session without native tools or writes',async()=>{
 const agent=fake([read,step('report',{report}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.report.validationStatus).toBe('complete');expect(result.calls).toBe(1);expect(result.semanticAudits).toBe(1);expect(result.tokens).toBe(450);
 expect(result.investigator).toMatchObject({engine:'codex',requestedModel:options.model,effectiveModel:null,providerTurns:3,cachedInputTokens:60});
 expect(agent.session).toHaveBeenCalledTimes(2);expect(agent.close).toHaveBeenCalledOnce();
});
it('returns an operational question instead of publishing a diagnosis',async()=>{
 const agent=fake([step('clarify',{missing:['exact_error']}),questionApproved]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.clarification!.questions[0]).toContain('mensaje exacto');expect(result.report.certainty).toBe('falta_informacion');expect(result.semanticAudits).toBe(1);
});
it('never treats a search snippet as a read citation',async()=>{
 const agent=fake([step('search_code',{term:'equivalencia'}),step('report',{report}),step('report',{report})]);
 await expect(investigateWithCodex(ticket,source,options,agent.factory)).rejects.toMatchObject({code:'codex_provenance'});
 expect(agent.session).toHaveBeenCalledTimes(1);expect(agent.close).toHaveBeenCalledOnce();
});
it('allows one material correction and requires a fresh independent review',async()=>{
 const agent=fake([read,step('report',{report}),{approved:false,issues:['No se leyó el cliente: no atribuirle comportamiento']},step('report',{report}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.semanticAudits).toBe(2);expect(agent.session).toHaveBeenCalledTimes(3);
});
it('stops after a second rejection instead of recursive auditing',async()=>{
 const agent=fake([read,step('report',{report}),{approved:false,issues:['Causa no demostrada']},step('report',{report}),{approved:false,issues:['Persiste el error']}]);
 await expect(investigateWithCodex(ticket,source,options,agent.factory)).rejects.toMatchObject({code:'evidence_semantic_rejected',investigation:{rounds:5,calls:1,tokens:750}});
 expect(agent.run).toHaveBeenCalledTimes(5);
});
it('rejects an inconsistent audit without interpreting rejection as approval',async()=>{
 const agent=fake([read,step('report',{report}),{approved:true,issues:['Hay una causa inventada']}]);
 await expect(investigateWithCodex(ticket,source,options,agent.factory)).rejects.toMatchObject({code:'codex_review_protocol'});
});
it('reserves the final turns and stops at a token limit before calling the provider',async()=>{
 const agent=fake([read]);
 await expect(investigateWithCodex(ticket,source,{...options,maxTokens:1000},agent.factory)).rejects.toMatchObject({code:'codex_budget'});
 expect(agent.run).not.toHaveBeenCalled();expect(agent.close).toHaveBeenCalledOnce();
});
it('rejects version mismatch before starting a Codex process',async()=>{
 const agent=fake([]);await expect(investigateWithCodex({...ticket,version:'b'.repeat(40)},source,options,agent.factory)).rejects.toThrow('revisión');expect(agent.factory).not.toHaveBeenCalled();
});
it('rejects a request to read a secret outside the source catalog',async()=>{
 const agent=fake([step('read_code',{path:'.env',start:1,end:2}),step('clarify',{missing:['where_it_happened']}),questionApproved]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.clarification).toBeDefined();expect(source.readRanges.size).toBe(0);expect(agent.run.mock.calls[1][0]).not.toContain('SECRET_VALUE');
});
it.each(['command_execution','file_change','mcp_tool_call','web_search'])('aborts native events: %s',async type=>{
 let signal:AbortSignal|undefined;
 const thread={runStreamed:async(_prompt:string,opts:any)=>{signal=opts.signal;return {events:(async function*(){yield {type:'item.started',item:{type,id:'unexpected'}};})()};}};
 await expect(readTurn(thread as any,'synthetic request',{},new AbortController().signal)).rejects.toMatchObject({code:'codex_native_tool'});
 expect(signal!.aborted).toBe(true);
});
it('requires final usage and a completed turn rather than accepting a truncated stream',async()=>{
 const thread={runStreamed:async()=>({events:(async function*(){yield {type:'item.completed',item:{type:'agent_message',text:'{}'}};})()})};
 await expect(readTurn(thread as any,'synthetic request',{},new AbortController().signal)).rejects.toMatchObject({code:'codex_protocol'});
});

it('marks usage as incomplete when a provider turn fails before reporting consumption',async()=>{
 const session={run:vi.fn(async()=>{throw Object.assign(Error('synthetic transport failure'),{code:'codex_turn_failed'});})};
 const factory=vi.fn(async()=>({session:()=>session,close:vi.fn(async()=>{})}));
 await expect(investigateWithCodex(ticket,source,options,factory)).rejects.toMatchObject({code:'codex_turn_failed',usageIncomplete:true,knownUsage:{input:0,cachedInput:0,output:0}});
});

it('requires an explicit engine selection while simulation takes priority',()=>{
 expect(supportInvestigatorMode({})).toBe('legacy');
 expect(supportInvestigatorMode({SUPPORT_INVESTIGATOR:'codex'})).toBe('codex');
 expect(supportInvestigatorMode({SUPPORT_INVESTIGATOR:'codex',SUPPORT_WORKFLOW_SIMULATION_ENABLED:'true'})).toBe('simulation');
 expect(()=>supportInvestigatorMode({SUPPORT_INVESTIGATOR:'unknown'})).toThrow();
});

it('can ask a specific operational question rather than a fixed generic template',async()=>{
 const agent=fake([step('clarify',{question:'¿El pago anterior correspondía a alojamiento o a consumos personales?'}),questionApproved]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.clarification).toEqual({facts:[],questions:['¿El pago anterior correspondía a alojamiento o a consumos personales?']});
});
it('provides the prior question along with a short user reply',async()=>{
 const agent=fake([step('clarify',{question:'¿Cuál es el importe del consumo que se quiere cobrar?'}),questionApproved]);
 await investigateWithCodex({...ticket,clarification:{facts:[],questions:['¿El pago anterior correspondía a alojamiento?']},messages:[{id:'reply',author:'user',text:'Sí',createdAt:new Date().toISOString()}]},source,options,agent.factory);
 expect(agent.run.mock.calls[0][0]).toContain('¿El pago anterior correspondía a alojamiento?');
});
it('supports the larger evaluation context and identifies the old context limit',async()=>{
 await writeFile(path.join(root,'server/example.ts'),Array.from({length:100},(_,i)=> String(i)+':'+ 'x'.repeat(1000)).join('\n'));
 const replies=()=>[...Array.from({length:5},(_,i)=>step('read_code',{path:'server/example.ts',start:1+i*20,end:20+i*20})),step('clarify',{question:'¿En qué pantalla se produjo el cierre de caja?'}),questionApproved];
 await expect(investigateWithCodex(ticket,source,{...options,maxTokens:60000},fake(replies()).factory)).rejects.toMatchObject({code:'codex_budget',budgetReason:'author_context_limit',usageIncomplete:false});
 const result=await investigateWithCodex(ticket,source,{...options,maxTokens:60000,maxContextChars:120000},fake(replies()).factory);
 expect(result.clarification).toBeDefined();expect(result.investigator?.providerTurns).toBe(7);
});
it('reserves a closing turn and review before another tool result grows the history',()=>{
 expect(shouldCloseInvestigation(25000,30000,10000,60000)).toBe(true);
 expect(shouldCloseInvestigation(0,0,2000,60000)).toBe(false);
});
it('enforces a final report schema after the research allowance and still audits it',async()=>{
 const agent=fake([read,step('report',{report}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex(ticket,source,{...options,maxTokens:60000,maxResearchTools:1},agent.factory);
 expect(result.report.validationStatus).toBe('complete');expect(result.semanticAudits).toBe(1);
 expect(result.researchClosure).toBe('tool_limit');
 const calls=agent.run.mock.calls as unknown as Array<[string,{properties:{action:{enum:string[]}}}]>;
 expect(calls[1][1].properties.action.enum).toEqual(['clarify','report']);
});
it('records a preventive token reservation without saying the report proves a cause',async()=>{
 const agent=fake([read,step('report',{report:{...report,certainty:'hipotesis'}}),{approved:true,issues:[]}]);
 const run=agent.run;
 const factory=async()=>({session:()=>({run:async(...args:any[])=>{
  const value=await (run as any)(...args);
  return {...value,usage:run.mock.calls.length===1?{input:24000,cachedInput:0,output:50}:value.usage};
 }}),close:agent.close});
 const result=await investigateWithCodex(ticket,source,{...options,maxTokens:60000,maxResearchTools:10},factory);
 expect(result.researchClosure).toBe('token_reserve');
 expect(result.calls).toBe(1);expect(result.semanticAudits).toBe(1);
 expect(result.report.certainty).toBe('hipotesis');
 expect(result.stages?.some(stage=>stage.stage==='finalize'&&stage.outcome==='blocked')).toBe(true);
});
it('does not execute a tool requested after the forced closing phase',async()=>{
 const agent=fake([read,read]);
 await expect(investigateWithCodex(ticket,source,{...options,maxTokens:60000,maxResearchTools:1},agent.factory)).rejects.toMatchObject({code:'codex_closing_protocol',usageIncomplete:false});
 expect(agent.run).toHaveBeenCalledTimes(2);
});
it('gives the exact invalid citation and verified ranges to the single repair',async()=>{
 const invalid={...report,evidence:[{...report.evidence[0],end:3}]};
 const agent=fake([read,step('report',{report:invalid}),step('report',{report}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.report.validationStatus).toBe('complete');
 expect(agent.run.mock.calls[2][0]).toContain('unread_citation_0');
 expect(agent.run.mock.calls[2][0]).toContain('"ranges":[[1,2]]');
});
it('preserves rejected evidence diagnostics without publishing it as an approved report',async()=>{
 const invalid={...report,evidence:[{...report.evidence[0],end:3}]};
 const agent=fake([read,step('report',{report:invalid}),step('report',{report:invalid})]);
 await expect(investigateWithCodex(ticket,source,options,agent.factory)).rejects.toMatchObject({code:'codex_provenance',provenanceIssues:['unread_citation_0'],rejectedDraft:invalid,allowedReads:[{path:'server/example.ts',ranges:[[1,2]]}]});
});
it('explains when missing information requires the clarify action',async()=>{
 const agent=fake([step('report',{report:{...report,certainty:'falta_informacion',evidence:[]}}),step('clarify',{question:'¿Qué mensaje exacto apareció al cerrar la caja?'}),questionApproved]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.clarification).toBeDefined();expect(agent.run.mock.calls[1][0]).toContain('requires_clarify_action');
});
it('passes router grounding to the author and independent reviewer without spending a provider turn on navigation',async()=>{
 await mkdir(path.join(root,'client/src/pages'),{recursive:true});
 await writeFile(path.join(root,'client/src/App.tsx'),'const Example = lazy(() => import("@/pages/example"));\n<Route path="/example" component={Example} />');
 await writeFile(path.join(root,'client/src/pages/example.tsx'),'const difference = counted - expected;');
 const agent=fake([read,step('report',{report}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex({...ticket,page:'/example',actual:'El valor difference usa counted y expected'},source,{...options,groundScreen:true},agent.factory);
 expect(result.calls).toBe(1);expect(result.investigator?.providerTurns).toBe(3);
 expect(agent.run.mock.calls[0][0]).toContain('client/src/pages/example.tsx');
 expect(agent.run.mock.calls[0][0]).toContain('counted - expected');
 expect(agent.run.mock.calls[2][0]).toContain('"screen":{"page":"/example","file":"client/src/pages/example.tsx"}');
});
it('records the effective model when Responses reports it',async()=>{
 const agent=fake([read,step('report',{report}),{approved:true,issues:[]}]);const run=agent.run;
 const result=await investigateWithCodex(ticket,source,options,async()=>({session:()=>({run:async(...args:any[])=>({...await (run as any)(...args),model:'reported-model'})}),close:agent.close}));
 expect(result.investigator?.effectiveModel).toBe('reported-model');
});

it('reuses an exact successful read within one case without removing citation evidence or independent review',async()=>{
 const actualRead=vi.spyOn(source,'read');
 const agent=fake([read,read,step('read_code',{path:'server/example.ts',start:1,end:1}),step('report',{report}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 const repeated=String(agent.run.mock.calls[2][0]);
 expect(repeated).toContain('"alreadyRead":true');
 expect(repeated).toContain('"previousToolResult":1');
 expect(repeated).not.toContain('throw new Error');
 expect(actualRead.mock.calls.filter(args=>args[1]===1&&args[2]===2)).toHaveLength(1);
 expect(source.validates(report.evidence[0])).toBe(true);
 expect(result.semanticAudits).toBe(1);
 expect(agent.session).toHaveBeenCalledTimes(2);
 expect(String(agent.run.mock.calls[4][0])).toContain('Falta equivalencia');
});
it('does not reuse read results across separate investigations',async()=>{
 const actualRead=vi.spyOn(source,'read');
 for(let i=0;i<2;i++){
  const agent=fake([read,step('report',{report}),{approved:true,issues:[]}]);
  await investigateWithCodex(ticket,source,options,agent.factory);
  expect(String(agent.run.mock.calls[1][0])).not.toContain('"alreadyRead":true');
 }
 expect(actualRead.mock.calls.filter(args=>args[1]===1&&args[2]===2)).toHaveLength(2);
});
it('keeps error-origin evidence and actionable tests in both author and review contracts',async()=>{
 // This checks the instructions delivered to simulated sessions, not model reasoning quality.
 const agent=fake([read,step('report',{report}),{approved:true,issues:[]}]);
 await investigateWithCodex(ticket,source,options,agent.factory);
 const author=String(agent.run.mock.calls[0][0]),reviewer=String(agent.run.mock.calls[2][0]);
 expect(author).toContain('hasta cinco citas');
 expect(author).toContain('función que construye el error');
 expect(author).toContain('no se agreguen ingredientes');
 expect(author).toContain('no demuestra qué mensaje ni qué status');
 expect(reviewer).toContain('un handler que propaga e.message no demuestra');
 expect(reviewer).toContain('aceptá esa conclusión acotada');
});

it('grounds a screen named in the chat before the first model turn when page is empty',async()=>{
 await mkdir(path.join(root,'client/src/pages'),{recursive:true});
 await writeFile(path.join(root,'client/src/App.tsx'),'const Example = lazy(() => import("@/pages/example"));\n<Route path="/example" component={Example} />');
 await writeFile(path.join(root,'client/src/pages/example.tsx'),'const computed = counted - expected;');
 const agent=fake([read,step('report',{report}),{approved:true,issues:[]}]);
 await investigateWithCodex({...ticket,page:'',actual:'Estoy en /example; counted y expected.'},source,{...options,groundScreen:true},agent.factory);
 expect(agent.run.mock.calls[0][0]).toContain('counted - expected');
 expect(agent.run.mock.calls[0][0]).toContain('"resolved":true');
});
it('does not publish a redundant clarification and continues after independent rejection',async()=>{
 const ask=step('clarify',{question:'¿Todavía había espacio libre?'});
 const agent=fake([ask,{approved:false,reasonCode:'already_provided',explanation:'El mensaje ya dice que hay espacio libre.'},read,step('report',{report}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex({...ticket,actual:'Hay espacio libre.'},source,options,agent.factory);
 expect(result.clarification).toBeUndefined();expect(result.report.certainty).toBe('sustentado_en_codigo');
 expect(result.semanticAudits).toBe(2);expect(result.calls).toBe(1);
 expect(result.stages?.some(event=>event.stage==='audit'&&event.outcome==='rejected'&&event.clarificationCode==='already_provided')).toBe(true);
});
it('keeps the closure and evidence failure visible without turning a reading gap into an operator question',async()=>{
 const invalid={...report,certainty:'hipotesis',evidence:[{...report.evidence[0],end:99}]};
 const agent=fake([read,step('report',{report:invalid}),step('clarify',{question:'¿Todavía había espacio libre?'}),{approved:false,reasonCode:'code_or_reading_gap',explanation:'El cierre de lecturas no exige otro dato del operador.'},step('report',{report:{...report,certainty:'hipotesis'}}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex({...ticket,actual:'Hay espacio libre.'},source,{...options,maxResearchTools:1,maxTurns:16,maxTokens:100000},agent.factory);
 expect(result.clarification).toBeUndefined();expect(result.report.certainty).toBe('hipotesis');
 expect(result.researchClosure).toBe('tool_limit');expect(result.semanticAudits).toBe(2);
 expect(result.stages?.some(event=>event.validationCode==='unread_citation')).toBe(true);
});
it('requires an approved clarification review before returning a necessary question',async()=>{
 const agent=fake([step('clarify',{question:'¿Cuál fue el mensaje exacto?'}),questionApproved]);
 const result=await investigateWithCodex(ticket,source,options,agent.factory);
 expect(result.clarification?.questions).toEqual(['¿Cuál fue el mensaje exacto?']);
 expect(result.semanticAudits).toBe(1);expect(agent.session).toHaveBeenCalledTimes(2);
});
it('rejects a contradictory clarification approval instead of publishing the question',async()=>{
 const agent=fake([step('clarify',{question:'¿Cuál fue el mensaje exacto?'}),{approved:true,reasonCode:'already_provided',explanation:'Dato ya informado.'}]);
 await expect(investigateWithCodex(ticket,source,options,agent.factory)).rejects.toMatchObject({code:'codex_review_protocol'});
});
it('stops after two rejected clarification candidates and never publishes either',async()=>{
 const ask=step('clarify',{question:'¿Todavía había espacio libre?'}),reject={approved:false,reasonCode:'already_provided',explanation:'Dato aportado.'};
 const agent=fake([ask,reject,ask,reject]);
 await expect(investigateWithCodex(ticket,source,options,agent.factory)).rejects.toMatchObject({code:'codex_clarification_rejected',semanticAudits:2});
 expect(agent.run).toHaveBeenCalledTimes(4);
});

it('calibrates reservations from measured serialized Responses input while retaining the closing review',async()=>{
 await writeFile(path.join(root,'server/example.ts'),Array.from({length:60},(_,i)=>`// ${i}: `+'x'.repeat(990)).join('\n'));
 const sequence=[...Array.from({length:4},(_,i)=>step('read_code',{path:'server/example.ts',start:i*14+1,end:(i+1)*14})),step('report',{report:{...report,certainty:'hipotesis'}}),{approved:true,issues:[],causalFit:causalFit(ticket.actual)}];
 const sessions:any[]=[];
 const factory=async()=>({session:()=>{
  const history:any[]=[];
  const session={requestChars:(prompt:string,schema:unknown)=>JSON.stringify({input:[...history,{role:'user',content:prompt}],schema}).length,
   run:async(prompt:string,schema:unknown)=>{
    const chars=session.requestChars(prompt,schema),value=sequence.shift();if(!value)throw Error('Unexpected provider turn');
    const text=JSON.stringify(value);history.push({role:'user',content:prompt},{role:'assistant',content:text});
    return {text,usage:{input:Math.ceil(chars/8),cachedInput:0,output:100}};
   }};
  sessions.push(session);return session;
 },close:async()=>{}});
 const result=await investigateWithCodex(ticket,source,{...options,maxResearchTools:10,maxTurns:16,maxTokens:100000,maxContextChars:120000},factory);
 expect(result.calls).toBe(4);expect(result.semanticAudits).toBe(1);expect(result.tokens).toBeLessThan(100000);
 expect(sessions).toHaveLength(2);
});
it('checks actual reported usage even when a preview estimate is small',async()=>{
 const run=vi.fn(async()=>({text:JSON.stringify(read),usage:{input:100001,cachedInput:0,output:1}}));
 const factory=async()=>({session:()=>({requestChars:()=>10000,run}),close:async()=>{}});
 await expect(investigateWithCodex(ticket,source,{...options,maxTokens:100000},factory)).rejects.toMatchObject({code:'codex_budget',budgetReason:'reported_token_limit'});
 expect(run).toHaveBeenCalledTimes(1);
});

it('gives the reviewer server context omitted from the draft citations and repairs against it',async()=>{
 await mkdir(path.join(root,'client/src/pages'),{recursive:true});
 await writeFile(path.join(root,'client/src/App.tsx'),'const Example = lazy(() => import("@/pages/example"));\n<Route path="/example" component={Example} />');
 await writeFile(path.join(root,'client/src/pages/example.tsx'),'const saveMutation = useMutation({\nmutationFn: data => apiRequest("POST", "/api/records", data),\nonSuccess:()=>toast({title:"Registro creado"}),\n});');
 await writeFile(path.join(root,'server/routes.ts'),'import {repository} from "./store";\napp.post("/api/records",async(req,res)=>res.json(await repository.save(req.body)));');
 await writeFile(path.join(root,'server/store.ts'),'export class RecordStore {\n  async save(data) {\n    return {...data,assigned_by_server:true};\n  }\n}\nexport const repository = new RecordStore();');
 const draft={...report,summary:'El cliente no asigna el valor.',cause:'El payload no contiene el valor.',evidence:[{path:'client/src/pages/example.tsx',start:2,end:2,explanation:'Payload del cliente.'}]};
 const corrected={...report,summary:'El servidor ya asigna el valor.',cause:'La implementación del repositorio lo agrega.',evidence:[{path:'server/store.ts',start:3,end:3,explanation:'Asignación existente.'}]};
 const agent=fake([step('report',{report:draft}),{approved:false,issues:['La ausencia en el payload no demuestra ausencia de asignación en el servidor.']},step('report',{report:corrected}),{approved:true,issues:[]}]);
 const result=await investigateWithCodex({...ticket,page:'/example',title:'Registro creado',actual:'Registro creado pero no veo el valor.',expected:'Ver el valor.'},source,{...options,groundScreen:true,maxTokens:100000,maxTurns:16},agent.factory);
 expect(agent.run.mock.calls[0][0]).toContain('assigned_by_server');
 expect(agent.run.mock.calls[1][0]).toContain('assigned_by_server');
 expect(agent.run.mock.calls[1][0]).toContain('serverContext');
 expect(result.report.summary).toBe('El servidor ya asigna el valor.');
 expect(result.semanticAudits).toBe(2);expect(result.calls).toBe(0);
});
