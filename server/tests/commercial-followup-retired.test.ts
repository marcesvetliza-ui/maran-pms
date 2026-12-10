import express from "express";
import type { Server } from "node:http";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
vi.mock("../auth", () => ({ requireAuth: (req:any,res:any,next:any) => req.get("x-role") ? next() : res.status(401).json({message:"Autenticación requerida"}) }));
import { COMMERCIAL_ROOT } from "@shared/commercialFollowup";
import { registerCommercialFollowup } from "../commercialFollowup";
let server:Server,base:string;
beforeAll(async () => {
  const app=express();app.use(express.json());registerCommercialFollowup(app);
  app.use((_req,res)=>res.status(418).json({message:"Otra ruta"}));
  server=app.listen(0,"127.0.0.1");await new Promise<void>(resolve=>server.once("listening",resolve));
  base="http://127.0.0.1:"+(server.address() as any).port;
});
afterAll(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));});
it("conserva autenticación antes de responder sobre el módulo retirado",async()=>{
  for (const root of ["/api/commercial-followup", "/api/hospitality/commercial"]) expect((await fetch(base+root)).status).toBe(401);
});
it.each(["GET","POST","PATCH","DELETE"])("impide %s incluso a administradores y clientes anteriores",async method=>{
  for(const path of ["","/","/owners","/sources/quote/original","/archived-opportunity","/archived-opportunity/actions"]){
    const r=await fetch(base+COMMERCIAL_ROOT+path,{method,headers:{"x-role":"admin","content-type":"application/json"},...(["POST","PATCH"].includes(method)?{body:JSON.stringify({notes:"No debe guardarse"})}:{})});
    expect(r.status).toBe(404);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(await r.json()).toEqual({message:"El seguimiento comercial ya no está disponible."});
  }
});
it("no intercepta otras rutas por coincidencia parcial",async()=>{
  expect((await fetch(base+"/api/commercial-followup-other",{headers:{"x-role":"admin"}})).status).toBe(418);
});
