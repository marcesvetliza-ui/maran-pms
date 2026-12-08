import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { createService } from '../../services/programming-assistant/service';
import { chatNotifications } from '../../services/programming-assistant/chat-notifications';
import type { SupportDiagnosis } from '../../shared/programming-support';
import type { NotificationConfig } from '../../services/programming-assistant/notify';

const suite = process.env.DATABASE_URL ? describe : describe.skip;
const mailConfig: NotificationConfig = { apiKey: 'synthetic-resend-key', from: 'Xenia <support@example.test>', to: 'owner@example.test', includeSummary: true };
const report: SupportDiagnosis = {
  summary: 'BIS no aparece en el plano del sector.', certainty: 'hipotesis', validationStatus: 'complete',
  cause: 'La causa de este incidente sigue sin confirmar.', proposal: 'Soporte debe verificar los datos del plano antes de preparar un cambio.',
  recommendedAction: 'verification', proposedTests: [], questions: [], dataRepair: '', limitations: ['Sólo lectura de código.'], evidence: [],
};

suite('owner review: durable handoff, fixed recipient and no automatic changes', () => {
  let root: pg.Client, schema: string, config: Parameters<typeof createService>[0];
  let service: Awaited<ReturnType<typeof createService>>, server: ReturnType<typeof service.app.listen>, base: string;
  const mail = vi.fn<typeof fetch>();
  const run = vi.fn();
  async function start(notification?: NotificationConfig) {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (service) await service.stop();
    config.notification = notification;
    service = await createService(config);
    server = service.app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as {port: number}).port}`;
  }
  async function req(route: string, body?: unknown, admin = true) {
    const response = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: {
      Authorization: `Bearer ${config.secret}`, 'Content-Type': 'application/json', 'X-Support-User': 'reception',
      'X-Support-Version': config.version, 'X-Support-Mode': 'codex', 'X-Support-Installation': 'synthetic-hotel',
      'X-Support-Reviewer': String(admin), 'X-Support-View-All': String(admin),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    return {status: response.status, data: await response.json().catch(() => null)};
  }
  async function handoff() {
    run.mockResolvedValue({text: '1. En Restaurant, mirá el listado del sector.', report, requiresHumanReview: true});
    const created = await req('/chat', { requestId: randomUUID(), text: 'Caso ficticio: mesa BIS sin ubicación visible', page: '/restaurant' });
    expect(created.status).toBe(201); await service.tick();
    return (await req('/cases')).data.find((ticket: any) => ticket.id === created.data.id);
  }
  beforeEach(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost','127.0.0.1'].includes(url.hostname) || !/test/.test(url.pathname)) throw Error('Local disposable test DB required');
    root = new pg.Client({connectionString: url.toString()}); await root.connect();
    schema = 'support_owner_' + randomUUID().replaceAll('-', ''); await root.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set('options', `-c search_path=${schema}`);
    mail.mockReset().mockResolvedValue(new Response('{}', {status: 200})); run.mockReset().mockResolvedValue({text: 'Respuesta de uso.'});
    config = {databaseUrl: url.toString(), secret: 'synthetic-owner-review-secret-'.repeat(3), version: 'a'.repeat(40),
      sourceRoot: process.cwd(), apiKey: 'synthetic-only-key', model: 'synthetic-model', engine: 'codex', codexTransport: 'responses',
      codexPaidEnabled: true, conversational: true, proposalReview: true, chatSendNotification: mail,
      chatRuntime: {id: 'synthetic-owner-review', label: 'Agente simulado', installationId: 'synthetic-hotel', model: 'synthetic-model', ownerReview: true, run}};
    // Reset handles from the previous test before the restart helper is used.
    service = undefined as any; server = undefined as any; await start();
  });
  afterEach(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (service) await service.stop();
    if (root) { await root.query(`DROP SCHEMA ${schema} CASCADE`); await root.end(); }
  });

  it('keeps ordinary help quiet and escalates a reviewed hypothesis without inventing a confirmed cause', async () => {
    await req('/chat', {requestId: randomUUID(), text: '¿Cómo uso el planning?'}); await service.tick();
    expect((await req('/alerts')).data).toEqual([]);
    const ticket = await handoff();
    expect(ticket.humanReviewReason).toBe('technical_follow_up'); expect(ticket.changeCandidate).toBeUndefined();
    expect(ticket.messages.at(-1).text).toContain('bandeja de revisión');
    const alerts = (await req('/alerts')).data;
    expect(alerts).toHaveLength(1); expect(alerts[0]).toMatchObject({caseId: ticket.id, kind: 'owner_review'});
    expect(alerts[0].text).toContain('Hipótesis:'); expect(alerts[0].text).toContain('Qué revisar:');
    await service.chat!.deliver(); expect(mail).not.toHaveBeenCalled();
    expect((await req('/alerts')).data[0].delivery).toBe('disabled');
  });

  it('sends one bounded case email and updates its inbox entry on follow-ups without another email', async () => {
    await start(mailConfig); const ticket = await handoff(); await service.chat!.deliver();
    const sent = JSON.parse(String(mail.mock.calls[0][1]?.body));
    expect(sent.to).toEqual(['owner@example.test']); expect(sent.from).toBe(mailConfig.from);
    expect(sent.text).toContain('Hipótesis:'); expect(sent.text).toContain('Qué revisar:'); expect(sent.text).toContain(`?case=${ticket.id}`);
    expect(sent.text).not.toContain('synthetic-only-key'); expect(sent.text.length).toBeLessThan(3500);
    run.mockResolvedValue({text: 'Guía actualizada.', report: {...report, proposal: 'Verificación técnica actualizada.'}, requiresHumanReview: true});
    await req(`/cases/${ticket.id}/chat`, {requestId: randomUUID(), text: 'BIS sigue en el listado.'}); await service.tick(); await service.chat!.deliver();
    expect(mail).toHaveBeenCalledTimes(1);
    expect((await req('/alerts')).data).toHaveLength(1); expect((await req('/alerts')).data[0].text).toContain('Verificación técnica actualizada.');
    await start(mailConfig); await service.chat!.deliver(); expect(mail).toHaveBeenCalledTimes(1);
  });

  it('starts a future-only mail window and tests mail without using the model or inference quota', async () => {
    await handoff(); await service.chat!.deliver();
    await start(mailConfig); await service.chat!.deliver();
    expect(mail).not.toHaveBeenCalled(); expect((await req('/alerts')).data[0].delivery).toBe('retained');
    const before = (await req('/usage')).data, calls = run.mock.calls.length, requestId = randomUUID();
    expect((await req('/alerts/test', {requestId}, false)).status).toBe(403);
    expect((await req('/alerts/test', {requestId, to: 'attacker@example.test'})).status).toBe(400);
    expect((await req('/alerts/test', {requestId})).status).toBe(200);
    expect((await req('/alerts/test', {requestId})).status).toBe(200);
    await service.chat!.deliver();
    expect(mail).toHaveBeenCalledTimes(1); expect(run).toHaveBeenCalledTimes(calls);
    const after = (await req('/usage')).data;
    for (const key of ['responsesUsed','investigationsUsed','spentUsd','reservedUsd']) expect(after[key]).toBe(before[key]);
    expect(after.notificationRecipient).toBe('owner@example.test');
    expect((await req('/usage', undefined, false)).data.notificationRecipient).toBeUndefined();
  });

  it('keeps the recipient fixed through retries and prevents old workers from sending after a recipient change', async () => {
    await start(mailConfig); const ticket = await handoff();
    mail.mockResolvedValueOnce(new Response('{}', {status: 503})); await service.chat!.deliver();
    expect((await req('/alerts')).data[0].delivery).toBe('failed');
    run.mockResolvedValue({text: 'Actualización de pantalla.', report: {...report, proposal: 'Detalle actualizado en bandeja.'}, requiresHumanReview: true});
    await req(`/cases/${ticket.id}/chat`, {requestId: randomUUID(), text: 'Sigue pendiente.'}); await service.tick();
    await service.pool.query('UPDATE support_alerts SET next_attempt_at=now()'); await service.chat!.deliver();
    expect(mail).toHaveBeenCalledTimes(2);
    expect((mail.mock.calls[0][1]?.headers as any)['Idempotency-Key']).toBe((mail.mock.calls[1][1]?.headers as any)['Idempotency-Key']);
    expect(JSON.parse(String(mail.mock.calls[0][1]?.body))).toEqual(JSON.parse(String(mail.mock.calls[1][1]?.body)));
    expect((await req('/alerts')).data[0].text).toContain('Detalle actualizado en bandeja.');
    const oldHash = createHash('sha256').update(mailConfig.to).digest('hex');
    await start({...mailConfig, to: 'new-owner@example.test'}); await handoff();
    await chatNotifications(service.chat!.store, mailConfig, mail, oldHash)(); expect(mail).toHaveBeenCalledTimes(2);
    await service.chat!.deliver(); expect(mail).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(mail.mock.calls[2][1]?.body)).to).toEqual(['new-owner@example.test']);
  });

  it('does not email a closed case or a technical need withdrawn before delivery', async () => {
    await start(mailConfig); const first = await handoff();
    expect((await req(`/cases/${first.id}/close`, {requestId: randomUUID()})).status).toBe(200); await service.chat!.deliver();
    expect(mail).not.toHaveBeenCalled(); expect((await req('/alerts')).data[0].delivery).toBe('obsolete');
    const second = await handoff();
    run.mockResolvedValue({text: 'La duda quedó resuelta con los controles de pantalla.'});
    await req(`/cases/${second.id}/chat`, {requestId: randomUUID(), text: 'Ya la veo en pantalla.'}); await service.tick(); await service.chat!.deliver();
    expect(mail).not.toHaveBeenCalled();
    expect((await req('/alerts')).data.every((alert: any) => alert.delivery === 'obsolete')).toBe(true);
  });

  it('records failures and recovers interrupted work once without inventing or publishing a diagnosis', async () => {
    run.mockRejectedValueOnce(Error('Synthetic provider failure'));
    const first = await req('/chat', {requestId: randomUUID(), text: 'Consulta ficticia interrumpida'}); await service.tick();
    const failed = (await req('/cases')).data[0];
    expect(failed.status).toBe('failed'); expect(failed.humanReviewReason).toBe('assistant_failed'); expect(failed.report).toBeNull();
    expect((await req('/alerts')).data[0].text).toContain('La respuesta no pudo completarse');
    const second = await req('/chat', {requestId: randomUUID(), text: 'Otra consulta ficticia interrumpida'});
    await service.pool.query("UPDATE support_cases SET data=data||$2::jsonb WHERE id=$1", [second.data.id, JSON.stringify({status: 'investigating', updatedAt: new Date(Date.now()-8*60000).toISOString()})]);
    await service.tick(); await service.tick();
    expect((await req('/alerts')).data).toHaveLength(2); expect(run).toHaveBeenCalledTimes(1);
    expect((await req('/cases')).data.find((ticket: any) => ticket.id === first.data.id).report).toBeNull();
    expect(mail).not.toHaveBeenCalled();
  });
});
