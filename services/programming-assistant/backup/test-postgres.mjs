import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import pg from "pg";

/** Owns a new Unix-socket-only PostgreSQL 18 cluster; supplied DB URLs are never read. */
export async function createFixture() {
  const candidates = [process.env.ASSISTANT_TEST_PG_BIN, "/usr/lib/postgresql/18/bin"];
  const bin = candidates.find(p => p && ["initdb", "pg_ctl", "pg_dump", "pg_restore"].every(n => existsSync(path.join(p, n))));
  if (!bin) throw Error("Indicar clientes y servidor PostgreSQL 18 locales en ASSISTANT_TEST_PG_BIN.");
  const base = mkdtempSync(path.join(tmpdir(), "assistant-backup-fixture-")), data = path.join(base, "data"), socket = path.join(base, "socket");
  mkdirSync(socket, { mode: 0o700 });
  const run = (cmd, args) => execFileSync(path.join(bin, cmd), args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  let started = false, admin;
  const url = name => `postgresql://${encodeURIComponent(userInfo().username)}@localhost/${name}?host=${encodeURIComponent(socket)}&port=55487`;
  const close = async () => {
    if (admin) await admin.end();
    try { if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]); }
    finally { started = false; rmSync(base, { recursive: true, force: true }); }
  };
  try {
    run("initdb", ["-D", data, "--auth-local=trust", "--auth-host=reject", "--no-locale", "--encoding=UTF8"]);
    run("pg_ctl", ["-D", data, "-l", path.join(base, "postgres.log"), "-o", `-k ${socket} -p 55487 -c listen_addresses='' -c unix_socket_permissions=0700`, "-w", "start"]);
    // Client.end waits for its socket to finish; Pool.end can resolve while that
    // client's Terminate is still queued, racing the synchronous server stop.
    started = true; admin = new pg.Client({ connectionString: url("postgres") });
    await admin.connect();
    let next = 0;
    return { bin, base, close, async database() {
      const name = "assistant_fixture_" + (++next); await admin.query("CREATE DATABASE " + name);
      return url(name);
    } };
  } catch (error) { await close(); throw error; }
}
