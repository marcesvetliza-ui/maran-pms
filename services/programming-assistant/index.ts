import { supportInvestigatorMode } from "../../shared/support-investigator-mode";
import { createService } from "./service";
import {dailyInvestigationLimit} from "./budget";
import {agentConfiguration, agentFactory} from './agent/bootstrap';

if (process.env.APP_ENV !== "pilot")
  throw new Error("El primer asistente solo puede arrancar con APP_ENV=pilot.");
if (!process.env.ASSISTANT_DATABASE_URL)
  throw new Error("Configurar una base propia en ASSISTANT_DATABASE_URL.");
let notification =
  process.env.SUPPORT_NOTIFY_ENABLED === "true"
    ? {
        apiKey: process.env.RESEND_API_KEY || "",
        from: process.env.SUPPORT_NOTIFY_FROM || "",
        to: process.env.SUPPORT_NOTIFY_EMAIL || "",
        ...(process.env.SUPPORT_NOTIFY_INCLUDE_SUMMARY==='true'?{includeSummary:true}:{}),
      }
    : undefined;
if (notification && Object.values(notification).some((v) => !v)) {
  if(process.env.SUPPORT_CONVERSATIONAL_ENABLED==='true'){
    console.warn('Correo de soporte incompleto: los avisos se conservan en la bandeja del PMS.');
    notification=undefined;
  }else throw new Error("Completar configuración del correo o mantener SUPPORT_NOTIFY_ENABLED=false.");
}
const mode=supportInvestigatorMode(process.env);
const agentSettings=agentConfiguration(process.env);
const codexTransport=process.env.SUPPORT_CODEX_TRANSPORT||'responses';
if(mode==='codex'&&codexTransport!=='responses'&&codexTransport!=='sdk')throw Error('SUPPORT_CODEX_TRANSPORT debe ser responses o sdk');
const service = await createService({
  databaseUrl: process.env.ASSISTANT_DATABASE_URL,
  secret: process.env.SUPPORT_SHARED_SECRET || "",
  version:
    process.env.RAILWAY_GIT_COMMIT_SHA ||
    process.env.ASSISTANT_SOURCE_VERSION ||
    "",
  sourceRoot: process.env.ASSISTANT_SOURCE_ROOT || process.cwd(),
  apiKey: process.env.OPENAI_API_KEY,
  model: agentSettings?.model || (mode === "codex" ? process.env.SUPPORT_CODEX_MODEL || "" : process.env.OPENAI_MODEL || "gpt-4.1-mini"),
  engine: mode === "codex" ? "codex" : "legacy",
  codexPaidEnabled: process.env.SUPPORT_CODEX_PAID_ENABLED === "true",
  codexTransport:codexTransport as 'responses'|'sdk',
  proposalReview:process.env.SUPPORT_PROPOSAL_REVIEW_ENABLED==='true',
  conversational:process.env.SUPPORT_CONVERSATIONAL_ENABLED==='true',
  ...(agentSettings ? { chatRuntimeFactory: agentFactory(agentSettings, process.env.OPENAI_API_KEY || '') } : {}),
  dailyLimit: dailyInvestigationLimit(process.env.ASSISTANT_DAILY_LIMIT),
  workflowSimulation: mode === "simulation",
  notification,
});
const server = service.app.listen(
  Number(process.env.PORT || 3000),
  "0.0.0.0",
  () =>
    console.log(
      "Asistente piloto iniciado: inspección de código, sin ejecución de cambios.",
    ),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    server.close(() => void service.stop().then(() => process.exit(0)));
  });
