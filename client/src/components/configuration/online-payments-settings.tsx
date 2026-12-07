import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "../ui/card";
type Settings={mode:"test";configured:boolean;collectorId:string|null;webhookUrl:string;createdAt:string|null};
export function OnlinePaymentsSettings(){
 const [token,setToken]=useState(""),[secret,setSecret]=useState(""),[message,setMessage]=useState("");
 const settings=useQuery<Settings>({queryKey:["online-payment-settings"],retry:false,queryFn:async()=>(await apiRequest("GET","/api/online-payments/settings")).json()});
 const save=useMutation({mutationFn:async()=>(await apiRequest("PUT","/api/online-payments/settings",{accessToken:token,webhookSecret:secret})).json(),
  onSuccess:async()=>{setToken("");setSecret("");setMessage("Cuenta de pruebas verificada. Ya podés generar un enlace desde una reserva individual.");await settings.refetch();},onError:e=>setMessage(parseApiError(e))});
 return <Card><CardHeader><CardTitle>Pagos online · Mercado Pago</CardTitle><CardDescription>Primera etapa: señas de reservas individuales en el entorno de pruebas de Xenia.</CardDescription></CardHeader><CardContent className="space-y-5">
  {settings.isError?<p role="alert">No se pudo consultar la configuración. <Button variant="outline" onClick={()=>void settings.refetch()}>Reintentar</Button></p>:settings.data&&<>
   <p className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">{settings.data.configured?`Cuenta de pruebas configurada: ${settings.data.collectorId}.` : "Todavía no hay una cuenta de pruebas configurada."}</p>
   <div><Label>URL de notificaciones</Label><Input readOnly aria-label="URL de notificaciones" value={settings.data.webhookUrl}/><p className="mt-2 text-sm text-muted-foreground">En Tus integraciones de Mercado Pago, configurá Webhooks para pagos de prueba con esta URL. Copiá la clave de firma que te muestra Mercado Pago y cargala abajo.</p></div>
  </>}
  <div className="grid gap-4 md:grid-cols-2"><div><Label htmlFor="mp-test-token">Access Token de prueba</Label><Input id="mp-test-token" type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)} disabled={save.isPending}/></div><div><Label htmlFor="mp-test-signature">Clave de firma de Webhooks</Label><Input id="mp-test-signature" type="password" autoComplete="off" value={secret} onChange={e=>setSecret(e.target.value)} disabled={save.isPending}/></div></div>
  <p className="text-sm text-muted-foreground">Podés usar credenciales TEST o las de una cuenta vendedora de prueba de Argentina. Las credenciales se guardan cifradas y no vuelven a mostrarse.</p>
  <Button className="max-w-full whitespace-normal" disabled={save.isPending||token.trim().length<20||secret.trim().length<16} onClick={()=>save.mutate()}>{save.isPending?"Verificando cuenta…":"Verificar y guardar credenciales de prueba"}</Button>
  {message&&<p role={save.isError?"alert":"status"} className="text-sm">{message}</p>}
 </CardContent></Card>;
}
