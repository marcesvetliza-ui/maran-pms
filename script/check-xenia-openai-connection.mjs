/** Xenia laboratory only: one GET for model metadata, never inference. */
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SECRET_NAME = 'XENIA_LAB_OPENAI_API_KEY';
export const MODEL = 'gpt-6.2-sol';
export const ENDPOINT = `https://api.openai.com/v1/models/${MODEL}`;
const baseResult = () => ({
  check: 'xenia_openai_connection',
  mode: 'read_only',
  model: MODEL,
  method: 'GET',
  modelGenerations: 0,
  inferenceVerified: false,
  subscriptionCreditCoverageVerified: false,
});

export function curlRequest(key, spawn = spawnSync) {
  const childEnv = { ...process.env };
  delete childEnv[SECRET_NAME];
  const response = spawn('curl', [
    '--disable', '--silent', '--show-error', '--max-time', '20',
    '--proto', '=https', '--request', 'GET', '--url', ENDPOINT,
    '--config', '-', '--write-out', '\n%{http_code}',
  ], {
    encoding: 'utf8',
    input: `header = ${JSON.stringify('Authorization: Bearer ' + key)}\n`,
    env: childEnv,
    timeout: 25_000,
    maxBuffer: 1_000_000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (response.error || response.status !== 0) throw Error('connection_failed');
  const raw = response.stdout || '', split = raw.lastIndexOf('\n');
  if (split < 0) throw Error('protocol');
  const status = Number(raw.slice(split + 1));
  if (!Number.isInteger(status) || status < 100 || status > 599) throw Error('protocol');
  let body;
  try { body = JSON.parse(raw.slice(0, split)); } catch {}
  return { status, body };
}

export async function checkConnection({ key, request = curlRequest } = {}) {
  if (!key) return {
    ...baseResult(), status: 'not_configured',
    message: `Falta el secreto ${SECRET_NAME} en el entorno GitHub xenia-asistente-lab.`,
  };
  if (typeof key !== 'string' || key.length < 16 || key.length > 8192 || !/^[!-~]+$/.test(key))
    return { ...baseResult(), status: 'invalid_credential_format', message: 'Revisar el valor privado de la credencial.' };
  try {
    const { status, body } = await request(key);
    if (status === 200 && body?.id === MODEL && body?.object === 'model') return {
      ...baseResult(), status: 'authenticated_model_metadata_visible', httpStatus: status,
      message: 'La credencial permite leer los metadatos del modelo. No se probó inferencia, tarifa ni cobertura del beneficio.',
    };
    const messages = {
      200: 'La respuesta no coincide con los metadatos solicitados.',
      401: 'La credencial no fue aceptada.',
      403: 'Revisar permisos del proyecto y acceso de lectura a modelos.',
      404: 'No se pudo confirmar disponibilidad del modelo con esta credencial.',
      429: 'La consulta fue limitada. Revisar el estado del proyecto; no se reintenta.',
    };
    return {
      ...baseResult(), status: 'not_verified', httpStatus: status,
      message: messages[status] || 'No se pudo verificar acceso. No se publica el cuerpo del error del proveedor.',
    };
  } catch {
    return { ...baseResult(), status: 'connection_failed', message: 'Falló la conexión. No se imprime el error crudo ni se reintenta.' };
  }
}

export async function runCli(args = process.argv.slice(2), env = process.env) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(JSON.stringify({ ...baseResult(), secretName: SECRET_NAME, endpoint: ENDPOINT, instructions: 'Configurar el secreto privado. Este programa sólo consulta metadatos; no inicia inferencia.' }, null, 2));
    return 0;
  }
  if (args.some(arg => arg !== '--github-summary')) {
    console.log(JSON.stringify({ ...baseResult(), status: 'invalid_arguments' }, null, 2));
    return 2;
  }
  const result = await checkConnection({ key: env[SECRET_NAME] });
  const safeJson = JSON.stringify(result, null, 2);
  console.log(safeJson);
  if (args.includes('--github-summary') && env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `## Conexión OpenAI de Xenia\n\n\`\`\`json\n${safeJson}\n\`\`\`\n\nSe consultaron metadatos. No se generaron respuestas ni se ejecutaron operaciones del PMS.\n`);
  return result.status === 'authenticated_model_metadata_visible' ? 0 : result.status === 'not_configured' || result.status === 'invalid_credential_format' ? 2 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await runCli();
