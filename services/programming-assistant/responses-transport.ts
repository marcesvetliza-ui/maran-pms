import OpenAI from 'openai';
import type { ResponseCreateParamsNonStreaming, Response } from 'openai/resources/responses/responses';
import type { AgentTransport } from './codex-transport';
import {safeProviderFailure,safeProviderUsage,type ProviderFailure} from '../../shared/programming-support-provider';

export type ResponsesClient={responses:{create(body:ResponseCreateParamsNonStreaming,options:{signal:AbortSignal}):PromiseLike<Response>}};
/** No native tools, remote sessions, host authentication, or operational access. */
export function responsesTransport(client:ResponsesClient,model:string,onModel:(model:string)=>void=()=>{},maxContextChars=65000):AgentTransport {
  if(!model.trim())throw Error('Modelo explícito requerido');
  if(!Number.isInteger(maxContextChars)||maxContextChars<1000||maxContextChars>125000)throw Error('Límite de contexto inválido');
  return {
    session(){
      const history:Array<{role:'user'|'assistant';content:string}>=[];
      const request=(prompt:string,schema:unknown):ResponseCreateParamsNonStreaming=>({model,input:[...history,{role:'user' as const,content:prompt}],store:false,stream:false,tools:[],tool_choice:'none',
        max_output_tokens:2500,reasoning:{effort:'low'},text:{format:{type:'json_schema',name:'support_agent_step',schema:schema as Record<string,unknown>,strict:true}}});
      return {requestChars:(prompt,schema)=>JSON.stringify(request(prompt,schema)).length,async run(prompt,schema,signal){
        const input=[...history,{role:'user' as const,content:prompt}];
        if(input.reduce((n,item)=>n+item.content.length,0)>maxContextChars)throw Object.assign(Error('Contexto excedido'),{code:'codex_budget',budgetReason:'transport_context_limit'});
        const response=await client.responses.create(request(prompt,schema), {signal});
        const usage=safeProviderUsage(response?.usage?{input:response.usage.input_tokens,output:response.usage.output_tokens,cachedInput:response.usage.input_tokens_details?.cached_tokens}:undefined);
        const observed=safeProviderFailure({reason:'malformed_response',status:response?.status,incompleteReason:response?.incomplete_details?.reason,model:response?.model,usage})!;
        // A rejected answer can still have verified, billable usage. Attach only
        // these bounded facts; never return a partial answer or retry the call.
        const reject=(reason:ProviderFailure['reason']):never=>{throw Object.assign(Error('Respuesta del proveedor no utilizable'),{code:reason==='native_tool'?'codex_native_tool':'codex_protocol',providerFailure:{...observed,reason}});};
        if(observed.model)onModel(observed.model);
        if(!Array.isArray(response?.output))reject('malformed_response');
        // No tool output is executed, even if a provider unexpectedly returns it.
        if(response.output.some(item=>!['message','reasoning'].includes(item?.type)))reject('native_tool');
        if(response.status==='incomplete')reject(observed.incompleteReason==='max_output_tokens'?'output_limit':observed.incompleteReason==='content_filter'?'content_filter':'incomplete');
        if(response.status==='failed')reject('response_failed');
        if(response.status!=='completed')reject('invalid_status');
        if(response.output.some(item=>item.type==='message'&&Array.isArray(item.content)&&item.content.some(part=>part.type==='refusal')))reject('refusal');
        if(typeof response.output_text!=='string'||!response.output_text.trim())reject('empty_output');
        if(response.output_text.length>40000)reject('output_too_long');
        if(!response.usage)reject('missing_usage');
        if(!usage)return reject('invalid_usage');
        if(!observed.model)reject('missing_model');
        history.push({role:'user',content:prompt},{role:'assistant',content:response.output_text});
        return {text:response.output_text,model:observed.model,usage};
      }};
    },
    async close(){},
  };
}
export function createResponsesTransport(apiKey:string,model:string,onModel?:(model:string)=>void,maxContextChars?:number) {
  if(!apiKey.trim())throw Error('Clave requerida');
  return responsesTransport(new OpenAI({apiKey,maxRetries:0,timeout:60000}),model,onModel,maxContextChars);
}
