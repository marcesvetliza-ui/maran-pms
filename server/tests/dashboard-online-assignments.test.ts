import express from 'express';
import type {Server} from 'node:http';
import {afterEach,expect,it,vi} from 'vitest';
vi.mock('../auth',()=>({requireAuth:(req:any,res:any,next:()=>void)=>{const role=req.get('x-role');if(!role)return res.sendStatus(401);req.user={id:role,role};next();}}));
vi.mock('../channex/access',()=>({channexAccess:async(id:string)=>({read:['ota','both'].includes(id)})}));
vi.mock('../permissions',()=>({hasPermission:(role:string)=>['motor','both'].includes(role)}));
import {registerDashboardOnlineAssignments} from '../dashboardOnlineAssignments';
let server:Server;
afterEach(async()=>{if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));});
async function start(query:any){const app=express();registerDashboardOnlineAssignments(app,{query} as any);await new Promise<void>(resolve=>{server=app.listen(0,'127.0.0.1',resolve);});return `http://127.0.0.1:${(server.address() as any).port}/api/dashboard/unassigned-online`;}

it('requires authentication and source permissions before reading queues',async()=>{
  const query=vi.fn(),url=await start(query);
  expect((await fetch(url)).status).toBe(401);expect((await fetch(url,{headers:{'x-role':'none'}})).status).toBe(403);expect(query).not.toHaveBeenCalled();
});
it.each(['ota','motor','both'])('reads only permitted sources for %s and exposes no source payload or credentials',async role=>{
  const query=vi.fn(async()=>({rows:[{total:1,items:[{id:'safe',guest:'Synthetic Guest'}]}]})),url=await start(query);
  const result=await fetch(url,{headers:{'x-role':role}}),body=await result.json();
  expect(result.status).toBe(200);expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(query).toHaveBeenCalledTimes(role==='both'?2:1);
  expect(body.ota===null).toBe(role==='motor');expect(body.motor===null).toBe(role==='ota');
  for(const [sql] of query.mock.calls)expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER)\b/);
});
it('reports a failed source as unavailable while retaining the other count',async()=>{
  const query=vi.fn(async(sql:string)=>{if(sql.includes('channex_inbound_revisions'))throw Error('private database detail');return {rows:[{total:2,items:[]}]};});
  const url=await start(query),response=await fetch(url,{headers:{'x-role':'both'}}),body=await response.json();
  expect(body).toMatchObject({ota:{total:null,items:[],error:expect.any(String)},motor:{total:2}});expect(JSON.stringify(body)).not.toContain('private database detail');
});
