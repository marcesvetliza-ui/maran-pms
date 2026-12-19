import {useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {MessageCircle,Send,Plus,Check} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@/components/ui/sheet';
import {useXeniaInstallation} from './xenia-pms-context';

type Conversation={id:string;title:string;status:string;notice?:string;messages:{id:string;author:string;text:string;createdAt:string}[]};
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
  const pending=useRef<{path:string;body:unknown}|null>(null);
  const client=useQueryClient();
  const cases=useQuery<Conversation[]>({queryKey:[root+'/cases'],queryFn:()=>request('/cases'),enabled:open&&!!installation?.capabilities?.assistant,refetchInterval:open?2500:false});
  const usage=useQuery<Usage>({queryKey:[root+'/usage'],queryFn:()=>request('/usage'),enabled:open&&!!installation?.capabilities?.assistant,refetchInterval:open?10_000:false});
  const current=cases.data?.find(c=>c.id===selected),busy=current&&['queued','investigating'].includes(current.status);
  async function send() {
    if(sending||busy||!pending.current&&text.trim().length<2)return;
    if(!pending.current)pending.current={path:selected?'/cases/'+selected+'/chat':'/chat',body:{requestId:crypto.randomUUID(),text:text.trim(),...(selected?{}:{page:window.location.pathname})}};
    setSending(true);setError('');
    try {
      const result:Conversation=await request(pending.current.path,pending.current.body);
      pending.current=null;setSelected(result.id);setText('');
      client.setQueryData<Conversation[]>([root+'/cases'],old=>[result,...(old||[]).filter(c=>c.id!==result.id)]);
      void client.invalidateQueries({queryKey:[root+'/usage']});
    }catch(e){setError((e as Error).message);}finally{setSending(false);}
  }
  async function closeCase() {
    if(!current||sending||busy||pending.current)return;
    setSending(true);setError('');
    try{await request('/cases/'+current.id+'/close',{requestId:crypto.randomUUID()});await cases.refetch();}catch(e){setError((e as Error).message);}finally{setSending(false);}
  }
  if(!installation?.capabilities?.assistant)return null;
  return <Sheet open={open} onOpenChange={setOpen}>
    <Button data-testid="button-xenia-assistant" className="fixed bottom-5 right-5 z-40 rounded-full shadow-lg gap-2 bg-teal-800 hover:bg-teal-900 text-white" onClick={()=>setOpen(true)}><MessageCircle className="h-5 w-5"/>Asistente Xenia</Button>
    <SheetContent className="w-full sm:max-w-lg flex flex-col gap-4 p-5">
      <SheetHeader className="pr-6"><SheetTitle>Asistente Xenia</SheetTitle><SheetDescription>{installation.name} · Ayuda para usar el sistema. No realiza cambios en tus datos.</SheetDescription></SheetHeader>
      {usage.data&&<p data-testid="assistant-budget" className="rounded-lg border bg-muted/40 p-3 text-xs">Presupuesto diario del establecimiento: USD {usage.data.dailyUsd.toFixed(2)} · Disponible: USD {usage.data.remainingUsd.toFixed(2)}{usage.data.paused?' · Respuestas pausadas':''}</p>}
      <div className="flex gap-2"><label className="sr-only" htmlFor="assistant-conversation">Tus conversaciones</label><select id="assistant-conversation" aria-label="Tus conversaciones" className="min-w-0 flex-1 rounded-md border bg-background p-2 text-sm" value={selected||''} disabled={sending||!!pending.current} onChange={e=>{setSelected(e.target.value||null);setError('');}}><option value="">Nueva consulta</option>{cases.data?.map(c=><option key={c.id} value={c.id}>{c.title.slice(0,65)}{c.status==='closed'?' · Cerrada':''}</option>)}</select><Button variant="outline" size="icon" aria-label="Nueva consulta" disabled={sending||!!pending.current} onClick={()=>{setSelected(null);setError('');}}><Plus className="h-4 w-4"/></Button></div>
      <div data-testid="assistant-messages" aria-live="polite" className="flex-1 min-h-0 overflow-y-auto space-y-4 rounded-lg border p-3 text-sm">
        {!selected&&<p className="text-muted-foreground">Contame qué querés hacer o en qué paso te trabaste. Usá datos ficticios del ensayo y evitá incluir contraseñas o información personal.</p>}
        {current?.messages.map(m=><div key={m.id} className={m.author==='user'?'ml-5 rounded-lg bg-teal-50 text-teal-950 p-3':'mr-3 rounded-lg bg-muted p-3'}><p className="mb-1 text-xs font-semibold">{m.author==='user'?'Vos':'Xenia'}</p><p className="whitespace-pre-wrap break-words">{m.text}</p></div>)}
        {busy&&<p role="status">Xenia está preparando la respuesta. Podés seguir usando el PMS.</p>}
        {current?.notice&&<p role="status" className="text-muted-foreground">{current.notice}</p>}
        {current?.status==='closed'&&<p>Consulta cerrada. Abrí una nueva para continuar.</p>}
        {(cases.isError||usage.isError)&&<p role="alert">No se pudo actualizar el asistente. Tu historial se conserva.</p>}
      </div>
      <form className="space-y-2" onSubmit={e=>{e.preventDefault();void send();}}>
        <label htmlFor="xenia-assistant-message" className="text-sm font-medium">Tu consulta</label><Textarea id="xenia-assistant-message" data-testid="input-xenia-assistant" maxLength={4000} value={text} disabled={sending||!!pending.current||busy||current?.status==='closed'} onChange={e=>setText(e.target.value)} placeholder="¿Cómo registro una reserva de prueba?"/>
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex items-center justify-between gap-2"><Button type="button" variant="ghost" disabled={!current||busy||sending||!!pending.current||current.status==='closed'} onClick={()=>void closeCase()}><Check className="h-4 w-4 mr-1"/>Cerrar consulta</Button><Button type="submit" data-testid="button-send-xenia-assistant" disabled={sending||busy||current?.status==='closed'||!pending.current&&text.trim().length<2}><Send className="h-4 w-4 mr-2"/>{pending.current&&!sending?'Reintentar envío':sending?'Enviando…':'Enviar'}</Button></div>
      </form>
    </SheetContent>
  </Sheet>;
}
