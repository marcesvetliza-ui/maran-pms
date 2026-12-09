import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Only booleans and fixed error codes may leave this check. No key, key hash,
// ciphertext, input length, header, arbitrary exception, or operational data.
export function checkBackupKey(value) {
  const result = { kind: 'maran-backup-key-readiness', configured: typeof value === 'string' && value.length > 0,
    canonicalBase64: false, valid32Bytes: false, encryptDecryptVerified: false,
    alteredCiphertextRejected: false, operationalDataUsed: false, networkRequests: 0, success: false };
  let key;
  try {
    if (!result.configured) { result.failureCode = 'KEY_NOT_CONFIGURED'; return result; }
    if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) { result.failureCode = 'KEY_FORMAT_INVALID'; return result; }
    key = Buffer.from(value, 'base64');
    result.canonicalBase64 = key.toString('base64') === value;
    result.valid32Bytes = key.length === 32;
    if (!result.canonicalBase64 || !result.valid32Bytes) { result.failureCode = 'KEY_FORMAT_INVALID'; return result; }
    const plaintext = Buffer.from('Synthetic Maran key readiness only');
    const aad = Buffer.from('maran-backup-key-check:v1'), iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]), tag = cipher.getAuthTag();
    const open = (body) => {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aad); decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]);
    };
    result.encryptDecryptVerified = timingSafeEqual(open(encrypted), plaintext);
    const changed = Buffer.from(encrypted); changed[0] ^= 1;
    try { open(changed); } catch { result.alteredCiphertextRejected = true; }
    plaintext.fill(0); encrypted.fill(0); changed.fill(0);
    result.success = result.encryptDecryptVerified && result.alteredCiphertextRejected;
    if (!result.success) result.failureCode = 'KEY_CHECK_FAILED';
  } catch { result.failureCode = 'KEY_CHECK_FAILED'; }
  finally { key?.fill(0); }
  return result;
}

async function main() {
  const report = checkBackupKey(process.env.MARAN_BACKUP_ENCRYPTION_KEY);
  delete process.env.MARAN_BACKUP_ENCRYPTION_KEY;
  await writeFile('maran-backup-key-result.json', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
    `### Maran — clave de cifrado\n\nResultado: **${report.success ? 'VÁLIDA' : 'REVISAR'}**.\n\n` +
    'Se validó el formato y un cifrado/descifrado ficticio. No se muestra ni cambia la clave. No se accede a R2, PostgreSQL ni datos operativos. La custodia externa corresponde al propietario.\n');
  if (!report.success) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Could not write sanitized key readiness report.'); process.exitCode = 1; });
}
