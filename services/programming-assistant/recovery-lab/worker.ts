import pg from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { Socket } from 'node:net';
import { createService } from '../service';
import { check, LabError, ownedRoot, ownedUrl, networkFence, fingerprints, retained } from './lab';

export async function exercise(input: { root: string; socket: string; url: string; tables: string[]; pointId: string; expectedCaseId?:string; expectedCaseRevision?:string; expectedFailedCaseId?:string; expectedFailedCaseRevision?:string }) {
  ownedRoot(input.root, input.socket); ownedUrl(input.url, input.socket, 'assistant_review');
  check(!Object.keys(process.env).some(k => /^(XENIA_|OPENAI_|SUPPORT_|RESEND_|DATABASE_URL|ASSISTANT_DATABASE_URL|SESSION_SECRET|RAILWAY.*TOKEN|AWS_)/.test(k)), 'worker_credentials_present');
  const ports = new Set<number>(), fence = networkFence(input.socket, ports);
  const pool = new pg.Pool({ connectionString: input.url, max: 2 });
  let service: Awaited<ReturnType<typeof createService>> | undefined, server: ReturnType<Awaited<ReturnType<typeof createService>>['app']['listen']> | undefined;
  const secret = randomBytes(40).toString('base64url'), actor = 'recovery_' + randomBytes(12).toString('hex');
  const config = { databaseUrl: input.url, secret, version: '755a427e94672c54cf542a078a742466c36b7866', sourceRoot: input.root,
    model: '', engine: 'codex' as const, codexPaidEnabled: false, conversational: true, dailyLimit: 1, proposalReview: true };
  try {
    let blocked = false; try { await createService(config); } catch { blocked = true; }
    check(blocked, 'recovery_hold_not_enforced');
    const held = (await pool.query('SELECT point_id::text FROM public.support_recovery_hold WHERE id')).rows;
    check(held.length === 1 && held[0].point_id === input.pointId, 'recovery_marker_changed');
    // Explicitly authorized local activation only. Retain the original point in the encrypted archive;
    // old work must never resume when the service starts its own timers.
    const paused = await pool.query(`UPDATE public.support_cases SET data=jsonb_set(jsonb_set(data,'{status}','"failed"'),'{lastError}','"Trabajo retenido por recuperación aislada; requiere una nueva solicitud."') WHERE data->>'status' IN ('queued','investigating')`);
    check(Number((await pool.query("SELECT count(*)::int AS n FROM public.support_alerts WHERE delivery IN ('pending','sending','disabled')")).rows[0].n) === 0, 'outbox_not_held');
    await pool.query('DROP TABLE public.support_recovery_hold');
    const before = await fingerprints(pool, input.tables);
    const dailyMicros=Number((await pool.query('SELECT daily_micros FROM support_chat_settings WHERE id=true')).rows[0].daily_micros);
    service = await createService(config);
    server = service.app.listen(0, '127.0.0.1'); await new Promise<void>(r => server!.once('listening', r));
    const address = server.address(); check(address && typeof address !== 'string' && address.address === '127.0.0.1', 'server_not_loopback'); ports.add(address.port);
    const origin = 'http://127.0.0.1:' + address.port;
    const call = async (path: string, body?: unknown, owner = actor, authorized = true) => {
      const r = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { ...(authorized ? { Authorization: 'Bearer ' + secret } : {}), 'X-Support-User': owner, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, data: await r.json().catch(() => null) };
    };
    const health = await call('/health'); check(health.status === 200 && health.data.status === 'ok' && health.data.configured === false && health.data.version === config.version, 'health_invalid');
    check((await call('/cases', undefined, actor, false)).status === 401, 'unauthenticated_access_allowed');
    let recoveredHistoryReadable=false,recoveredMessageCount=0,failedHistoryPreserved=false;
    if(input.expectedCaseId){
      check(/^[a-f0-9-]{36}$/.test(input.expectedCaseId),'expected_case_invalid');
      const rows=(await pool.query('SELECT owner,data FROM support_cases WHERE id=$1',[input.expectedCaseId])).rows;check(rows.length===1,'recovered_case_missing');
      const imported=rows[0];check(imported.data.version===(input.expectedCaseRevision||config.version)&&imported.data.status==='closed'&&Array.isArray(imported.data.messages)&&imported.data.messages.length>=2,'recovered_case_invalid');
      check(imported.data.messages.some((m:any)=>m.author==='assistant'&&typeof m.text==='string'&&m.text.length>0),'recovered_reply_missing');
      const response=await call('/cases',undefined,imported.owner);check(response.status===200,'recovered_history_unreadable');
      const visible=response.data.find((c:any)=>c.id===input.expectedCaseId);check(visible&&visible.status===imported.data.status&&JSON.stringify(visible.messages)===JSON.stringify(imported.data.messages),'recovered_history_changed');
      check(!(await call('/cases',undefined,actor)).data.some((c:any)=>c.id===input.expectedCaseId),'recovered_history_cross_owner');
      recoveredHistoryReadable=true;recoveredMessageCount=visible.messages.length;
    }
    if(input.expectedFailedCaseId){
      check(/^[a-f0-9-]{36}$/.test(input.expectedFailedCaseId),'expected_failed_case_invalid');
      const row=(await pool.query('SELECT data FROM support_cases WHERE id=$1',[input.expectedFailedCaseId])).rows[0];
      check(row&&row.data.status==='failed'&&row.data.version===(input.expectedFailedCaseRevision||config.version)&&Array.isArray(row.data.messages)&&!row.data.messages.some((m:any)=>m.author==='assistant'),'failed_history_changed');
      failedHistoryPreserved=true;
    }
    const usageBefore=(await pool.query('SELECT to_jsonb(t)::text AS value FROM support_usage_days t ORDER BY day')).rows;
    const callsBefore=Number((await pool.query('SELECT count(*)::int AS n FROM support_provider_calls')).rows[0].n);
    const newCase = { requestId: randomUUID(), title: 'Ensayo aislado de recuperación', module: 'recepcion', actual: 'Consulta ficticia creada en el laboratorio.', expected: 'Conservar el historial del ensayo.', steps: '', reference: '', page: '/planning' };
    const created = await call('/cases', newCase); check(created.status === 201 && typeof created.data.id === 'string', 'case_create_failed');
    check((await call('/cases', newCase)).data.id === created.data.id, 'case_create_not_idempotent');
    const cases = await call('/cases'); check(cases.status === 200 && cases.data.length === 1 && cases.data[0].id === created.data.id, 'history_unreadable');
    const other = actor + '_other'; check((await call('/cases', undefined, other)).data.length === 0, 'owner_boundary_failed');
    check((await call('/cases/' + created.data.id + '/messages', { requestId: randomUUID(), text: 'Mensaje ficticio para comprobar persistencia.' }, other)).status === 404, 'cross_owner_write_allowed');
    const message = { requestId: randomUUID(), text: 'Mensaje ficticio para comprobar persistencia.' };
    const update = await call('/cases/' + created.data.id + '/messages', message); check(update.status === 200 && update.data.messages.length === 1, 'message_failed');
    check((await call('/cases/' + created.data.id + '/messages', message)).data.messages.length === 1, 'message_not_idempotent');
    const usage = await call('/usage'); check(usage.status === 200 && usage.data.chatEnabled === true && usage.data.notificationConfigured === undefined, 'usage_unreadable');
    check(usage.data.dailyUsd===dailyMicros/1000000,'budget_configuration_changed');
    check((await call('/alerts')).status === 403, 'operator_alert_access_allowed');
    check((await call('/budget', { requestId: randomUUID(), dailyUsd: 0.1, reason: 'Prueba ficticia de permisos del presupuesto.' })).status === 403, 'operator_budget_write_allowed');
    check((await call('/cases/' + created.data.id + '/analyze', { requestId: randomUUID() })).status === 409, 'paid_analysis_not_blocked');
    const end = await call('/cases/' + created.data.id + '/close', { requestId: randomUUID() }); check(end.status === 200 && end.data.status === 'closed', 'case_close_failed');
    check((await call('/cases/' + created.data.id + '/messages', { requestId: randomUUID(), text: 'No debe agregarse.' })).status === 409, 'closed_case_mutated');
    await service.tick();
    const probe = new Socket(); let denied = false; try { probe.connect(443, 'outside.invalid'); } catch { denied = true; } finally { probe.destroy(); }
    check(denied && fence.count() === 1, 'network_fence_failed');
    await service.stop(); service = undefined;
    await new Promise<void>(r => { server!.close(() => r()); server!.closeAllConnections(); }); server = undefined;
    retained(before, await fingerprints(pool, input.tables));
    check(JSON.stringify(usageBefore)===JSON.stringify((await pool.query('SELECT to_jsonb(t)::text AS value FROM support_usage_days t ORDER BY day')).rows)&&callsBefore===Number((await pool.query('SELECT count(*)::int AS n FROM support_provider_calls')).rows[0].n),'usage_ledger_changed');
    check(Number((await pool.query("SELECT count(*)::int AS n FROM public.support_alerts WHERE delivery IN ('pending','sending','disabled')")).rows[0].n) === 0, 'old_outbox_resumed');
    return { failedHistoryPreserved,recoveredFailedCaseRevision:input.expectedFailedCaseRevision||null,usageLedgerPreserved:true,recoveredHistoryRevision:input.expectedCaseRevision||config.version,recoveredHistoryReadable,recoveredConversationId:input.expectedCaseId??null,recoveredMessageCount,budgetConfigurationPreserved:true,applicationVerified: true, apiVerified: true, recoveryHoldEnforced: true, activation: 'isolated_local_only', productionActivationVerified: false,
      httpLoopbackOnly: true, newSecretOnly: true, importedJobsQuarantined: paused.rowCount || 0, importedOutboxStillHeld: true, importedRowsUnchangedAfterPreparation: true,
      caseCreated: true, caseHistoryReadable: true, messagesPersisted: true, retriesIdempotent: true, caseClosed: true, ownerBoundaryEnforced: true,
      anonymousDenied: true, budgetWriteDenied: true, usageReadable: true, paidAnalysisDenied: true, networkFenceVerified: true,
      workerReceivedStorageCredentials: false, backgroundTickExercised: true, modelCalls: 0, mailCalls: 0, officialAgentRuntimeExercised: false, screenshotsWritten: 0 };
  } finally {
    await service?.stop(); if (server) await new Promise<void>(r => { server!.close(() => r()); server!.closeAllConnections(); });
    await pool.end(); fence.close();
  }
}
if (process.argv.includes('--isolated-assistant-worker')) {
  process.once('message', input => { void exercise(input as any).then(proof => { process.send?.({ ok: true, proof }); process.disconnect?.(); }).catch(error => {
    process.send?.({ ok: false, code: error instanceof LabError ? error.code : 'application_review_failed' }); process.disconnect?.(); process.exitCode = 1;
  }); });
}
