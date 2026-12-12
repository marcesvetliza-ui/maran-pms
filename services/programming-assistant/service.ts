import {permitsCodeProposal} from '../../shared/support-recommendation';
import { investigateWithCodex } from "./codex-investigator";
import { supportDecisionSchema } from "../../shared/support-change-workflow";
import { simulateInvestigation, prepareSimulatedChange, prepareReviewedProposal, decideSimulatedChange, invalidateChange, appendWorkflowEvent } from "./change-workflow";
import { diagnosisFailure, investigationMetrics, auditFailureReason, auditSchemaFailureDetails, semanticFailureDetails } from "./errors";
import {safeStageEvents} from "./lifecycle";
import {safeSupportExecution} from '../../shared/programming-support-execution';
import {dailyInvestigationLimit} from "./budget";
import express from "express";
import pg from "pg";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  diagnosisState,
  supportCreateSchema,
  supportFeedbackSchema,
  supportMessageSchema,
  supportRunSchema,
  type SupportTicket,
  safeRejectedReviews,
} from "../../shared/programming-support";
import { CodeSource } from "./source";
import { diagnose } from "./diagnose";
import { notifyReady, type NotificationConfig } from "./notify";
import type {SupportChatRuntime} from './chat-runtime';
import {registerSupportChat} from './chat-service';
import type {MeteredProvider} from './metered-responses';
import { assertAssistantRecoveryClear } from './recovery-hold';

