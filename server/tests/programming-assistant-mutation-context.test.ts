import {afterEach,expect,it} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {CodeSource} from '../../services/programming-assistant/source';

let root:string;
afterEach(async()=>{if(root)await rm(root,{recursive:true,force:true});});
async function put(file:string,text:string){await mkdir(path.dirname(path.join(root,file)),{recursive:true});await writeFile(path.join(root,file),text);}
async function fixture(binding='export const repository = new RecordStore();'){
 root=await mkdtemp(path.join(tmpdir(),'support-mutation-context-'));
 await put('client/src/App.tsx','const Example = lazy(() => import("@/pages/example"));\n<Route path="/example" component={Example} />');
 await put('client/src/pages/example.tsx',[
  'const saveMutation = useMutation({',
  'mutationFn: data => apiRequest("POST", "/api/records", data),',
  'onSuccess: () => toast({title:"Registro creado"}),',
  '});',
  ...Array.from({length:90},()=> '// page markup'),
  'saveMutation.mutate({name:"synthetic"});',
 ].join('\n'));
 await put('server/routes.ts',[
  'import {repository as storage} from "./store";',
  'app.get("/api/records", (_req,res)=>res.json({read_only_marker:true}));',
  'app.post("/api/records", async (req,res)=>{',
  'const result = await storage.save(req.body);',
  'return res.json(result);',
  '});',
 ].join('\n'));
 await put('server/store.ts',[
  'import {assignValue} from "../shared/value";',
  'class OtherStore {',
  '  async save(data) { return {wrong_class_marker:true}; }',
  '}',
  'export class RecordStore {',
  '  async save(data) {',
  '    const assigned_by_server = assignValue(data);',
  '    return {...data,assigned_by_server};',
  '  }',
  '  async unrelated() { return "unrelated_method_marker"; }',
  '}',
  binding,
  'throw new Error("Source must never be imported or executed");',
 ].join('\n'));
 await put('shared/value.ts','export function assignValue(data) {\n  return "server_default_marker";\n}');
 await put('client/src/aaa.ts','export function assignValue() { return "wrong_module_marker"; }');
 return new CodeSource(root,'a'.repeat(40));
}
function reads(trace:any){return [...trace.handlers,...trace.dependencies.flatMap((x:any)=>[...x.definitions,...x.reexports]),...trace.memberDependencies.flatMap((x:any)=>x.readings)];}

it('follows the owning mutation through its HTTP method and imported repository before the first provider turn',async()=>{
 const source=await fixture();
 const context:any=await source.screenContext('/example','Registro creado pero no se ve el valor asignado.');
 expect(context.mutationRequests).toEqual([{method:'POST',endpoint:'/api/records'}]);
 expect(context.endpointContext).toHaveLength(1);
 const trace=context.endpointContext[0],text=JSON.stringify(trace);
 expect(text).toContain('assigned_by_server');expect(text).toContain('server_default_marker');
 expect(text).toContain('new RecordStore');
 expect(text).not.toContain('read_only_marker');expect(text).not.toContain('wrong_class_marker');
 expect(text).not.toContain('wrong_module_marker');expect(text).not.toContain('unrelated_method_marker');
 expect(trace.callers).toEqual([]);expect(trace.tests).toEqual([]);
 expect(reads(trace).every((read:any)=>source.validates(read))).toBe(true);
});

it('scopes an imported object member to its actual constructor instead of a same-named method elsewhere',async()=>{
 const source=await fixture();
 await put('server/aaa.ts','class Decoy {\n  async save(data) { return "wrong_file_marker"; }\n}');
 const trace:any=await source.traceEndpoint('/api/records',{method:'POST',includeTests:false});
 const member=trace.memberDependencies.find((x:any)=>x.receiver==='storage'&&x.member==='save');
 expect(member.resolved).toBe(true);
 expect(member.readings.some((read:any)=>read.path==='server/store.ts'&&read.content.includes('assigned_by_server'))).toBe(true);
 expect(JSON.stringify(trace)).not.toContain('wrong_file_marker');
 expect(JSON.stringify(trace)).not.toContain('wrong_class_marker');
 expect(reads(trace).every((read:any)=>source.validates(read))).toBe(true);
});

