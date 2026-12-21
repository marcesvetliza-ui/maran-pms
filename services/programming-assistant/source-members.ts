import path from 'node:path';

const identifier='[A-Za-z_$][\\w$]*';
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export type LiteralImport={local:string;original:string;file?:string;start:number;end:number};

/** Resolve only catalogued local modules; never resolve packages or fetch imports. */
function literalBindings(kind:'import'|'export',from:string,text:string,files:readonly string[]):LiteralImport[]{
 const result:LiteralImport[]=[];
 for(const match of text.matchAll(new RegExp(`^[\\t ]*${kind}\\s*\\{([^}]+)\\}\\s*from\\s*['"]([^'"]+)['"]`,'gm'))){
  const specifier=match[2];
  const base=specifier.startsWith('.')?path.posix.normalize(path.posix.join(path.posix.dirname(from),specifier)):
   specifier.startsWith('@shared/')?'shared/'+specifier.slice(8):specifier.startsWith('@/')?'client/src/'+specifier.slice(2):undefined;
  const candidates=base?[base,base+'.ts',base+'.tsx',base+'/index.ts',base+'/index.tsx'].filter(file=>files.includes(file)):[];
  const start=text.slice(0,match.index).split('\n').length,end=start+(match[0].match(/\n/g)||[]).length;
  for(const part of match[1].split(',')){
   if(/^\s*type\b/.test(part))continue;
   const names=part.trim().match(new RegExp(`^(${identifier})(?:\\s+as\\s+(${identifier}))?$`));
   if(names)result.push({original:names[1],local:names[2]||names[1],file:candidates.length===1?candidates[0]:undefined,start,end});
  }
 }
 return result;
}
export const literalImports=(from:string,text:string,files:readonly string[])=>literalBindings('import',from,text,files);
export const literalReexports=(from:string,text:string,files:readonly string[])=>literalBindings('export',from,text,files);

export type MemberRange={resolved:false;reason:string}|{resolved:true;bindingLine:number;classLine:number;start:number;end:number};
/** Conservative navigation for `export const x = new LocalClass()`.
 * Conditional/factory bindings, inline classes and ambiguous members stay unresolved.
 * Indentation bounds a candidate reading; this is not runtime dispatch evidence. */
export function literalMemberRange(text:string,exported:string,member:string,maxLines:number):MemberRange{
 const lines=text.split('\n');
 const binding=new RegExp(`^\\s*export\\s+const\\s+${escape(exported)}(?:\\s*:[^=;\\n]+)?\\s*=\\s*new\\s+(${identifier})\\s*\\([^;\\n]*\\)\\s*;?\\s*$`);
 const bindings=lines.flatMap((line,index)=>{const match=line.match(binding);return match?[{index,className:match[1]}]:[];});
 if(bindings.length!==1)return {resolved:false,reason:'binding_not_literal'};
 const selected=bindings[0],declaration=new RegExp(`^(\\s*)(?:export\\s+)?(?:default\\s+)?class\\s+${escape(selected.className)}\\b[^{};]*\\{\\s*$`);
 const classes=lines.flatMap((line,index)=>{const match=line.match(declaration);return match?[{index,indent:match[1].length}]:[];});
 if(classes.length!==1)return {resolved:false,reason:'constructor_not_local'};
 const owner=classes[0];
 const classEnd=lines.findIndex((line,index)=>index>owner.index&&line.match(/^\s*/)?.[0].length===owner.indent&&/^\s*}\s*;?\s*$/.test(line));
 if(classEnd<0)return {resolved:false,reason:'class_boundary_not_found'};
 const method=new RegExp(`^(\\s*)(?:(?:public|private|protected|override|static|async)\\s+)*(${identifier})\\s*(?:<[^>\\n]{1,120}>)?\\s*\\(`);
 const declarations=lines.slice(owner.index+1,classEnd).flatMap((line,index)=>{
  const match=line.match(method);
  if(!match||match[1].length<=owner.indent||/;\s*$/.test(line)||['if','for','while','switch','catch','return'].includes(match[2]))return [];
  return [{index:index+owner.index+1,indent:match[1].length,name:match[2]}];
 });
 const indent=Math.min(...declarations.map(item=>item.indent));
 const candidates=declarations.filter(item=>item.indent===indent&&item.name===member);
 if(candidates.length!==1)return {resolved:false,reason:'member_not_unique'};
 const found=candidates[0],next=declarations.find(item=>item.index>found.index&&item.indent===indent)?.index??classEnd;
 if(/\bstatic\b/.test(lines[found.index].slice(0,lines[found.index].indexOf('('))))return {resolved:false,reason:'member_not_instance'};
 return {resolved:true,bindingLine:selected.index+1,classLine:owner.index+1,start:found.index+1,end:Math.min(found.index+maxLines,next)};
}
