import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {checkCheckout,modeledBill,deadlines,mayStart,checkInventory,profileDecision,
  d4Operations,d4Scenarios,d4ServiceNames,operationalWorkspace,type Checkout,type CreatedInventory,type Finding} from './d4-authority';
const now=Date.parse('2026-12-23T18:00:00Z');
const quote:Checkout={plan:'hobby',currency:'USD',feeCents:500,includedUsageCents:500,
  taxCents:105,otherCents:0,finalCents:605,authenticated:true,
  observedAt:new Date(now).toISOString(),evidenceSha256:'a'.repeat(64)};
const inventory=():CreatedInventory=>{
  const workspace=randomUUID(),project=randomUUID();
  return {workspace:{id:workspace,name:'Xenia Executive Lab 2D4',createdForD4:true},
    project:{id:project,workspaceId:workspace,name:'executive-2d4-synthetic',createdForD4:true},
    services:d4ServiceNames.map(name=>({id:randomUUID(),name,projectId:project,replicas:1,region:'same-lab-region',vCPUs:2,memoryGB:2,createdForD4:true})),
    volumes:[],buckets:[],backups:[],publicDomains:[]};
};
test('unknown taxes or totals cannot authorize a purchase',()=>{
  for(const patch of [{taxCents:null},{otherCents:null},{finalCents:null},{authenticated:false},
    {evidenceSha256:''},{finalCents:606},{observedAt:'invalid'},{observedAt:new Date(now+1).toISOString()}])
    assert.throws(()=>checkCheckout({...quote,...patch},now,false));
  assert.throws(()=>checkCheckout(quote,now+15*60_000+1,false));
  assert.equal(checkCheckout(quote,now,false).chargedCents,605);
  assert.throws(()=>checkCheckout({...quote,plan:'enterprise'} as unknown as Checkout,now,true));
  assert.throws(()=>checkCheckout({...quote,authenticated:'false'} as unknown as Checkout,now,true));
});
test('Hobby and Pro have separate inclusive limits; Pro needs Hobby evaluation',()=>{
  assert.throws(()=>checkCheckout({...quote,taxCents:1001,finalCents:1501},now,false));
  const pro:Checkout={...quote,plan:'pro',feeCents:2000,includedUsageCents:2000,taxCents:0,finalCents:2000};
  assert.throws(()=>checkCheckout(pro,now,false));
  assert.equal(checkCheckout(pro,now,true).chargedCents,2000);
  assert.throws(()=>checkCheckout({...pro,taxCents:1,finalCents:2001},now,true));
});
test('included credit is counted once and overage requires known charges',()=>{
  assert.equal(modeledBill({feeCents:2000,includedUsageCents:2000},300,0,0),2000);
  assert.equal(modeledBill(quote,800,0,0),800);
  assert.equal(modeledBill(quote,300,105,0),605);
  assert.throws(()=>modeledBill(quote,300,null,0));
});
test('lease includes preparation and enforces separate cleanup reserves',()=>{
  const start=new Date(now).toISOString(),d=deadlines(start);
  assert.equal(d.absoluteEnd-now,6*3600_000);
  assert.equal(mayStart('load',d.loadEnds-1,start),true);
  assert.equal(mayStart('load',d.loadEnds,start),false);
  assert.equal(mayStart('export',d.exportEnds,start),false);
  assert.equal(mayStart('cleanup',d.absoluteEnd,start),false);
  assert.equal(mayStart('load',now-1,start),false);
  assert.throws(()=>deadlines('unknown'));
});
test('operational and preexisting resource identities are always denied',()=>{
  const i=inventory();assert.equal(checkInventory(i,[]),true);
  assert.throws(()=>checkInventory(i,[i.project.id]));
  i.workspace.id=operationalWorkspace;i.project.workspaceId=operationalWorkspace;
  assert.throws(()=>checkInventory(i,[]));
});
test('inventory rejects a fifth service, extra replica, mixed region and persistent resources',()=>{
  const a=inventory();a.services.push({...a.services[0],id:randomUUID()});assert.throws(()=>checkInventory(a,[]));
  for(const patch of [{replicas:2},{region:'other'},{vCPUs:3},{memoryGB:3},{createdForD4:false}]){
    const i=inventory();Object.assign(i.services[0],patch);assert.throws(()=>checkInventory(i,[]));
  }
  for(const field of ['volumes','buckets','backups','publicDomains'] as const){
    const i=inventory();i[field].push({newButUnplanned:true});assert.throws(()=>checkInventory(i,[]));
  }
});
const findings=():Finding[]=>d4Operations.flatMap(op=>d4Scenarios.map(scenario=>({op,scenario,low:-1,high:4.9,samples:2700,errors:0,timeouts:0})));
test('unexecuted profiles never acquire a statistical decision',()=>{
  assert.equal(profileDecision({executed:false,calibrated:true,findings:findings(),extractionCausallyAdverse:true,specificCorrection:true}),'NO ENSAYADO');
});
test('inconclusive calibration, missing cells and errors cannot pass',()=>{
  const p={executed:true,calibrated:true,findings:findings(),extractionCausallyAdverse:false,specificCorrection:false};
  assert.equal(profileDecision({...p,calibrated:false}),'D');
  assert.equal(profileDecision({...p,findings:p.findings.slice(1)}),'D');
  assert.equal(profileDecision({...p,findings:[...p.findings,p.findings[0]]}),'D');
  p.findings[0].errors=1;assert.equal(profileDecision(p),'D');
});
test('noninferiority requires a strictly lower simultaneous upper bound',()=>{
  const p={executed:true,calibrated:true,findings:findings(),extractionCausallyAdverse:false,specificCorrection:false};
  assert.equal(profileDecision(p),'A');
  p.findings[0].high=5;assert.equal(profileDecision(p),'D');
  p.findings[0].high=20;assert.equal(profileDecision(p),'D');
});
test('a causal extraction excess distinguishes a concrete adjustment from revisiting extraction',()=>{
  const p={executed:true,calibrated:true,findings:findings(),extractionCausallyAdverse:true,specificCorrection:false};
  const f=p.findings.find(f=>f.scenario==='extract')!;f.low=5;f.high=10;
  assert.equal(profileDecision(p),'C');assert.equal(profileDecision({...p,specificCorrection:true}),'B');
  assert.equal(profileDecision({...p,extractionCausallyAdverse:false}),'D');
});
