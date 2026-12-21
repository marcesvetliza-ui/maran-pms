import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { XENIA_FOLLOWUP as P } from '@shared/commercialFollowup';
import { XeniaCommercialFollowupPage } from './xenia-commercial-followup-page';
import { CommercialEntry } from './commercial-entry';
const state=vi.hoisted(()=>({xenia:true,capability:true,ready:true,loading:false,error:false,role:'comercial',keys:[] as string[],mounts:0}));
vi.mock('@/App',()=>({useAuth:()=>({user:{id:'test-user',role:state.role},permissionsReady:state.ready,hasPermission:(key:string)=>state.keys.includes(key)})}));
vi.mock('./xenia-pms-context',()=>({get isXeniaPmsQa(){return state.xenia;},useXeniaInstallation:()=>({data:state.loading?undefined:{capabilities:{commercialFollowup:state.capability}},isError:state.error})}));
vi.mock('./commercial-followup',()=>({CommercialFollowup:()=>{state.mounts++;return <div>Agenda habilitada</div>;}}));
beforeEach(()=>{Object.assign(state,{xenia:true,capability:true,ready:true,loading:false,error:false,role:'comercial',keys:Object.values(P),mounts:0});});
afterEach(cleanup);
it('Maran never mounts the workspace or shows entry links even with accidental grants and capability',()=>{
  state.xenia=false;
  render(<><XeniaCommercialFollowupPage/><CommercialEntry type="quote" id="q"/></>);
  expect(state.mounts).toBe(0);expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
it('waits for capability and permissions; unavailable, revoked and viewer accesses never mount queries',()=>{
  for(const patch of [{capability:false},{keys:[]},{role:'xenia_viewer'},{loading:true},{ready:false},{error:true}]){
    Object.assign(state,{capability:true,keys:Object.values(P),role:'comercial',loading:false,ready:true,error:false},patch);
    const r=render(<XeniaCommercialFollowupPage/>);expect(state.mounts).toBe(0);r.unmount();
  }
});
it('authorized Xenia mounts the recovered agenda and source entry points',async()=>{
  render(<><XeniaCommercialFollowupPage/><CommercialEntry type="quote" id="quote with spaces"/></>);
  expect(await screen.findByText('Agenda habilitada')).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href','/xenia/commercial-followup?sourceType=quote&sourceId=quote%20with%20spaces');
});
it('create-only access opens the new-consultation path without granting the agenda',async()=>{
  state.keys=[P.create];const first=render(<XeniaCommercialFollowupPage/>);
  expect(state.mounts).toBe(0);first.unmount();
  render(<><XeniaCommercialFollowupPage createOnly/><CommercialEntry type="guest" id="guest"/></>);
  expect(await screen.findByText('Agenda habilitada')).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href','/xenia/commercial-followup/new?sourceType=guest&sourceId=guest');
});
