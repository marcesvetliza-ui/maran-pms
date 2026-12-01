import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/hooks/use-toast', () => ({useToast: () => ({toast:vi.fn()})}));
vi.mock('@/lib/queryClient', async original => ({...await original<typeof import('@/lib/queryClient')>(),queryClient:new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}));
const {PrefacturaDialog}=await import('./PrefacturaDialog');
const id='departure-review-room';
afterEach(()=>{cleanup();vi.unstubAllGlobals();sessionStorage.clear();});

function setup({mode='checkout' as 'checkout'|'billing',pendingOnClose=false,unrecoverable=false,orphanAuthorization=false,settledEarly=false}={}) {
  let paid=settledEarly?100:0,retired=false,manualClose=false;
  const invoices:any[]=[];
  const operationId='original-departure-review';
  const invoiceRequest={reservaId:id,creditOperationId:operationId,tipoComprobante:'FB',cliente:{razonSocial:'Original Company'},items:[{descripcion:'Consumo',cantidad:1,precioUnitario:100}],sourceChargeIds:['consumption'],sourceChargeAmounts:{consumption:100},prefacturaRecovery:{version:2,payments:[],checkoutRequested:false}};
  const pending={operationId,stage:'rejected',canVerifyRejection:!unrecoverable,attempt:{invoiceRequest,invoice:null,payments:[],checkoutRequested:false}};
  const fetcher=vi.fn(async(url:any,options?:RequestInit)=>{
    const path=String(url),post=options?.method==='POST';
    if(path.endsWith('/operational-checkout'))return Response.json(post?{success:true}:{reservationId:id,status:'checked_in',scheduledDeparture:settledEarly?'2099-12-05':'2026-11-30',departureDate:'2026-11-30',earlyDeparture:settledEarly,balance:(100-paid).toFixed(2),pendingFiscal:orphanAuthorization||(pendingOnClose&&manualClose&&!retired&&unrecoverable),groupId:null});
    if(path.endsWith('/pending-operation'))return Response.json({pending:pendingOnClose&&manualClose&&!retired?pending:null,authorizationPending:orphanAuthorization});
    if(path.endsWith('/reception-status'))return Response.json(pending);
    if(path.endsWith('/correct-reception')&&post){retired=true;return Response.json({corrected:true,request:invoiceRequest});}
    if(path==='/api/billing/invoices'&&post){
      const body=JSON.parse(String(options?.body));
      const amount=body.items.reduce((sum:number,item:any)=>sum+Number(item.subtotal),0).toFixed(2);
      const invoice={id:7100+invoices.length,reservaId:id,tipoComprobante:'FB',tipo_comprobante:'FB',estado:'emitida',puntoVenta:1,numero:71+invoices.length,montoTotal:amount,monto_total:amount,source_charge_ids:body.sourceChargeIds,source_charge_amounts:body.sourceChargeAmounts};
      invoices.push(invoice);return Response.json(invoice);
    }
    if(path==='/api/payments'&&post){paid+=Number(JSON.parse(String(options?.body)).amount);return Response.json({id:'registered-payment'});}
    if(path.endsWith('/check-out-to-account')&&post)return Response.json({success:true});
    if(path.endsWith('/check-out')&&post)return Response.json({success:true});
    if(path.endsWith('/folio'))return Response.json({reservationCode:'RES-REVIEW',guestName:'Guest Review',roomNumber:'201',roomTotal:0,nights:1,roomRate:0,
      charges:[{id:'consumption',description:'Consumo',category:'otros',amount:'100.00',date:'2026-11-29',status:'active'}],
      payments:paid?[{id:'registered-payment',amount:paid.toFixed(2),method:'efectivo'}]:[],totalPayments:paid,totalCharges:100,grandTotal:100,balance:100-paid,financialSummary:{operationalFolioBalance:100-paid}});
    if(path.endsWith('/invoices'))return Response.json(invoices);
    if(path==='/api/billing/config')return Response.json({puntoVenta:1,arcaAmbiente:'ficticio'});
    return Response.json([]);
  });
  vi.stubGlobal('fetch',fetcher);vi.stubGlobal('open',vi.fn());
  const onClose=vi.fn(),onCheckoutComplete=vi.fn();
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><PrefacturaDialog open onClose={onClose} reservationId={id} reservation={{id,guestId:'review-guest',status:'checked_in',checkOutDate:settledEarly?'2099-12-05':undefined,guest:{firstName:'Guest',lastName:'Review',vatCondition:'consumidor_final'},room:{roomNumber:'201'}} as any} mode={mode} onCheckoutComplete={onCheckoutComplete}/></QueryClientProvider>);
  return {fetcher,onClose,onCheckoutComplete,manualClose:()=>{manualClose=true;},writes:()=>fetcher.mock.calls.filter(([,o])=>o?.method==='POST')};
}

