import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createR2 } from '../server/maran-offsite/r2.mjs';
import { TARGET } from '../server/maran-offsite/policy.mjs';

const RUN = '05b557d2-ec40-4c8a-a689-2ab656cec8c3';
const REVISION = 'a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e';
const PREFIX = 'backups/2026-12-10/' + RUN + '/';
const TOTAL = 14721036;
const names = { database: 'database.dump.enc', files: 'files.tar.gz.enc', recovery: 'recovery.json.enc' };
const count = value => Number.isSafeInteger(value) && value >= 0;
const iso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value);

export async function verifyReadback(env, fetchImpl = fetch) {
  const result = { kind: 'maran-copy-readback-20261210', readonly: true, writes: 0, requests: 0,
    run: RUN, expectedRevision: REVISION, manifestHmacVerifiedExternally: false, restorationVerified: false, success: false };
  if (env.MARAN_COPY_READBACK_MODE !== 'read-only') return { ...result, error: 'READ_ONLY_MODE_REQUIRED' };
  const credentials = { accessKeyId: env.MARAN_R2_ACCESS_KEY_ID, secretAccessKey: env.MARAN_R2_SECRET_ACCESS_KEY };
  const safeFetch = async (input, options) => {
    const url = new URL(input);
    const list = url.pathname === '/' + TARGET.bucket && url.searchParams.get('list-type') === '2';
    const manifest = url.pathname === '/' + TARGET.bucket + '/' + PREFIX + 'manifest.json' && !url.search;
    if (options.method !== 'GET' || url.origin !== TARGET.endpoint || (!list && !manifest) || ++result.requests > 21) throw Error('OPERATION_REJECTED');
    const response = await fetchImpl(input, options);
    if (response.status !== 200) throw Error('READBACK_HTTP_NOT_OK');
    return response;
  };
  try {
    const r2 = createR2(credentials, AbortSignal.timeout(45000), safeFetch);
    const usage = await r2.usage();
    const envelopeBytes = await r2.getManifest(PREFIX + 'manifest.json');
    const envelope = JSON.parse(envelopeBytes.toString('utf8'));
    if (envelope.version !== 1 || typeof envelope.payload !== 'string' || !/^[a-f0-9]{64}$/.test(envelope.hmac || '')) throw Error('MANIFEST_FORMAT_REJECTED');
    const manifest = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8'));
    if (manifest.system !== 'maran' || manifest.project !== TARGET.project || manifest.environment !== TARGET.environment ||
        manifest.service !== TARGET.service || manifest.bucket !== TARGET.bucket || manifest.run !== RUN || manifest.revision !== REVISION ||
        manifest.integrityVerified !== true || manifest.automatic !== false || manifest.restorationVerified !== false ||
        manifest.atomicDatabaseAndFiles !== false || manifest.encryptedBytes !== TOTAL ||
        !iso(manifest.consistentAt) || !iso(manifest.databaseConsistentAt) || !iso(manifest.filesStartedAt) || !iso(manifest.filesFinishedAt) ||
        !count(manifest.fileCount) || manifest.fileCount > 50000 || !count(manifest.tableCount) || manifest.tableCount > 5000) throw Error('MANIFEST_METADATA_REJECTED');
    if (!Array.isArray(manifest.components) || manifest.components.length !== 3) throw Error('COMPONENTS_REJECTED');
    const components = Object.keys(names).map(component => {
      const matches = manifest.components.filter(c => c.component === component);
      const c = matches[0];
      if (matches.length !== 1 || c.objectKey !== PREFIX + names[component] || !count(c.bytes) || !c.bytes || !/^[a-f0-9]{64}$/.test(c.sha256 || '')) throw Error('COMPONENT_METADATA_REJECTED');
      return { component, objectKey: c.objectKey, bytes: c.bytes, sha256: c.sha256 };
    });
    if (components.reduce((n, c) => n + c.bytes, 0) !== TOTAL || usage.objects !== 5 || usage.bytes !== TOTAL + envelopeBytes.length + 108) throw Error('BUCKET_RECONCILIATION_REJECTED');
    Object.assign(result, { success: true, manifestMetadataMatched: true, bucketObjects: usage.objects, bucketBytes: usage.bytes,
      manifestBytes: envelopeBytes.length, encryptedBytes: TOTAL, components, fileCount: manifest.fileCount, tableCount: manifest.tableCount,
      consistentAt: manifest.consistentAt, databaseConsistentAt: manifest.databaseConsistentAt,
      filesStartedAt: manifest.filesStartedAt, filesFinishedAt: manifest.filesFinishedAt });
  } catch { result.error = 'READBACK_NOT_CONFIRMED'; }
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyReadback(process.env).then(async result => {
    await writeFile('maran-copy-readback-20261210.json', JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
    console.log(JSON.stringify(result, null, 2));
    if (!result.success) process.exitCode = 1;
  }).catch(() => { console.error('SAFE_REPORT_WRITE_FAILED'); process.exitCode = 1; });
}
