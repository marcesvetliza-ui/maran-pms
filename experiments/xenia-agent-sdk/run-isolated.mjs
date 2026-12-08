/** Own synthetic cluster only. Never reads DATABASE_URL or operational credentials. */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = process.env.XENIA_AGENT_SOURCE_ROOT;
if (!source)
  throw Error("Indicá XENIA_AGENT_SOURCE_ROOT con el checkout congelado de A.");
const mode = process.argv[2] || "test";
if (!["test", "demo", "browser", "serve"].includes(mode))
  throw Error("Modo permitido: test, browser o serve.");
const candidates = [process.env.ASSISTANT_TEST_PG_BIN];
try {
  candidates.push(
    execFileSync("pg_config", ["--bindir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim(),
  );
} catch {}
for (const version of [18, 17, 16, 15, 14])
  candidates.push(`/usr/lib/postgresql/${version}/bin`);
const bin = candidates.find(
  (value) =>
    value &&
    ["initdb", "pg_ctl"].every((name) =>
      existsSync(path.join(value, name)),
    ),
);
if (!bin)
  throw Error(
    "Faltan binarios locales de PostgreSQL; usá ASSISTANT_TEST_PG_BIN.",
  );
const base = mkdtempSync(path.join(tmpdir(), "xenia-agent-prototype-"));
const data = path.join(base, "data"),
  socket = path.join(base, "socket");
mkdirSync(socket, { mode: 0o700 });
const run = (command, args) =>
  execFileSync(path.join(bin, command), args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
const env = { ...process.env };
for (const key of Object.keys(env))
  if (
    /^(OPENAI_|AI_INTEGRATIONS_|AFIP_|ARCA_|CHANNEX_|RESEND_|STRIPE_|SUPPORT_|XENIA_|DATABASE_URL|ASSISTANT_DATABASE_URL)/.test(
      key,
    ) ||
    /RAILWAY.*TOKEN/.test(key)
  )
    delete env[key];
Object.assign(env, {
  NODE_ENV: "test",
  XENIA_AGENT_SOURCE_ROOT: source,
  XENIA_AGENT_TEST_DATABASE_URL: `postgresql://${encodeURIComponent(userInfo().username)}@localhost/xenia_agent_test?host=${encodeURIComponent(socket)}&port=55488`,
  XENIA_AGENT_BASELINE_MODULE: path.join(here, "dist/baseline-service.mjs"),
});
if (process.env.XENIA_AGENT_ARTIFACTS)
  env.XENIA_AGENT_ARTIFACTS = process.env.XENIA_AGENT_ARTIFACTS;
let started = false,
  child;
const stop = () => child?.kill("SIGTERM");
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
try {
  run("initdb", [
    "-D",
    data,
    "--auth-local=trust",
    "--auth-host=reject",
    "--no-locale",
    "--encoding=UTF8",
  ]);
  run("pg_ctl", [
    "-D",
    data,
    "-l",
    path.join(base, "postgres.log"),
    "-o",
    `-k ${socket} -p 55488 -c listen_addresses='' -c unix_socket_permissions=0700`,
    "-w",
    "start",
  ]);
  started = true;
  const client = new pg.Client({ host: socket, port: 55488, user: userInfo().username, database: 'postgres' });
  try { await client.connect(); await client.query('CREATE DATABASE xenia_agent_test'); } finally { await client.end(); }
  const args =
    mode === "test" || mode === 'demo'
      ? ["--test", path.join(here, mode === 'demo' ? "dist/demo-integration.test.mjs" : "dist/prototype.test.mjs")]
      : [
          path.join(
            here,
            mode === "browser" ? "verify-browser.mjs" : "dist/server.mjs",
          ),
        ];
  child = spawn(process.execPath, args, { cwd: here, env, stdio: "inherit" });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (value, signal) => resolve(value ?? (signal ? 1 : 0)));
  });
  process.exitCode = code;
} finally {
  if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  rmSync(base, { recursive: true, force: true });
}
