import { checkReady, capture } from '../server/maran-offsite/runner.mjs';

const [action, confirmation] = process.argv.slice(2);
if (action !== 'check' && !(action === 'capture' && confirmation === '--create-maran-copy')) {
  console.error('Uso: node dist/maran-offsite.mjs check | capture --create-maran-copy');
  process.exitCode = 1;
} else {
  try {
    const report = action === 'check' ? await checkReady(process.env) : await capture(process.env);
    // Safe fixed report only. Never serialize config, exceptions, SQL or keys.
    console.log(JSON.stringify(report));
    if (!report.ok && report.state !== 'stored_verified') process.exitCode = 1;
  } catch { console.error('OFFSITE_COMMAND_FAILED'); process.exitCode = 1; }
}