it.each(['checkout','billing'] as const)('does not suggest transferring debt when opening %s',async mode=>{
  const f=setup({mode});await screen.findByTestId('button-registrar-emitir');
  expect(screen.queryByTestId('checkout-outstanding-balance')).not.toBeInTheDocument();
  expect(screen.queryByText('Cerrar y pasar a Cuenta Corriente')).not.toBeInTheDocument();
  expect(f.writes()).toHaveLength(0);
});

it('offers an explicit choice only after asking to close and going back does not move debt',async()=>{
  const f=setup();const user=userEvent.setup();await user.click(await screen.findByTestId('button-review-checkout'));
  expect(await screen.findByTestId('checkout-outstanding-balance')).toHaveTextContent('$100,00');
  expect(f.writes()).toHaveLength(0);
  await user.click(screen.getByRole('button',{name:'Volver a la cuenta'}));
  expect(screen.queryByTestId('checkout-outstanding-balance')).not.toBeInTheDocument();
  expect(f.writes()).toHaveLength(0);expect(f.onCheckoutComplete).not.toHaveBeenCalled();
});

it.each([false,true])('finishes invoicing and payment before deciding from the real remaining balance (fully paid: %s)',async fullPayment=>{
  const f=setup();const user=userEvent.setup();const submit=await screen.findByTestId('button-registrar-emitir');
  await waitFor(()=>expect(submit).toBeEnabled());
  fireEvent.change(screen.getByTestId('input-payment-amount-0'),{target:{value:fullPayment?'100':'60'}});
  await user.click(submit);
  if(fullPayment){await waitFor(()=>expect(f.onCheckoutComplete).toHaveBeenCalledOnce());expect(screen.queryByTestId('checkout-outstanding-balance')).not.toBeInTheDocument();}
  else{
    expect(await screen.findByTestId('checkout-outstanding-balance')).toHaveTextContent('$40,00');
    expect(f.writes().map(([u])=>String(u))).toEqual(['/api/billing/invoices','/api/payments']);
    const original=JSON.parse(String(f.writes()[0][1]?.body));expect(original.prefacturaRecovery.checkoutDebtAccount).toBeUndefined();
    await user.click(screen.getByTestId('confirm-account-checkout'));
    await waitFor(()=>expect(f.onCheckoutComplete).toHaveBeenCalledOnce());
    const transfer=f.writes().find(([u])=>String(u).endsWith('/check-out-to-account'))!;
    expect(JSON.parse(String(transfer[1]?.body))).toMatchObject({expectedBalance:'40.00',entityType:'guest',entityId:'review-guest'});
  }
  expect(f.writes().filter(([u])=>String(u)==='/api/billing/invoices')).toHaveLength(1);
  expect(f.writes().filter(([u])=>String(u)==='/api/payments')).toHaveLength(1);
});

it('automatically verifies a pending rejection before offering the debt choice',async()=>{
  const f=setup({pendingOnClose:true});const user=userEvent.setup();
  const button=await screen.findByTestId('button-review-checkout');await waitFor(()=>expect(button).toBeEnabled());f.manualClose();await user.click(button);
  expect(await screen.findByTestId('checkout-outstanding-balance')).toHaveTextContent('$100,00');
  expect(f.writes().map(([u])=>String(u))).toEqual([`/api/billing/reservations/${id}/operations/original-departure-review/correct-reception`]);
  expect(screen.queryByRole('button',{name:'Completar operación pendiente'})).not.toBeInTheDocument();
  expect(f.onCheckoutComplete).not.toHaveBeenCalled();
});

