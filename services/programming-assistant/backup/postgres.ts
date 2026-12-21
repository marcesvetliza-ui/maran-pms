import { spawn } from "node:child_process";
import { join } from "node:path";
import pg from "pg";
import { BackupError, LIMITS } from "./config";

export function connection(url: string, readOnly: boolean) {
  let u: URL;
  try { u = new URL(url); } catch { throw new BackupError("BACKUP_DATABASE_CONFIGURATION"); }
  const allowed = new Set(["host", "port", "sslmode"]);
  if (!["postgres:", "postgresql:"].includes(u.protocol) || !u.username ||
      !/^[a-zA-Z0-9_-]{1,63}$/.test(decodeURIComponent(u.pathname.slice(1))) || u.hash ||
      [...u.searchParams.keys()].some(k => !allowed.has(k)) ||
      [...allowed].some(k => u.searchParams.getAll(k).length > 1) ||
      !["disable", "allow", "prefer", "require", "verify-ca", "verify-full"].includes(u.searchParams.get("sslmode") || "prefer"))
    throw new BackupError("BACKUP_DATABASE_CONFIGURATION");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LANG: "C.UTF-8",
    PGHOST: u.searchParams.get("host") || u.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: u.searchParams.get("port") || u.port || "5432", PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGSSLMODE: u.searchParams.get("sslmode") || "prefer", PGCONNECT_TIMEOUT: "5",
    PGAPPNAME: "xenia-assistant-backup-review",
    PGOPTIONS: `-c statement_timeout=30000 -c lock_timeout=1000${readOnly ? " -c default_transaction_read_only=on" : ""}`,
  };
  return { env, pool: () => new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 1000, statement_timeout: 8000, options: env.PGOPTIONS }) };
}

/** Attach readers before close; discard stderr and never expose argv/row values. */
export async function tool(command: "pg_dump" | "pg_restore", args: string[], options: {
  bin?: string; env?: NodeJS.ProcessEnv; input?: Buffer; maxBytes: number; timeoutMs: number;
}) {
  const env = options.env || { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LANG: "C.UTF-8" };
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(options.bin ? join(options.bin, command) : command, args,
      { env, stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = []; let size = 0, failed: string | undefined, force: NodeJS.Timeout | undefined;
    const stop = (code: string) => {
      failed ||= code; child.kill("SIGTERM");
      force ||= setTimeout(() => child.kill("SIGKILL"), 1000); force.unref();
    };
    const timer = setTimeout(() => stop("POSTGRES_TIMEOUT"), options.timeoutMs); timer.unref();
    child.stdout.on("data", (data: Buffer) => {
      size += data.length;
      if (size > options.maxBytes) stop("POSTGRES_OUTPUT_LIMIT");
      else if (!failed) chunks.push(data);
    });
    child.stderr.resume();
    child.stdin.on("error", () => { /* A rejected archive closes stdin; close handles the result. */ });
    child.on("error", () => { failed ||= "POSTGRES_UNAVAILABLE"; });
    child.on("close", code => {
      clearTimeout(timer); if (force) clearTimeout(force);
      if (failed || code !== 0) reject(new BackupError(failed || "POSTGRES_OPERATION_FAILED"));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(options.input);
  });
}
export async function clientMajor(command: "pg_dump" | "pg_restore", bin?: string) {
  const raw = await tool(command, ["--version"], { bin, maxBytes: 4096, timeoutMs: 5000 });
  const version = Number(raw.toString().match(/\(PostgreSQL\) (\d+)\./)?.[1]);
  if (version !== 18) throw new BackupError("POSTGRES_CLIENT_VERSION");
  return version;
}
export async function databaseMajor(pool: pg.Pool) {
  const major = Math.floor(Number((await pool.query("SELECT current_setting('server_version_num')::int AS version")).rows[0].version) / 10000);
  if (major !== 18) throw new BackupError("POSTGRES_SERVER_VERSION");
  return major;
}
export async function customDump(url: string, bin?: string) {
  return tool("pg_dump", ["--no-password", "--format=custom", "--compress=gzip:6", "--no-owner",
    "--no-privileges", "--no-tablespaces", "--no-subscriptions", "--lock-wait-timeout=1s"],
    { bin, env: connection(url, true).env, maxBytes: LIMITS.dumpBytes, timeoutMs: LIMITS.dumpMs });
}
