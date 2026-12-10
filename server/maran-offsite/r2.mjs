import { createHmac } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { SaxesParser } from 'saxes';
import { TARGET, LIMITS, fail, hash } from './policy.mjs';

const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const OBJECT = /^backups\/\d{4}-\d{2}-\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/(database\.dump\.enc|files\.tar\.gz\.enc|recovery\.json\.enc|manifest\.json)$/;
export function sign(credentials, method, objectKey, digest, extra = {}, query = {}, now = new Date()) {
  const canonicalQuery = Object.entries(query).map(([k, v]) => [encode(k), encode(v)]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('&');
  const url = new URL(`${TARGET.endpoint}/${TARGET.bucket}${objectKey ? '/' + objectKey : ''}${canonicalQuery ? '?' + canonicalQuery : ''}`);
  const stamp = now.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0, 8);
  const headers = { host: url.host, 'x-amz-content-sha256': digest, 'x-amz-date': stamp, ...extra };
  const names = Object.keys(headers).sort();
  const canonical = [method, url.pathname, canonicalQuery, names.map(n => `${n}:${String(headers[n]).trim()}\n`).join(''), names.join(';'), digest].join('\n');
  const scope = `${day}/auto/s3/aws4_request`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(['AWS4-HMAC-SHA256', stamp, scope, hash(canonical)].join('\n')).digest('hex');
  signingKey.fill(0);
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return { url, headers };
}
export async function boundedBody(response, limit, signal) {
  const chunks = []; let bytes = 0;
  try {
    if (!response.body) fail('R2_EMPTY_RESPONSE');
    for await (const part of response.body) {
      signal?.throwIfAborted(); bytes += part.length;
      if (bytes > limit) fail('R2_RESPONSE_LIMIT');
      chunks.push(Buffer.from(part));
    }
    return Buffer.concat(chunks, bytes);
  } catch (error) { try { await response.body?.cancel(); } catch {} throw error; }
}
export function parseList(xml) {
  const parser = new SaxesParser({ xmlns: false });
  let field = '', value = '', bytes = 0, count = 0, truncated = null, token = null;
  let inContents = false, root = false, sizes = 0;
  parser.on('doctype', () => fail('R2_LIST_INVALID'));
  parser.on('opentag', node => {
    if (node.name === 'ListBucketResult') root = true;
    if (node.name === 'Contents') { if (inContents) fail('R2_LIST_INVALID'); inContents = true; sizes = 0; }
    if (['Size', 'IsTruncated', 'NextContinuationToken'].includes(node.name)) { field = node.name; value = ''; }
  });
  parser.on('text', text => { if (field) { value += text; if (value.length > 8192) fail('R2_LIST_INVALID'); } });
  parser.on('closetag', node => {
    if (node.name === field) {
      if (field === 'Size') {
        if (!inContents || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) fail('R2_LIST_INVALID');
        bytes += Number(value); sizes++; if (!Number.isSafeInteger(bytes)) fail('R2_LIST_INVALID');
      }
      if (field === 'IsTruncated') { if (truncated !== null || !['true', 'false'].includes(value)) fail('R2_LIST_INVALID'); truncated = value === 'true'; }
      if (field === 'NextContinuationToken') token = value;
      field = ''; value = '';
    }
    if (node.name === 'Contents') { if (sizes !== 1) fail('R2_LIST_INVALID'); inContents = false; count++; }
  });
  try { parser.write(xml).close(); } catch { fail('R2_LIST_INVALID'); }
  if (!root || truncated === null || (truncated && !token)) fail('R2_LIST_INVALID');
  return { bytes, count, truncated, token };
}

