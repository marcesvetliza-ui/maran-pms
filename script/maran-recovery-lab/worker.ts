import { fork } from 'node:child_process';
import { createServer as httpsServer } from 'node:https';
import { request } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { chromium } from 'playwright-core';
import { check, command, cleanEnv, ownedRoot, ownedUrl, networkFence, LabError, hash } from './lab';

const id = (s: string) => { check(/^[a-z_][a-z0-9_]*$/.test(s), 'unsafe_identifier'); return '"' + s + '"'; };
export async function rowProof(pool: pg.Pool, tables: { schema: string; name: string; columns: string[] }[]) {
  const out: Record<string, string[]> = {};
  for (const t of tables) out[t.schema + '.' + t.name] = (await pool.query(`SELECT to_jsonb(r)::text AS v FROM (SELECT ${t.columns.map(id).join(',')} FROM ${id(t.schema)}.${id(t.name)}) r`)).rows.map(r => hash(r.v)).sort();
  return out;
}
export async function exercise(input: any) {
  ownedRoot(input.root, input.socket); ownedUrl(input.url, input.socket, 'maran_review');
  check(!Object.keys(process.env).some(k => /^(DATABASE_URL|RAILWAY.*TOKEN|OPENAI_|MARAN_R2_|RESEND_|SESSION_SECRET|MARAN_BACKUP_ENCRYPTION_KEY)/.test(k)), 'worker_credentials_rejected');
  const pool = new pg.Pool({ connectionString: input.url, max: 2 });
  let app: ReturnType<typeof fork> | undefined, browser: Awaited<ReturnType<typeof chromium.launch>> | undefined, proxy: ReturnType<typeof httpsServer> | undefined;
  const ports = new Set<number>(), fence = networkFence(input.socket, ports);
  const username = 'recovery.' + randomBytes(8).toString('hex'), password = randomBytes(32).toString('base64url'), owner = randomUUID(), limited = randomUUID();
  let blockedBrowser = 0, blockedApp = 0, stage = 'prepare', startupSeen = false;
  const mark = (value: string) => { stage=value; process.send?.({kind:'progress',stage:value}); };
  try {
    mark('prepare');
    await pool.query("UPDATE public.system_users SET is_active='false'");
    await pool.query('TRUNCATE public.sessions');
    await pool.query('UPDATE public.email_config SET global_enabled=false');
    if((await pool.query("SELECT to_regclass('public.maran_online_payment_configs') IS NOT NULL AS present")).rows[0].present) await pool.query('UPDATE public.maran_online_payment_configs SET enabled=false');
    const encrypted = await bcrypt.hash(password, 10);
    for (const [userId, login, role] of [[owner,username,'admin'],[limited,username+'.limited','reception']]) await pool.query(
      "INSERT INTO public.system_users(id,username,password,email,full_name,role,is_active,created_at,totp_enabled) VALUES($1,$2,$3,'recovery@example.invalid','Ensayo aislado de recuperación',$4,'true',now(),'false')", [userId,login,encrypted,role]);
    const before = await rowProof(pool, input.criticalTables);
    const filesBefore = await command('python3', ['-c', "import hashlib,json,pathlib,sys; p=pathlib.Path(sys.argv[1]); print(json.dumps(sorted((str(f.relative_to(p)),hashlib.sha256(f.read_bytes()).hexdigest()) for f in p.rglob('*') if f.is_file())))", input.files]);
    app = fork(fileURLToPath(new URL('./app-host.mjs', import.meta.url)), ['--isolated-maran-app'], { env: cleanEnv(), stdio: ['ignore','pipe','pipe','ipc'], execArgv: [], cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    // Production logging can serialize large API results. Drain privately without retaining them.
    let output = 0; for (const stream of [app.stdout,app.stderr]) stream?.on('data', b => { output += b.length; if (output > 64 * 1024 * 1024) app?.kill('SIGKILL'); });
    const port = await new Promise<number>((resolve,reject) => {
      const timer = setTimeout(() => reject(new LabError('app_listen_timeout')), 30000);
      app!.on('message', (m: any) => { if (m?.kind === 'startup_tasks_seen') startupSeen = true; if (m?.kind === 'network_stats') blockedApp = m.blocked;
        if (m?.kind === 'listening' && Number.isInteger(m.port) && m.port > 0) { clearTimeout(timer); resolve(m.port); }
        if (m?.kind === 'failed') { clearTimeout(timer); reject(new LabError('app_start_failed')); } });
      app!.once('error', () => { clearTimeout(timer); reject(new LabError('app_spawn_failed')); });
      app!.once('exit', () => { clearTimeout(timer); reject(new LabError('app_exited_early')); });
      app!.send({ ...input, secret: randomBytes(48).toString('base64url'), entry: fileURLToPath(new URL('../index.cjs', import.meta.url)) });
    }); ports.add(port); mark('local_https');
    await command('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(input.root,'key.pem'),'-out',join(input.root,'cert.pem'),'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1']);
    proxy = httpsServer({ key: await readFile(join(input.root,'key.pem')), cert: await readFile(join(input.root,'cert.pem')) }, (req,res) => {
      const up = request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-proto':'https', 'x-forwarded-host':req.headers.host || '', 'x-forwarded-for':'127.0.0.1' } }, r => { r.on('error',()=>res.destroy());res.writeHead(r.statusCode || 502,r.headers); r.pipe(res); });
      up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(up);
    }); proxy.listen(0,'127.0.0.1'); await new Promise<void>(r => proxy!.once('listening',r));
    const a = proxy.address(); check(a && typeof a !== 'string' && a.address === '127.0.0.1', 'https_not_loopback'); ports.add(a.port);
    const origin = 'https://127.0.0.1:' + a.port;
    browser = await chromium.launch({ ...(process.env.RECOVERY_BROWSER_PATH ? { executablePath: process.env.RECOVERY_BROWSER_PATH } : {}),
      env: { ...cleanEnv(), TMPDIR: input.root, XDG_CACHE_HOME: input.root, XDG_CONFIG_HOME: input.root },
      args: ['--disable-background-networking','--disable-component-update','--disable-sync','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;127.0.0.1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    const context = await browser.newContext({ ignoreHTTPSErrors:true, locale:'es-AR', serviceWorkers:'block', viewport:{width:1280,height:900} });
    await context.route('**/*', route => { if (new URL(route.request().url()).origin === origin) return route.continue(); blockedBrowser++; return route.abort(); });
    const page = await context.newPage(); mark('startup');
    for (let n=0;n<90;n++) { const r = await context.request.get(origin+'/health'); if (r.status() === 200 && startupSeen) break; await new Promise(r=>setTimeout(r,1000)); }
    check((await context.request.get(origin+'/health')).status() === 200 && startupSeen, 'startup_not_ready');
    await new Promise(r=>setTimeout(r,2000));
    check((await context.request.get(origin+'/api/rooms')).status() === 401, 'anonymous_read_allowed');
    mark('browser_login'); await page.goto(origin, {waitUntil:'domcontentloaded'});
    await page.getByTestId('input-username').fill(username); await page.getByTestId('input-password').fill(password);
    const posResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/pos-configs'&&r.request().method()==='GET');
    await page.getByTestId('button-login').click();
    await page.getByTestId('card-login').waitFor({state:'hidden',timeout:20000});
    mark('point_of_sale'); const posResult=await posResponse; check(posResult.status()===200,'point_of_sale_unreadable');
    const posConfigs=await posResult.json(); check(Array.isArray(posConfigs),'point_of_sale_invalid');
    const electronic=posConfigs.filter((p:any)=>p.activo&&p.tipo==='electronico');
    if(electronic.length>1){check(Number.isInteger(electronic[0].numero),'point_of_sale_number_invalid');await page.getByTestId('button-select-pos-'+electronic[0].numero).click();}
    await page.getByTestId('button-logout').waitFor({state:'visible',timeout:20000});
    const cookies = await context.cookies(); check(cookies.some(c=>c.name==='connect.sid'&&c.secure&&c.httpOnly&&c.sameSite==='Lax'), 'secure_cookie_missing');
    check((await context.request.get(origin+'/api/auth/me')).status() === 200, 'authenticated_identity_failed');
    mark('restored_modules');
    for (const endpoint of ['/api/rooms','/api/guests','/api/reservations','/api/cash/configs']) { mark('read_'+endpoint.slice(5).replaceAll('/','_')); check((await context.request.get(origin+endpoint)).status() === 200, 'restored_module_unreadable_'+stage); }
    for (const section of ['planning','reservations','guests']) {
      mark('page_'+section); await page.getByTestId('nav-'+section).click(); await page.waitForURL(origin+'/'+section);
      await page.getByTestId('text-'+section+'-title').waitFor({state:'visible',timeout:35000});
      check(await page.getByTestId('card-login').count()===0, 'module_returned_to_login');
    }
    mark('new_guest');
    const guest = await context.request.post(origin+'/api/guests',{ data:{ firstName:'Ensayo',lastName:'Recuperación aislada '+randomBytes(4).toString('hex'),documentType:'DNI',documentNumber:randomBytes(8).toString('hex'),nationality:'Argentina' } });
    check(guest.status()===201 || guest.status()===200, 'new_guest_failed');
    const guestData = await guest.json(); check(typeof guestData.id==='string' && Number((await pool.query('SELECT count(*)::int AS n FROM public.guests WHERE id=$1',[guestData.id])).rows[0].n)===1,'new_guest_not_persisted');
    mark('limited_role'); const restricted = await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
    try {
      check((await restricted.request.post(origin+'/api/auth/login',{data:{username:username+'.limited',password}})).status()===200,'limited_login_failed');
      check((await restricted.request.get(origin+'/api/system-users')).status()===403,'admin_boundary_failed');
    } finally { await restricted.close(); }
    mark('sessions');
    const saved = (await context.request.get(origin+'/api/rooms')).status(); check(saved===200,'session_not_live');
    await pool.query("UPDATE public.system_users SET is_active='false' WHERE id=$1",[owner]);
    check((await context.request.get(origin+'/api/rooms')).status()===401,'disabled_session_still_valid');
    await pool.query("UPDATE public.system_users SET is_active='true' WHERE id=$1",[owner]);
    check((await context.request.get(origin+'/api/rooms')).status()===401,'reactivation_revived_session');
    check((await context.request.post(origin+'/api/auth/login',{data:{username,password}})).status()===200,'relogin_failed');
    check((await context.request.post(origin+'/api/auth/logout')).status()===200,'logout_failed');
    check((await context.request.get(origin+'/api/rooms')).status()===401,'logout_did_not_revoke');
    const probe = await context.newPage(); await probe.goto('https://outside.invalid').catch(()=>{}); await probe.close(); check(blockedBrowser>=1,'browser_fence_failed');
    app.send({kind:'network_stats'}); await new Promise(r=>setTimeout(r,100));
    await browser.close(); browser=undefined; await new Promise<void>(r=>{proxy!.close(()=>r());proxy!.closeAllConnections();}); proxy=undefined;
    app.kill('SIGTERM'); if(app.exitCode===null&&app.signalCode===null)await new Promise<void>(r=>app!.once('close',()=>r())); app=undefined;
    mark('preservation');
    const after = await rowProof(pool,input.criticalTables);
    for (const [table,values] of Object.entries(before)) { const rest=[...(after[table]||[])]; for(const v of values){const k=rest.indexOf(v);check(k>=0,'imported_business_data_changed_'+table.replace('.','_'));rest.splice(k,1);} }
    const filesAfter = await command('python3',['-c',"import hashlib,json,pathlib,sys; p=pathlib.Path(sys.argv[1]); print(json.dumps(sorted((str(f.relative_to(p)),hashlib.sha256(f.read_bytes()).hexdigest()) for f in p.rglob('*') if f.is_file())))",input.files]); check(filesBefore===filesAfter,'imported_files_changed');
    check(Number((await pool.query("SELECT count(*)::int AS n FROM public.system_users WHERE id<>ALL($1::varchar[]) AND is_active IS DISTINCT FROM 'false'",[[owner,limited]])).rows[0].n)===0,'imported_user_reenabled');
    check(fence.count()===0,'worker_unexpected_network');
    return { applicationVerified:true,browserVerified:true,httpsLoopbackOnly:true,startupCompleted:true,newLabAccountsOnly:true,importedAccountsDisabled:true,
      secureCookieVerified:true,restoredModulesReadable:true,guestCreated:true,limitedRoleDenied:true,disabledSessionRejected:true,reactivationRequiresLogin:true,logoutRevoked:true,
      retainedBusinessRowsMatch:true,retainedCriticalTables:input.criticalTables.length,retainedFilesMatch:true,appExternalConnectionsBlocked:blockedApp,browserExternalRequestsBlocked:blockedBrowser,
      workerReceivedStorageCredentials:false,providerEnvironmentCredentialsSupplied:false,outboundNetworkAllowed:false,screenshotsWritten:0,productionActivationVerified:false };
  } catch (error) { throw new LabError(error instanceof LabError ? error.code : (error instanceof Error&&error.name==='TimeoutError'?'timeout_':'functional_step_failed_') + stage); }
  finally {
    await browser?.close(); if(proxy)await new Promise<void>(r=>{proxy!.close(()=>r());proxy!.closeAllConnections();});
    if(app){app.kill('SIGKILL');if(app.exitCode===null&&app.signalCode===null)await new Promise<void>(r=>app!.once('close',()=>r()));} await pool.end();fence.close();
  }
}
if(process.argv.includes('--isolated-maran-worker')) process.once('message', input=>{void exercise(input).then(proof=>{process.send?.({ok:true,proof});process.disconnect?.();}).catch(e=>{process.send?.({ok:false,code:e instanceof LabError?e.code:'worker_failed'});process.disconnect?.();process.exitCode=1;});});
