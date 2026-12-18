import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {render,screen,cleanup,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
const {apiRequest}=vi.hoisted(()=>({apiRequest:vi.fn()}));
vi.mock('@/App',()=>({useAuth:()=>({user:{role:'admin'},hasPermission:()=>true})}));
vi.mock('@/lib/queryClient',async()=>({...await vi.importActual('@/lib/queryClient'),apiRequest}));
import {ClosedReservationBilling} from './closed-reservation-billing';
let client:QueryClient,proof:any;
const base=()=>({original:{id:1,tipo_comprobante:'FB',punto_venta:1,numero:10,monto_total:'121',cliente_razon_social:'Original',cliente_condicion_iva:'Consumidor Final'},stage:'credit',sourceIds:['accommodation'],sourceAmounts:{accommodation:121},items:[{sourceId:'accommodation',descripcion:'Estadía original',precioUnitario:121}],blocked:null});
beforeEach(()=>{vi.clearAllMocks();proof=base();client=new QueryClient({defaultOptions:{queries:{retry:false,queryFn:async({queryKey})=>{const r=await fetch(String(queryKey[0]));return r.json();}}}});vi.stubGlobal('fetch',vi.fn(async(path)=>new Response(JSON.stringify(String(path).endsWith('/api/companies')?client.getQueryData(['/api/companies'])||[]:String(path).endsWith('/api/agencies')?[]:{invoices:[proof]}),{status:200})));apiRequest.mockImplementation(async(_method,path)=>{if(path.endsWith('nota-credito'))proof={...proof,stage:'reissue',nc:{id:2,tipo_comprobante:'NCB',punto_venta:1,numero:1}};else proof={...proof,stage:'completed',replacement:{id:3,tipo_comprobante:'FB',punto_venta:1,numero:11,estado:'emitida'}};return new Response(JSON.stringify({id:2}),{status:200});});});
afterEach(()=>{cleanup();client.clear();vi.unstubAllGlobals();});
async function mount(){render(<QueryClientProvider client={client}><ClosedReservationBilling reservation={{id:"closed",status:"checked_out",guest:{lastName:"Prueba",firstName:"Huésped"},room:{roomNumber:"802"}} as any}/></QueryClientProvider>);const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'Cuenta y facturación'}));await user.click(screen.getByRole('button',{name:/^Corregir facturación/}));await user.click(await screen.findByRole('button',{name:'Elegir'}));return user;}
it('requires a total NC before enabling a prefilled replacement and never submits a new payment',async()=>{
 const user=await mount();expect(screen.queryByRole('button',{name:'Confirmar nueva factura'})).not.toBeInTheDocument();await user.type(screen.getByLabelText('Motivo de corrección'),'Razón social incorrecta');await user.click(screen.getByRole('button',{name:'Confirmar NC total'}));
 await screen.findByRole('button',{name:'Confirmar nueva factura'});expect(apiRequest).toHaveBeenLastCalledWith('POST','/api/billing/invoices/1/nota-credito',{closedReservationCorrection:'closed',motivo:'Razón social incorrecta',items:[{sourceId:'accommodation',amount:121}]});
 expect(screen.getByLabelText('Razón social')).toHaveValue('Original');await user.clear(screen.getByLabelText('Razón social'));await user.type(screen.getByLabelText('Razón social'),'Corregida');await user.type(screen.getByLabelText('Motivo de corrección'),'Reemitir a destinatario correcto');await user.click(screen.getByRole('button',{name:'Confirmar nueva factura'}));
 await screen.findByText('Esta factura ya tiene un reemplazo registrado.');const body=apiRequest.mock.calls[1][2];expect(body.cliente.razonSocial).toBe('Corregida');expect(body).not.toHaveProperty('cashArea');expect(body).not.toHaveProperty('paymentId');expect(body).not.toHaveProperty('items');
 expect(screen.getByRole('link',{name:/NC:/})).toHaveAttribute('href','/api/billing/invoices/2/pdf');expect(screen.getByRole('link',{name:/Reemplazo:/})).toHaveAttribute('href','/api/billing/invoices/3/pdf');
});
it('shows a historical proof failure and leaves that invoice disabled',async()=>{
 proof={...base(),blocked:'Sin vínculo seguro por concepto'};render(<QueryClientProvider client={client}><ClosedReservationBilling reservation={{id:"closed",status:"checked_out",guest:{lastName:"Prueba",firstName:"Huésped"},room:{roomNumber:"802"}} as any}/></QueryClientProvider>);await userEvent.setup().click(screen.getByRole('button',{name:'Cuenta y facturación'}));await userEvent.setup().click(screen.getByRole('button',{name:/^Corregir facturación/}));expect(await screen.findByText('Sin vínculo seguro por concepto')).toBeInTheDocument();expect(screen.getByRole('button',{name:'Elegir'})).toBeDisabled();expect(apiRequest).not.toHaveBeenCalled();
});
it('cancels without emitting any document',async()=>{const user=await mount();await user.click(screen.getByRole('button',{name:'Cerrar'}));expect(apiRequest).not.toHaveBeenCalled();});
it('shows the CC credit and requires confirmation of the replacement account',async()=>{
 proof={...base(),stage:'reissue',account:{entityType:'company',entityId:'company1',name:'Empresa original',amount:121},nc:{id:2,tipo_comprobante:'NCB',punto_venta:1,numero:1}};
 client.setQueryData(['/api/companies'],[{id:'company1',razonSocial:'Empresa original',cuilCuit:'30700000001'},{id:'company2',razonSocial:'Empresa nueva',cuilCuit:'30700000002'}]);
 client.setQueryData(['/api/agencies'],[]);
 const user=await mount();
 expect(screen.getByText(/La NC acredita/)).toHaveTextContent('Empresa original');
 await user.type(screen.getByLabelText('Motivo de corrección'),'Cambiar razón social');
 const button=screen.getByRole('button',{name:'Confirmar nueva factura'});
 expect(button).toBeDisabled();
 await user.selectOptions(screen.getByLabelText('Cuenta corriente destinataria'),'company2');
 await user.click(screen.getByRole('checkbox'));
 expect(screen.getByRole('checkbox')).toBeChecked();
 expect(screen.getByLabelText('Cuenta corriente destinataria')).toHaveValue('company2');
 expect(screen.getByLabelText('Motivo de corrección')).toHaveValue('Cambiar razón social');
 await waitFor(()=>expect(screen.getByRole('button',{name:'Confirmar nueva factura'})).toBeEnabled());await user.click(screen.getByRole('button',{name:'Confirmar nueva factura'}));
 expect(apiRequest).toHaveBeenLastCalledWith('POST','/api/reservations/closed/billing-corrections/1/reissue',expect.objectContaining({accountTarget:{entityType:'company',entityId:'company2'},confirmAccountTarget:true}));
});