export function createR2(credentials, signal, fetchImpl = fetch, requestLimit = LIMITS.requests) {
  if(!Number.isInteger(requestLimit)||requestLimit<1||requestLimit>LIMITS.requests)fail('R2_REQUEST_LIMIT_INVALID');
  let requests = 0;
  const request = async (method, objectKey, body, digest, extra = {}, query = {}) => {
    if (!['GET', 'PUT'].includes(method) || (objectKey && !OBJECT.test(objectKey)) || (!objectKey && (method !== 'GET' || query['list-type'] !== '2'))) fail('R2_OPERATION_REJECTED');
    signal?.throwIfAborted();
    if (++requests > requestLimit) fail('R2_REQUEST_LIMIT');
    const { url, headers } = sign(credentials, method, objectKey, digest, extra, query);
    let response;
    try {
      response = await fetchImpl(url, { method, headers, body, duplex: body ? 'half' : undefined,
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(120000)].filter(Boolean)) });
    } catch { body?.destroy?.(); fail('R2_NETWORK_FAILED'); }
    if (response.status !== 200) {
      try { await response.body?.cancel(); } catch {}
      fail(response.status === 409 || response.status === 412 ? 'R2_OBJECT_ALREADY_EXISTS' : 'R2_REQUEST_FAILED');
    }
    return response;
  };
  const empty = hash(Buffer.alloc(0));
  return {
    get requests() { return requests; },
    async usage() {
      let bytes = 0, objects = 0, token;
      const seen = new Set();
      for (let page = 0; page < LIMITS.listPages; page++) {
        const query = { 'list-type': '2', 'max-keys': '1000', ...(token ? { 'continuation-token': token } : {}) };
        const response = await request('GET', null, undefined, empty, {}, query);
        const parsed = parseList((await boundedBody(response, 2 * 1024 ** 2, signal)).toString('utf8'));
        bytes += parsed.bytes; objects += parsed.count;
        if (bytes >= LIMITS.bucket) fail('BUCKET_LIMIT_EXCEEDED');
        if (!parsed.truncated) return { bytes, objects };
        if (seen.has(parsed.token)) fail('R2_LIST_INVALID');
        token = parsed.token; seen.add(token);
      }
      fail('R2_LIST_PAGE_LIMIT');
    },
    async putFile(objectKey, file, proof) {
      const stream = createReadStream(file);
      try {
        const response = await request('PUT', objectKey, stream, proof.sha256,
          { 'content-type': 'application/octet-stream', 'content-length': String(proof.bytes), 'if-none-match': '*' });
        await response.body?.cancel();
      } finally { stream.destroy(); }
    },
    async putManifest(objectKey, buffer) {
      if (buffer.length > LIMITS.manifest) fail('MANIFEST_LIMIT_EXCEEDED');
      const response = await request('PUT', objectKey, buffer, hash(buffer),
        { 'content-type': 'application/json', 'content-length': String(buffer.length), 'if-none-match': '*' });
      await response.body?.cancel();
    },
    async getFile(objectKey, file, expectedBytes) {
      const response = await request('GET', objectKey, undefined, empty);
      if (response.headers.get('content-length') !== String(expectedBytes)) { await response.body?.cancel(); fail('R2_LENGTH_MISMATCH'); }
      const handle = await open(file, 'wx', 0o600); let bytes = 0;
      try {
        if (!response.body) fail('R2_EMPTY_RESPONSE');
        for await (const part of response.body) {
          signal?.throwIfAborted(); bytes += part.length;
          if (bytes > expectedBytes) fail('R2_LENGTH_MISMATCH');
          let offset = 0;
          while (offset < part.length) {
            const { bytesWritten } = await handle.write(part, offset, part.length - offset);
            if (!bytesWritten) fail('TEMPORARY_WRITE_FAILED');
            offset += bytesWritten;
          }
        }
        if (bytes !== expectedBytes) fail('R2_LENGTH_MISMATCH');
        await handle.sync();
      } finally { await handle.close(); try { await response.body?.cancel(); } catch {} }
    },
    async getManifest(objectKey) {
      return boundedBody(await request('GET', objectKey, undefined, empty), LIMITS.manifest, signal);
    },
  };
}
