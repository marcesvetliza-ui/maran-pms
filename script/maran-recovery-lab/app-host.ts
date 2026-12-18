import { Server } from 'node:net';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { check, ownedRoot, ownedUrl, networkFence, LabError } from './lab';

process.once('message', async (input: any) => {
  try {
    ownedRoot(input.root, input.socket); ownedUrl(input.url, input.socket, 'maran_review');
    check(input.files === join(input.root, 'files') && typeof input.secret === 'string' && input.secret.length >= 40, 'app_config_rejected');
    check(!Object.keys(process.env).some(k => /^(DATABASE_URL|RAILWAY.*TOKEN|OPENAI_|MARAN_R2_|RESEND_|SESSION_SECRET)/.test(k)), 'inherited_credentials_rejected');
    const allowed = ['HR_BACKUP_KEY','TOTP_ENCRYPTION_KEY','CHANNEX_CREDENTIALS_ENCRYPTION_KEY','ONLINE_PAYMENTS_ENCRYPTION_KEY','GOOGLE_BUSINESS_ENCRYPTION_KEY'];
    check(Object.keys(input.keys).every(k => allowed.includes(k)) && allowed.every(k => typeof input.keys[k] === 'string' && input.keys[k].length >= 32 && input.keys[k].length <= 4096), 'data_keys_rejected');
    const fence = networkFence(input.socket, new Set());
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (...args: any[]) {
      check(typeof args[0] === 'object' && args[0].port === 0, 'unexpected_listener');
      args[0] = { ...args[0], host: '127.0.0.1', reusePort: false };
      this.once('listening', () => { const a = this.address(); check(a && typeof a !== 'string' && a.address === '127.0.0.1', 'listener_not_local'); process.send?.({ kind: 'listening', port: a.port }); });
      return listen.apply(this, args as any);
    } as typeof listen;
    const log = console.log;
    console.log = (...args: any[]) => { if (args.some(s => typeof s === 'string' && s.includes('Backup scheduler iniciado'))) process.send?.({ kind: 'startup_tasks_seen' }); log(...args); };
    Object.assign(process.env, input.keys, { NODE_ENV: 'production', PORT: '0', DATABASE_URL: input.url, SESSION_SECRET: input.secret,
      HR_BACKUP_DIRECTORY: input.files, HR_BACKUP_STORAGE_DURABLE: 'false', MARAN_OFFSITE_BACKUP_ENABLED: 'false', MARAN_OFFSITE_AUTOMATIC_ENABLED: 'false',
      MARAN_BACKUP_ALERT_ENABLED: 'false', CHANNEX_PRODUCTION_ENABLED: 'false', CHANNEX_ARI_PRODUCTION_ENABLED: 'false', CHANNEX_INBOUND_PRODUCTION_ENABLED: 'false',
      SUPPORT_ENABLED: 'false', SUPPORT_NOTIFY_ENABLED: 'false', SUPPORT_CONVERSATIONAL_ENABLED: 'false' });
    process.on('message', m => { if ((m as any)?.kind === 'network_stats') process.send?.({ kind: 'network_stats', blocked: fence.count() }); });
    await import(pathToFileURL(input.entry).href);
  } catch (error) { process.send?.({ kind: 'failed', code: error instanceof LabError ? error.code : 'app_start_failed' }); process.exit(1); }
});