export function validBearer(value: string | undefined, secret: string) {
  const supplied = Buffer.from(value || "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return (
    secret.length >= 32 &&
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}
export async function createService(
  config: {
    databaseUrl: string;
    secret: string;
    version: string;
    sourceRoot: string;
    apiKey?: string;
    model: string;
    dailyLimit?: number;
    notification?: NotificationConfig;
    workflowSimulation?: boolean;
    engine?: "legacy"|"codex";
    codexPaidEnabled?: boolean;
    codexTransport?: 'sdk'|'responses';
    proposalReview?: boolean;
    conversational?:boolean;
    chatProvider?:MeteredProvider;
    chatSendNotification?:typeof fetch;
    chatRuntime?:SupportChatRuntime;
    chatRuntimeFactory?:(pool:pg.Pool)=>Promise<SupportChatRuntime>;
  },
  investigator = diagnose,
) {
  const dailyLimit=dailyInvestigationLimit(config.dailyLimit);
  if (config.secret.length < 32 || !/^[a-f0-9]{40}$/.test(config.version))
    throw new Error("Configurar secreto y revisión de código completos.");
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 4 });
  try {
    await assertAssistantRecoveryClear(pool);
    const operational = await pool.query(
      "SELECT to_regclass('reservations') IS NOT NULL OR to_regclass('system_users') IS NOT NULL OR to_regclass('inventory_items') IS NOT NULL AS present",
    );
    if (operational.rows[0].present)
      throw new Error(
        "La base del asistente debe ser propia: se detectaron tablas del PMS.",
      );
  } catch (error) {
    await pool.end();
    throw error;
  }
  // This is a dedicated assistant database. No PMS imports, migrations or data tools.
  await pool.query(`CREATE TABLE IF NOT EXISTS support_cases(id uuid PRIMARY KEY, owner text NOT NULL, request_id uuid NOT NULL, data jsonb NOT NULL, UNIQUE(owner,request_id));
    CREATE TABLE IF NOT EXISTS support_runs(id uuid PRIMARY KEY, owner text NOT NULL, request_id uuid NOT NULL, case_id uuid REFERENCES support_cases(id), kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(owner,request_id));`);
  try {
    if (config.chatRuntime && config.chatRuntimeFactory) throw Error('Se configuraron dos motores de chat.');
    if (config.chatRuntimeFactory) config.chatRuntime = await config.chatRuntimeFactory(pool);
  } catch (error) { await pool.end(); throw error; }
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: config.conversational?"1mb":"32kb" }));
  app.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({
        status: "ok",
        mode: "pilot",
        configured: !!config.workflowSimulation || (!!config.apiKey && (config.engine !== "codex" || !!config.codexPaidEnabled && !!config.model)),
        engine: config.workflowSimulation ? "simulation" : config.engine || "legacy",
        workflowSimulation: !!config.workflowSimulation,
        conversational:!!config.conversational,
        ...(config.chatRuntime ? { chatRuntime: { id: config.chatRuntime.id, model: config.chatRuntime.model, label: config.chatRuntime.label, dailyCapUsd: (config.chatRuntime.dailyCapMicros || 1000000) / 1000000, investigationsLimit: config.chatRuntime.investigationLimit } } : {}),
        version: config.version,
      });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  app.use((req, res, next) => {
    if (!validBearer(req.headers.authorization, config.secret))
      return res.status(401).json({ error: "No autorizado" });
    if (
      typeof req.headers["x-support-user"] !== "string" ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(req.headers["x-support-user"])
    )
      return res.status(400).json({ error: "Usuario inválido" });
    res.locals.owner = req.headers["x-support-user"];
    if (config.chatRuntime && req.get('X-Support-Installation') !== config.chatRuntime.installationId)
      return res.status(403).json({error: 'Instalación no autorizada para este soporte.'});
    next();
  });
  const chat=config.conversational?await registerSupportChat(app,pool,{version:config.version,sourceRoot:config.sourceRoot,apiKey:config.apiKey,model:config.model,paidEnabled:!!config.codexPaidEnabled&&!config.workflowSimulation,engine:config.engine,transport:config.codexTransport,investigationLimit:dailyLimit,proposalReview:config.proposalReview,notification:config.notification,provider:config.chatProvider,sendNotification:config.chatSendNotification,runtime:config.chatRuntime}):undefined;
  app.get("/cases", async (_req, res) => {
    try {
      const rows = await pool.query(
        "SELECT data FROM support_cases WHERE owner=$1 OR $2::boolean ORDER BY data->>'updatedAt' DESC LIMIT 100",
        [res.locals.owner, _req.get("X-Support-View-All") === "true"],
      );
      res.json(rows.rows.map((row) => row.data));
    } catch {
      res.status(503).json({ error: "No se pudo consultar soporte" });
    }
  });
  app.post("/cases", async (req, res) => {
    const parsed = supportCreateSchema.safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ error: "Revisá los datos del caso" });
    const { requestId, ...fields } = parsed.data;
    const now = new Date().toISOString();
    const ticket: SupportTicket = {
      ...fields,
      id: randomUUID(),
      createdBy: res.locals.owner,
      createdAt: now,
      updatedAt: now,
      status: "received",
      environment: "pilot",
      version: config.version,
      report: null,
      lastError: null,
      messages: [],
    };
    try {
      await pool.query(
        "INSERT INTO support_cases(id,owner,request_id,data) VALUES($1,$2,$3,$4) ON CONFLICT(owner,request_id) DO NOTHING",
        [ticket.id, res.locals.owner, requestId, ticket],
      );
      const row = await pool.query(
        "SELECT data FROM support_cases WHERE owner=$1 AND request_id=$2",
        [res.locals.owner, requestId],
      );
      res.status(201).json(row.rows[0].data);
    } catch {
      res.status(503).json({ error: "No se pudo guardar el caso" });
    }
  });
  app.post("/cases/:id/:action", async (req, res) => {
    const { action, id } = req.params;
    if (
      !["messages", "analyze", "close", "feedback", "decision"].includes(action) ||
      !/^[a-f0-9-]{36}$/.test(id)
    )
      return res.status(404).json({ error: "Caso no encontrado" });
    if (action === "decision" && req.get("X-Support-Reviewer") !== "true") return res.status(403).json({ error: "Sin permiso para aprobar propuestas" });
    if (action === "decision" && !config.workflowSimulation&&!config.proposalReview) return res.status(409).json({ error: "El circuito de aprobación aún no está habilitado" });
    if(chat&&action==='analyze')return res.status(409).json({error:'Continuá la consulta en el chat. Las investigaciones pasan por el presupuesto diario del asistente.'});
    const parsed = (
      action === "decision" ? supportDecisionSchema : action === "messages" ? supportMessageSchema : action === "feedback" ? supportFeedbackSchema : supportRunSchema
    ).safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ error: "Datos inválidos" });
    const client = await pool.connect().catch(() => null);
    if (!client)
      return res.status(503).json({ error: "Soporte no disponible" });
    try {
      await client.query("BEGIN");
      // Serializes daily reservations across all service replicas.
      await client.query("SELECT pg_advisory_xact_lock(78349215)");
      const row = await client.query(
        "SELECT data FROM support_cases WHERE id=$1 AND (owner=$2 OR $3::boolean) FOR UPDATE",
        [id, res.locals.owner, action === "decision" && req.get("X-Support-Reviewer") === "true" && req.get("X-Support-View-All") === "true"],
      );
      if (!row.rows.length) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Caso no encontrado" });
      }
      const ticket: SupportTicket = row.rows[0].data;
      const previous = await client.query(
        "SELECT case_id,kind FROM support_runs WHERE owner=$1 AND request_id=$2",
        [res.locals.owner, parsed.data.requestId],
      );
      if (previous.rows.length) {
        if(action === "decision") {
          try { decideSimulatedChange(ticket, supportDecisionSchema.parse(req.body), res.locals.owner, config.version,config.workflowSimulation?"simulation":"proposal"); }
          catch(error) { await client.query("ROLLBACK"); return res.status(409).json({error:(error as Error).message}); }
        }
        if(action === "feedback") {
          const feedback=supportFeedbackSchema.parse(req.body);
          const saved=ticket.feedback?.find(item=>item.requestId===feedback.requestId);
          if(!saved || saved.reportId!==feedback.reportId || saved.outcome!==feedback.outcome) {
            await client.query("ROLLBACK");
            return res.status(409).json({error:"Identificador ya utilizado para otra evaluación"});
          }
        }
        await client.query("ROLLBACK");
        return previous.rows[0].case_id === id &&
          previous.rows[0].kind === action
          ? res.json(ticket)
          : res.status(409).json({ error: "Identificador ya utilizado" });
      }
      if (
        (ticket.status === "closed" && action !== "close") ||
        ((ticket.messages?.length || 0) >= (ticket.conversational?200:30) && action !== "close" && action !== 'decision')
      ) {
        await client.query("ROLLBACK");
        return res
          .status(409)
          .json({ error: "Caso cerrado o límite de seguimiento alcanzado" });
      }
      if (ticket.status === "queued" || ticket.status === "investigating") {
        await client.query("ROLLBACK");
        return res
          .status(409)
          .json({ error: "La investigación está en curso" });
      }
      if (action === "decision") {
        try { decideSimulatedChange(ticket, supportDecisionSchema.parse(req.body), res.locals.owner, config.version,config.workflowSimulation?"simulation":"proposal"); }
        catch(error) { await client.query("ROLLBACK"); return res.status(409).json({error:(error as Error).message}); }
      } else if (action === "analyze") {
        const expectedMode = req.get("X-Support-Mode");
        if((expectedMode && expectedMode !== (config.workflowSimulation ? "simulation" : config.engine || "legacy")) || (!config.workflowSimulation && config.engine === "codex" && expectedMode !== "codex")) {
          await client.query("ROLLBACK");
          return res.status(409).json({error:"El modo de soporte no coincide entre PMS y asistente. No se inició la investigación."});
        }
        if (!config.workflowSimulation && config.engine === "codex" && (!config.codexPaidEnabled || !config.model)) {
          await client.query("ROLLBACK");return res.status(409).json({error:"La evaluación de Codex necesita un modelo explícito y habilitación de llamadas pagadas. No se inició la investigación."});
        }
        if (
          (!config.apiKey && !config.workflowSimulation) ||
          req.headers["x-support-version"] !== config.version
        ) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            error:
              "Configurar el modelo y desplegar PMS y asistente desde la misma revisión antes de investigar",
          });
        }
        const budget = await client.query(
          "SELECT count(*)::int AS count FROM support_runs WHERE created_at >= now()-interval '24 hours' AND kind='analyze'",
        );
        if (budget.rows[0].count >= dailyLimit) {
          await client.query("ROLLBACK");
          return res.status(429).json({
            error: `Límite del piloto: ${dailyLimit} investigaciones en las últimas 24 horas. Los reintentos también cuentan; la disponibilidad se recupera al salir los intentos anteriores de esa ventana.`,
          });
        }
        if(ticket.status==='needs_info' && ticket.clarification && (ticket.messages||[]).filter(m=>m.author==='user').length <= (ticket.clarification.requestedAfterMessageCount||0)){
          await client.query("ROLLBACK");return res.status(409).json({error:"Agregá la información solicitada antes de continuar la investigación."});
        }
        invalidateChange(ticket, res.locals.owner);
        ticket.version = config.version;
        ticket.report = null;
        ticket.status = "queued";
        ticket.queuedInvestigatorMode=config.workflowSimulation ? "simulation" : config.engine || "legacy";
        ticket.queuedRequestedModel=config.model;
        if(config.engine==='codex')ticket.queuedCodexTransport=config.codexTransport||'sdk';
        ticket.lastError = null;
        delete ticket.investigator;
        delete ticket.execution;
        delete ticket.rejectedReviews;
      } else if (action === "feedback") {
        const feedback=supportFeedbackSchema.parse(req.body);
        if(!ticket.report || feedback.reportId!==(ticket.reportId || ticket.version) || (ticket.feedback?.length || 0)>=30) {
          await client.query("ROLLBACK");
          return res.status(409).json({error:"El diagnóstico cambió o no admite más evaluaciones. Actualizá el caso."});
        }
        const createdAt=new Date().toISOString();
        ticket.feedback=[...(ticket.feedback || []),{...feedback,createdAt}];
        ticket.messages=[...(ticket.messages || []),{id:randomUUID(),author:"user",text:feedback.outcome==="resolved" ? "Evaluación del diagnóstico: resolvió mi consulta." : "Evaluación del diagnóstico: sigue el problema.",createdAt}];
      } else if (action === "close") {invalidateChange(ticket,res.locals.owner);ticket.status = "closed";}
      else {
        invalidateChange(ticket, res.locals.owner);
        if ((ticket.messages?.length || 0) >= 30) {
          await client.query("ROLLBACK");
          return res
            .status(409)
            .json({ error: "El caso alcanzó el límite de mensajes" });
        }
        ticket.messages!.push({
          id: randomUUID(),
          author: "user",
          text: supportMessageSchema.parse(req.body).text,
          createdAt: new Date().toISOString(),
        });
      }
      const runId = randomUUID();
      if (action === "analyze")
        ticket.messages!.push({
          id: randomUUID(),
          author: "system",
          text: "Investigación solicitada",
          createdAt: new Date().toISOString(),
        });
      ticket.updatedAt = new Date().toISOString();
      await client.query(
        "INSERT INTO support_runs(id,owner,request_id,case_id,kind) VALUES($1,$2,$3,$4,$5)",
        [runId, res.locals.owner, parsed.data.requestId, id, action],
      );
      await client.query("UPDATE support_cases SET data=$2 WHERE id=$1", [
        id,
        ticket,
      ]);
      await client.query("COMMIT");
      res.json(ticket);
    } catch {
      await client.query("ROLLBACK");
      res.status(503).json({ error: "No se pudo guardar la operación" });
    } finally {
      client.release();
    }
  });
  let active = false;
  async function tick() {
    if (active) return;
    active = true;
    try{await chat?.tick();}catch{active=false;return;}
    const client = await pool.connect();
    let ticket: SupportTicket | undefined;
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE support_cases SET data=jsonb_set(jsonb_set(data,'{status}','"failed"'),'{lastError}','"Investigación interrumpida. Podés solicitarla otra vez."') WHERE data->>'status'='investigating' AND data->>'queuedTask' IS DISTINCT FROM 'chat' AND (data->>'updatedAt')::timestamptz < now()-interval '5 minutes'`,
      );
      const row = await client.query(
        "SELECT data FROM support_cases WHERE data->>'status'='queued' AND data->>'queuedTask' IS DISTINCT FROM 'chat' ORDER BY data->>'updatedAt' FOR UPDATE SKIP LOCKED LIMIT 1",
      );
      ticket = row.rows[0]?.data;
      if (ticket) {
        ticket.status = "investigating";
        ticket.updatedAt = new Date().toISOString();
        await client.query("UPDATE support_cases SET data=$2 WHERE id=$1", [
          ticket.id,
          ticket,
        ]);
      }
      await client.query("COMMIT");
    } catch {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    try {
      if (ticket) {
        const lease = ticket.updatedAt;
        try {
          if(chat)throw new Error('Los trabajos anteriores requieren reanudarse desde el chat para aplicar el presupuesto diario.');
          const mode=config.workflowSimulation ? "simulation" : config.engine || "legacy";
          if((ticket.queuedInvestigatorMode||"legacy")!==mode)throw Object.assign(Error('El modo cambió después de encolar'),{code:'codex_configuration_changed'});
          if(mode==='codex'&&(!config.codexPaidEnabled||!config.apiKey||!config.model||ticket.queuedRequestedModel!==config.model))throw Object.assign(Error('Codex no habilitado para este trabajo'),{code:'codex_not_enabled'});
          if(mode==='codex'&&(ticket.queuedCodexTransport||'sdk')!==(config.codexTransport||'sdk'))throw Object.assign(Error('El transporte cambió después de encolar'),{code:'codex_configuration_changed'});
          const selectedInvestigator = config.engine === "codex" ? investigateWithCodex : investigator;
          const result = config.workflowSimulation ? simulateInvestigation(ticket) : await selectedInvestigator(
            ticket,
            new CodeSource(config.sourceRoot, config.version),
            { apiKey: config.apiKey!, model: config.model,...(config.engine==='codex'?{transport:config.codexTransport||'sdk',groundScreen:true,maxTurns:16,maxTokens:100000,maxContextChars:120000,maxResearchTools:10,timeoutMs:240000}:{}) },
          );
          ticket.investigator=result.investigator;
          ticket.execution=safeSupportExecution({
            revision:config.version,finishedAt:new Date().toISOString(),
            outcome:result.clarification?'clarification':result.report.validationStatus==='incomplete'?'incomplete':'complete',
            tokens:result.tokens,calls:result.calls,semanticAudits:result.semanticAudits,
            partialReason:result.partialReason,researchClosure:result.researchClosure,stages:result.stages,
          });
          ticket.rejectedReviews=safeRejectedReviews(result.rejectedReviews);
          console.info("Investigación del asistente completada", {
            caseId:ticket.id, model:config.workflowSimulation ? "simulation" : config.model, revision:config.version, resultKind:result.clarification?"clarification":"diagnosis",
            tokens:result.tokens, calls:result.calls, semanticAudits:result.semanticAudits || 0,
            readFileCount:result.readFiles.length,
            certainty:result.report.certainty,
            partialReason:result.partialReason,
            stages:safeStageEvents(result.stages),
          });
          if(result.clarification){
            if(config.engine === "codex")ticket.messages=[...(ticket.messages||[]),{id:randomUUID(),author:"assistant",text:result.clarification.questions.join("\n"),createdAt:new Date().toISOString()}];
            ticket.clarification={...result.clarification,requestedAfterMessageCount:(ticket.messages||[]).filter(m=>m.author==="user").length};
            ticket.report=null;
            delete ticket.reportId;
            ticket.status="needs_info";
          } else {
            delete ticket.clarification;
            ticket.report = result.report;
            ticket.reportId = randomUUID();
            ticket.status = diagnosisState(result.report);
            if (config.workflowSimulation && ticket.status === "proposal_ready") {
              ticket.changeCandidate = prepareSimulatedChange(ticket);
              appendWorkflowEvent(ticket, 'prepared', 'simulator', 'Cambio ficticio para comprobar el circuito. No autoriza publicación.');
            } else if(config.proposalReview&&ticket.status==='proposal_ready'&&ticket.report.validationStatus==='complete'&&ticket.report.certainty==='sustentado_en_codigo'&&ticket.report.proposal.trim()&&permitsCodeProposal(ticket.report)) {
              ticket.changeCandidate=prepareReviewedProposal(ticket);
              appendWorkflowEvent(ticket,'prepared','investigator','Propuesta pendiente de revisión. Aprobarla habilita preparar un cambio; todavía no hay código aplicado ni pruebas ejecutadas.');
            }
          }
          ticket.lastError = null;
        } catch (error) {
          if(config.engine === "codex")ticket.investigator=(error as {investigator?:SupportTicket["investigator"]})?.investigator;
          const failure = diagnosisFailure(error);
          const metrics=investigationMetrics(error);
          ticket.rejectedReviews=safeRejectedReviews((error as {rejectedReviews?:unknown})?.rejectedReviews);
          ticket.execution=safeSupportExecution({
            revision:config.version,finishedAt:new Date().toISOString(),outcome:'failed',
            tokens:metrics?.tokens,calls:metrics?.calls,failureCode:failure.code,
            usageIncomplete:(error as {usageIncomplete?:unknown})?.usageIncomplete===true,
            providerFailure:(error as {providerFailure?:unknown})?.providerFailure,
            semanticAudits:(error as {semanticAudits?:unknown})?.semanticAudits,
            auditReason:auditFailureReason(error),auditSchemaIssues:auditSchemaFailureDetails(error),
            stages:(error as {stages?:unknown})?.stages,
            researchClosure:(error as {researchClosure?:unknown})?.researchClosure,
          });
          console.warn("Investigación del asistente fallida", {
            caseId: ticket.id,
            code: failure.code,
            model: config.model,
            revision:config.version,
            semanticReview:semanticFailureDetails(error),
            investigation: investigationMetrics(error),
            auditReason: auditFailureReason(error),
            auditSchemaIssues: auditSchemaFailureDetails(error),
            stages:safeStageEvents((error as {stages?:unknown})?.stages),
          });
          ticket.status = "failed";
          ticket.lastError = failure.message;
        }
        ticket.updatedAt = new Date().toISOString();
        const saved = await pool.query(
          "UPDATE support_cases SET data=$2 WHERE id=$1 AND data->>'status'='investigating' AND data->>'updatedAt'=$3",
          [ticket.id, ticket, lease],
        );
        if (
          saved.rowCount &&
          ticket.report &&
          ticket.report.validationStatus !== "incomplete" &&
          ticket.status !== "failed" &&
          config.notification && !config.workflowSimulation
        )
          await notifyReady(
            config.notification,
            ticket.id,
            fetch,
            `${ticket.id}/${lease}`,
            ticket.report,
          ).catch(() =>
            console.warn(
              "Diagnóstico guardado; no se pudo enviar el aviso por correo.",
            ),
          );
      }
    } finally {
      active = false;
    }
  }
  const timer = setInterval(() => {
    void tick().catch(() => {
      active = false;
    });
  }, 2000);
  timer.unref();
  return {
    app,
    pool,
    tick,
    chat,
    stop: async () => {
      clearInterval(timer);
      chat?.stop();
      await pool.end();
    },
  };
}
