import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import XeniaAssistantChat from './xenia-assistant-chat';
import {prepareAssistantCapture} from '@/lib/xenia-assistant-capture';

const state=vi.hoisted(()=>({capability:true}));
vi.mock('./xenia-pms-context',()=>({useXeniaInstallation:()=>({data:{name:'Ensayo Xenia',capabilities:{assistant:state.capability}}})}));
vi.mock('@/lib/xenia-assistant-capture',()=>({prepareAssistantCapture:vi.fn()}));
const capture={name:'captura.png',dataUrl:'data:image/png;base64,aGVsbG8='};
const existing={id:'case-old',title:'Consulta anterior',status:'received',messages:[]};
const saved={id:'case-new',title:'Captura del ensayo',status:'received',messages:[{id:'message-image',author:'user',text:'Adjunté una captura.',createdAt:'2026-12-20T00:00:00Z',hasImage:true}]};
let client:QueryClient,postBodies:unknown[],nextPost:(body:any)=>Promise<Response>;
beforeEach(()=>{
 state.capability=true;postBodies=[];
 // A native PointerEvent is a MouseEvent; preserve form activation in jsdom.
 vi.stubGlobal('PointerEvent',MouseEvent);
 vi.mocked(prepareAssistantCapture).mockResolvedValue(capture);
 nextPost=async()=>Response.json(saved,{status:201});
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 vi.stubGlobal('fetch',vi.fn(async(input:any,init?:RequestInit)=>{
  if(init?.method==='POST'){const body=JSON.parse(String(init.body));postBodies.push(body);return nextPost(body);}
  return Response.json(String(input).endsWith('/usage')?{dailyUsd:0.25,spentUsd:0,remainingUsd:0.25,reservedUsd:0,paused:false}:[existing]);
 }));
});
afterEach(()=>{cleanup();client.clear();vi.restoreAllMocks();vi.unstubAllGlobals();});
async function open(){render(<QueryClientProvider client={client}><XeniaAssistantChat/></QueryClientProvider>);await userEvent.click(screen.getByTestId('button-xenia-assistant'));await screen.findByText('Consulta anterior');}
async function selectCapture(){fireEvent.change(screen.getByTestId('input-xenia-assistant-capture'),{target:{files:[new File(['image'],'ejemplo.png',{type:'image/png'})]}});await screen.findByAltText('Vista previa de la captura que vas a enviar');await waitFor(()=>expect(screen.getByTestId('button-send-xenia-assistant')).toBeEnabled());}
it('previews and removes an attachment without posting or consuming a response',async()=>{
 await open();await selectCapture();expect(postBodies).toHaveLength(0);expect(screen.getByTestId('button-send-xenia-assistant')).toBeEnabled();
 await userEvent.click(screen.getByRole('button',{name:'Quitar captura'}));
 expect(screen.queryByTestId('xenia-assistant-capture-preview')).not.toBeInTheDocument();expect(screen.getByTestId('button-send-xenia-assistant')).toBeDisabled();expect(postBodies).toHaveLength(0);
});
it('sends an image-only question once and shows the persisted attachment marker',async()=>{
 await open();await selectCapture();await userEvent.click(screen.getByTestId('button-send-xenia-assistant'));
 await screen.findByText('Captura adjunta');expect(postBodies).toHaveLength(1);
 expect(postBodies[0]).toMatchObject({requestId:expect.any(String),text:'',images:[capture],page:'/'});
 expect(screen.queryByTestId('xenia-assistant-capture-preview')).not.toBeInTheDocument();
});
it('retries the identical image and request ID after an uncertain transport error',async()=>{
 let attempts=0;nextPost=async()=>++attempts===1?Response.json({},{status:503}):Response.json(saved,{status:201});
 await open();await selectCapture();await userEvent.type(screen.getByTestId('input-xenia-assistant'),'Consulta ficticia');
 await userEvent.click(screen.getByTestId('button-send-xenia-assistant'));await screen.findByRole('alert');
 expect(screen.getByRole('button',{name:'Quitar captura'})).toBeDisabled();expect(screen.getByTestId('input-xenia-assistant')).toBeDisabled();
 await userEvent.click(screen.getByRole('button',{name:'Reintentar envío'}));await screen.findByText('Captura adjunta');
 expect(postBodies).toHaveLength(2);expect(postBodies[1]).toEqual(postBodies[0]);expect(prepareAssistantCapture).toHaveBeenCalledOnce();
});
it('clears a prepared capture when the user selects another conversation',async()=>{
 await open();await selectCapture();fireEvent.change(screen.getByLabelText('Tus conversaciones'),{target:{value:'case-old'}});
 expect(screen.queryByTestId('xenia-assistant-capture-preview')).not.toBeInTheDocument();
 expect(screen.getByTestId('button-send-xenia-assistant')).toBeDisabled();expect(postBodies).toHaveLength(0);
});
it('reports an invalid image without posting and keeps the text draft',async()=>{
 vi.mocked(prepareAssistantCapture).mockRejectedValue(new Error('Elegí una captura PNG o JPEG.'));
 await open();await userEvent.type(screen.getByTestId('input-xenia-assistant'),'Consulta ficticia');
 fireEvent.change(screen.getByTestId('input-xenia-assistant-capture'),{target:{files:[new File(['x'],'wrong.svg',{type:'image/svg+xml'})]}});
 await screen.findByText('Elegí una captura PNG o JPEG.');expect(screen.getByTestId('input-xenia-assistant')).toHaveValue('Consulta ficticia');expect(postBodies).toHaveLength(0);
});
it('does not expose uploads when the assistant capability is absent',()=>{
 state.capability=false;render(<QueryClientProvider client={client}><XeniaAssistantChat/></QueryClientProvider>);
 expect(screen.queryByTestId('button-xenia-assistant')).not.toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
});
