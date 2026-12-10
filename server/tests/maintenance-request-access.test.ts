import express from 'express';
import { beforeAll,afterAll,beforeEach,it,expect,vi } from 'vitest';
const {keys,storage,db}=vi.hoisted(()=>({
  keys:new Set<string>(),
  storage:{generateWorkOrderCode:vi.fn(()=> 'OT-test'),createWorkOrder:vi.fn(async (data:any)=>({id:'created-order',...data})),getRoom:vi.fn(async(id:string)=>id==='room-1'?{id}:undefined),createMaintenanceBlock:vi.fn(async(data:any)=>({id:'block',...data}))},
  db:{select:vi.fn(()=>({from:vi.fn(async()=>[{id:'room-1',roomNumber:'206',floor:2,status:'available'}])})),execute:vi.fn()},
}));
vi.mock('../permissions',()=>({hasPermission:(_role:string,key:string)=>keys.has(key)}));
vi.mock('../db-storage',()=>({storage}));
vi.mock('../db',()=>({withDatabaseTransaction:async(action:any)=>action(),db,pool:{}}));
vi.mock('../maintenance/roomPreventiveRoutes',()=>({registerRoomPreventiveRoutes:()=>{}}));
vi.mock('../auth',()=>({
  requireAuth:(req:any,res:any,next:any)=>req.user?next():res.status(401).json({message:'No autenticado'}),
  requirePermission:(key:string)=>(_req:any,res:any,next:any)=>keys.has(key)?next():res.status(403).json({message:'Sin permiso'}),
}));
import { customRoleAccess } from '../customRoleAccess';
import { registerMaintenanceRoutes } from '../routes/maintenance';
import { MAINTENANCE_VIEW,MAINTENANCE_REQUEST_CREATE } from '@shared/maintenanceRequests';
let server:any,url:string,actor:any;
beforeAll(async()=>{
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user=actor;next();});app.use('/api',customRoleAccess);registerMaintenanceRoutes(app);
  server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));url=`http://127.0.0.1:${server.address().port}`;
});
afterAll(async()=>{if(server)await new Promise<void>(r=>server.close(()=>r()));});
beforeEach(()=>{vi.clearAllMocks();keys.clear();keys.add(MAINTENANCE_VIEW);keys.add(MAINTENANCE_REQUEST_CREATE);actor={id:'hr-actor',role:'custom_rrhh',fullName:'Responsable RRHH',username:'rrhh'};});
const request=(method:string,path:string,body?:unknown)=>fetch(url+path,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});

it('creates a pending request with the session actor and no room blocking or assignment',async()=>{
  const result=await request('POST','/api/maintenance/work-orders',{title:' Revisar luz ',roomId:'room-1',category:'electrical',priority:'high',notes:'Sector RRHH'});
  expect(result.status).toBe(201);
  expect(await result.json()).toMatchObject({title:'Revisar luz',status:'pending',assignedToId:null,reportedBy:'Responsable RRHH',maintenanceBlock:null});
  expect(storage.createWorkOrder).toHaveBeenCalledWith(expect.objectContaining({reportedAt:expect.any(Date),status:'pending',assignedToId:null}));
  expect(storage.createMaintenanceBlock).not.toHaveBeenCalled();
});
it('requires authentication and both independent permissions before any mutation',async()=>{
  actor=null;expect((await request('POST','/api/maintenance/work-orders',{title:'Repair'})).status).toBe(401);
  actor={role:'custom_rrhh'};keys.delete(MAINTENANCE_REQUEST_CREATE);expect((await request('POST','/api/maintenance/work-orders',{title:'Repair'})).status).toBe(403);
  keys.add(MAINTENANCE_REQUEST_CREATE);keys.delete(MAINTENANCE_VIEW);expect((await request('POST','/api/maintenance/work-orders',{title:'Repair'})).status).toBe(403);
  expect(storage.createWorkOrder).not.toHaveBeenCalled();expect(storage.generateWorkOrderCode).not.toHaveBeenCalled();
});
it.each([{status:'completed'},{assignedToId:'staff'},{blockRoom:true},{blockFrom:'2091-01-01'},{estimatedCost:'100'},{actualCost:'1'},{reportedBy:'Other actor'},{reportedAt:'2000-01-01'},{id:'reused-id'},{title:'  '},{category:'unknown'},{priority:'unknown'}])('rejects extra powers or invalid input without creating a partial request: %j',async extra=>{
  expect((await request('POST','/api/maintenance/work-orders',{title:'Repair',...extra})).status).toBe(400);
  expect(storage.createWorkOrder).not.toHaveBeenCalled();expect(storage.createMaintenanceBlock).not.toHaveBeenCalled();expect(storage.generateWorkOrderCode).not.toHaveBeenCalled();
});
it('rejects an unknown room but accepts a request for a named common area',async()=>{
  expect((await request('POST','/api/maintenance/work-orders',{title:'Repair',roomId:'unknown'})).status).toBe(400);
  expect(storage.createWorkOrder).not.toHaveBeenCalled();
  const result=await request('POST','/api/maintenance/work-orders',{title:'Repair',location:'Oficina RRHH'});expect(result.status).toBe(201);expect(await result.json()).toMatchObject({roomId:null,location:'Oficina RRHH'});
});
it('does not turn creation permission into management of existing orders, staff, blocks or preventive tasks',async()=>{
  for(const [method,path] of [['PATCH','/api/maintenance/work-orders/order'],['DELETE','/api/maintenance/work-orders/order'],['POST','/api/maintenance/staff'],['POST','/api/maintenance/blocks'],['POST','/api/maintenance/preventive']]) expect((await request(method,path,{})).status).toBe(403);
  expect(storage.createWorkOrder).not.toHaveBeenCalled();expect(storage.createMaintenanceBlock).not.toHaveBeenCalled();
});
it('provides a module-scoped room lookup without exposing guests, tariffs or reservation fields',async()=>{
  const result=await request('GET','/api/maintenance/request-rooms');expect(result.status).toBe(200);expect(result.headers.get('cache-control')).toBe('private, no-store');
  const rows=await result.json();expect(Object.keys(rows[0]).sort()).toEqual(['floor','id','roomNumber','status']);
  expect(Object.keys(db.select.mock.calls[0][0]).sort()).toEqual(['floor','id','roomNumber','status']);
  keys.delete(MAINTENANCE_VIEW);expect((await request('GET','/api/maintenance/request-rooms')).status).toBe(403);
});
it('keeps the historic workflow and its session attribution for existing roles',async()=>{
  actor={id:'reception',role:'reception',fullName:'Recepción'};keys.clear();keys.add(MAINTENANCE_REQUEST_CREATE);
  const result=await request('POST','/api/maintenance/work-orders',{title:'Historic workflow',status:'assigned',assignedToId:'staff',estimatedCost:'100',roomId:'room-1',blockRoom:true,blockFrom:'2091-01-01',blockTo:'2091-01-02',blockedBy:'Reception'});
  expect(result.status).toBe(201);expect(await result.json()).toMatchObject({status:'assigned',assignedToId:'staff',estimatedCost:'100',reportedBy:'Recepción'});expect(storage.createMaintenanceBlock).toHaveBeenCalledTimes(1);
});
it('also honors an explicit creation revocation for a historic role',async()=>{
  actor={id:'reception',role:'reception',fullName:'Recepción'};keys.clear();
  expect((await request('POST','/api/maintenance/work-orders',{title:'Revoked'})).status).toBe(403);
  expect(storage.createWorkOrder).not.toHaveBeenCalled();
});
