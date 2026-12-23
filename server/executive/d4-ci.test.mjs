import test from 'node:test';
import assert from 'node:assert/strict';
import { validateJob, redact, summary, branch } from './d4-ci.mjs';

const valid = () => ({ GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'marcesvetliza-ui/maran-pms',
  GITHUB_REF: branch, GITHUB_EVENT_NAME: 'push' });

test('the preparation refuses main, unrelated repositories and unsafe events', () => {
  assert.doesNotThrow(() => validateJob(valid()));
  for (const change of [{ GITHUB_REF: 'refs/heads/main' }, { GITHUB_REPOSITORY: 'fork/maran-pms' },
    { GITHUB_ACTIONS: 'false' }, { GITHUB_EVENT_NAME: 'pull_request_target' }, { GITHUB_EVENT_NAME: 'schedule' }])
    assert.throws(() => validateJob({ ...valid(), ...change }));
});
test('external database and Railway credentials stop preparation before subprocesses', () => {
  for (const key of ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE',
    'RAILWAY_TOKEN', 'RAILWAY_API_TOKEN', 'RAILWAY_PROJECT_ID', 'XENIA_PROPERTY_DATABASES',
    'XENIA_CONTROL_DATABASE_URL'])
    assert.throws(() => validateJob({ ...valid(), [key]: 'unexpected' }), new RegExp(key));
});
test('failure output removes connection credentials, SQL passwords and sign-in codes', () => {
  const out = redact("postgresql://reader:private@db/hotel CREATE ROLE lab PASSWORD 'sensitive'; " +
    'access_token=private refresh_token=private user_code=ABCD-EFGH');
  for (const secret of ['reader:private', 'sensitive', 'ABCD-EFGH', 'token=private'])
    assert.ok(!out.includes(secret));
  assert.ok(out.includes('CREATE ROLE lab'));
});
test('successful GitHub checks cannot mark any Railway profile as executed or accepted', () => {
  const good = summary('a'.repeat(40), Array.from({ length: 7 }, () => ({ exit: 0 })), {});
  assert.equal(good.preparationPassed, true);
  assert.equal(good.railwayExecuted, false);
  assert.equal(good.railwaySpendUSD, 0);
  assert.equal(good.pilotAuthorized, false);
  assert.ok(good.profiles.every(p => p.status === 'NO ENSAYADO'));
  assert.equal(summary('a'.repeat(40), [{ exit: 0 }], {}).preparationPassed, false);
  assert.equal(summary('a'.repeat(40), Array.from({ length: 7 }, () => ({ exit: null })), {}).preparationPassed, false);
});
