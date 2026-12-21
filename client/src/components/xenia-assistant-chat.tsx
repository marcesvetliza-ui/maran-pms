import {useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {MessageCircle,Send,Plus,Check,Paperclip,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@/components/ui/sheet';
import {useXeniaInstallation} from './xenia-pms-context';
import {prepareAssistantCapture,type AssistantCapture} from '@/lib/xenia-assistant-capture';

type Conversation={id:string;title:string;status:string;notice?:string;messages:{id:string;author:string;text:string;createdAt:string;hasImage?:boolean}[]};
type Usage={dailyUsd:number;spentUsd:number;reservedUsd:number;remainingUsd:number;paused:boolean};
const root='/api/xenia/assistant';
async function request(path:string,body?:unknown) {
  const response=await fetch(root+path,{credentials:'same-origin',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!response.ok)throw Error(response.status===401?'Tu sesión venció. Volvé a ingresar desde Xenia.':'No se pudo completar la consulta. Podés reintentar sin volver a enviarla.');
  return response.json();
}
export default function XeniaAssistantChat() {
  const {data:installation}=useXeniaInstallation();
  const [open,setOpen]=useState(false),[selected,setSelected]=useState<string|null>(null),[text,setText]=useState(''),[sending,setSending]=useState(false),[error,setError]=useState('');
  const [capture,setCapture]=useState<AssistantCapture|null>(null),[preparingCapture,setPreparingCapture]=useState(false);
  const captureInput=useRef<HTMLInputElement>(null),captureGeneration=useRef(0);
  useEffect(()=>()=>{captureGeneration.current++;},[]);
  const pending=useRef<{path:string;body:unknown}|null>(null);
  const client=useQueryClient();
  const cases=useQuery<Conversation[]>({queryKey:[root+'/cases'],queryFn:()=>request('/cases'),enabled:open&&!!installation?.capabilities?.assistant,refetchInterval:open?2500:false});
  const usage=useQuery<Usage>({queryKey:[root+'/usage'],queryFn:()=>request('/usage'),enabled:open&&!!installation?.capabilities?.assistant,refetchInterval:open?10_000:false});
  const current=cases.data?.find(c=>c.id===selected),busy=current&&['queued','investigating'].includes(current.status);
  const locked=sending||!!pending.current||!!busy||current?.status==='closed';
  function chooseConversation(id:string|null) {
    captureGeneration.current++;setPreparingCapture(false);setSelected(id);setText('');setCapture(null);setError('');
  }
  async function attachCapture(files:FileList|null) {
    if(locked||!files?.length)return;
    if(files.length!==1){setError('Adjuntá una sola captura por consulta.');return;}
    const generation=++captureGeneration.current;
    setPreparingCapture(true);setCapture(null);setError('');
    try {
      const prepared=await prepareAssistantCapture(files[0]);
      if(generation===captureGeneration.current)setCapture(prepared);
    }catch(e){if(generation===captureGeneration.current)setError((e as Error).message);}
    finally{if(generation===captureGeneration.current)setPreparingCapture(false);}
  }
  async function send() {
    if(sending||busy||preparingCapture||current?.status==='closed'||!pending.current&&text.trim().length<2&&!capture)return;
    if(!pending.current)pending.current={path:selected?'/cases/'+selected+'/chat':'/chat',body:{requestId:crypto.randomUUID(),text:text.trim(),images:capture?[capture]:[],...(selected?{}:{page:window.location.pathname})}};
    setSending(true);setError('');
    try {
      const result:Conversation=await request(pending.current.path,pending.current.body);
      pending.current=null;setSelected(result.id);setText('');setCapture(null);
      client.setQueryData<Conversation[]>([root+'/cases'],old=>[result,...(old||[]).filter(c=>c.id!==result.id)]);
      void client.invalidateQueries({queryKey:[root+'/usage']});
    }catch(e){setError((e as Error).message);}finally{setSending(false);}
  }
  async function closeCase() {
    if(!current||sending||busy||pending.current||preparingCapture)return;
    setSending(true);setError('');
    try{await request('/cases/'+current.id+'/close',{requestId:crypto.randomUUID()});await cases.refetch();}catch(e){setError((e as Error).message);}finally{setSending(false);}
  }
  if(!installation?.capabilities?.assistant)return null;
  return <Sheet open={open} onOpenChange={setOpen}>
    <Button data-testid="button-xenia-assistant" className="fixed bottom-5 right-5 z-40 rounded-full shadow-lg gap-2 bg-teal-800 hover:bg-teal-900 text-white" onClick={()=>setOpen(true)}><MessageCircle className="h-5 w-5"/>Asistente Xenia</Button>
    <SheetContent className="w-full sm:max-w-lg flex flex-col gap-4 p-5">
      <SheetHeader className="pr-6"><SheetTitle>Asistente Xenia</SheetTitle><SheetDescription>{installation.name} · Ayuda para usar el sistema. No realiza cambios en tus datos.</SheetDescription></SheetHeader>
      {usage.data&&<p data-testid="assistant-budget" className="rounded-lg border bg-muted/40 p-3 text-xs">Presupuesto diario del establecimiento: USD {usage.data.dailyUsd.toFixed(2)} · Disponible: USD {usage.data.remainingUsd.toFixed(2)}{usage.data.paused?' · Respuestas pausadas':''}</p>}
      <div className="flex gap-2"><label className="sr-only" htmlFor="assistant-conversation">Tus conversaciones</label><select id="assistant-conversation" aria-label="Tus conversaciones" className="min-w-0 flex-1 rounded-md border bg-background p-2 text-sm" value={selected||''} disabled={sending||!!pending.current||preparingCapture} onChange={e=>chooseConversation(e.target.value||null)}><option value="">Nueva consulta</option>{cases.data?.map(c=><option key={c.id} value={c.id}>{c.title.slice(0,65)}{c.status==='closed'?' · Cerrada':''}</option>)}</select><Button variant="outline" size="icon" aria-label="Nueva consulta" disabled={sending||!!pending.current||preparingCapture} onClick={()=>chooseConversation(null)}><Plus className="h-4 w-4"/></Button></div>
      <div data-testid="assistant-messages" aria-live="polite" className="flex-1 min-h-0 overflow-y-auto space-y-4 rounded-lg border p-3 text-sm">
        {!selected&&<p className="text-muted-foreground">Contame qué querés hacer o en qué paso te trabaste. Usá datos ficticios del ensayo y evitá incluir contraseñas o información personal.</p>}
        {current?.messages.map(m=><div key={m.id} className={m.author==='user'?'ml-5 rounded-lg bg-teal-50 text-teal-950 p-3':'mr-3 rounded-lg bg-muted p-3'}><p className="mb-1 text-xs font-semibold">{m.author==='user'?'Vos':'Xenia'}</p><p className="whitespace-pre-wrap break-words">{m.text}</p>{m.hasImage&&<p className="mt-2 flex items-center gap-1 text-xs"><Paperclip className="h-3 w-3" aria-hidden="true"/>Captura adjunta</p>}</div>)}
        {busy&&<p role="status">Xenia está preparando la respuesta. Podés seguir usando el PMS.</p>}
        {current?.notice&&<p role="status" className="text-muted-foreground">{current.notice}</p>}
        {current?.status==='closed'&&<p>Consulta cerrada. Abrí una nueva para continuar.</p>}
        {(cases.isError||usage.isError)&&<p role="alert">No se pudo actualizar el asistente. Tu historial se conserva.</p>}
      </div>
      <form className="space-y-2" onSubmit={e=>{e.preventDefault();void send();}}>
        <label htmlFor="xenia-assistant-message" className="text-sm font-medium">Tu consulta</label><Textarea id="xenia-assistant-message" data-testid="input-xenia-assistant" maxLength={4000} value={text} disabled={locked} onChange={e=>setText(e.target.value)} placeholder="¿Cómo registro una reserva de prueba?"/>
        <input ref={captureInput} type="file" className="sr-only" id="xenia-assistant-capture" data-testid="input-xenia-assistant-capture" aria-label="Elegir captura PNG o JPEG" accept="image/png,image/jpeg" disabled={locked||preparingCapture} onChange={e=>{void attachCapture(e.currentTarget.files);e.currentTarget.value='';}}/>
        <div className="flex items-center gap-2"><Button type="button" variant="outline" size="sm" data-testid="button-attach-xenia-assistant" disabled={locked||preparingCapture} onClick={()=>captureInput.current?.click()}><Paperclip className="h-4 w-4 mr-1"/>{capture?'Cambiar captura':'Adjuntar captura'}</Button><span className="text-xs text-muted-foreground">Una imagen PNG o JPEG, hasta 12 MB.</span></div>
        {preparingCapture&&<p role="status" className="text-xs">Preparando captura…</p>}
        {capture&&<div data-testid="xenia-assistant-capture-preview" className="rounded-lg border p-2"><div className="flex items-center justify-between gap-2"><p className="text-xs font-medium">Revisá la captura antes de enviarla.</p><Button type="button" variant="ghost" size="icon" aria-label="Quitar captura" disabled={locked||preparingCapture} onClick={()=>{captureGeneration.current++;setCapture(null);setError('');}}><X className="h-4 w-4"/></Button></div><img src={capture.dataUrl} alt="Vista previa de la captura que vas a enviar" className="max-h-40 w-full object-contain"/></div>}
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex items-center justify-between gap-2"><Button type="button" variant="ghost" disabled={!current||locked||preparingCapture} onClick={()=>void closeCase()}><Check className="h-4 w-4 mr-1"/>Cerrar consulta</Button><Button type="submit" data-testid="button-send-xenia-assistant" disabled={sending||busy||preparingCapture||current?.status==='closed'||!pending.current&&text.trim().length<2&&!capture}><Send className="h-4 w-4 mr-2"/>{pending.current&&!sending?'Reintentar envío':sending?'Enviando…':'Enviar'}</Button></div>
      </form>
    </SheetContent>
  </Sheet>;
}
