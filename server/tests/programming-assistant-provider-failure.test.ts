import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {CodeSource} from '../../services/programming-assistant/source';
import {investigateWithCodex} from '../../services/programming-assistant/codex-investigator';
import {responsesTransport} from '../../services/programming-assistant/responses-transport';
import {meteredResponses} from '../../services/programming-assistant/metered-responses';
import {chatPrices} from '../../services/programming-assistant/chat-store';
import {safeSupportExecution} from '../../shared/programming-support-execution';

let root:string,source:CodeSource;
beforeEach(async()=>{root=await mkdtemp(path.join(tmpdir(),'support-provider-failure-'));await mkdir(path.join(root,'server'));await writeFile(path.join(root,'server/example.ts'),'export const active = true;');source=new CodeSource(root,'a'.repeat(40));});
afterEach(async()=>{await rm(root,{recursive:true,force:true});});
const usage={input_tokens:4500,output_tokens:2500,input_tokens_details:{cached_tokens:1000}};
const incomplete=()=>({id:'resp_synthetic',model:chatPrices.model,service_tier:'default',status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output_text:'',output:[{type:'reasoning'}],usage});
const completed=(text:string)=>({...incomplete(),status:'completed',incomplete_details:null,output_text:text,output:[{type:'message'}],usage:{input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:10}}});
const options={apiKey:'unused-synthetic',model:chatPrices.model,maxTurns:16,maxTokens:100000,maxContextChars:120000};
const ticket=()=>({version:source.version,title:'Consulta sintética',actual:'No veo el valor.',expected:'Ver el valor.',messages:[]}) as any;
function setup(replies:unknown[]){
 let serial=0;
 const store={reserve:vi.fn(async()=>`call-${++serial}`),settle:vi.fn(async()=>{}),uncertain:vi.fn(async()=>{})};
 const create=vi.fn(async(_body:any,_options:any)=>{if(!replies.length)throw Error('Unexpected extra provider request');const reply=replies.shift();if(reply instanceof Error)throw reply;return reply;});
 const count=vi.fn(async()=>({input_tokens:4500}));
 const client=meteredResponses(store,{responses:{create,inputTokens:{count}}} as any,'synthetic-case','synthetic-owner',chatPrices.model);
 const factory=async()=>responsesTransport(client as any,chatPrices.model);
 return {store,create,count,factory};
}

it('keeps known first-turn consumption and model when the provider reaches its output cap',async()=>{
 const f=setup([incomplete()]);
 const error=await investigateWithCodex(ticket(),source,options,f.factory).catch(error=>error);
 expect(error).toMatchObject({code:'codex_protocol',usageIncomplete:false,tokens:7000,calls:0,semanticAudits:0,knownUsage:{input:4500,output:2500,cachedInput:1000},investigator:{effectiveModel:chatPrices.model,providerTurns:1},providerFailure:{reason:'output_limit',status:'incomplete',incompleteReason:'max_output_tokens'}});
 expect(error.stages).toContainEqual(expect.objectContaining({stage:'research',outcome:'failed',tokens:7000,totalTokens:7000}));
 expect(f.store.settle).toHaveBeenCalledWith('call-1',4500,2500,1000,'resp_synthetic');
 expect(f.store.uncertain).not.toHaveBeenCalled();expect(f.create).toHaveBeenCalledTimes(1);expect(f.count).toHaveBeenCalledTimes(1);
 expect(f.create.mock.calls[0][0]).toMatchObject({model:chatPrices.model,max_output_tokens:2500,reasoning:{effort:'low'},tools:[],tool_choice:'none',store:false,stream:false});
});

it('adds consumption from a rejected provider reply exactly once after prior valid turns',async()=>{
 const read=JSON.stringify({action:'read_code',path:'server/example.ts',start:1,end:1,term:null,prefix:null,question:null,missing:null,report:null});
 const f=setup([completed(read),incomplete()]);
 const error=await investigateWithCodex(ticket(),source,options,f.factory).catch(error=>error);
 expect(error).toMatchObject({usageIncomplete:false,tokens:7120,calls:1,knownUsage:{input:4600,output:2520,cachedInput:1010},investigator:{providerTurns:2}});
 expect(error.stages.map((s:any)=>[s.outcome,s.tokens,s.totalTokens])).toEqual([['completed',120,120],['failed',7000,7120]]);
 expect(f.create).toHaveBeenCalledTimes(2);expect(f.store.settle).toHaveBeenCalledTimes(2);expect(f.store.uncertain).not.toHaveBeenCalled();
});

it('keeps consumption uncertain when the metering gate cannot verify provider usage',async()=>{
 const f=setup([{...incomplete(),usage:null}]);
 const error=await investigateWithCodex(ticket(),source,options,f.factory).catch(error=>error);
 expect(error).toMatchObject({usageIncomplete:true,tokens:0,knownUsage:{input:0,output:0,cachedInput:0}});
 expect(error.providerFailure).toBeUndefined();expect(f.store.settle).not.toHaveBeenCalled();expect(f.store.uncertain).toHaveBeenCalledTimes(1);expect(f.create).toHaveBeenCalledTimes(1);
});

it('still enforces the case token ceiling when a rejected reply has known usage',async()=>{
 const f=setup([{...incomplete(),usage:{input_tokens:99000,output_tokens:2500,input_tokens_details:{cached_tokens:0}}}]);
 const error=await investigateWithCodex(ticket(),source,options,f.factory).catch(error=>error);
 expect(error).toMatchObject({code:'codex_budget',budgetReason:'reported_token_limit',tokens:101500,usageIncomplete:false,providerFailure:{reason:'output_limit'}});
 expect(f.create).toHaveBeenCalledTimes(1);
});

it('records verified refusal consumption without treating the refusal as a diagnosis',async()=>{
 const refusal={...completed(''),output:[{type:'message',content:[{type:'refusal',refusal:'private provider wording'}]}]};
 const f=setup([refusal]);
 const error=await investigateWithCodex(ticket(),source,options,f.factory).catch(error=>error);
 expect(error).toMatchObject({code:'codex_protocol',usageIncomplete:false,tokens:120,providerFailure:{reason:'refusal',status:'completed'}});
 expect(JSON.stringify(error.providerFailure)).not.toContain('private provider wording');expect(error.report).toBeUndefined();expect(f.create).toHaveBeenCalledTimes(1);
});

it('keeps only allowlisted provider failure metadata for persistence',()=>{
 const run={revision:'a'.repeat(40),finishedAt:'2026-12-04T15:08:00Z',outcome:'failed',failureCode:'codex_protocol',tokens:7000,usageIncomplete:false,stages:[],providerFailure:{reason:'output_limit',status:'incomplete',incompleteReason:'max_output_tokens',model:chatPrices.model,usage:{input:4500,output:2500,cachedInput:1000},message:'private provider text',output:'private source material'}};
 const safe=safeSupportExecution(run) as any;
 expect(safe.providerFailure).toMatchObject({reason:'output_limit',status:'incomplete',usage:{input:4500,output:2500,cachedInput:1000}});
 expect(JSON.stringify(safe)).not.toContain('private');
 expect((safeSupportExecution({...run,providerFailure:{reason:'private provider text'}}) as any).providerFailure).toBeUndefined();
});
