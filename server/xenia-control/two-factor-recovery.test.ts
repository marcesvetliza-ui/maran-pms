import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
// @ts-expect-error Fresh disposable clusters never use a supplied operational URL.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { ControlStore } from "./store";
import { createControlApp } from "./app";
import { centralRecoveryState } from "./recovery-state";
import { encryptControlSeed, decryptControlSeed, controlRecoveryCodes } from "./two-factor-crypto";
import { backupCentral, readCentralArchive, writeRecoveredTwoFactorKey, restoreCentralRecovery } from "./recovery";

test("an actual PG18 archive recovers the dedicated MFA key privately and preserves factors behind the recovery fence", { timeout: 60000 }, async () => {
  const fixture = createDisposableXeniaPostgres(), key = randomBytes(32), factorKey = randomBytes(32);
  const cfg = readControlConfig({ ...fixture.env, XENIA_CONTROL_DEMO: "false", XENIA_CONTROL_TOTP_ENCRYPTION_KEY: factorKey.toString("base64") });
  const store = new ControlStore(cfg), pools: pg.Pool[] = [];
  let restoredApp: Awaited<ReturnType<typeof createControlApp>> | undefined;
  const root = join(fixture.base, "business-files"), targetRoot = join(fixture.base, "restored-files"), privateRoot = join(fixture.base, "private-keys");
  const revision = "c".repeat(40), archive = join(fixture.base, "archive.enc");
  try {
    await setupControl(cfg, { username: "mfa.archive.owner", name: "Cuenta ficticia", password: "Only-A-Fictitious-Archive-Password!" });
    await mkdir(root); await mkdir(targetRoot); await mkdir(privateRoot, { mode: 0o700 });
    const actor = (await store.credentials("mfa.archive.owner"))!, identity = await centralRecoveryState(store.central);
    const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", codes = controlRecoveryCodes(actor.id);
    const envelope = encryptControlSeed(seed, factorKey, identity.control_id, actor.id);
    await store.central.query(`UPDATE xenia_control.principals SET totp_enabled=true,totp_secret_encrypted=$2,
      totp_backup_hashes=$3,totp_last_step=42 WHERE id=$1`, [actor.id, envelope, codes.hashes]);
    const opts = { config: cfg, filesRoot: root, archive, key, revision, pgBin: process.env.XENIA_PG_BIN };
    await assert.rejects(() => backupCentral({ ...opts, archive: join(fixture.base, "missing-key.enc"), config: { ...cfg, twoFactorKey: undefined } }), /clave/);
    await assert.rejects(() => backupCentral({ ...opts, archive: join(fixture.base, "wrong-key.enc"), config: { ...cfg, twoFactorKey: randomBytes(32) } }), /clave/);
    await backupCentral(opts);
    const ciphertext = await readFile(archive);
    assert.equal(ciphertext.includes(Buffer.from(factorKey.toString("base64"))), false);
    assert.equal(ciphertext.includes(Buffer.from(seed)), false);
    const unpacked = await readCentralArchive({ ...opts, config: { ...cfg, twoFactorKey: undefined } });
    assert.equal(unpacked.bundle.twoFactor?.key, factorKey.toString("base64"));
    const output = join(privateRoot, "two-factor.key");
    assert.deepEqual(await writeRecoveredTwoFactorKey(opts, output), { status: "two_factor_key_saved_privately", keyBytes: 32 });
    assert.equal((await stat(output)).mode & 0o777, 0o600);
    assert.equal(await readFile(output, "utf8"), factorKey.toString("base64"));
    await assert.rejects(() => writeRecoveredTwoFactorKey(opts, output));
    await assert.rejects(() => writeRecoveredTwoFactorKey(opts, join(root, "not-a-business-file.key")), /carpeta privada/);
    await store.central.query("CREATE DATABASE xenia_mfa_recovered");
    const url = new URL(cfg.controlUrl); url.pathname = "/xenia_mfa_recovered";
    const recoveredConfig = { ...cfg, controlUrl: url.toString(), sessionSecret: randomBytes(40).toString("hex"), twoFactorKey: Buffer.from(await readFile(output, "utf8"), "base64") };
    const target = new pg.Pool({ connectionString: recoveredConfig.controlUrl }); pools.push(target);
    const targetOptions = { ...opts, config: recoveredConfig, filesRoot: targetRoot };
    const owner = { username: "mfa.recovery.new", name: "Recuperación ficticia", password: "Another-Private-Fictitious-Password!" };
    await assert.rejects(() => restoreCentralRecovery({ ...targetOptions, config: { ...recoveredConfig, twoFactorKey: undefined } }, owner), /clave de segundo factor/);
    assert.equal(Number((await target.query("SELECT count(*) FROM pg_tables WHERE schemaname='xenia_control'")).rows[0].count), 0);
    const result = await restoreCentralRecovery(targetOptions, owner); assert.equal(result.state, "restored");
    const historical = (await target.query("SELECT active,totp_secret_encrypted,totp_backup_hashes FROM xenia_control.principals WHERE id=$1", [actor.id])).rows[0];
    assert.equal(historical.active, false);
    assert.equal(decryptControlSeed(historical.totp_secret_encrypted, recoveredConfig.twoFactorKey, identity.control_id, actor.id), seed);
    assert.deepEqual(historical.totp_backup_hashes, codes.hashes);
    const recovery = await centralRecoveryState(target); assert.notEqual(recovery.runtime_id, identity.runtime_id);
    assert.equal(recovery.control_id, identity.control_id);
    const fresh = (await target.query("SELECT active,totp_enabled FROM xenia_control.principals WHERE username=$1", [owner.username])).rows[0];
    assert.deepEqual(fresh, { active: true, totp_enabled: false });
    restoredApp = await createControlApp(recoveredConfig);
    assert.equal((await centralRecoveryState(restoredApp.store.central)).state, "restored");
    // No source freeze, production activation, provider traffic or real identity was used.
    assert.equal((await centralRecoveryState(store.central)).state, "ready");
  } finally {
    await restoredApp?.close(); await Promise.all(pools.map(p => p.end())); await store.close(); fixture.close();
  }
});
