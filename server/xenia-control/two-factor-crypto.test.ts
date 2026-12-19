import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { generate } from "otplib";
import { readTwoFactorKey, twoFactorKeyId, encryptControlSeed, decryptControlSeed, verifyControlToken,
  controlRecoveryCodes, consumeControlRecoveryCode, controlEnrollment } from "./two-factor-crypto";

const key = randomBytes(32), control = randomUUID(), principal = randomUUID();
// RFC 6238's SHA-1 test secret, encoded in Base32; no operational secret is used.
const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
test("canonical dedicated keys reject malformed input without returning its value", () => {
  assert.deepEqual(readTwoFactorKey(key.toString("base64")), key);
  assert.equal(readTwoFactorKey(), undefined);
  for (const value of ["PRIVATE_INVALID_VALUE", "x".repeat(44), key.toString("base64") + " "])
    assert.throws(() => readTwoFactorKey(value), error => error instanceof Error && !error.message.includes(value));
});
test("authenticated seed encryption is random and bound to both central and account", () => {
  const sealed = encryptControlSeed(seed, key, control, principal);
  assert.equal(decryptControlSeed(sealed, key, control, principal), seed);
  assert.notEqual(encryptControlSeed(seed, key, control, principal), sealed);
  assert.equal(sealed.includes(seed), false);
  for (const args of [[randomBytes(32), control, principal], [key, randomUUID(), principal], [key, control, randomUUID()]] as const)
    assert.throws(() => decryptControlSeed(sealed, ...args));
  const pieces = sealed.split(".");
  pieces[3] = (pieces[3][0] === "A" ? "B" : "A") + pieces[3].slice(1);
  assert.throws(() => decryptControlSeed(pieces.join("."), key, control, principal));
  assert.notEqual(twoFactorKeyId(key), twoFactorKeyId(randomBytes(32)));
});
test("RFC-compatible TOTP uses a bounded window and rejects replayed steps", async () => {
  const epoch = 1234567890, token = await generate({ secret: seed, epoch });
  assert.equal(token, "005924");
  const step = Math.floor(epoch / 30);
  assert.equal(await verifyControlToken(seed, token, null, epoch * 1000), step);
  assert.equal(await verifyControlToken(seed, token, step, epoch * 1000), null);
  assert.equal(await verifyControlToken(seed, token, step - 1, (epoch + 30) * 1000), step);
  assert.equal(await verifyControlToken(seed, token, null, (epoch + 90) * 1000), null);
  assert.equal(await verifyControlToken(seed, "12345", null, epoch * 1000), null);
  assert.equal(await verifyControlToken(seed, token, step + 100, epoch * 1000), null);
});
test("recovery codes have 96 bits of entropy, retain only hashes and consume once", () => {
  const result = controlRecoveryCodes(principal);
  assert.equal(new Set(result.codes).size, 10);
  assert.equal(result.hashes.length, 10);
  assert.equal(result.codes.every(c => /^[A-F0-9]{6}(?:-[A-F0-9]{6}){3}$/.test(c)), true);
  assert.equal(result.hashes.some(h => result.codes.includes(h)), false);
  const remaining = consumeControlRecoveryCode(principal, result.codes[0].toLowerCase(), result.hashes)!;
  assert.equal(remaining.length, 9);
  assert.equal(consumeControlRecoveryCode(principal, result.codes[0], remaining), null);
  assert.equal(consumeControlRecoveryCode(randomUUID(), result.codes[1], result.hashes), null);
});
test("enrollment provides a standard QR and an authenticated seed envelope", async () => {
  const value = await controlEnrollment(key, control, principal, "fixture.security");
  assert.match(value.qrCodeDataUrl, /^data:image\/png;base64,/);
  assert.equal(decryptControlSeed(value.encrypted, key, control, principal), value.secret);
});
