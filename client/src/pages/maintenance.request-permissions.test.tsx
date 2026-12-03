import { QueryClientProvider } from '@tanstack/react-query';
import { render,screen,within,cleanup,waitFor,fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach,afterEach,it,expect,vi } from 'vitest';
const state=vi.hoisted(()=>({role:'custom_rrhh',keys:new Set<string>(),fail:false,orders:[] as any[],calls:[] as {path:string;method:string;body:any}[]}));
vi.mock('@/App',()=>({useAuth:()=>({user:{id:'hr-user',username:'rrhh',role:state.role},hasPermission:(key:string)=>state.keys.has(key)})}));
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:vi.fn()})}));
import { queryClient } from '@/lib/queryClient';
import { MAINTENANCE_VIEW,MAINTENANCE_REQUEST_CREATE } from '@shared/maintenanceRequests';
import MaintenancePage from './maintenance';
beforeEach(()=>{
  queryClient.clear();state.role='custom_rrhh';state.keys=new Set([MAINTENANCE_VIEW,MAINTENANCE_REQUEST_CREATE]);state.fail=false;state.orders=[];state.calls=[];
  vi.stubGlobal('fetch',vi.fn(async(input,init)=>{
    const path=String(input),method=init?.method||'GET',body=init?.body?JSON.parse(String(init.body)):undefined;
    state.calls.push({path,method,body});
    if(method==='POST'){
      if(state.fail)return Response.json({message:'No se pudo registrar la solicitud'},{status:503});
      const order={id:'request-1',orderCode:'OT-1',...body,status:'pending',reportedBy:'RRHH',reportedAt:'2026-12-03T15:00:00Z'};state.orders=[order];return Response.json(order,{status:201});
    }
    let data:any=[];
    if(path==='/api/maintenance/dashboard')data={pending:state.orders.length,inProgress:0,completedToday:0,urgent:0,totalStaff:0,recentOrders:[]};
    else if(path==='/api/maintenance/work-orders')data=state.orders;
    else if(path==='/api/maintenance/request-rooms'||path==='/api/rooms')data=[{id:'room-1',roomNumber:'206',floor:2,status:'available'}];
    return Response.json(data);
  }));
});
afterEach(()=>{cleanup();queryClient.clear();vi.unstubAllGlobals();window.history.replaceState({},'','/');});
function mount(){return render(<QueryClientProvider client={queryClient}><MaintenancePage/></QueryClientProvider>);}

it('lets HR submit a pending repair request with a module-scoped room lookup and no management fields',async()=>{
  mount();const user=userEvent.setup();await user.click(await screen.findByRole('button',{name:'Nueva solicitud'}));
  const dialog=screen.getByRole('dialog',{name:'Nueva solicitud de mantenimiento'});
  expect(within(dialog).queryByText('Bloqueo de piso entero')).not.toBeInTheDocument();expect(within(dialog).queryByText('Asignar a')).not.toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('Título'),'Revisar la puerta');await user.type(within(dialog).getByLabelText('Detalle del problema'),'No cierra');
  await user.selectOptions(within(dialog).getByLabelText('Habitación'),'room-1');await user.selectOptions(within(dialog).getByLabelText('Prioridad'),'high');
  expect(within(dialog).getByRole('button',{name:'Crear solicitud'}).closest('form')!.checkValidity()).toBe(true);
  fireEvent.submit(within(dialog).getByRole('button',{name:'Crear solicitud'}).closest('form')!);
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  const writes=state.calls.filter(call=>call.method!=='GET');expect(writes).toHaveLength(1);expect(writes[0]).toMatchObject({path:'/api/maintenance/work-orders',body:{title:'Revisar la puerta',description:'No cierra',roomId:'room-1',priority:'high',category:'general'}});
  expect(Object.keys(writes[0].body).sort()).toEqual(['category','description','location','notes','priority','roomId','title']);
  expect(state.calls.some(call=>call.path==='/api/maintenance/request-rooms')).toBe(true);expect(state.calls.some(call=>call.path==='/api/rooms')).toBe(false);
  await screen.findByText('Revisar la puerta');
});
it('shows creation as unavailable without its permission, including a deep link from another module',async()=>{
  state.keys.delete(MAINTENANCE_REQUEST_CREATE);window.history.replaceState({},'','/maintenance?newOrder=room-1&roomNumber=206');mount();
  expect(await screen.findByRole('button',{name:'Nueva solicitud'})).toBeDisabled();expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByTestId('button-new-order')).not.toBeInTheDocument();expect(state.calls.every(call=>call.method==='GET')).toBe(true);
});
it('preserves the entered request after a server error and permits an explicit retry',async()=>{
  state.fail=true;mount();const user=userEvent.setup();await user.click(await screen.findByRole('button',{name:'Nueva solicitud'}));
  const dialog=screen.getByRole('dialog');await user.type(within(dialog).getByLabelText('Título'),'Reparar ventilación');await user.type(within(dialog).getByLabelText('Ubicación o sector'),'Oficina RRHH');
  fireEvent.submit(within(dialog).getByRole('button',{name:'Crear solicitud'}).closest('form')!);await within(dialog).findByRole('alert');
  expect(within(dialog).getByLabelText('Título')).toHaveValue('Reparar ventilación');expect(state.calls.filter(call=>call.method==='POST')).toHaveLength(1);
  state.fail=false;fireEvent.submit(within(dialog).getByRole('button',{name:'Crear solicitud'}).closest('form')!);await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());expect(state.calls.filter(call=>call.method==='POST')).toHaveLength(2);
});
it('preserves the original creation and room workflow for historic roles',async()=>{
  state.role='reception';state.keys.clear();state.keys.add(MAINTENANCE_REQUEST_CREATE);mount();const user=userEvent.setup();
  await user.click(await screen.findByTestId('button-new-order'));
  expect(screen.getByRole('dialog',{name:'Nueva Orden de Trabajo'})).toBeInTheDocument();expect(screen.getByTestId('switch-floor-block')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Nueva solicitud'})).not.toBeInTheDocument();expect(state.calls.some(call=>call.path==='/api/rooms')).toBe(true);
});
