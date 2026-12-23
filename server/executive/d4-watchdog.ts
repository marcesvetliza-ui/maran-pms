import { checkInventory, deadlines, type CreatedInventory } from './d4-authority';

export type Receipt = { inventory: CreatedInventory; preexisting: string[]; firstBillableAt: string };
type Page<T> = { edges: { node: T }[]; pageInfo: { hasNextPage: boolean } };
export type ObservedProject = {
  id: string; name: string; workspaceId: string;
  services: Page<{id:string;name:string}>; volumes: Page<{id:string}>; buckets: Page<{id:string}>;
};
type Query = (query: string, variables: {id:string}) => Promise<Record<string,unknown>>;

export const inventoryQuery = `query ExecutiveD4CleanupInventory($id:String!){project(id:$id){
 id name workspaceId services(first:20){edges{node{id name}}pageInfo{hasNextPage}}
 volumes(first:20){edges{node{id}}pageInfo{hasNextPage}}
 buckets(first:20){edges{node{id}}pageInfo{hasNextPage}}}}`;
export const deleteMutation = 'mutation ExecutiveD4DeleteOwnLab($id:String!){projectDelete(id:$id)}';

export function watchdogPlan(receipt: Receipt, now: number) {
  checkInventory(receipt.inventory,receipt.preexisting);
  const d = deadlines(receipt.firstBillableAt);
  if (!Number.isFinite(now) || now<d.start) throw Error('watchdog_lease');
  return { ...d, cleanupAt:d.exportEnds, target:receipt.inventory.project.id,
    workspace:receipt.inventory.workspace.id, overdue:now>=d.absoluteEnd,
    subscriptionCancellationPending:true as const };
}

export function assertObservedProject(receipt: Receipt, remote: ObservedProject) {
  const expected = receipt.inventory;
  if (!remote || remote.id!==expected.project.id || remote.name!==expected.project.name ||
      remote.workspaceId!==expected.workspace.id ||
      [remote.services,remote.volumes,remote.buckets].some(p=>!p || p.pageInfo?.hasNextPage!==false) ||
      remote.volumes.edges.length || remote.buckets.edges.length ||
      remote.services.edges.length!==expected.services.length ||
      remote.services.edges.some(({node:s})=>!expected.services.some(x=>x.id===s.id && x.name===s.name)))
    throw Error('cleanup_inventory_mismatch');
}

/** Each invocation reads the actual destination again before any deletion.
 * A missing read-back or extra resource fences deletion instead of guessing. */
export async function removeOwnLab(receipt: Receipt, query: Query) {
  checkInventory(receipt.inventory,receipt.preexisting);
  const variables={id:receipt.inventory.project.id};
  const data=await query(inventoryQuery,variables);
  assertObservedProject(receipt,data.project as ObservedProject);
  const deleted=await query(deleteMutation,variables);
  if(deleted.projectDelete!==true) throw Error('cleanup_not_confirmed');
  return {deletionRequested:true,inventoryVerificationPending:true,subscriptionCancellationPending:true};
}

/** Bounded independent supervisor. Deployment code forks it outside the capture
 * worker; a timer in the worker or an open chat is never its only trigger. */
export async function supervise(receipt: Receipt, dependencies: {
  now:()=>number; wait:(ms:number)=>Promise<void>; query:Query;
  report:(event:Record<string,unknown>)=>void;
}) {
  const plan=watchdogPlan(receipt,dependencies.now());
  const remaining=Math.max(0,plan.cleanupAt-dependencies.now());
  dependencies.report({component:'d4-watchdog',event:'armed',cleanupAt:plan.cleanupAt,
    absoluteEnd:plan.absoluteEnd,projectId:plan.target,overdue:plan.overdue});
  await dependencies.wait(remaining);
  for(let attempt=1;attempt<=3;attempt++) {
    try {
      const result=await removeOwnLab(receipt,dependencies.query);
      dependencies.report({component:'d4-watchdog',event:'deletion-requested',attempt,...result});
      return result;
    } catch {
      dependencies.report({component:'d4-watchdog',event:'cleanup-failed',attempt});
      if(attempt<3) await dependencies.wait(1000);
    }
  }
  dependencies.report({component:'d4-watchdog',event:'manual-cleanup-required',projectId:plan.target});
  return {deletionRequested:false,inventoryVerificationPending:true,subscriptionCancellationPending:true};
}

/** Only a new lab project token belongs here. No account/operational token is
 * read from process.env. Callers must keep the returned client out of logs. */
export function projectClient(token: string, send: typeof fetch=fetch,kind:'project'|'workspace'='project'): Query {
  if (!token || token.length<20 || !['project','workspace'].includes(kind)) throw Error('lab_project_token_required');
  return async(query,variables)=>{
    const response=await send('https://backboard.railway.com/graphql/v2',{
      method:'POST',headers:{'Content-Type':'application/json',...(kind==='project'
        ? {'Project-Access-Token':token}:{Authorization:'Bearer '+token})},
      body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(10000)
    });
    if(!response.ok) throw Error('lab_control_unavailable');
    const body=await response.json() as {data?:Record<string,unknown>;errors?:unknown[]};
    if(body.errors?.length || !body.data) throw Error('lab_control_rejected');
    return body.data;
  };
}