it('can go back after a partial collection and pay the rest without repeating its invoice or payment',async()=>{
  const f=setup();const user=userEvent.setup();const submit=await screen.findByTestId('button-registrar-emitir');await waitFor(()=>expect(submit).toBeEnabled());
  fireEvent.change(screen.getByTestId('input-payment-amount-0'),{target:{value:'60'}});await user.click(submit);
  await screen.findByTestId('checkout-outstanding-balance');await user.click(screen.getByRole('button',{name:'Volver a la cuenta'}));
  await waitFor(()=>expect(screen.getByTestId('input-payment-amount-0')).toHaveValue(40));
  await user.click(screen.getByTestId('button-registrar-emitir'));await waitFor(()=>expect(f.onCheckoutComplete).toHaveBeenCalledOnce());
  const documents=f.writes().filter(([u])=>String(u)==='/api/billing/invoices').map(([,o])=>JSON.parse(String(o?.body)));
  expect(documents.map(d=>d.sourceChargeAmounts.consumption)).toEqual([60,40]);
  expect(documents[0].creditOperationId).not.toBe(documents[1].creditOperationId);
  const payments=f.writes().filter(([u])=>String(u)==='/api/payments').map(([,o])=>JSON.parse(String(o?.body)));
  expect(payments.map(p=>p.amount)).toEqual(['60.00','40.00']);
  expect(payments[0].paymentRequestId).not.toBe(payments[1].paymentRequestId);
  expect(f.writes().some(([u])=>String(u).endsWith('/check-out-to-account'))).toBe(false);
});

it.each(['unrecoverable','orphan'] as const)('allows confirmed departure while preserving an unresolved fiscal operation (%s)',async kind=>{
  const f=setup({pendingOnClose:kind==='unrecoverable',unrecoverable:kind==='unrecoverable',orphanAuthorization:kind==='orphan'});const user=userEvent.setup();
  const button=await screen.findByTestId('button-review-checkout');await waitFor(()=>expect(button).toBeEnabled());f.manualClose();await user.click(button);
  const close=await screen.findByTestId('confirm-operational-checkout');await waitFor(()=>expect(close).toBeEnabled());
  expect(screen.getByTestId('confirm-account-checkout')).toBeDisabled();
  expect(screen.getByText(/Quedan comprobantes o conciliaciones fiscales pendientes/)).toBeInTheDocument();
  expect(f.writes()).toHaveLength(0);await user.click(close);
  await waitFor(()=>expect(f.onCheckoutComplete).toHaveBeenCalledOnce());
  expect(f.writes().map(([u])=>String(u))).toEqual([`/api/reservations/${id}/operational-checkout`]);
});

it('confirms departure with a balance in the folio without collecting or creating a CC transfer',async()=>{
  const f=setup();const user=userEvent.setup();await user.click(await screen.findByTestId('button-review-checkout'));
  const close=await screen.findByTestId('confirm-operational-checkout');await waitFor(()=>expect(close).toBeEnabled());await user.click(close);
  await waitFor(()=>expect(f.onCheckoutComplete).toHaveBeenCalledOnce());
  expect(f.writes().map(([u])=>String(u))).toEqual([`/api/reservations/${id}/operational-checkout`]);
  expect(JSON.parse(String(f.writes()[0][1]?.body))).toMatchObject({expectedBalance:'100.00',acknowledgeBalance:true});
});

it('records a partial payment without offering departure when reception leaves checkout unchecked',async()=>{
  const f=setup();const user=userEvent.setup();const submit=await screen.findByTestId('button-registrar-emitir');await waitFor(()=>expect(submit).toBeEnabled());
  await user.click(screen.getByLabelText('Hacer check-out al confirmar'));
  fireEvent.change(screen.getByTestId('input-payment-amount-0'),{target:{value:'60'}});await user.click(submit);
  await user.click(await screen.findByRole('button',{name:'Sí, continuar con saldo pendiente'}));
  await waitFor(()=>expect(f.writes().filter(([u])=>String(u)==='/api/payments')).toHaveLength(1));
  expect(screen.queryByTestId('checkout-outstanding-balance')).not.toBeInTheDocument();
  expect(f.writes().some(([u])=>String(u).includes('/check-out'))).toBe(false);
});

it.each([false,true])('reviews an early, fully paid departure before closing without a new financial operation (fiscal unresolved: %s)',async pending=>{
  const f=setup({settledEarly:true,pendingOnClose:pending,unrecoverable:pending});const user=userEvent.setup();
  const button=await screen.findByTestId('button-checkout-without-issuance');await waitFor(()=>expect(button).toBeEnabled());f.manualClose();await user.click(button);
  const confirm=await screen.findByTestId('confirm-operational-checkout');await waitFor(()=>expect(confirm).toBeEnabled());expect(screen.getByText(/Salida anticipada\. La salida programada/)).toBeInTheDocument();expect(f.writes()).toHaveLength(0);
  await user.click(confirm);await waitFor(()=>expect(f.onCheckoutComplete).toHaveBeenCalledOnce());
  expect(f.writes().map(([url])=>String(url))).toEqual([`/api/reservations/${id}/operational-checkout`]);expect(JSON.parse(String(f.writes()[0][1]?.body))).toMatchObject({expectedBalance:'0.00',acknowledgeEarlyDeparture:true});
});
