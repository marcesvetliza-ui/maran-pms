import { readdir, realpath, readFile } from "node:fs/promises";
import path from "node:path";
import {literalImports,literalReexports,literalMemberRange} from './source-members';
// This service exposes code inspection only. No shell, imports, tests or database tools.
const roots = ["server", "client/src", "shared", "docs"];
// Investigator tests verify code discovery, not the behavior of hotel operations.
const investigatorTest = (p:string) => /programming-(?:assistant|diagnosis|support)/.test(path.basename(p));
const allowed = (p: string) =>
  !p
    .split("/")
    .some(
      (v) =>
        v.startsWith(".") ||
        /^(node_modules|dist|attached_assets|certs|secrets)$/i.test(v),
    ) &&
  /\.(ts|tsx|md|json)$/.test(p) &&
  !/(credential|secret|backup|snapshot|dump)/i.test(path.basename(p));
export class CodeSource {
  private manifest?: string[];
  public readRanges = new Map<string, Array<[number, number]>>();
  public searches: string[] = [];
  constructor(
    readonly root: string,
    readonly version: string,
  ) {}
  async files() {
    if (this.manifest) return this.manifest;
    const result: string[] = [];
    const walk = async (rel: string) => {
      const entries = await readdir(path.join(this.root, rel), {
        withFileTypes: true,
      }).catch(() => []);
      for (const e of entries) {
        if (
          e.isSymbolicLink() ||
          e.name.startsWith(".") ||
          /^(node_modules|dist|certs)$/.test(e.name)
        )
          continue;
        const p = `${rel}/${e.name}`;
        if (e.isDirectory()) await walk(p);
        else if (e.isFile() && allowed(p)) result.push(p);
      }
    };
    for (const r of roots) await walk(r);
    if (result.length > 10000)
      throw new Error("El catálogo de código excede el límite del piloto.");
    return (this.manifest = result.sort());
  }
  private async content(rel: string) {
    if (!(await this.files()).includes(rel))
      throw new Error("Archivo fuera del catálogo autorizado.");
    const abs = await realpath(path.join(this.root, rel));
    const root = await realpath(this.root);
    if (!abs.startsWith(root + path.sep))
      throw new Error("Ruta fuera del código autorizado.");
    const content = await readFile(abs, "utf8");
    if (content.length > 1200000) throw new Error("Archivo demasiado grande.");
    // Do not transmit accidentally committed key material or common credential literals.
    return content
      .replace(
        /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
        (m) => "[CLAVE OMITIDA]" + "\n".repeat((m.match(/\n/g) || []).length),
      )
      .replace(
        /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
        "[TOKEN OMITIDO]",
      )
      .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/g, "[CONEXIÓN OMITIDA]");
  }
  async read(rel: string, start = 1, end = start + 119) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < start ||
      end - start >= 160
    )
      throw new Error("Rango inválido: máximo 160 líneas.");
    const lines = (await this.content(rel)).split("\n");
    if (start > lines.length) throw new Error("Línea fuera del archivo.");
    end = Math.min(end, lines.length);
    const selected: string[] = [];
    let length = 0;
    for (let i = start - 1; i < end; i++) {
      const line = `${i + 1}: ${lines[i]}`;
      if (length + line.length + 1 > 16000) break;
      selected.push(line);
      length += line.length + 1;
    }
    if (!selected.length)
      throw new Error("Línea demasiado extensa para inspeccionar.");
    end = start + selected.length - 1;
    const list = this.readRanges.get(rel) || [];
    if(!list.some(([a,b])=>a===start && b===end))list.push([start, end]);
    this.readRanges.set(rel, list);
    return { path: rel, start, end, content: selected.join("\n") };
  }
  /** Literal app/router registrations only; never executes the module. */
  async routeAt(ref:{path:string;start:number;end:number}) {
    const text=await this.content(ref.path);
    const routes=[...text.matchAll(/^[\t ]*(?:app|router)\s*\.\s*(get|post|patch|put|delete)\s*\(\s*(['"`])(\/api\/[^'"`\r\n]+)\2/gm)].map(match=>({method:match[1].toUpperCase(),endpoint:match[3],line:text.slice(0,match.index).split("\n").length}));
    const index=routes.findLastIndex(route=>route.line<=ref.start);
    if(index<0)return null;
    const route=routes[index];
    const declaration=await this.read(ref.path,route.line,route.line);
    return {...route,containsRange:!routes[index+1] || ref.end<routes[index+1].line,declaration};
  }
  /** Resolve the reported URL through the real router before selecting a page.
   * Ranking only locates a reading; it never establishes a cause. */
  async screenContext(page:string,caseText:string) {
    const pathname=page.split('?')[0];
    if(!/^\/[A-Za-z0-9_/-]{1,200}$/.test(pathname))return {resolved:false,reason:'unsupported_page',readings:[],endpoints:[]};
    const files=await this.files(),router='client/src/App.tsx';
    if(!files.includes(router))return {resolved:false,reason:'router_not_found',readings:[],endpoints:[]};
    const app=await this.content(router);
    const routes=[...app.matchAll(/<Route\b[^>]*\bpath=["']([^"']+)["'][\s\S]*?(?:\/>|<\/Route>)/g)];
    const route=routes.find(match=>match[1]===pathname);
    if(!route)return {resolved:false,reason:'route_not_found',readings:[],endpoints:[]};
    const imports=[...app.matchAll(/\bconst\s+(\w+)\s*=\s*lazy\(\s*\(\)\s*=>\s*import\(["'](@\/[^"']+)["']\)/g)];
    const candidates=imports.filter(match=>new RegExp(`\\b${match[1]}\\b`).test(route[0]))
      .map(match=>({match,file:'client/src/'+match[2].slice(2)+'.tsx'}))
      .filter(item=>item.file.startsWith('client/src/pages/')&&files.includes(item.file));
    if(candidates.length!==1)return {resolved:false,reason:'ambiguous_component',readings:[],endpoints:[]};
    const {file,match}=candidates[0],lines=(await this.content(file)).split('\n'),text=caseText.toLowerCase().slice(0,12000);
    const stop=new Set(['para','como','desde','hasta','sobre','esta','este','esto','cuando','donde','muestra','sistema','todavia','operador','pantalla','investigar','puede','hacer','tiene','debe','tener','pero','porque','entre','solo']);
    const terms=[...new Set(text.match(/[\p{L}]{4,}/gu)||[])].filter(term=>!stop.has(term)).slice(0,60);
    const frequency=new Map(terms.map(term=>[term,lines.filter(line=>line.toLowerCase().includes(term)).length]));
    const ranked=lines.map((line,index)=>{
      const lower=line.toLowerCase();
      let score=terms.reduce((total,term)=>total+(lower.includes(term)?1/(1+Math.log(1+(frequency.get(term)||0))):0),0);
      const exact=[...line.matchAll(/["']([^"'\n]{10,120})["']/g)].some(value=>text.includes(value[1].toLowerCase()));
      if(exact)score+=100;
      if(score>0&&/\b(?:const|let|throw|catch|function)\b/.test(line))score+=0.5;
      if(score>0&&/\b(?:const|let)\b[^=]*=[^;]*\s[-+]\s/.test(line))score+=2;
      return {line:index+1,score};
    }).filter(item=>item.score>0).sort((a,b)=>b.score-a.score||a.line-b.line);
    const readings=[];
    const mutationRequests:Array<{method:string;endpoint:string}>=[];
    const routeLine=app.slice(0,route.index).split('\n').length,importLine=app.slice(0,match.index).split('\n').length;
    readings.push(await this.read(router,routeLine,routeLine));
    readings.push(await this.read(router,importLine,importLine));
    if(ranked.length){
      const anchor=ranked[0].line,start=Math.max(1,anchor-25);
      const seed=await this.read(file,start,Math.min(lines.length,anchor+15));
      readings.push(seed);
      // A success callback shows the request result, while a distant button can
      // prepare its payload. Follow the owning mutation within this same page;
      // these are source locations, never evidence that an action was executed.
      const preceding=lines.slice(seed.start-1,anchor).join('\n');
      const owningMutation=[...preceding.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*useMutation\b/g)].at(-1);
      const owner=owningMutation?.[1];
      if(owner){
        const mutationText=preceding.slice(owningMutation!.index);
        for(const request of mutationText.matchAll(/\bapiRequest\s*\(\s*['"](POST|PUT|PATCH|DELETE)['"]\s*,\s*['"](\/api\/[A-Za-z0-9_/:.-]{1,180})['"]/g)){
          if(!mutationRequests.some(item=>item.method===request[1]&&item.endpoint===request[2]))mutationRequests.push({method:request[1],endpoint:request[2]});
        }
        const escaped=owner.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        const invocation=new RegExp(`\\b${escaped}\\s*\\.\\s*mutate(?:Async)?\\s*\\(`);
        let followed=0;
        for(let index=0;index<lines.length&&followed<2;index++){
          const line=index+1;
          if(!invocation.test(lines[index])||readings.some(ref=>ref.path===file&&ref.start<=line&&ref.end>=line))continue;
          readings.push(await this.read(file,Math.max(1,line-35),Math.min(lines.length,line+15)));
          followed++;
        }
      }
    }
    const endpoints=[...new Set(readings.filter(item=>item.path===file).flatMap(item=>[...item.content.matchAll(/["'`](\/api\/[A-Za-z0-9_/:.-]+)["'`]/g)].map(value=>value[1])))].slice(0,5);
    const endpointContext=[];
    if(mutationRequests.length===1)endpointContext.push(await this.traceEndpoint(mutationRequests[0].endpoint,{method:mutationRequests[0].method,includeTests:false,includeCallers:false,compact:true}));
    return {resolved:true,page:pathname,file,readings,endpoints,mutationRequests,endpointContext,
      mutationContextStatus:mutationRequests.length>1?'ambiguous_requests':mutationRequests.length===1?'traced':'not_detected',
      guidance:'La ruta prueba qué pantalla corresponde; los fragmentos son ubicaciones candidatas, no una causa. Para una mutación literal y única se incluyen handler y dependencias del servidor, sin ejecutar peticiones. Los miembros de objetos sólo se siguen cuando el import y su constructor local son explícitos; las resoluciones parciales no prueban comportamiento en ejecución. Comparar cliente y servidor antes de inferir una ausencia desde el payload. Continuar cuerpos parciales con read_code, trace_endpoint e inspect_symbol. Los resultados de búsqueda no equivalen a lecturas.'};
  }
  /** Only locally registered page paths; never fetches a URL supplied in chat. */
  async screenContextFromText(text:string):Promise<Awaited<ReturnType<CodeSource['screenContext']>>> {
    const router='client/src/App.tsx';
    if(!(await this.files()).includes(router))return {resolved:false,reason:'router_not_found',readings:[],endpoints:[]};
    const app=await this.content(router);
    const registered=new Set([...app.matchAll(/<Route\b[^>]*\bpath=["']([^"']+)["']/g)].map(match=>match[1]));
    const paths=[...new Set((text.slice(0,12000).match(/\/[A-Za-z][A-Za-z0-9_/-]{0,199}(?=[^A-Za-z0-9_/%-]|$)/g)||[]).filter(value=>registered.has(value)))];
    if(paths.length!==1)return {resolved:false,reason:paths.length?'ambiguous_reported_pages':'reported_page_not_found',readings:[],endpoints:[]};
    return this.screenContext(paths[0],text);
  }
  async findFiles(term: string, prefix = "") {
    if (typeof term !== "string" || term.trim().length < 3 || term.length > 120)
      throw new Error("Nombre entre 3 y 120 caracteres.");
    const needle = term.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!needle) throw new Error("Nombre inválido.");
    const files = (await this.files()).filter(
      (p) =>
        (!prefix || p.startsWith(prefix)) &&
        p
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")
          .includes(needle),
    );
    return { files: files.slice(0, 60), limited: files.length > 60 };
  }
  async inspectSymbol(symbol: string, limits:{maxDefinitions:number;maxTests:number;lines:number;file?:string}={maxDefinitions:3,maxTests:2,lines:140}) {
    if (typeof symbol !== "string" || !/^[A-Za-z_$][\w$]{2,79}$/.test(symbol)) throw new Error("Símbolo inválido.");
    let scopedFile=limits.file,definitionSymbol=symbol;
    const reexports:Awaited<ReturnType<CodeSource['read']>>[]=[],catalog=await this.files(),visited=new Set<string>();
    // Follow at most two explicit re-exports; never fall back to a same-named
    // declaration in an unrelated module when a scoped lookup cannot resolve.
    for(let hop=0;scopedFile&&hop<2;hop++){
      const key=scopedFile+':'+definitionSymbol;if(visited.has(key))break;visited.add(key);
      const bindings=literalReexports(scopedFile,await this.content(scopedFile),catalog).filter(item=>item.local===definitionSymbol);
      if(bindings.length!==1||!bindings[0].file)break;
      const binding=bindings[0];reexports.push(await this.read(scopedFile,binding.start,Math.min(binding.end,binding.start+9)));
      scopedFile=binding.file;definitionSymbol=binding.original;
    }
    const escaped=definitionSymbol.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const definition=new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:(?:private|protected|public)\\s+)?(?:async\\s+)?(?:function\\s+${escaped}\\b|(?:const|let|class)\\s+${escaped}\\b|${escaped}\\s*\\()`);
    const occurrence=new RegExp(`\\b${escaped}\\b`);
    const definitions: Awaited<ReturnType<CodeSource["read"]>>[]=[];
    const tests: Awaited<ReturnType<CodeSource["read"]>>[]=[];
    for (const file of catalog.filter(f=>/\.(ts|tsx)$/.test(f)&&(!scopedFile||f===scopedFile))) {
      const isTest=file.includes("/tests/") || file.includes(".test.");
      if(isTest && investigatorTest(file)) continue;
      if (isTest && tests.length>=limits.maxTests) continue;
      if (!isTest && definitions.length>=limits.maxDefinitions) continue;
      const lines=(await this.content(file)).split("\n");
      const index=lines.findIndex(line=>{
        if(isTest)return occurrence.test(line);
        if(!definition.test(line))return false;
        // A plain invocation ending in ; is not a method declaration. Without
        // this guard an earlier caller evicts the actual exported definition.
        const declaration=/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|class)\s+/.test(line);
        return declaration || !/;\s*$/.test(line);
      });
      if(index<0) continue;
      const start=Math.max(1,index+1-3);
      // A short function must not drag in the next unrelated operation.
      const indent = lines[index].match(/^\s*/)?.[0].length || 0;
      const following = isTest ? -1 : lines.findIndex((line, i) => i > index && (line.match(/^\s*/)?.[0].length || 0) <= indent && /^\s*(?:export\s+)?(?:(?:private|protected|public)\s+)?(?:async\s+)?(?:(?:function|class|const|let)\s+[A-Za-z_$]|[A-Za-z_$][\w$]*\s*\()/.test(line));
      const end = Math.min(start + limits.lines - 1, following < 0 ? lines.length : following);
      (isTest?tests:definitions).push(await this.read(file,start,end));
    }
    this.searches.push(`symbol:${symbol}`);
    return {symbol,definitions,tests,reexports,partial:true,
      guidance:"Fragmentos leídos, no funciones ejecutadas. Si no termina el cuerpo, continuar con read_code. Los tests sin mención literal del símbolo no están incluidos: buscar también por endpoint y comportamiento."};
  }
  async traceEndpoint(endpoint: string, options: { includeTests?: boolean; method?: string;includeCallers?:boolean;compact?:boolean } = {}) {
    if(typeof endpoint!=="string" || !/^\/api\/[A-Za-z0-9_/:.-]{1,180}$/.test(endpoint)) throw new Error("Endpoint inválido.");
    const escaped=endpoint.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const method = options.method?.toUpperCase();
    if (method && !["GET","POST","PUT","PATCH","DELETE"].includes(method)) throw new Error("Método inválido.");
    const route=new RegExp(`\\b(?:app|router)\\.${method ? method.toLowerCase() : "(?:get|post|put|patch|delete)"}\\s*\\(\\s*['\"]${escaped}['\"]`);
    const nextRoute=/\b(?:app|router)\.(?:get|post|put|patch|delete)\s*\(/;
    const callers:Awaited<ReturnType<CodeSource["read"]>>[]=[];
    const handlers:Awaited<ReturnType<CodeSource["read"]>>[]=[];
    const dependencies:Awaited<ReturnType<CodeSource["inspectSymbol"]>>[]=[];
    const memberDependencies:Array<{receiver:string;member:string;resolved:boolean;reason?:string;readings:Awaited<ReturnType<CodeSource['read']>>[]}>=[];
    const tests:Awaited<ReturnType<CodeSource["read"]>>[]=[];
    const symbols=new Map<string,{symbol:string;file:string}>();
    const catalog=await this.files(),definitionLines=options.compact?48:80;
    for(const file of catalog.filter(f=>f.startsWith("server/") && /\.tsx?$/.test(f))){
      const text=await this.content(file),lines=text.split("\n");
      if(file.includes("/tests/")){
        if(options.includeTests === false || investigatorTest(file))continue;
        const index=lines.findIndex(line=>line.includes(endpoint));
        if(index>=0 && tests.length<1){const start=Math.max(1,index-8);tests.push(await this.read(file,start,start+59));}
        continue;
      }
      if(handlers.length>=1)continue;
      const index=lines.findIndex(line=>route.test(line));
      if(index<0)continue;
      const following=lines.findIndex((line,i)=>i>index && nextRoute.test(line));
      const end=Math.min(index+(method&&!options.compact ? 280 : 80),following<0?lines.length:following);
      const routeReads: Awaited<ReturnType<CodeSource["read"]>>[]=[];
      for(let start=index+1;start<=end;){
        const read=await this.read(file,start,Math.min(start+139,end));
        routeReads.push(read);handlers.push(read);start=read.end+1;
      }
      const handler={content:routeReads.map(read=>read.content).join("\n")};
      for(const binding of literalImports(file,text,catalog)){
        const escapedLocal=binding.local.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
        if(binding.file&&/^[A-Za-z_$][\w$]{2,79}$/.test(binding.original)&&new RegExp(`\\b${escapedLocal}\\s*\\(`).test(handler.content))symbols.set(binding.file+':'+binding.original,{symbol:binding.original,file:binding.file});
        if(memberDependencies.length>=4)continue;
        const members=[...new Set([...handler.content.matchAll(new RegExp(`\\b${escapedLocal}\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`,'g'))].map(match=>match[1]))].slice(0,2);
        for(const member of members){
          if(memberDependencies.length>=4)break;
          const memberText=binding.file?await this.content(binding.file):'';
          const location=binding.file?literalMemberRange(memberText,binding.original,member,definitionLines):{resolved:false as const,reason:'module_outside_catalog'};
          const memberReads:Awaited<ReturnType<CodeSource['read']>>[]=[];
          if(location.resolved){
            memberReads.push(await this.read(file,binding.start,Math.min(binding.end,binding.start+9)));
            memberReads.push(await this.read(binding.file!,location.bindingLine,location.bindingLine));
            memberReads.push(await this.read(binding.file!,location.classLine,location.classLine));
            const definition=await this.read(binding.file!,location.start,location.end);memberReads.push(definition);
            for(const imported of literalImports(binding.file!,memberText,catalog)){
              const local=imported.local.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
              if(imported.file&&/^[A-Za-z_$][\w$]{2,79}$/.test(imported.original)&&new RegExp(`\\b${local}\\s*\\(`).test(definition.content))symbols.set(imported.file+':'+imported.original,{symbol:imported.original,file:imported.file});
            }
          }
          memberDependencies.push({receiver:binding.local,member,resolved:location.resolved,...(!location.resolved?{reason:location.reason}:{}),readings:memberReads});
        }
      }
    }
    for(const file of (options.includeCallers===false?[]:catalog).filter(f=>f.startsWith("client/src/") && /\.tsx?$/.test(f) && !f.includes(".test."))) {
      if(callers.length>=2)break;
      const lines=(await this.content(file)).split("\n");
      const canonical=(value:string)=>value.split("?")[0].replace(/\$\{[^}]+\}/g,":id").replace(/:[A-Za-z_][\w]*/g,":id");
      const index=lines.findIndex((line,i)=>{
        const urls=[...line.matchAll(/['"`](\/api\/[^'"`\n]{1,300})['"`]/g)].map(match=>match[1]);
        if(!urls.some(url=>canonical(url)===canonical(endpoint)))return false;
        return !method || lines.slice(Math.max(0,i-3),i+4).join("\n").includes(`"${method}"`) || lines.slice(Math.max(0,i-3),i+4).join("\n").includes(`'${method}'`);
      });
      if(index>=0){const start=Math.max(1,index+1-12);callers.push(await this.read(file,start,start+69));}
    }
    for(const item of [...symbols.values()].slice(0,options.compact?3:4))dependencies.push(await this.inspectSymbol(item.symbol,{maxDefinitions:1,maxTests:0,lines:definitionLines,file:item.file}));
    const extra=new Map<string,{symbol:string;file:string}>();
    for(const dependency of dependencies)for(const definition of dependency.definitions){
      const text=await this.content(definition.path);
      for(const imported of literalImports(definition.path,text,catalog)){
        if(!imported.file||!/^[A-Za-z_$][\w$]{2,79}$/.test(imported.original))continue;
        const key=imported.file+':'+imported.original;
        if(symbols.has(key))continue;
        const escapedLocal=imported.local.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
        if(new RegExp(`\\b${escapedLocal}\\s*\\(`).test(definition.content))extra.set(key,{symbol:imported.original,file:imported.file});
      }
    }
    for(const item of [...extra.values()].slice(0,2))dependencies.push(await this.inspectSymbol(item.symbol,{maxDefinitions:1,maxTests:0,lines:definitionLines,file:item.file}));
    return {endpoint,method,callers,handlers,dependencies,memberDependencies,tests,partial:true,guidance:"Fragmentos realmente leídos. Los imports acotan las dependencias a su módulo local; un miembro no resuelto no demuestra ausencia de implementación. Continuar cuerpos parciales con read_code; no ejecutar ni inferir ausencia de otros tests."};
  }
  async search(term: string, prefix = "") {
    if (typeof term !== "string" || term.trim().length < 3 || term.length > 120)
      throw new Error("Búsqueda entre 3 y 120 caracteres.");
    const priority = (p: string) =>
      p.startsWith("shared/") ||
      (p.startsWith("server/") && !p.includes("/tests/"))
        ? 0
        : p.startsWith("client/src/") && !p.includes(".test.")
          ? 1
          : p.startsWith("docs/")
            ? 3
            : 2;
    const files = (await this.files())
      .filter((p) => !prefix || p.startsWith(prefix))
      .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
    const matches: Array<{ path: string; line: number; snippet: string }> = [];
    let limited = false;
    for (const f of files) {
      const lines = (await this.content(f)).split("\n");
      let fileMatches = 0;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(term.toLowerCase())) {
          if (fileMatches++ >= 4) {
            limited = true;
            continue;
          }
          matches.push({
            path: f,
            line: i + 1,
            snippet: lines[i].trim().slice(0, 240),
          });
          if (matches.length >= 30) {
            limited = true;
            break;
          }
        }
      }
      if (matches.length >= 30) break;
    }
    this.searches.push(term);
    return { matches, limited };
  }
  validates(ref: { path: string; start: number; end: number }) {
    if (!Number.isInteger(ref.start) || !Number.isInteger(ref.end) || ref.start < 1 || ref.end < ref.start) return false;
    // A citation can cover several adjacent reads, but never an unread gap.
    let next = ref.start;
    for (const [start,end] of [...(this.readRanges.get(ref.path) || [])].sort((a,b)=>a[0]-b[0])) {
      if (end < next) continue;
      if (start > next) return false;
      next = Math.max(next,end+1);
      if (next > ref.end) return true;
    }
    return false;
  }
}
