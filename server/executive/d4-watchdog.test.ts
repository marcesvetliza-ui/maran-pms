import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {d4ServiceNames,operationalWorkspace} from './d4-authority';
import {watchdogPlan,assertObservedProject,removeOwnLab,supervise,projectClient,
  type Receipt,type ObservedProject} from './d4-watchdog';

const fixture=()=>{
  const workspace=randomUUID(),project=randomUUID(),start=Date.parse('2026-12-23T18:00:00Z');
  const services=d4ServiceNames.map(name=>({id:randomUUID(),name,projectId:project,replicas:1,
    region:'same-lab-region',vCPUs:1,memoryGB:1,createdForD4:true}));
  const receipt:Receipt={firstBillableAt:new Date(start).toISOString(),preexisting:[],inventory:{
    workspace:{id:workspace,name:'Xenia Executive Lab 2D4',createdForD4:true},
    project:{id:project,workspaceId:workspace,name:'executive-2d4-synthetic',createdForD4:true},services,
    volumes:[],buckets:[],backups:[],publicDomains:[]}};
  const page=<T>(items:T[])=>({edges:items.map(node=>({node})),pageInfo:{hasNextPage:false}});
  const remote:ObservedProject={id:project,name:receipt.inventory.project.name,workspaceId:workspace,
    services:page(services.map(({id,name})=>({id,name}))),volumes:page([]),buckets:page([])};
  return {receipt,remote,start};
};
test('lease includes export/cleanup reserves and never claims cancellation of billing',()=>{
  const {receipt,start}=fixture(),p=watchdogPlan(receipt,start);
  assert.equal(p.cleanupAt-start,270*60_000);assert.equal(p.absoluteEnd-start,360*60_000);
  assert.equal(p.subscriptionCancellationPending,true);
  assert.throws(()=>watchdogPlan(receipt,start-1));
  assert.equal(watchdogPlan(receipt,p.absoluteEnd).overdue,true);
});
test('operational, preexisting, unrelated and incompletely listed resources cannot be deleted',async()=>{
  const {receipt,remote,start}=fixture();
  receipt.inventory.workspace.id=operationalWorkspace;
  assert.throws(()=>watchdogPlan(receipt,start));
  const other=fixture();
  for(const candidate of [{...other.remote,workspaceId:randomUUID()},
    {...other.remote,services:{...other.remote.services,pageInfo:{hasNextPage:true}}},
    {...other.remote,volumes:{...other.remote.volumes,edges:[{node:{id:randomUUID()}}]}}])
    assert.throws(()=>assertObservedProject(other.receipt,candidate));
  let mutations=0;
  await assert.rejects(removeOwnLab(other.receipt,async query=>{
    if(query.startsWith('mutation'))mutations++;
    return {project:remote};
  }));
  assert.equal(mutations,0);
});
test('cleanup revalidates its exact project before issuing an immediate delete',async()=>{
  const {receipt,remote}=fixture(),calls:string[]=[];
  const result=await removeOwnLab(receipt,async(query,variables)=>{
    assert.equal(variables.id,receipt.inventory.project.id);calls.push(query);
    return query.startsWith('query')?{project:remote}:{projectDelete:true};
  });
  assert.ok(calls[0].startsWith('query'));assert.ok(calls[1].includes('projectDelete'));
  assert.equal(result.inventoryVerificationPending,true);
  assert.equal(result.subscriptionCancellationPending,true);
});
test('supervisor waits outside the worker and caps retry attempts',async()=>{
  const {receipt,start}=fixture();let now=start,queries=0;const events:Record<string,unknown>[]=[];
  const result=await supervise(receipt,{now:()=>now,wait:async ms=>{now+=ms;},query:async()=>{
    queries++;throw Error('provider unavailable');},report:e=>events.push(e)});
  assert.equal(queries,3);assert.equal(result.deletionRequested,false);
  assert.equal(events.at(-1)!.event,'manual-cleanup-required');
  assert.ok(now<start+360*60_000);
});
test('a delayed supervisor still removes its own lab instead of abandoning overdue resources',async()=>{
  const {receipt,remote,start}=fixture();let now=start+361*60_000,deletions=0;
  const result=await supervise(receipt,{now:()=>now,wait:async ms=>{now+=ms;},query:async query=>{
    if(query.startsWith('mutation')){deletions++;return {projectDelete:true};}
    return {project:remote};
  },report:()=>{}});
  assert.equal(deletions,1);assert.equal(result.deletionRequested,true);
});
test('project client scopes credentials to Railway, bounds requests and hides provider errors',async()=>{
  assert.throws(()=>projectClient(''));
  const c=projectClient('synthetic-lab-project-token',async(url,options)=>{
    assert.equal(url,'https://backboard.railway.com/graphql/v2');
    assert.equal((options!.headers as Record<string,string>)['Project-Access-Token'],'synthetic-lab-project-token');
    assert.ok(options!.signal);
    return new Response(JSON.stringify({errors:[{message:'secret provider detail'}]}),{status:200});
  });
  await assert.rejects(c('query Synthetic',{id:randomUUID()}),{message:'lab_control_rejected'});
});
