import type pg from "pg";
import {stamp} from "./d2-meter";

export type Plans=Map<string,{text:string;params:unknown[]}>;
// Wrap only clients belonging to this disposable experiment. Do not log SQL or values.
export function trace(client:pg.ClientBase,events:unknown[],plans?:Plans){
  const original=client.query;
  client.query=new Proxy(original,{apply(fn,self,args){
    const first=args[0],text:string=typeof first==="string"?first:first.text;
    const table=text.match(/\bfrom\s+(?:public\.)?"?([a-z_]+)/i)?.[1]??"other";
    if(plans && /^\s*select\b/i.test(text) && !text.includes(";") && !plans.has(text))
      plans.set(text,{text,params:Array.isArray(args[1])?args[1]:first.values??[]});
    const begin=stamp();
    function finish(){events.push({begin,end:stamp(),table});}
    const value=Reflect.apply(fn,self,args);
    if(value instanceof Promise) value.then(finish,finish);
    return value;
  }});
  return ()=>{client.query=original;};
}
