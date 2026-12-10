import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createR2, boundedBody } from '../server/maran-offsite/r2.mjs';
import { TARGET } from '../server/maran-offsite/policy.mjs';

const CODES = new Set(['AccessDenied','InvalidAccessKeyId','SignatureDoesNotMatch','AuthorizationHeaderMalformed',
  'NoSuchBucket','InvalidRequest','InvalidArgument','RequestTimeTooSkewed','ExpiredToken','InvalidToken','AccountProblem']);
export async function diagnose(env, fetchImpl = fetch) {
  const report = { kind: 'maran-r2-read-diagnostic', observation: 'after-first-copy-20261210', readonly: true, writes: 0, requests: 0, success: false };
  if (env.MARAN_R2_DIAG_MODE !== 'read-only') return { ...report, error: 'READ_ONLY_MODE_REQUIRED' };
  const credentials = { accessKeyId: env.MARAN_R2_ACCESS_KEY_ID, secretAccessKey: env.MARAN_R2_SECRET_ACCESS_KEY };
  if (typeof credentials.accessKeyId !== 'string' || typeof credentials.secretAccessKey !== 'string') return { ...report, error: 'EXISTING_CREDENTIALS_UNAVAILABLE' };
  report.accessIdHasR2S3Format = /^[a-fA-F0-9]{32}$/.test(credentials.accessKeyId);
  report.secretHasR2S3Format = /^[a-fA-F0-9]{64}$/.test(credentials.secretAccessKey);
  const signal = AbortSignal.timeout(30000);
  const safeFetch = async (input, options) => {
    const url = new URL(input);
    if (options.method !== 'GET' || url.origin !== TARGET.endpoint || url.pathname !== '/' + TARGET.bucket ||
        url.searchParams.get('list-type') !== '2' || ++report.requests > 20) throw Error('operation rejected');
    const response = await fetchImpl(input, options);
    report.httpStatus = response.status;
    if (response.status !== 200) {
      try {
        const xml = (await boundedBody(response.clone(), 32768, signal)).toString('utf8');
        const code = /<Code>([A-Za-z]+)<\/Code>/.exec(xml)?.[1];
        report.providerCode = CODES.has(code) ? code : 'OTHER_R2_ERROR';
      } catch { report.providerCode = 'ERROR_BODY_UNAVAILABLE'; }
    }
    return response;
  };
  try {
    const usage = await createR2(credentials, signal, safeFetch).usage();
    report.bucketBytes = usage.bytes; report.objects = usage.objects; report.success = true;
  } catch { report.error = 'R2_READ_NOT_CONFIRMED'; }
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  diagnose(process.env).then(async report => {
    await writeFile('maran-r2-read-diagnostic.json', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    console.log(JSON.stringify(report, null, 2));
    if (!report.success) process.exitCode = 1;
  }).catch(() => { console.error('SAFE_REPORT_WRITE_FAILED'); process.exitCode = 1; });
}
