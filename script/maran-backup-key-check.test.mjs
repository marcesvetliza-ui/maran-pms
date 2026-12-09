import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { checkBackupKey } from './maran-backup-key-check.mjs';

test('valid secret passes without exporting any key material or ciphertext', () => {
  const key = randomBytes(32).toString('base64');
  const result = checkBackupKey(key);
  assert.equal(result.success, true);
  assert.equal(result.encryptDecryptVerified, true);
  assert.equal(result.alteredCiphertextRejected, true);
  assert.equal(result.networkRequests, 0);
  assert.ok(!JSON.stringify(result).includes(key));
  assert.deepEqual(Object.values(result).filter((x) => typeof x === 'string'), ['maran-backup-key-readiness']);
});

test('missing, truncated, concatenated, copied-name and noncanonical inputs fail safely', () => {
  const valid = randomBytes(32).toString('base64');
  for (const value of [undefined, '', 'MARAN_BACKUP_ENCRYPTION_KEY', valid.slice(0, -1), valid + valid,
    valid + '\n', valid.replace(/=$/, '=='), '<script>private-value</script>', 'a'.repeat(44),
    Buffer.alloc(31).toString('base64'), Buffer.alloc(33).toString('base64')]) {
    const result = checkBackupKey(value);
    assert.equal(result.success, false);
    assert.equal(result.encryptDecryptVerified, false);
    assert.ok(['KEY_NOT_CONFIGURED', 'KEY_FORMAT_INVALID'].includes(result.failureCode));
    if (value && value.length > 10) assert.ok(!JSON.stringify(result).includes(value));
  }
});

test('unexpected input objects are not evaluated or serialized', () => {
  const value = { toString() { throw new Error('private object must not be evaluated'); } };
  const result = checkBackupKey(value);
  assert.equal(result.success, false);
  assert.ok(!JSON.stringify(result).includes('private object'));
});
