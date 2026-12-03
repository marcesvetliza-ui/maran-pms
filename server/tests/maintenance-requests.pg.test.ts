import express from 'express';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { beforeAll,afterAll,describe,it,expect,vi } from 'vitest';
import { MAINTENANCE_REQUEST_CREATE,MAINTENANCE_VIEW } from '@shared/maintenanceRequests';

const testUrl=process.env.DATABASE_URL;
const enabled=!!testUrl && process.env.ALLOW_DESTRUCTIVE_PG_TESTS==='true';
if(enabled){const parsed=new URL(testUrl!);if(!['127.0.0.1','localhost'].includes(parsed.hostname)||!/(^|_)test(_|$)/.test(parsed.pathname.slice(1)))throw Error('Maintenance permissions require a disposable local test database');}

describe.skipIf(!enabled)('Repair requests with real sessions and PostgreSQL',()=>{
  let pool:pg.Pool,server:http.Server,url:string,adminCookie='',hrCookie='',prior:any[],oldRoles:any[],financialBefore:any;
  const suffix=randomUUID(),roomId=`request-room-${suffix}`,typeId=`request-type-${suffix}`,adminId=randomUUID(),hrId=randomUUID(),password=randomUUID();
  async function api(method:string,path:string,body?:unknown,cookie=hrCookie){
    const response=await fetch(url+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,body:response.status===204?null:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]||''};
  }
  async function finance(){return (await pool.query(`SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM sales_invoices) AS invoices,(SELECT count(*) FROM account_movements) AS accounts,(SELECT count(*) FROM cash_movements) AS cash`)).rows[0];}
  beforeAll(async()=>{
    vi.stubEnv('SESSION_SECRET',randomUUID());
    vi.stubEnv('OPENAI_API_KEY','unused-local-test');vi.stubEnv('AI_INTEGRATIONS_OPENAI_API_KEY','unused-local-test');vi.stubEnv('AI_INTEGRATIONS_OPENAI_BASE_URL','http://127.0.0.1:1');
    pool=new pg.Pool({connectionString:testUrl});
    const {setupAuth,hashPassword}=await import('../auth');
    prior=(await pool.query(`SELECT role,resource_key FROM role_permissions WHERE role='custom_rrhh' ORDER BY resource_key`)).rows;
    oldRoles=(await pool.query(`SELECT role,resource_key FROM role_permissions WHERE role NOT LIKE 'custom_%' ORDER BY role,resource_key`)).rows;
    financialBefore=await finance();
    const hash=await hashPassword(password);
    await pool.query(`INSERT INTO system_users(id,username,password,email,full_name,role,is_active,created_at) VALUES($1,$2,$3,$4,'Admin fixture','admin','true',now()),($5,$6,$3,$7,'HR fixture','custom_rrhh','true',now())`,[adminId,`admin-${suffix}`,hash,`admin-${suffix}@example.invalid`,hrId,`hr-${suffix}`,`hr-${suffix}@example.invalid`]);
    await pool.query(`INSERT INTO room_types(id,code,name) VALUES($1,$2,'Request fixture type')`,[typeId,`request-${suffix}`]);
    await pool.query(`INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES($1,$2,$3,2,'available')`,[roomId,`request-${suffix.slice(0,6)}`,typeId]);
    await pool.query(`DELETE FROM role_permissions WHERE role='custom_rrhh' AND resource_key=$1`,[MAINTENANCE_VIEW]);
    await (await import('../permissions')).loadRolePermissionsCache();
    const app=express();app.use(express.json());setupAuth(app);server=http.createServer(app);
    await (await import('../routes')).registerRoutes(server,app);
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));url=`http://127.0.0.1:${(server.address() as any).port}`;
    const admin=await api('POST','/api/auth/login',{username:`admin-${suffix}`,password},'');expect(admin.status).toBe(200);adminCookie=admin.cookie;
    const hr=await api('POST','/api/auth/login',{username:`hr-${suffix}`,password},'');expect(hr.status).toBe(200);hrCookie=hr.cookie;
  },60000);
  afterAll(async()=>{
    if(server){server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
    if(pool){
      await pool.query(`DELETE FROM work_orders WHERE reported_by='HR fixture' AND (room_id=$1 OR title LIKE $2)`,[roomId,`%${suffix}%`]);
      await pool.query(`DELETE FROM rooms WHERE id=$1`,[roomId]);await pool.query(`DELETE FROM room_types WHERE id=$1`,[typeId]);
      if(prior){
        await pool.query(`DELETE FROM role_permissions WHERE role='custom_rrhh'`);
        for(const row of prior)await pool.query(`INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING`,[row.role,row.resource_key]);
      }
      await pool.query(`DELETE FROM audit_logs WHERE user_id=ANY($1::varchar[])`,[[adminId,hrId]]);
      await pool.query(`DELETE FROM system_users WHERE id=ANY($1::varchar[])`,[[adminId,hrId]]);
      await (await import('../permissions')).loadRolePermissionsCache();await pool.end();
    }
    await (await import('../db')).pool.end();vi.unstubAllEnvs();
  });
  it('exposes the named action in the role catalog and seeds it without granting unrelated modules',async()=>{
    const catalog=await api('GET','/api/admin/role-permissions',undefined,adminCookie);expect(catalog.status).toBe(200);
    expect(catalog.body.catalog).toContainEqual({resourceKey:MAINTENANCE_REQUEST_CREATE,label:'Crear solicitudes de mantenimiento',section:'Mantenimiento'});
    expect(catalog.body.grants).toContainEqual({role:'custom_rrhh',resourceKey:MAINTENANCE_REQUEST_CREATE});
    expect((await api('POST','/api/maintenance/work-orders',{title:`No module ${suffix}`})).status).toBe(403);
    expect((await api('GET','/api/maintenance/request-rooms')).status).toBe(403);
  });
  it('creates only a pending request after an administrator grants module access, with a minimal room lookup',async()=>{
    expect((await api('POST','/api/admin/role-permissions/grant',{role:'custom_rrhh',resourceKey:MAINTENANCE_VIEW},adminCookie)).status).toBe(204);
    const lookup=await api('GET','/api/maintenance/request-rooms');expect(lookup.status).toBe(200);const room=lookup.body.find((item:any)=>item.id===roomId);expect(Object.keys(room).sort()).toEqual(['floor','id','roomNumber','status']);
    const result=await api('POST','/api/maintenance/work-orders',{title:`Repair ${suffix}`,roomId,category:'electrical',priority:'high'});expect(result.status).toBe(201);
    const saved=(await pool.query(`SELECT * FROM work_orders WHERE id=$1`,[result.body.id])).rows[0];
    expect(saved).toMatchObject({status:'pending',assigned_to_id:null,reported_by:'HR fixture',room_id:roomId,estimated_cost:null,actual_cost:null});
    expect((await pool.query(`SELECT * FROM maintenance_blocks WHERE work_order_id=$1`,[saved.id])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT status FROM rooms WHERE id=$1`,[roomId])).rows[0].status).toBe('available');
    expect(await finance()).toEqual(financialBefore);
  });
  it('rejects privileged fields, edits, blocks and attempts to change the reporter',async()=>{
    for(const fields of [{blockRoom:true},{assignedToId:hrId},{status:'completed'},{actualCost:'1'},{reportedBy:'Someone else'}]) expect((await api('POST','/api/maintenance/work-orders',{title:`Forbidden ${suffix}`,...fields})).status).toBe(400);
    const order=(await pool.query(`SELECT id FROM work_orders WHERE room_id=$1`,[roomId])).rows[0];
    for(const [method,path] of [['PATCH',`/api/maintenance/work-orders/${order.id}`],['DELETE',`/api/maintenance/work-orders/${order.id}`],['POST','/api/maintenance/blocks'],['POST','/api/maintenance/staff'],['POST','/api/maintenance/preventive']]) expect((await api(method,path,{})).status).toBe(403);
    expect((await pool.query(`SELECT count(*)::int AS count FROM work_orders WHERE title=$1`,[`Forbidden ${suffix}`])).rows[0].count).toBe(0);
    expect(await finance()).toEqual(financialBefore);
  });
  it('honors revocation immediately and does not restore it on migration or restart',async()=>{
    expect((await api('POST','/api/admin/role-permissions/revoke',{role:'custom_rrhh',resourceKey:MAINTENANCE_REQUEST_CREATE},adminCookie)).status).toBe(204);
    expect((await api('POST','/api/maintenance/work-orders',{title:`Revoked ${suffix}`})).status).toBe(403);
    await (await import('../migrate')).runMigrations();await (await import('../permissions')).loadRolePermissionsCache();
    expect((await api('POST','/api/maintenance/work-orders',{title:`Still revoked ${suffix}`})).status).toBe(403);
    expect((await pool.query(`SELECT role,resource_key FROM role_permissions WHERE role NOT LIKE 'custom_%' ORDER BY role,resource_key`)).rows).toEqual(oldRoles);
  },60000);
});
