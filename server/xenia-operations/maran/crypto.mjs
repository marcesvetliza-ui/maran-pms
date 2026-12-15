import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { fail, hash, TARGET } from './policy.mjs';

const MAGIC = Buffer.from('MARANR2\x01');
const TYPES = new Set(['database', 'files', 'recovery']);
const derive = (key, salt, info) => Buffer.from(hkdfSync('sha256', key, salt, Buffer.from(info), 32));
async function writeAll(handle, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset);
    if (!bytesWritten) fail('TEMPORARY_WRITE_FAILED');
    offset += bytesWritten;
  }
}
function validMeta(meta) {
  return meta?.system === 'maran' && meta.project === TARGET.project && meta.bucket === TARGET.bucket &&
    /^[0-9a-f-]{36}$/.test(meta.run || '') && TYPES.has(meta.component) && /^[a-z0-9-]{1,64}$/.test(meta.keyVersion || '');
}
export async function encryptFile(source, destination, master, meta, maxBytes, signal) {
  if (!validMeta(meta)) fail('ENVELOPE_METADATA_INVALID');
  const salt = randomBytes(32), iv = randomBytes(12);
  const key = derive(master, salt, `maran-r2:component:v1:${meta.component}`);
  const json = Buffer.from(JSON.stringify({ ...meta, salt: salt.toString('base64'), iv: iv.toString('base64') }));
  const length = Buffer.alloc(4); length.writeUInt32BE(json.length);
  const header = Buffer.concat([MAGIC, length, json]);
  const cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(header);
  const file = await open(destination, 'wx', 0o600);
  const encryptedHash = createHash('sha256'), plaintextHash = createHash('sha256');
  let bytes = 0, plaintextBytes = 0;
  const put = async (buffer) => {
    signal?.throwIfAborted(); bytes += buffer.length;
    if (bytes > maxBytes) fail('COMPONENT_LIMIT_EXCEEDED');
    await writeAll(file, buffer); encryptedHash.update(buffer);
  };
  try {
    await put(header);
    for await (const chunk of source) {
      plaintextBytes += chunk.length;
      if (plaintextBytes > maxBytes) fail('COMPONENT_LIMIT_EXCEEDED');
      plaintextHash.update(chunk); await put(cipher.update(chunk));
    }
    await put(cipher.final()); await put(cipher.getAuthTag());
    await file.sync();
    return { bytes, sha256: encryptedHash.digest('hex'), plaintextBytes, plaintextSha256: plaintextHash.digest('hex') };
  } finally { key.fill(0); await file.close(); }
}

// onChunk may only hash, compare or write private staging. It MUST NOT execute
// SQL, extract an archive, or start an application before the final tag passes.
export async function verifyFile(filePath, master, expected, maxBytes, signal, onChunk = () => {}) {
  const size = (await stat(filePath)).size;
  if (size < MAGIC.length + 4 + 16 || size > maxBytes || size !== expected.bytes) fail('ENVELOPE_SIZE_INVALID');
  const file = await open(filePath, 'r');
  let key;
  try {
    const prefix = Buffer.alloc(MAGIC.length + 4);
    if ((await file.read(prefix, 0, prefix.length, 0)).bytesRead !== prefix.length || !prefix.subarray(0, MAGIC.length).equals(MAGIC)) fail('ENVELOPE_INVALID');
    const length = prefix.readUInt32BE(MAGIC.length);
    if (length < 10 || length > 2048 || prefix.length + length + 16 > size) fail('ENVELOPE_INVALID');
    const json = Buffer.alloc(length);
    if ((await file.read(json, 0, length, prefix.length)).bytesRead !== length) fail('ENVELOPE_INVALID');
    let meta;
    try { meta = JSON.parse(json); } catch { fail('ENVELOPE_INVALID'); }
    if (!validMeta(meta) || ['run', 'component', 'keyVersion'].some(name => meta[name] !== expected[name])) fail('ENVELOPE_IDENTITY_MISMATCH');
    const salt = Buffer.from(meta.salt || '', 'base64'), iv = Buffer.from(meta.iv || '', 'base64');
    if (salt.length !== 32 || iv.length !== 12) fail('ENVELOPE_INVALID');
    key = derive(master, salt, `maran-r2:component:v1:${meta.component}`);
    const header = Buffer.concat([prefix, json]);
    const tag = Buffer.alloc(16);
    if ((await file.read(tag, 0, tag.length, size - 16)).bytesRead !== tag.length) fail('ENVELOPE_INVALID');
    const decipher = createDecipheriv('aes-256-gcm', key, iv); decipher.setAAD(header); decipher.setAuthTag(tag);
    const encryptedHash = createHash('sha256').update(header), plaintextHash = createHash('sha256');
    let position = header.length, plaintextBytes = 0;
    const emit = async (buffer) => { plaintextHash.update(buffer); plaintextBytes += buffer.length; await onChunk(buffer); };
    while (position < size - 16) {
      signal?.throwIfAborted();
      const buffer = Buffer.alloc(Math.min(1024 * 1024, size - 16 - position));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
      if (!bytesRead) fail('ENVELOPE_TRUNCATED');
      const part = buffer.subarray(0, bytesRead); position += bytesRead; encryptedHash.update(part);
      await emit(decipher.update(part));
    }
    try { await emit(decipher.final()); } catch { fail('ENVELOPE_AUTHENTICATION_FAILED'); }
    encryptedHash.update(tag);
    const plaintextSha256 = plaintextHash.digest('hex');
    if (encryptedHash.digest('hex') !== expected.sha256 ||
        (expected.plaintextBytes !== undefined && plaintextBytes !== expected.plaintextBytes) ||
        (expected.plaintextSha256 !== undefined && plaintextSha256 !== expected.plaintextSha256)) fail('ENVELOPE_HASH_MISMATCH');
    return { plaintextBytes, plaintextSha256 };
  } finally { key?.fill(0); await file.close(); }
}
export function sealManifest(payload, master) {
  const bytes = Buffer.from(JSON.stringify(payload));
  const key = derive(master, Buffer.from(TARGET.project), 'maran-r2:manifest:v1');
  try { return Buffer.from(JSON.stringify({ version: 1, payload: bytes.toString('base64'), hmac: createHmac('sha256', key).update(bytes).digest('hex') })); }
  finally { key.fill(0); }
}
export function readManifest(encoded, master) {
  if (encoded.length > 32768) fail('MANIFEST_INVALID');
  let envelope;
  try { envelope = JSON.parse(encoded); } catch { fail('MANIFEST_INVALID'); }
  if (envelope.version !== 1 || typeof envelope.payload !== 'string' || !/^[a-f0-9]{64}$/.test(envelope.hmac || '')) fail('MANIFEST_INVALID');
  const bytes = Buffer.from(envelope.payload, 'base64');
  const key = derive(master, Buffer.from(TARGET.project), 'maran-r2:manifest:v1');
  try {
    const mac = createHmac('sha256', key).update(bytes).digest();
    if (!timingSafeEqual(mac, Buffer.from(envelope.hmac, 'hex'))) fail('MANIFEST_AUTHENTICATION_FAILED');
    const payload = JSON.parse(bytes);
    if (payload.system !== 'maran' || payload.project !== TARGET.project || payload.bucket !== TARGET.bucket) fail('MANIFEST_IDENTITY_MISMATCH');
    return payload;
  } finally { key.fill(0); }
}
export function publicComponent(component, objectKey, proof) {
  return { component, objectKey, bytes: proof.bytes, sha256: proof.sha256 };
}
export { hash };
