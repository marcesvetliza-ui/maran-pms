import { readFile, appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const serviceId = '767a7c93-80da-4dcd-ad1e-178919e6aa6e';
const origin = 'https://maranpms.com.ar';
const validRevision = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

export function publishedTarget(manifest, requestedRevision = '') {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      Object.keys(manifest).sort().join(',') !== 'origin,revision,schemaVersion,serviceId' ||
      manifest.schemaVersion !== 1 || manifest.serviceId !== serviceId ||
      manifest.origin !== origin || !validRevision(manifest.revision)) {
    throw Error('La declaración de publicación de Maran es inválida.');
  }
  if (typeof requestedRevision !== 'string' || requestedRevision && !validRevision(requestedRevision)) {
    throw Error('La revisión manual debe ser un SHA Git completo de 40 caracteres.');
  }
  return { origin, serviceId, revision: requestedRevision || manifest.revision,
    source: requestedRevision ? 'manual' : 'manifest' };
}

async function main() {
  const manifest = JSON.parse(await readFile(new URL('../deployments/maran-production.json', import.meta.url), 'utf8'));
  const target = publishedTarget(manifest, process.env.REQUESTED_REVISION || '');
  // Only validated literals reach the runner output; no URL or shell input is forwarded.
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT,
    `revision=${target.revision}\norigin=${target.origin}\nsource=${target.source}\n`, 'utf8');
  console.log(JSON.stringify({ status: 'published_target_selected', ...target }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