it('reports a conditional repository binding as unresolved without choosing an implementation',async()=>{
 const source=await fixture('export const repository = enabled ? new RecordStore() : new OtherStore();');
 const trace:any=await source.traceEndpoint('/api/records',{method:'POST',includeTests:false});
 const member=trace.memberDependencies.find((x:any)=>x.receiver==='storage');
 expect(member).toMatchObject({resolved:false,readings:[]});
 expect(JSON.stringify(trace)).not.toContain('assigned_by_server');
 expect(JSON.stringify(trace)).not.toContain('wrong_class_marker');
});

it('follows a named re-export alias without reverting to a same-named function in another file',async()=>{
 const source=await fixture();
 await put('shared/value.ts','export {assignDefault as assignValue} from "./defaults";');
 await put('shared/defaults.ts','export function assignDefault(data) {\n  return "reexported_default_marker";\n}');
 const trace:any=await source.traceEndpoint('/api/records',{method:'POST',includeTests:false});
 const dependency=trace.dependencies.find((item:any)=>item.symbol==='assignValue');
 expect(dependency.reexports[0]).toMatchObject({path:'shared/value.ts',start:1,end:1});
 expect(dependency.definitions[0].path).toBe('shared/defaults.ts');
 expect(JSON.stringify(trace)).toContain('reexported_default_marker');
 expect(JSON.stringify(trace)).not.toContain('wrong_module_marker');
 expect(reads(trace).every((read:any)=>source.validates(read))).toBe(true);
});

it('keeps a long repository method partial within the reading bounds',async()=>{
 const source=await fixture();
 await put('server/store.ts',['class RecordStore {','  async save(data) {',...Array.from({length:180},()=> '    const value = 1;'),'    return "beyond_reading_limit_marker";','  }','}','export const repository = new RecordStore();'].join('\n'));
 const trace:any=await source.traceEndpoint('/api/records',{method:'POST',includeTests:false,compact:true});
 expect(trace.partial).toBe(true);
 expect(JSON.stringify(trace)).not.toContain('beyond_reading_limit_marker');
 expect(reads(trace).every((read:any)=>read.end-read.start<160&&source.validates(read))).toBe(true);
});

it('does not resolve a static method as an instance implementation',async()=>{
 const source=await fixture();
 await put('server/store.ts','class RecordStore {\n  static async save(data) { return "static_only_marker"; }\n}\nexport const repository = new RecordStore();');
 const trace:any=await source.traceEndpoint('/api/records',{method:'POST',includeTests:false});
 expect(trace.memberDependencies[0]).toMatchObject({resolved:false,reason:'member_not_instance',readings:[]});
 expect(JSON.stringify(trace)).not.toContain('static_only_marker');
});

it('does not pick one server request when the matched mutation has two possible endpoints',async()=>{
 const source=await fixture();
 await put('client/src/pages/example.tsx','const saveMutation = useMutation({\nmutationFn: data => data.kind ? apiRequest("POST", "/api/records", data) : apiRequest("POST", "/api/other", data),\nonSuccess:()=>toast({title:"Registro creado"}),\n});');
 const context:any=await source.screenContext('/example','Registro creado');
 expect(context.mutationRequests).toHaveLength(2);expect(context.endpointContext).toEqual([]);
 expect(context.mutationContextStatus).toBe('ambiguous_requests');
 expect(source.readRanges.has('server/routes.ts')).toBe(false);
});

it('keeps automatic member reads inside the authorized source catalog',async()=>{
 const source=await fixture();
 await put('server/secrets/store.ts','export class RecordStore {\n  async save(data) { return "private_material_marker"; }\n}\nexport const repository = new RecordStore();');
 await put('server/routes.ts','import {repository as storage} from "./secrets/store";\napp.post("/api/records", async (req,res)=>res.json(await storage.save(req.body)));');
 const trace:any=await source.traceEndpoint('/api/records',{method:'POST',includeTests:false});
 expect(trace.memberDependencies[0]).toMatchObject({resolved:false,readings:[]});
 expect(JSON.stringify(trace)).not.toContain('private_material_marker');
 expect(source.readRanges.has('server/secrets/store.ts')).toBe(false);
});
