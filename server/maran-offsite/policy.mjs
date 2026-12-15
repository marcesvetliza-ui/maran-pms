import { createHash } from 'node:crypto';

// One reviewed installation and destination. No request can supply either.
export const TARGET = Object.freeze({
  project: '538cff63-57db-4ec8-bee2-515a86bd9431',
  environment: 'fda7f455-8e45-40ab-94d8-8b9a8104ce43',
  service: '767a7c93-80da-4dcd-ad1e-178919e6aa6e',
  bucket: 'mp-prod-538cff63-backups',
  endpoint: 'https://3e8afe18d9774c41831d774f6a4b0e84.r2.cloudflarestorage.com',
  files: '/data/rrhh-backups',
  pgBin: '/opt/postgresql18/bin',
  pgLib: '/opt/postgresql18/lib',
});
export const LIMITS = Object.freeze({
  database: 2 * 1024 ** 3, files: 2 * 1024 ** 3, capsule: 32 * 1024 ** 2,
  total: 4 * 1024 ** 3, bucket: 5 * 1024 ** 3, manifest: 32 * 1024,
  fileCount: 50000, fileDepth: 32, attemptsPerDay: 3, requests: 48,
  listPages: 20, durationMs: 10 * 60 * 1000, reserveDisk: 512 * 1024 ** 2,
});
export class BackupError extends Error {
  constructor(code) { super(code); this.code = code; }
}
export function fail(code) { throw new BackupError(code); }
export const safeError = (error) => error instanceof BackupError ? error.code : 'BACKUP_FAILED';
export const hash = (input) => createHash('sha256').update(input).digest('hex');
export function masterKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) fail('MASTER_KEY_INVALID');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) fail('MASTER_KEY_INVALID');
  return key;
}
export function readConfig(env) {
  if (env.MARAN_OFFSITE_BACKUP_ENABLED !== 'true') fail('MANUAL_BACKUP_DISABLED');
  if (env.RAILWAY_PROJECT_ID !== TARGET.project || env.RAILWAY_ENVIRONMENT_ID !== TARGET.environment ||
      env.RAILWAY_SERVICE_ID !== TARGET.service) fail('SOURCE_INSTALLATION_REJECTED');
  if (env.HR_BACKUP_DIRECTORY !== TARGET.files || env.HR_BACKUP_STORAGE_DURABLE !== 'true') fail('SOURCE_VOLUME_REJECTED');
  for (const name of ['MARAN_R2_ENDPOINT', 'AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3']) {
    if (env[name] && env[name] !== TARGET.endpoint) fail('DESTINATION_OVERRIDE_REJECTED');
  }
  if (env.MARAN_R2_BUCKET && env.MARAN_R2_BUCKET !== TARGET.bucket) fail('DESTINATION_OVERRIDE_REJECTED');
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(env.MARAN_R2_ACCESS_KEY_ID || '') ||
      !/^[A-Za-z0-9+/=_-]{32,128}$/.test(env.MARAN_R2_SECRET_ACCESS_KEY || '')) fail('R2_CREDENTIALS_INVALID');
  const revision = env.RAILWAY_GIT_COMMIT_SHA || env.BUILD_COMMIT_SHA;
  if (!/^[a-f0-9]{40}$/i.test(revision || '')) fail('SOURCE_REVISION_MISSING');
  let database;
  try { database = new URL(env.DATABASE_URL); } catch { fail('SOURCE_DATABASE_INVALID'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !database.hostname || !database.pathname.slice(1)) fail('SOURCE_DATABASE_INVALID');
  // These keys decrypt application data, rather than authorize live providers.
  // They are saved only inside a capsule encrypted with the independent master.
  const recoveryKeys = {};
  for (const name of ['HR_BACKUP_KEY', 'TOTP_ENCRYPTION_KEY', 'CHANNEX_CREDENTIALS_ENCRYPTION_KEY']) {
    const value = env[name];
    if (typeof value !== 'string' || value.length < 32 || value.length > 4096) fail('RECOVERY_KEYS_MISSING');
    recoveryKeys[name] = value;
  }
  // These providers can use SESSION_SECRET as a legacy encryption fallback.
  // Save the effective data key under its dedicated name: a restored service
  // can rotate its session signer without losing access to encrypted tokens.
  // Runtime OAuth/API credentials still need separate reprovisioning.
  for (const name of ['ONLINE_PAYMENTS_ENCRYPTION_KEY', 'GOOGLE_BUSINESS_ENCRYPTION_KEY']) {
    const value = env[name] || env.SESSION_SECRET;
    if (value === undefined || value === '') continue;
    if (typeof value !== 'string' || value.length < 32 || value.length > 4096) fail('RECOVERY_KEYS_MISSING');
    recoveryKeys[name] = value;
  }
  const hr = masterKey(recoveryKeys.HR_BACKUP_KEY); hr.fill(0);
  const version = env.MARAN_BACKUP_KEY_VERSION || 'maran-20261209-v1';
  if (!/^[a-z0-9-]{1,64}$/.test(version)) fail('KEY_VERSION_INVALID');
  return { key: masterKey(env.MARAN_BACKUP_ENCRYPTION_KEY), version, revision, recoveryKeys,
    databaseUrl: env.DATABASE_URL,
    credentials: { accessKeyId: env.MARAN_R2_ACCESS_KEY_ID, secretAccessKey: env.MARAN_R2_SECRET_ACCESS_KEY } };
}
export function dayInArgentina(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Cordoba', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
export function canUseOffsite(user, headers, origin) {
  if (user?.role !== 'admin') return false;
  // Browser requests must originate at the exact reviewed Maran origin.
  return origin === 'https://maranpms.com.ar' &&
    headers?.origin === origin && headers?.['sec-fetch-site'] === 'same-origin' &&
    String(headers?.['content-type'] || '').startsWith('application/json');
}
