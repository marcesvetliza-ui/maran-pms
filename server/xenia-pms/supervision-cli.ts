import { pathToFileURL } from "node:url";
import pg from "pg";
import { BUILD_REVISION } from "../buildRevision";
import { readXeniaPmsConfig } from "./config";
import { publishPmsSupervision, SupervisionPublishError, type SupervisionSources } from "./supervision";
import { assistantSupervisionSource } from "./supervision-assistant";

/** Configuration checking is offline; sending requires both opt-in and an explicit command. */
export async function runSupervisionCommand(command = "check", env: NodeJS.ProcessEnv = process.env, revision = BUILD_REVISION) {
  if (env.XENIA_SUPERVISION_ENABLED === undefined || env.XENIA_SUPERVISION_ENABLED === "false") return { status: "publisher_disabled" };
  let config: NonNullable<ReturnType<typeof readXeniaPmsConfig>>;
  const sources: SupervisionSources = {};
  try {
    if (env.XENIA_SUPERVISION_ENABLED !== "true" || !["check", "send-once"].includes(command) || !/^[a-f0-9]{40}$/.test(revision)) throw Error();
    const parsed = readXeniaPmsConfig(env);
    if (!parsed || parsed.template !== "custom") throw Error();
    config = parsed;
    const assistant = [env.XENIA_SUPERVISION_ASSISTANT_ORIGIN, env.SUPPORT_INSTALLATION_ID, env.SUPPORT_APP_VERSION, env.SUPPORT_SHARED_SECRET];
    if (assistant.some(value => value !== undefined)) {
      if (!assistant.every(value => value !== undefined)) throw Error();
      sources.assistant = assistantSupervisionSource({
        origin: assistant[0]!, installation: assistant[1]!, revision: assistant[2]!, token: assistant[3]!,
        fixture: env.NODE_ENV === "test",
      });
    }
  } catch { throw new SupervisionPublishError("invalid_configuration"); }
  if (command === "check") return { status: "publisher_configuration_valid", verification: "configuration_only" };
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1, connectionTimeoutMillis: 3000,
    statement_timeout: 3000, idleTimeoutMillis: 1000,
    options: "-c default_transaction_read_only=on -c search_path=pg_catalog,public" });
  pool.on("error", () => {});
  try { return await publishPmsSupervision({ pool, config, revision, sources }); }
  finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSupervisionCommand(process.argv[2]).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(JSON.stringify({ status: "publisher_failed", code: error instanceof SupervisionPublishError ? error.code : "invalid_configuration" }));
    process.exitCode = 1;
  });
}
