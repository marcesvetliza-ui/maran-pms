import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup,render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:vi.fn(),toasts:[],dismiss:vi.fn()})}));
import { ReservationDetailDialog } from './reservations';
import { ReservationChargeVoid } from '@/components/reservation-charge-void';
const reservation={id:'parking-room',reservationCode:'RES-PARKING-TEST',status:'checked_in',checkInDate:'2026-12-11',checkOutDate:'2026-12-12',totalRoomAmount:'147000.00',nights:1,numberOfGuests:1,guest:{id:'guest',firstName:'Prueba',lastName:'Cochera'},room:{id:'room',roomNumber:'703',roomType:{name:'Ejecutiva'}}};
const recurring={id:'recurring-parking',description:'Cochera (x2)',amount:'15000.00',category:'otros',date:'2026-12-12',isRecurring:true,unitAmount:'7500.00',status:'active'};
let cancelled=false,fail=false;
beforeEach(()=>{
 queryClient.clear();cancelled=false;fail=false;
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const path=String(input),json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
  if(path==='/api/charges/recurring-parking/anular'&&init?.method==='PATCH'){
   if(fail)return json({error:'El cargo ya tiene historial fiscal asociado.'},409);
   cancelled=true;return json({...recurring,status:'anulado'});
  }
  if(path.endsWith('/charges?includeAnulados=true'))return json([{...recurring,status:cancelled?'anulado':'active'},{id:'billed-parking',description:'Cochera',amount:'7500.00',category:'otros',date:'2026-12-12',status:'active'}]);
  if(path==='/api/reservations/parking-room/invoices')return json([{id:1,source_charge_ids:['accommodation','billed-parking']}]);
  if(path.endsWith('/payments?includeAnulados=true'))return json([{id:'paid',amount:'154500.00',method:'transferencia',status:'active'}]);
  if(path==='/api/reservations/parking-room')return json(reservation);
  return json(path.endsWith('/api/billing/config')?{}:[]);
 }));
});
afterEach(()=>{cleanup();queryClient.clear();vi.unstubAllGlobals();});
async function mount(role:string){
 render(<QueryClientProvider client={queryClient}><ReservationDetailDialog reservation={reservation as any} currentUserRole={role} open onOpenChange={vi.fn()} onCancel={vi.fn()}/></QueryClientProvider>);
 const user=userEvent.setup();await user.click(await screen.findByTestId('tab-folio'));
 await waitFor(()=>expect(screen.queryByTestId('button-anular-charge-billed-parking')).not.toBeInTheDocument());
 await waitFor(()=>expect(screen.getByTestId('text-balance')).toHaveTextContent('15.000,00'));
 return user;
}
it.each(['jefe_recepcion','comercial'])('lets %s annul unbilled recurring parking with a reason, hiding billed parking and retaining transfer restrictions',async role=>{
 const user=await mount(role);
 expect(screen.queryByTestId('button-transfer-charge-recurring-parking')).not.toBeInTheDocument();
 expect(screen.queryByTestId('button-transfer-charge-billed-parking')).not.toBeInTheDocument();
 await user.click(screen.getByTestId('button-anular-charge-recurring-parking'));
 expect(screen.getByTestId('button-confirm-anular')).toBeDisabled();
 await user.type(screen.getByTestId('input-motivo-anulacion'),'Cochera duplicada por error');await user.click(screen.getByTestId('button-confirm-anular'));
 await waitFor(()=>expect(screen.queryByTestId('button-anular-charge-recurring-parking')).not.toBeInTheDocument());
 await waitFor(()=>expect(screen.getByTestId('text-balance')).toHaveTextContent(/^\$\s*0,00$/));
 const calls=vi.mocked(fetch).mock.calls.filter(([,init])=>init?.method==='PATCH');expect(calls).toHaveLength(1);expect(JSON.parse(String(calls[0][1]?.body))).toEqual({motivoAnulacion:'Cochera duplicada por error',expectedDescription:'Cochera (x2)',expectedAmount:'15000.00'});
});
it('keeps the reason and the charge when a new fiscal conflict rejects Commercial annulment',async()=>{
 fail=true;const user=await mount('comercial');await user.click(screen.getByTestId('button-anular-charge-recurring-parking'));await user.type(screen.getByTestId('input-motivo-anulacion'),'Corrección acordada');await user.click(screen.getByTestId('button-confirm-anular'));
 await screen.findByText('El cargo ya tiene historial fiscal asociado.');expect(screen.getByTestId('input-motivo-anulacion')).toHaveValue('Corrección acordada');expect(cancelled).toBe(false);
});
it.each(['jefe_recepcion','comercial'])('shows the prefactura annulment for %s and requires the reason',async role=>{
 render(<QueryClientProvider client={queryClient}><ReservationChargeVoid reservationId={reservation.id} charge={recurring} role={role}/></QueryClientProvider>);
 const user=userEvent.setup();await user.click(screen.getByTestId('button-void-prefactura-charge-recurring-parking'));expect(screen.getByRole('button',{name:'Confirmar anulación'})).toBeDisabled();
 await user.type(screen.getByLabelText('Motivo obligatorio'),'Cochera cargada de más');await user.click(screen.getByRole('button',{name:'Confirmar anulación'}));
 await waitFor(()=>expect(cancelled).toBe(true));
});