it("lets a cash original be reissued on CC with an explicit destination", async () => {
  proof = {
    ...base(),
    stage: "reissue",
    totalCents: 12100,
    original: { ...base().original, cash_forma_pago: "efectivo" },
  };
  client.setQueryData(
    ["/api/companies"],
    [{ id: "company2", razonSocial: "Empresa nueva", cuilCuit: "30700000002" }],
  );
  const user = await mount();
  expect(screen.getByLabelText("Condición de venta")).toHaveValue("contado");
  await user.selectOptions(
    screen.getByLabelText("Forma de pago del comprobante"),
    "transferencia",
  );
  expect(screen.getByLabelText("Forma de pago del comprobante")).toHaveValue(
    "transferencia",
  );
  await user.selectOptions(
    screen.getByLabelText("Condición de venta"),
    "cuenta_corriente",
  );
  await user.selectOptions(
    screen.getByLabelText("Cuenta corriente destinataria"),
    "company2",
  );
  await user.clear(screen.getByLabelText("CUIT"));
  await user.type(screen.getByLabelText("CUIT"), "30700000002");
  await user.type(
    screen.getByLabelText("Motivo de corrección"),
    "Pasar factura a cuenta corriente",
  );
  expect(
    screen.getByRole("button", { name: "Confirmar nueva factura" }),
  ).toBeDisabled();
  await user.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirmar nueva factura" }),
    ).toBeEnabled(),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirmar nueva factura" }),
  );
  expect(apiRequest).toHaveBeenLastCalledWith(
    "POST",
    "/api/reservations/closed/billing-corrections/1/reissue",
    expect.objectContaining({
      paymentChoice: { condition: "cuenta_corriente" },
      accountTarget: { entityType: "company", entityId: "company2" },
      confirmAccountTarget: true,
    }),
  );
});
it("opens Volver a facturar on the most recent fully credited invoice directly from the reservation", async () => {
  proof = {
    ...base(),
    stage: "reissue",
    original: { ...base().original, id: 3 },
  };
  render(
    <QueryClientProvider client={client}>
      <ClosedReservationBilling
        reservation={{ id: "closed", status: "checked_out" } as any}
        invoices={[
          {
            id: 1,
            tipo_comprobante: "FA",
            estado: "anulada",
            monto_total: 121,
            monto_acreditado: 121,
          },
          {
            id: 3,
            tipo_comprobante: "FA",
            estado: "anulada",
            monto_total: 121,
            monto_acreditado: 121,
            credit_reapplication_intent: { correctionOriginalInvoiceId: 1 },
          },
        ]}
      />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Volver a facturar" }));
  expect(
    await screen.findByRole("button", { name: "Confirmar nueva factura" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Condición de venta")).toBeInTheDocument();
  expect(apiRequest).not.toHaveBeenCalled();
});
it("allows changing CC to Contado without requiring a destination or registering a new receipt", async () => {
  proof = {
    ...base(),
    stage: "reissue",
    totalCents: 12100,
    account: {
      entityType: "company",
      entityId: "company1",
      name: "Empresa original",
      amount: 121,
    },
  };
  client.setQueryData(
    ["/api/companies"],
    [
      {
        id: "company1",
        razonSocial: "Empresa original",
        cuilCuit: "30700000001",
      },
    ],
  );
  const user = await mount();
  await user.selectOptions(
    screen.getByLabelText("Condición de venta"),
    "contado",
  );
  await user.selectOptions(
    screen.getByLabelText("Forma de pago del comprobante"),
    "tarjeta_debito",
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  await user.type(
    screen.getByLabelText("Motivo de corrección"),
    "Cambiar forma del comprobante",
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirmar nueva factura" }),
    ).toBeEnabled(),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirmar nueva factura" }),
  );
  expect(apiRequest).toHaveBeenLastCalledWith(
    "POST",
    "/api/reservations/closed/billing-corrections/1/reissue",
    expect.objectContaining({
      paymentChoice: { condition: "contado", method: "tarjeta_debito" },
    }),
  );
});
it("freezes the recorded condition and recipient while resuming an authorized attempt", async () => {
  proof = {
    ...base(),
    stage: "pending",
    replacement: {
      ...base().original,
      id: 3,
      cash_forma_pago_detalle: [{ method: "transferencia", amount: 121 }],
      credit_reapplication_intent: {
        correctionPaymentChoice: {
          condition: "contado",
          method: "transferencia",
        },
      },
    },
  };
  await mount();
  expect(screen.getByLabelText("Condición de venta")).toBeDisabled();
  expect(screen.getByLabelText("Forma de pago del comprobante")).toHaveValue(
    "transferencia",
  );
  expect(screen.getByLabelText("Forma de pago del comprobante")).toBeDisabled();
  expect(screen.getByLabelText("Razón social")).toBeDisabled();
  expect(screen.getByLabelText("Buscar empresa para la nueva factura")).toBeDisabled();
});

const fiscalCompany = {
  id: "ente", razonSocial: "Empresa de prueba exenta", cuilCuit: "30-70000000-2",
  condicionIva: "exento", direccion: "Domicilio de prueba 123",
  condicionVentaPredeterminada: "cuenta_corriente",
};
function enableCompanySearch() {
  const fallback = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((...args) => String(args[0]).startsWith("/api/companies/search?")
    ? Promise.resolve(new Response(JSON.stringify([fiscalCompany]), { status: 200 }))
    : fallback(...args));
}
it("searches a fiscal company independently of Contado and does not turn its default CC condition into a debt", async () => {
  proof = { ...base(), stage: "reissue", original: { ...base().original, cash_forma_pago: "efectivo" } };
  enableCompanySearch();
  const user = await mount();
  await user.selectOptions(screen.getByLabelText("Forma de pago del comprobante"), "transferencia");
  await user.type(screen.getByLabelText("Buscar empresa para la nueva factura"), "Empresa");
  await user.click(await screen.findByRole("button", { name: /Empresa de prueba exenta · CUIT/ }));
  expect(screen.getByLabelText("Razón social")).toHaveValue(fiscalCompany.razonSocial);
  expect(screen.getByLabelText("CUIT")).toHaveValue("30700000002");
  expect(screen.getByLabelText("DNI")).toHaveValue("");
  expect(screen.getByLabelText("Condición IVA")).toHaveValue("Exento");
  expect(screen.getByLabelText("Domicilio")).toHaveValue(fiscalCompany.direccion);
  expect(screen.getByLabelText("Tipo de factura")).toHaveValue("FB");
  expect(screen.getByLabelText("Condición de venta")).toHaveValue("contado");
  expect(screen.getByLabelText("Forma de pago del comprobante")).toHaveValue("transferencia");
  expect(screen.queryByLabelText("Cuenta corriente destinataria")).not.toBeInTheDocument();
  expect(apiRequest).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText("Motivo de corrección"), "Reemplazar destinatario fiscal");
  await user.click(screen.getByRole("button", { name: "Confirmar nueva factura" }));
  await screen.findByText("Esta factura ya tiene un reemplazo registrado.");
  expect(apiRequest).toHaveBeenLastCalledWith("POST", "/api/reservations/closed/billing-corrections/1/reissue", expect.objectContaining({
    cliente: { razonSocial: fiscalCompany.razonSocial, cuit: "30700000002", dni: "", condicionIva: "Exento", domicilio: fiscalCompany.direccion },
    paymentChoice: { condition: "contado", method: "transferencia" },
    accountTarget: { entityType: "company", entityId: "" }, confirmAccountTarget: false,
  }));
  const body = apiRequest.mock.calls.at(-1)![2];
  for (const forbidden of ["paymentId", "cashArea", "cashFormaPago", "cashFormaPagoDetalle"]) expect(body).not.toHaveProperty(forbidden);
});

it("requires renewed CC confirmation after selecting or manually editing the fiscal recipient", async () => {
  proof = { ...base(), stage: "reissue", totalCents: 12100, account: { entityType: "company", entityId: "company1", name: "Original", amount: 121 } };
  client.setQueryData(["/api/companies"], [fiscalCompany]);
  enableCompanySearch();
  const user = await mount();
  await user.selectOptions(screen.getByLabelText("Cuenta corriente destinataria"), "ente");
  await user.type(screen.getByLabelText("Motivo de corrección"), "Corregir destinatario de la deuda");
  await user.click(screen.getByRole("checkbox"));
  expect(screen.getByRole("checkbox")).toBeChecked();
  await user.type(screen.getByLabelText("Buscar empresa para la nueva factura"), "Empresa");
  await user.click(await screen.findByRole("button", { name: /Empresa de prueba exenta · CUIT/ }));
  expect(screen.getByLabelText("Condición de venta")).toHaveValue("cuenta_corriente");
  expect(screen.getByLabelText("Cuenta corriente destinataria")).toHaveValue("ente");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Confirmar nueva factura" })).toBeDisabled();
  await user.click(screen.getByRole("checkbox"));
  await user.type(screen.getByLabelText("Domicilio"), " piso 1");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(apiRequest).not.toHaveBeenCalled();
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Confirmar nueva factura" }));
  await screen.findByText("Esta factura ya tiene un reemplazo registrado.");
  expect(apiRequest.mock.calls.at(-1)![2]).toMatchObject({ paymentChoice: { condition: "cuenta_corriente" }, accountTarget: { entityType: "company", entityId: "ente" }, confirmAccountTarget: true });
});

it("opens the same replacement with recipient search and sale condition from Cuenta y facturación after a total NC", async () => {
  proof = { ...base(), stage: "reissue" };
  render(<QueryClientProvider client={client}><ClosedReservationBilling
    reservation={{ id: "closed", status: "checked_out" } as any}
    invoices={[{ id: 1, tipo_comprobante: "FB", estado: "anulada", monto_total: 121, monto_acreditado: 121 }]}
  /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Cuenta y facturación" }));
  expect(screen.getAllByRole("button")[0]).toHaveTextContent("Volver a facturar después de la NC");
  expect(screen.getByRole("button", { name: /^Facturar otros pendientes/ })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /^Volver a facturar después de la NC/ }));
  expect(await screen.findByLabelText("Buscar empresa para la nueva factura")).toBeEnabled();
  expect(screen.getByLabelText("Condición de venta")).toBeEnabled();
  expect(screen.getByRole("button", { name: "Confirmar nueva factura" })).toBeDisabled();
  expect(apiRequest).not.toHaveBeenCalled();
});
