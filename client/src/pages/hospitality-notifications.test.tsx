import {NEWS} from "@shared/internalNews";
import {render,screen,cleanup} from '@testing-library/react';
import {QueryClientProvider} from '@tanstack/react-query';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {queryClient} from '@/lib/queryClient';
import HospitalityPage from './hospitality';
const route=vi.hoisted(()=>({search:'',keys:['sidebar:/hospitality'] as string[]}));
vi.mock('wouter',async original=>({...await original<typeof import('wouter')>(),useSearch:()=>route.search}));
vi.mock('@/App',()=>({useAuth:()=>({hasPermission:(key:string)=>route.keys.includes(key),user:{username:'Synthetic Operator'}})}));
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:vi.fn()})}));
beforeEach(()=>{
 route.keys=['sidebar:/hospitality'];
 queryClient.clear();
 vi.stubGlobal('fetch',vi.fn(async(url:any)=>{
  const data=String(url).includes('/internal-news/config')?{areas:['restaurant'],today:'2034-01-16',canOperate:false,canLinkReservation:false}:String(url).includes('/internal-news/items')?{items:[],total:0,maxPages:1}:String(url).includes('/hospitality/dashboard')?{stats:{},pendingAlerts:[{id:'alert-1',alertMessage:'Preparar cuna',targetArea:'housekeeping',priority:'normal',status:'pending',roomNumber:'802',guestName:'Pérez Ana',checkInDate:'2034-01-16'}]}:String(url).includes('/hospitality/stay-notes/active')?[{id:'note-1',title:'Preparar desayuno',category:'alimentacion',priority:'normal',visibleTo:['restaurant'],isResolved:false}]:[];
  return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
 }));
});
afterEach(()=>{cleanup();queryClient.clear();vi.unstubAllGlobals();});
it('opens and highlights the preparation task without resolving it',async()=>{
 route.search='?tab=dashboard&alertId=alert-1';render(<QueryClientProvider client={queryClient}><HospitalityPage/></QueryClientProvider>);
 expect(await screen.findByTestId('alert-alert-1')).toHaveClass('ring-2');expect(screen.getByText('Preparar cuna')).toBeInTheDocument();expect(screen.getByRole('tab',{name:'Dashboard'})).toHaveAttribute('aria-selected','true');
 expect(vi.mocked(fetch).mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true);
});
it('opens and highlights the exact stay note from its notification',async()=>{
 route.search='?tab=stay-notes&noteId=note-1';render(<QueryClientProvider client={queryClient}><HospitalityPage/></QueryClientProvider>);
 expect(await screen.findByTestId('note-note-1')).toHaveClass('ring-2');expect(screen.getByText('Preparar desayuno')).toBeInTheDocument();expect(screen.getByRole('tab',{name:'Notas de Estadía'})).toHaveAttribute('aria-selected','true');
});
it('keeps the Hospitality dashboard available when a handover link is opened without the new permission',async()=>{
 route.search='?tab=handover';render(<QueryClientProvider client={queryClient}><HospitalityPage/></QueryClientProvider>);
 expect(await screen.findByRole('tab',{name:'Dashboard'})).toHaveAttribute('aria-selected','true');expect(screen.queryByRole('tab',{name:'Pase de turno'})).not.toBeInTheDocument();
});

it('permite consultar solo novedades sin montar ni consultar el dashboard de Hospitalidad',async()=>{
 route.keys=[NEWS.view];route.search='';render(<QueryClientProvider client={queryClient}><HospitalityPage/></QueryClientProvider>);
 expect(await screen.findByRole('heading',{name:'Novedades internas'})).toBeVisible();expect(screen.queryByRole('tab',{name:'Dashboard'})).not.toBeInTheDocument();
 expect(vi.mocked(fetch).mock.calls.some(([url])=>String(url).includes('/hospitality/dashboard'))).toBe(false);
});
it('el enlace anterior de pase de turno abre novedades sin crear otro circuito',async()=>{
 route.keys=['sidebar:/hospitality',NEWS.view];route.search='?tab=handover';render(<QueryClientProvider client={queryClient}><HospitalityPage/></QueryClientProvider>);
 expect(await screen.findByRole('tab',{name:'Novedades internas'})).toHaveAttribute('aria-selected','true');expect(await screen.findByRole('heading',{name:'Novedades internas'})).toBeVisible();
 expect(screen.queryByRole('tab',{name:'Pase de turno'})).not.toBeInTheDocument();
});
