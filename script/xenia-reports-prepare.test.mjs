import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { scope, run } from './xenia-reports-prepare.mjs';

function fixture() {
  const id = randomUUID();
  return { RAILWAY_PROJECT_ID: '04d6392e-514a-4a35-963e-1322c0671eb7', RAILWAY_ENVIRONMENT_ID: '4d702160-f43b-4fb4-b47d-d5531cfae523',
    RAILWAY_SERVICE_NAME: 'xenia-ensayo-reports-prepare-20261220', RAILWAY_SERVICE_ID: id, XENIA_REPORTS_PREPARE_SERVICE_ID: id,
    XENIA_PMS_PROPERTY_ID: 'd779ecbf-b470-45e3-999f-102b1e3d7c98', XENIA_REPORTS_PREPARE_AUTHORIZATION: 'PREPARE_COMMERCIAL_REPORTS_d779ecbf-b470-45e3-999f-102b1e3d7c98',
    XENIA_REPORTS_EXPECTED_REVISION: 'f40a5578ad9718b291219df115a5cbad1a9dd3e3', XENIA_PMS_COMMERCIAL_REPORTS_ENABLED: 'true',
    XENIA_REPORTS_PREPARE_REQUEST_ID: randomUUID(), XENIA_REPORTS_PREPARE_VALID_UNTIL: '2026-12-20T19:00:00Z',
    XENIA_REPORTS_PREPARE_PHASE: 'preview', XENIA_REPORTS_PMS_PRIVATE_URL: 'http://xenia-ensayo-pms.railway.internal:3000' };
}
const now = Date.parse('2026-12-20T18:15:00Z');
test('disabled preparation needs no connection or secret', async () => { await run({ XENIA_REPORTS_PREPARE_ENABLED: 'false' }); });
test('scope accepts the intended private property only', () => { assert.equal(scope(fixture(),now).phase,'preview'); });
test('scope rejects a wrong project, property, service, release or phase', () => {
  for (const key of ['RAILWAY_PROJECT_ID','RAILWAY_ENVIRONMENT_ID','RAILWAY_SERVICE_NAME','RAILWAY_SERVICE_ID','XENIA_PMS_PROPERTY_ID','XENIA_REPORTS_PREPARE_AUTHORIZATION','XENIA_REPORTS_EXPECTED_REVISION','XENIA_REPORTS_PREPARE_PHASE','XENIA_PMS_COMMERCIAL_REPORTS_ENABLED'])
    assert.throws(() => scope({...fixture(),[key]:'wrong'},now), key);
});
test('scope rejects expired and unbounded authorization', () => {
  for (const until of ['2026-12-20T18:00:00Z','2026-12-21T19:00:00Z','invalid']) assert.throws(() => scope({...fixture(),XENIA_REPORTS_PREPARE_VALID_UNTIL:until},now));
});
test('scope rejects public destinations and provider credentials', () => {
  assert.throws(() => scope({...fixture(),XENIA_REPORTS_PMS_PRIVATE_URL:'https://example.com'},now));
  assert.throws(() => scope({...fixture(),OPENAI_API_KEY:'synthetic-not-a-key'},now));
});
