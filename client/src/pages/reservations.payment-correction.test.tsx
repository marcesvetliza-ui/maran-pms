import { QueryClientProvider } from '@tanstack/react-query';
import { render,screen,cleanup,waitFor,within,act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach,afterEach,it,expect,vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
const access=vi.hoisted(()=>({allowed:true}));
vi.mock('@/App',()=>({useAuth:()=>({user:{id:'reception-operator',role:'reception'},hasPermission:(key:string)=>access.allowed&&key==='funding:write'})}));
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:vi.fn(),toasts:[],dismiss:vi.fn()})}));
import {ReservationDetailDialog} from './reservations';
const reservation={id:'reservation-correction-ui',status:'checked_in',checkInDate:'2026-10-16',checkOutDate:'2026-10-17',reservationCode:'RES-201',totalRoomAmount:'180000',numberOfGuests:1,guest:{id:'g',firstName:'Pablo',lastName:'Prueba'},room:{id:'r',roomNumber:'201',roomType:{name:'Doble'}}};
beforeEach(()=>{
 queryClient.clear();sessionStorage.clear();access.allowed=true;vi.stubEnv('VITE_SPA_FUNDING_UI','true');
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
  const url=String(input),body=url.endsWith('/payments?includeAnulados=true')?[{id:'paid',amount:'90000',method:'tarjeta_credito',status:'active',date:'2026-10-16',invoiceRef:JSON.stringify({id:223,tipoComprobante:'FB',puntoVenta:21,numero:223})}]:url.endsWith('/api/reservations/'+reservation.id)?reservation:url.endsWith('/api/billing/config')?{}:[];
  return new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
 }));
});
afterEach(()=>{cleanup();queryClient.clear();vi.unstubAllEnvs();vi.unstubAllGlobals();});
const mount=()=>render(<QueryClientProvider client={queryClient}><ReservationDetailDialog reservation={reservation as any} open onOpenChange={vi.fn()} onCancel={vi.fn()} currentUserRole="reception"/></QueryClientProvider>);
it.each([true, false])('keeps the folio payment visible without the duplicate correction action (funding permission: %s)',async(allowed)=>{
 access.allowed=allowed;mount();await userEvent.click(await screen.findByTestId('tab-folio'));await waitFor(()=>expect(screen.getByTestId('text-total-payments')).toHaveTextContent('90.000,00'));
 expect(screen.queryByTestId('button-correct-payment-paid')).not.toBeInTheDocument();
 expect(screen.queryByRole('heading',{name:'Corregir cobro'})).not.toBeInTheDocument();
 expect((fetch as ReturnType<typeof vi.fn>).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
});

it('never calls an existing ID-only fiscal link a missing invoice', async () => {
 const fallback=vi.mocked(fetch).getMockImplementation()!;
 vi.mocked(fetch).mockImplementation((...args)=>String(args[0]).includes('/payments?')
  ?Promise.resolve(new Response(JSON.stringify([{id:'paid',amount:'90000',method:'cuenta_corriente',status:'active',date:'2026-10-16',invoiceRef:'{"id":223}'}])))
  :fallback(...args));
 mount();await userEvent.click(await screen.findByTestId('tab-folio'));
 const row=await screen.findByTestId('payment-row-paid');
 expect(within(row).getByText('Vínculo fiscal incompleto')).toBeInTheDocument();
 expect(within(row).queryByText('Sin factura')).not.toBeInTheDocument();
});

it('shows a hydrated original as credited with NC instead of hiding its invoice', async () => {
 const fallback=vi.mocked(fetch).getMockImplementation()!;
 const invoice={id:223,tipoComprobante:'FB',puntoVenta:5,numero:870,estado:'anulada',montoAcreditado:90000};
 vi.mocked(fetch).mockImplementation((...args)=>String(args[0]).includes('/payments?')
  ?Promise.resolve(new Response(JSON.stringify([{id:'paid',amount:'90000',method:'cuenta_corriente',status:'active',date:'2026-10-16',invoiceRef:'{"id":223}',invoiceDisplay:invoice}])))
  :fallback(...args));
 mount();await userEvent.click(await screen.findByTestId('tab-folio'));
 const row=await screen.findByTestId('payment-row-paid');
 expect(within(row).getByText('FB 0005-00000870')).toBeInTheDocument();
 expect(within(row).getByText('Factura acreditada con NC')).toBeInTheDocument();
 expect(within(row).queryByText('Sin factura')).not.toBeInTheDocument();
});

it('does not label a failed fiscal lookup Sin facturar, then recovers the current invoice on retry', async () => {
 const fallback=vi.mocked(fetch).getMockImplementation()!;let failed=true;
 vi.mocked(fetch).mockImplementation((...args)=>String(args[0])==='/api/reservations/'+reservation.id+'/invoices'
  ?Promise.resolve(new Response(JSON.stringify(failed?{error:'Unavailable'}:[{id:223,tipo_comprobante:'FB',monto_total:'180000',estado:'emitida'}]),{status:failed?503:200}))
  :fallback(...args));
 mount();await userEvent.click(await screen.findByTestId('tab-folio'));
 const retry=await screen.findByRole('button',{name:'Reintentar verificación fiscal'});
 expect(screen.queryByText('Sin facturar')).not.toBeInTheDocument();
 expect(screen.getAllByText('Estado fiscal a verificar').length).toBeGreaterThan(0);
 expect(screen.queryByTestId('button-facturar-folio')).not.toBeInTheDocument();
 failed=false;await userEvent.click(retry);
 await screen.findByText('Facturado');
 expect(screen.queryByText('Sin facturar')).not.toBeInTheDocument();
 expect(screen.getByTestId('text-total-payments')).toHaveTextContent('90.000,00');
 expect(vi.mocked(fetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
});

it('preserves the payment amount and shows uncertainty when invoice evidence is unavailable', async () => {
 const fallback=vi.mocked(fetch).getMockImplementation()!;
 vi.mocked(fetch).mockImplementation((...args)=>String(args[0]).includes('/payments?')
  ?Promise.resolve(new Response(JSON.stringify([{id:'paid',amount:'90000',method:'cuenta_corriente',status:'active',date:'2026-10-16',invoiceEvidenceUnavailable:true}])))
  :fallback(...args));
 mount();await userEvent.click(await screen.findByTestId('tab-folio'));
 const row=await screen.findByTestId('payment-row-paid');
 expect(within(row).getByText('Vínculo fiscal a verificar')).toBeInTheDocument();
 expect(within(row).queryByText('Sin factura')).not.toBeInTheDocument();
 expect(screen.getByTestId('text-total-payments')).toHaveTextContent('90.000,00');
});

it('refreshes fiscal coverage on a closed stay after NC and replacement even when the general invoice list is empty', async () => {
 const fallback=vi.mocked(fetch).getMockImplementation()!;
 const closed={...reservation,status:'checked_out'};
 const original={id:223,tipo_comprobante:'FB',monto_total:'180000',monto_acreditado:'180000',estado:'anulada'};
 let invoices:any[]=[original];
 vi.mocked(fetch).mockImplementation((...args)=>{
  const path=String(args[0]);
  if(path==='/api/reservations/'+reservation.id) return Promise.resolve(new Response(JSON.stringify(closed)));
  if(path==='/api/reservations/'+reservation.id+'/invoices') return Promise.resolve(new Response(JSON.stringify(invoices)));
  return fallback(...args);
 });
 render(<QueryClientProvider client={queryClient}><ReservationDetailDialog reservation={closed as any} open onOpenChange={vi.fn()} onCancel={vi.fn()} currentUserRole="reception"/></QueryClientProvider>);
 await userEvent.click(await screen.findByTestId('tab-folio'));
 await screen.findByText('Sin facturar');
 invoices=[original,{id:224,tipo_comprobante:'FB',monto_total:'180000',monto_acreditado:'0',estado:'emitida'}];
 await act(async()=>{await queryClient.invalidateQueries({queryKey:['/api/reservations',reservation.id,'invoices']});});
 await screen.findByText('Facturado');
 expect(screen.queryByText('Sin facturar')).not.toBeInTheDocument();
 expect(screen.getByTestId('text-total-payments')).toHaveTextContent('90.000,00');
 expect(vi.mocked(fetch).mock.calls.filter(([path])=>String(path)==='/api/reservations/'+reservation.id+'/invoices').length).toBeGreaterThanOrEqual(2);
 expect(vi.mocked(fetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
});
