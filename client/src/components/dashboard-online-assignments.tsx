import {useQuery} from '@tanstack/react-query';
import {useState} from 'react';
import {Link} from 'wouter';
import {ChevronDown,Globe,MonitorSmartphone} from 'lucide-react';
import {useAuth} from '@/App';
import {useChannexAccess} from '@/hooks/use-channex-access';
import {apiRequest} from '@/lib/queryClient';
import {formatDisplayDate} from '@shared/date-display';
import type {DashboardOnlineAssignments as AssignmentData,OnlineAssignmentQueue} from '@shared/dashboardOnlineAssignments';
import {Card,CardContent,CardHeader,CardTitle} from './ui/card';
import {Badge} from './ui/badge';
import {Button} from './ui/button';

function Queue({title,queue,source}: {title:string;queue:OnlineAssignmentQueue;source:'ota'|'motor'}) {
  const [expanded,setExpanded]=useState(false);
  const destination=source==='ota'?'/ota-channels?tab=reservas':'/admin/booking-engine';
  return <div className="min-w-0 rounded-lg border p-3" data-testid={`dashboard-assignment-${source}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 font-medium">{source==='ota'?<Globe className="h-4 w-4"/>:<MonitorSmartphone className="h-4 w-4"/>}{title}</p>
      <Badge variant={queue.total?'secondary':'outline'}>{queue.total===null?'Sin datos':`${queue.total} ${queue.total===1?'reserva':'reservas'}`}</Badge>
    </div>
    {queue.error?<p role="alert" className="mt-2 text-sm text-destructive">{queue.error}</p>:queue.total===0?<p className="mt-2 text-sm text-muted-foreground">Sin reservas pendientes de asignar.</p>:<div className="mt-2">
      <button type="button" aria-expanded={expanded} aria-controls={`assignment-list-${source}`} className="flex items-center gap-2 text-sm text-primary" onClick={()=>setExpanded(!expanded)}><ChevronDown className={`h-4 w-4 transition-transform ${expanded?'rotate-180':''}`}/>Ver pendientes</button>
      {expanded&&<div id={`assignment-list-${source}`}><ul className="mt-2 divide-y text-sm">
        {queue.items.map(item=>{
          const href=source==='ota'?`${destination}&connection=${encodeURIComponent(item.connectionId||'')}&search=${encodeURIComponent(item.reference||'')}`:destination;
          return <li key={`${item.connectionId||source}:${item.id}`} className="py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><span className="font-medium">{item.guest||'Huésped no informado'}</span><Link className="text-primary underline underline-offset-2" href={href}>Ver en bandeja<span className="sr-only"> {item.reference}</span></Link></div>
            <p className="text-xs text-muted-foreground">{item.channel} · {item.reference}{item.rooms?` · ${item.rooms} ${item.rooms===1?'habitación':'habitaciones'}`:''}</p>
            <p className="text-xs">{formatDisplayDate(item.arrival)} → {formatDisplayDate(item.departure)}</p>
          </li>;
        })}
      </ul>
      {queue.total!==null&&queue.total>queue.items.length&&<p className="mt-2 text-xs text-muted-foreground">Se muestran {queue.items.length}, ordenadas por ingreso. Abrí la bandeja para ver todas.</p>}</div>}
    </div>}
    <Link href={destination} className="mt-3 inline-block text-xs text-primary underline underline-offset-2">Abrir bandeja de {title}</Link>
  </div>;
}

export function DashboardOnlineAssignments() {
  const {hasPermission}=useAuth();
  const {data:access}=useChannexAccess();
  const canReadMotor=hasPermission('sidebar:/admin/booking-engine');
  const allowed=!!access?.read||canReadMotor;
  const q=useQuery<AssignmentData>({queryKey:['/api/dashboard/unassigned-online'],enabled:allowed,refetchInterval:30_000,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:true,
    queryFn:async()=>(await apiRequest('GET','/api/dashboard/unassigned-online')).json()});
  if(!allowed)return null;
  return <Card data-testid="dashboard-online-assignments">
    <CardHeader className="pb-3"><CardTitle className="text-lg">Reservas online pendientes de asignar</CardTitle></CardHeader>
    <CardContent>
      {q.isLoading?<p role="status" className="text-sm text-muted-foreground">Consultando reservas pendientes…</p>:q.isError?<div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><p>No se pudieron consultar las reservas pendientes.</p><Button variant="outline" size="sm" onClick={()=>void q.refetch()}>Volver a consultar</Button></div>:q.data&&<>
        <div className="grid gap-3 md:grid-cols-2">
          {access?.read&&q.data.ota&&<Queue title="OTAs" queue={q.data.ota} source="ota"/>}
          {canReadMotor&&q.data.motor&&<Queue title="Motor de reservas" queue={q.data.motor} source="motor"/>}
        </div>
        {(q.data.ota?.error||q.data.motor?.error)&&<Button variant="ghost" size="sm" className="mt-2" onClick={()=>void q.refetch()}>Actualizar pendientes</Button>}
      </>}
    </CardContent>
  </Card>;
}
