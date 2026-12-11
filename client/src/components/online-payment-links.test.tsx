import { cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const auth=vi.hoisted(()=>({allowed:true}));
vi.mock("@/App",()=>({useAuth:()=>({user:{id:"online-user"},hasPermission:()=>auth.allowed})}));
import { OnlinePaymentLinks } from "./online-payment-links";
import { OnlinePaymentsSettings } from "./configuration/online-payments-settings";
let client:QueryClient;
afterEach(()=>{cleanup();client?.clear();sessionStorage.clear();vi.unstubAllGlobals();});
beforeEach(()=>{auth.allowed=true;});
function mount(node:any){client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);}
const link=(body:any)=>({...body,status:"ready",checkoutUrl:"https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=test",createdAt:new Date().toISOString(),message:null,receipts:[]});
it("does not query or expose the action without permission",()=>{
 const fetch=vi.fn();vi.stubGlobal("fetch",fetch);auth.allowed=false;
 mount(<OnlinePaymentLinks reservationId="res-1" suggestedAmount={100} onRecorded={vi.fn()}/>);
 expect(screen.queryByText(/Enlace de pago/)).not.toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
});
it("creates a fixed amount and expiration without recording a payment from the browser",async()=>{
 const writes:any[]=[],links:any[]=[];vi.stubGlobal("fetch",vi.fn(async(url:string,init:any)=>{
  if(init?.method==="POST"){const body=JSON.parse(init.body);writes.push({url,body});links.push(link(body));return Response.json(links[0]);}return Response.json(links);
 }));
 mount(<OnlinePaymentLinks reservationId="res-1" suggestedAmount={100} onRecorded={vi.fn()}/>);
 const user=userEvent.setup();await user.click(screen.getByRole("button",{name:/Enlace de pago/}));await user.click(await screen.findByRole("button",{name:"Generar enlace de prueba"}));
 await user.click(await screen.findByRole("button",{name:"Copiar mensaje"}));
 const shared=await navigator.clipboard.readText();expect(shared).toContain("Maran Suites & Towers te envía el siguiente enlace de pago:");expect(shared).toContain(links[0].checkoutUrl);expect(shared).toContain("[PRUEBA]");
 expect(await screen.findByRole("button",{name:"Mensaje copiado"})).toBeVisible();
 expect(screen.getByLabelText("Mensaje listo para compartir")).toHaveAttribute("readonly");
 expect(writes).toHaveLength(1);expect(writes[0]).toMatchObject({url:"/api/online-payments/links",body:{reservationId:"res-1",amount:"100.00"}});
 expect(writes[0].body.id).toMatch(/^[0-9a-f-]{36}$/);expect(sessionStorage.length).toBe(0);
});
it("preserves an uncertain request across closing and resends exactly the same identity",async()=>{
 const writes:any[]=[],links:any[]=[];let first=true;
 vi.stubGlobal("fetch",vi.fn(async(_url:string,init:any)=>{
  if(init?.method==="POST"){const body=JSON.parse(init.body);writes.push(body);if(first){first=false;throw Error("Respuesta perdida");}links.push(link(body));return Response.json(links[0]);}return Response.json(links);
 }));
 mount(<OnlinePaymentLinks reservationId="res-1" suggestedAmount={100} onRecorded={vi.fn()}/>);
 const user=userEvent.setup();await user.click(screen.getByRole("button",{name:/Enlace de pago/}));await user.click(await screen.findByRole("button",{name:"Generar enlace de prueba"}));
 await screen.findByRole("alert");expect(screen.getByLabelText("Importe de la seña (ARS)")).toBeDisabled();
 await user.keyboard('{Escape}');await user.click(screen.getByRole("button",{name:/Enlace de pago/}));await user.click(await screen.findByRole("button",{name:"Consultar mismo intento"}));
 await waitFor(()=>expect(writes).toHaveLength(2));expect(writes[1]).toEqual(writes[0]);await screen.findByRole("button",{name:"Copiar mensaje"});
});
it("keeps the form editable when the server proves no link was created",async()=>{
 vi.stubGlobal("fetch",vi.fn(async(_url:string,init:any)=>init?.method==="POST"?Response.json({error:"Configurá Mercado Pago",notCreated:true},{status:409}):Response.json([])));
 mount(<OnlinePaymentLinks reservationId="res-1" suggestedAmount={100} onRecorded={vi.fn()}/>);
 const user=userEvent.setup();await user.click(screen.getByRole("button",{name:/Enlace de pago/}));await user.click(await screen.findByRole("button",{name:"Generar enlace de prueba"}));
 await screen.findByRole("alert");expect(screen.getByLabelText("Importe de la seña (ARS)")).toBeEnabled();expect(screen.getByLabelText("Importe de la seña (ARS)")).toHaveValue(100);expect(sessionStorage.length).toBe(0);
});
it("shows an approved but unposted payment without offering to charge it again",async()=>{
 const record={...link({id:"one",reservationId:"res-1",amount:"100.00",expiresAt:new Date().toISOString()}),status:"approved",message:"Pago aprobado; registro pendiente. No vuelvas a cobrar.",receipts:[]};
 vi.stubGlobal("fetch",vi.fn(async()=>Response.json([record])));
 mount(<OnlinePaymentLinks reservationId="res-1" suggestedAmount={100} onRecorded={vi.fn()}/>);
 await userEvent.click(screen.getByRole("button",{name:/Enlace de pago/}));expect(await screen.findByText("Pago aprobado")).toBeVisible();expect(screen.queryByRole("button",{name:"Copiar mensaje"})).not.toBeInTheDocument();expect(screen.queryByLabelText("Mensaje listo para compartir")).not.toBeInTheDocument();
});
it("loads and saves masked settings without storing credentials in session storage",async()=>{
 const writes:any[]=[];
 vi.stubGlobal("fetch",vi.fn(async(_url:string,init:any)=>{
  if(init?.method==="PUT")writes.push(JSON.parse(init.body));return Response.json({mode:"test",configured:writes.length>0,collectorId:writes.length?"12345":null,webhookUrl:"https://demo.maranpms.com.ar/api/public/online-payments/mercadopago"});
 }));
 mount(<OnlinePaymentsSettings/>);const user=userEvent.setup();
 await screen.findByLabelText("URL de notificaciones");await user.type(screen.getByLabelText("Access Token de prueba"),"APP_USR-synthetic-private-token");await user.type(screen.getByLabelText("Clave de firma de Webhooks"),"synthetic-signing-secret");
 await user.click(screen.getByRole("button",{name:"Verificar y guardar credenciales de prueba"}));await screen.findByText(/Credenciales de prueba guardadas/);
 expect(writes).toHaveLength(1);expect(screen.getByLabelText("Access Token de prueba")).toHaveValue("");expect(screen.getByLabelText("Clave de firma de Webhooks")).toHaveValue("");expect(sessionStorage.length).toBe(0);
});
it("inspects the saved account without resending secrets or creating a payment link",async()=>{
 const calls:any[]=[];
 vi.stubGlobal("fetch",vi.fn(async(url:string,init:any)=>{
  calls.push({url,method:init?.method??"GET",body:init?.body});
  if(url.endsWith("/inspect"))return Response.json({collectorId:"12345",siteId:"MLA",testUser:false,credentialKind:"test",checkedAt:new Date().toISOString()});
  return Response.json({mode:"test",configured:true,collectorId:"12345",webhookUrl:"https://demo.maranpms.com.ar/api/public/online-payments/mercadopago"});
 }));
 mount(<OnlinePaymentsSettings/>);
 await userEvent.click(await screen.findByRole("button",{name:"Revisar cuenta guardada"}));
 expect(await screen.findByText("Cuenta habitual (sin identificación test_user)")).toBeVisible();
 expect(screen.getByText(/Esto no confirma que el checkout/)).toBeVisible();
 expect(calls.filter(c=>c.method!=="GET")).toEqual([{url:"/api/online-payments/settings/inspect",method:"POST",body:undefined}]);
 expect(screen.getByLabelText("Access Token de prueba")).toHaveValue("");
 expect(sessionStorage.length).toBe(0);
});

