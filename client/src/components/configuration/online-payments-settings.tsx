import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "../ui/card";
import { formatDisplayDateTime } from "@shared/date-display";
type Settings={mode:"test";configured:boolean;collectorId:string|null;webhookUrl:string;createdAt:string|null};
type AccountCheck={collectorId:string;siteId:"MLA";testUser:boolean;credentialKind:"test"|"test_account";checkedAt:string};
export function OnlinePaymentsSettings(){
 const [token,setToken]=useState(""),[secret,setSecret]=useState(""),[message,setMessage]=useState("");
 const settings=useQuery<Settings>({queryKey:["online-payment-settings"],retry:false,queryFn:async()=>(await apiRequest("GET","/api/online-payments/settings")).json()});
 const inspect=useMutation<AccountCheck,Error>({mutationFn:async()=>(await apiRequest("POST","/api/online-payments/settings/inspect")).json()});
 const save=useMutation({mutationFn:async()=>(await apiRequest("PUT","/api/online-payments/settings",{accessToken:token,webhookSecret:secret})).json(),
  onSuccess:async()=>{setToken("");setSecret("");inspect.reset();setMessage("Credenciales de prueba guardadas. La consulta de la cuenta fue correcta; falta comprobar el pago desde el checkout.");await settings.refetch();},onError:e=>setMessage(parseApiError(e))});
 return <Card><CardHeader><CardTitle>Pagos online · Mercado Pago</CardTitle><CardDescription>Primera etapa: señas de reservas individuales en el entorno de pruebas de Xenia.</CardDescription></CardHeader><CardContent className="space-y-5">
  {settings.isError?<p role="alert">No se pudo consultar la configuración. <Button variant="outline" onClick={()=>void settings.refetch()}>Reintentar</Button></p>:settings.data&&<>
   <p className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">{settings.data.configured?`Credenciales configuradas · Cuenta receptora: ${settings.data.collectorId}.` : "Todavía no hay una cuenta de pruebas configurada."}</p>
   {settings.data.configured&&<div className="space-y-3 rounded-xl border p-4">
    <Button variant="outline" disabled={save.isPending||inspect.isPending} onClick={()=>inspect.mutate()}>{inspect.isPending?"Consultando cuenta…":"Revisar cuenta guardada"}</Button>
    <p className="text-sm text-muted-foreground">Consulta las credenciales guardadas sin crear enlaces ni cobros. No hace falta volver a ingresar las claves.</p>
    {inspect.isError&&<p role="alert" className="text-sm">{parseApiError(inspect.error)}</p>}
    {inspect.isSuccess&&<div role="status" className="space-y-2 text-sm">
     <p><strong>Cuenta receptora:</strong> {inspect.data.collectorId} · Argentina</p>
     <p><strong>Tipo de cuenta informado por Mercado Pago:</strong> {inspect.data.testUser?"Cuenta de prueba":"Cuenta habitual (sin identificación test_user)"}</p>
     <p><strong>Credencial:</strong> {inspect.data.credentialKind==="test"?"Token TEST":"Credencial de una cuenta identificada como de prueba"}</p>
     {(!inspect.data.testUser||inspect.data.credentialKind!=="test_account")&&<p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">Para probar Checkout Pro, configurá las credenciales APP_USR de la cuenta vendedora de prueba. El token TEST de la cuenta habitual corresponde a otro modo de integración. Los enlaces anteriores conservan sus datos para consultar sus pagos.</p>}
     <p>La consulta de la cuenta fue correcta. Esto no confirma que el checkout o el pago hayan funcionado. El comprador debe usar una cuenta de prueba distinta de la cuenta receptora.</p>
     <p className="text-xs text-muted-foreground">Consultado: {formatDisplayDateTime(inspect.data.checkedAt)}</p>
    </div>}
   </div>}
   <div><Label>URL de notificaciones</Label><Input readOnly aria-label="URL de notificaciones" value={settings.data.webhookUrl}/><p className="mt-2 text-sm text-muted-foreground">En Tus integraciones de Mercado Pago, configurá Webhooks para pagos de prueba con esta URL. Copiá la clave de firma que te muestra Mercado Pago y cargala abajo.</p></div>
  </>}
  <div className="grid gap-4 md:grid-cols-2"><div><Label htmlFor="mp-test-token">Access Token de prueba</Label><Input id="mp-test-token" type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)} disabled={save.isPending}/></div><div><Label htmlFor="mp-test-signature">Clave de firma de Webhooks</Label><Input id="mp-test-signature" type="password" autoComplete="off" value={secret} onChange={e=>setSecret(e.target.value)} disabled={save.isPending}/></div></div>
  <p className="text-sm text-muted-foreground">Usá las credenciales APP_USR de la cuenta vendedora de prueba de Argentina. En Mercado Pago pueden llamarse «credenciales productivas de una cuenta de prueba»: deben pertenecer a esa cuenta de prueba. Las credenciales se guardan cifradas y no vuelven a mostrarse.</p>
  <Button className="max-w-full whitespace-normal" disabled={save.isPending||inspect.isPending||token.trim().length<20||secret.trim().length<16} onClick={()=>save.mutate()}>{save.isPending?"Verificando cuenta…":"Verificar y guardar credenciales de prueba"}</Button>
  {message&&<p role={save.isError?"alert":"status"} className="text-sm">{message}</p>}
 </CardContent></Card>;
}
