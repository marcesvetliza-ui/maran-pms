import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {serviceGuard} from './d4-service.entry';
import {d4ServiceNames,operationalWorkspace} from './d4-authority';
import {rootConnection} from './d4-coordinator';
test('remote entry refuses existing destinations, credentials, missing cap verification and wrong revision',()=>{
  const workspace=randomUUID(),project=randomUUID(),ids=d4ServiceNames.map(()=>randomUUID());
  const receipt={firstBillableAt:new Date().toISOString(),preexisting:[operationalWorkspace],inventory:{
    workspace:{id:workspace,name:'Xenia Executive Lab 2D4',createdForD4:true},
    project:{id:project,workspaceId:workspace,name:'executive-2d4-synthetic',createdForD4:true},
    services:d4ServiceNames.map((name,i)=>({name,id:ids[i],projectId:project,createdForD4:true,replicas:1,region:'test',vCPUs:2,memoryGB:2})),
    volumes:[],buckets:[],backups:[],publicDomains:[]}};
  const env={NODE_ENV:'test',D4_RECEIPT:JSON.stringify(receipt),RAILWAY_PROJECT_ID:project,RAILWAY_SERVICE_ID:ids[0],
    D4_EXPECTED_SHA:'a'.repeat(40),RAILWAY_GIT_COMMIT_SHA:'a'.repeat(40),D4_HTTP_SECRET:'x'.repeat(64),D4_CAP_VERIFIED:'true',D4_ROLE:'pms'};
  assert.doesNotThrow(()=>serviceGuard(env));
  for(const change of [{D4_CAP_VERIFIED:'false'},{RAILWAY_PROJECT_ID:operationalWorkspace},{D4_ROLE:'other'},
    {D4_EXPECTED_SHA:'b'.repeat(40)},{DATABASE_URL:'unexpected'},{RAILWAY_TOKEN:'unexpected'},
    {RAILWAY_SERVICE_ID:randomUUID()}])assert.throws(()=>serviceGuard({...env,...change}));
});
test('administrative preparer connections are limited to the new private synthetic root',()=>{
  const valid='postgresql://lab_preparer:synthetic@pms-postgres-synthetic.railway.internal:5432/xenia_lab_root';
  assert.doesNotThrow(()=>rootConnection(valid,'source'));
  for(const url of [valid.replace('pms-postgres-synthetic.railway.internal','maranpms.com.ar'),
    valid.replace('lab_preparer','postgres'),valid+'?options=unexpected',valid.replace('xenia_lab_root','production')])
    assert.throws(()=>rootConnection(url,'source'));
  assert.throws(()=>rootConnection(valid,'history'));
});