it("releases a lost creation attempt when an already posted payment has no reusable checkout URL",async()=>{
 const pending={id:"12345678-1234-4234-8234-123456789012",reservationId:"res-1",amount:"100.00",expiresAt:new Date(Date.now()+3600000).toISOString()};
 sessionStorage.setItem("mp-test-link:online-user:res-1",JSON.stringify(pending));
 const record={...link(pending),status:"posted",checkoutUrl:null,receipts:[{id:"123",status:"approved",posting:"posted",paymentId:"local-payment",message:null}]};
 const fetch=vi.fn(async()=>Response.json([record]));vi.stubGlobal("fetch",fetch);const onRecorded=vi.fn();
 mount(<OnlinePaymentLinks reservationId="res-1" suggestedAmount={100} onRecorded={onRecorded}/>);
 await userEvent.click(screen.getByRole("button",{name:/Enlace de pago/}));
 expect(await screen.findByText("Anticipo registrado")).toBeVisible();
 await waitFor(()=>expect(sessionStorage.length).toBe(0));expect(screen.getByLabelText("Importe de la seña (ARS)")).toBeEnabled();
 expect(screen.queryByRole("button",{name:"Consultar mismo intento"})).not.toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"Copiar mensaje"})).not.toBeInTheDocument();
 expect(fetch.mock.calls.every((call:any[])=>!call[1]?.method||call[1].method==='GET')).toBe(true);expect(onRecorded).toHaveBeenCalledTimes(1);
});
