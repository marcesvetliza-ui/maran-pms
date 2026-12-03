import pg from "pg";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Never use the application's ambient DATABASE_URL to create/drop databases.
const explicitUrl = process.env.CUSTOM_ROLES_TEST_ADMIN_URL;
if (!explicitUrl)
  throw Error(
    "Definí CUSTOM_ROLES_TEST_ADMIN_URL con un PostgreSQL local de pruebas",
  );
const adminUrl = new URL(explicitUrl);
if (
  !["127.0.0.1", "localhost"].includes(adminUrl.hostname) ||
  !["postgres:", "postgresql:"].includes(adminUrl.protocol)
) {
  throw Error("Esta verificación sólo admite PostgreSQL local descartable");
}
adminUrl.hostname = "127.0.0.1";
const pool = new pg.Pool({ connectionString: adminUrl.href });
const database = "custom_roles_test_" + randomUUID().replaceAll("-", "");
const testUrl = new URL(adminUrl);
testUrl.pathname = "/" + database;
const env = {
  ...process.env,
  DATABASE_URL: testUrl.href,
  CUSTOM_ROLES_TEST_DATABASE_URL: testUrl.href,
  TZ: "UTC",
};
const cwd = fileURLToPath(new URL("../", import.meta.url));
let created = false;
try {
  await pool.query(`CREATE DATABASE "${database}"`);
  created = true;
  for (const [program, args] of [
    ["tsx", ["script/ci-migrate.ts"]],
    [
      "vitest",
      [
        "run",
        "--config",
        "vitest.server.pg.config.ts",
        "server/tests/custom-user-roles.pg.test.ts",
      ],
    ],
  ]) {
    const result = spawnSync(`./node_modules/.bin/${program}`, args, {
      cwd,
      env,
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw Error(`Falló ${program} en la base descartable`);
  }
} finally {
  try {
    if (created) await pool.query(`DROP DATABASE "${database}" WITH (FORCE)`);
  } finally {
    await pool.end();
  }
}
