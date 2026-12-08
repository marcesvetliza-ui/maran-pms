// Public documentation only. No API credential or inference.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const urls = [
  'https://developers.openai.com/api/docs/models/gpt-6.2-sol',
  'https://developers.openai.com/api/docs/pricing',
];
for (const url of urls) {
  const r = spawnSync('curl', ['--disable', '--silent', '--show-error', '--fail', '--location', '--proto', '=https', '--proto-redir', '=https', '--max-time', '30', url], { encoding: 'utf8', maxBuffer: 8_000_000 });
  if (r.status !== 0 || r.error) throw Error('Could not read public documentation');
  const plain = r.stdout.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:\/p|\/div|\/tr|\/h\d|br|\/li|\/section)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
  const excerpts = [];
  for (const term of [/pricing/ig, /gpt-6\.2-sol/ig, /cache write/ig]) {
    let m;
    while ((m = term.exec(plain)) && excerpts.length < 20) excerpts.push(plain.slice(Math.max(0, m.index - 300), m.index + 2400));
  }
  console.log(JSON.stringify({ url, fetchedAt: new Date().toISOString(), sha256: createHash('sha256').update(r.stdout).digest('hex'), chars: plain.length, text: plain.length < 24000 ? plain : excerpts.join('\n---\n').slice(0, 40000) }, null, 2));
}
