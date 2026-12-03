import {act,cleanup,render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
const grants=vi.hoisted(()=>({ota:true,motor:true}));
vi.mock('@/App',()=>({useAuth:()=>({hasPermission:()=>grants.motor})}));
vi.mock('@/hooks/use-channex-access',()=>({useChannexAccess:()=>({data:{read:grants.ota}})}));
import {DashboardOnlineAssignments} from './dashboard-online-assignments';
let client:QueryClient;
const example={ota:{total:1,items:[{id:'revision',connectionId:'live',channel:'Booking.com',reference:'6346067721',guest:'Guest OTA',arrival:'2026-12-03',departure:'2026-12-04',rooms:2}]},motor:{total:1,items:[{id:'web',channel:'Motor de reservas',reference:'WEB-10',guest:'Guest Web',arrival:'2026-12-02',departure:'2026-12-03',rooms:1}]}};
beforeEach(()=>{grants.ota=true;grants.motor=true;client=new QueryClient({defaultOptions:{queries:{retry:false}}});vi.stubGlobal('fetch',vi.fn(async()=>Response.json(example)));});
afterEach(()=>{cleanup();client.clear();vi.unstubAllGlobals();vi.useRealTimers();});
const mount=()=>render(<QueryClientProvider client={client}><DashboardOnlineAssignments/></QueryClientProvider>);
it('shows separate counts, keeps details collapsed, and links to existing assignment queues',async()=>{
  mount();const ota=await screen.findByTestId('dashboard-assignment-ota'),motor=screen.getByTestId('dashboard-assignment-motor');
  expect(ota).toHaveTextContent('1 reserva');expect(motor).toHaveTextContent('1 reserva');
  expect(within(ota).getByRole('button',{name:'Ver pendientes'})).toHaveAttribute('aria-expanded','false');
  await userEvent.click(within(ota).getByText('Ver pendientes'));
  expect(within(ota).getByRole('button',{name:'Ver pendientes'})).toHaveAttribute('aria-expanded','true');expect(ota).toHaveTextContent('2 habitaciones');
  expect(within(ota).getByRole('link',{name:/Ver en bandeja/})).toHaveAttribute('href','/ota-channels?tab=reservas&connection=live&search=6346067721');
  expect(within(motor).getByRole('link',{name:/Abrir bandeja/})).toHaveAttribute('href','/admin/booking-engine');
  expect((fetch as any).mock.calls.every(([,init]:any)=>!init?.method||init.method==='GET')).toBe(true);
});
it('does not query or display online reservations without either source permission',()=>{
  grants.ota=false;grants.motor=false;mount();expect(screen.queryByTestId('dashboard-online-assignments')).not.toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
});
it.each(['ota','motor'] as const)('hides the unauthorized %s source even when older cached data contains it',async source=>{
  grants[source]=false;client.setQueryData(['/api/dashboard/unassigned-online'],example);mount();
  expect(screen.queryByTestId(`dashboard-assignment-${source}`)).not.toBeInTheDocument();
  expect(screen.getByTestId(`dashboard-assignment-${source==='ota'?'motor':'ota'}`)).toBeInTheDocument();
});
it('distinguishes an unavailable source from a zero pending count',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({ota:{total:null,items:[],error:'No se pudo consultar esta bandeja.'},motor:{total:0,items:[]}})));mount();
  const ota=await screen.findByTestId('dashboard-assignment-ota');expect(ota).toHaveTextContent('Sin datos');expect(within(ota).getByRole('alert')).toBeInTheDocument();
  expect(screen.getByTestId('dashboard-assignment-motor')).toHaveTextContent('0 reservas');expect(screen.getByRole('button',{name:'Actualizar pendientes'})).toBeEnabled();
});
it('refreshes pending counts every thirty seconds without changing a reservation',async()=>{
  vi.useFakeTimers();let count=1;vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...example,ota:{...example.ota,total:count}})));mount();
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});expect(screen.getByTestId('dashboard-assignment-ota')).toHaveTextContent('1 reserva');
  count=0;await act(async()=>{await vi.advanceTimersByTimeAsync(30000);});expect(screen.getByTestId('dashboard-assignment-ota')).toHaveTextContent('0 reservas');
});
