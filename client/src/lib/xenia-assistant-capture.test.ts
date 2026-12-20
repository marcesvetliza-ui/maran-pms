import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {prepareAssistantCapture} from './xenia-assistant-capture';

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
let close:ReturnType<typeof vi.fn>,draw:ReturnType<typeof vi.fn>,encode:ReturnType<typeof vi.spyOn>;
beforeEach(()=>{
 close=vi.fn();draw=vi.fn();
 vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:2400,height:1200,close})));
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({fillStyle:'',fillRect:vi.fn(),drawImage:draw} as any);
 encode=vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue(png);
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('capturas del asistente',()=>{
 it('bounds dimensions, strips the source filename and releases the decoded bitmap',async()=>{
  const image=await prepareAssistantCapture(new File(['image'],'nombre-privado.png',{type:'image/png'}));
  expect(image).toEqual({name:'captura.png',dataUrl:png});
  expect(draw).toHaveBeenCalledWith(expect.anything(),0,0,1600,800);
  expect(close).toHaveBeenCalledOnce();
 });
 it('rejects unsupported, empty and excessive files before decoding',async()=>{
  for(const file of [new File(['image'],'x.svg',{type:'image/svg+xml'}),new File([],'x.png',{type:'image/png'})])await expect(prepareAssistantCapture(file)).rejects.toThrow();
  const large=new File(['x'],'large.jpg',{type:'image/jpeg'});Object.defineProperty(large,'size',{value:12*1024*1024+1});
  await expect(prepareAssistantCapture(large)).rejects.toThrow('12 MB');
  expect(createImageBitmap).not.toHaveBeenCalled();
 });
 it('compresses when PNG exceeds the server bound and never returns an oversized body',async()=>{
  encode.mockImplementation((type?:string)=>type==='image/png'?'data:image/png;base64,'+'A'.repeat(666668):'data:image/jpeg;base64,'+'A'.repeat(200));
  const image=await prepareAssistantCapture(new File(['image'],'x.png',{type:'image/png'}));
  expect(image.name).toBe('captura.jpg');expect(image.dataUrl.length).toBeLessThan(700000);
  expect(encode).toHaveBeenCalledWith('image/jpeg',0.88);expect(close).toHaveBeenCalledOnce();
 });
 it('fails closed and releases the bitmap when the browser cannot encode a bounded image',async()=>{
  encode.mockReturnValue('data:,');
  await expect(prepareAssistantCapture(new File(['image'],'x.png',{type:'image/png'}))).rejects.toThrow('más pequeña');
  expect(close).toHaveBeenCalledOnce();
 });
 it('uses the image-element fallback and revokes its local URL',async()=>{
  vi.stubGlobal('createImageBitmap',undefined);
  const create=vi.fn(()=> 'blob:captura-local'),revoke=vi.fn();
  vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:create,revokeObjectURL:revoke}));
  vi.stubGlobal('Image',class {naturalWidth=800;naturalHeight=600;onload?:()=>void;set src(_url:string){queueMicrotask(()=>this.onload?.());}});
  expect((await prepareAssistantCapture(new File(['image'],'x.jpg',{type:'image/jpeg'}))).dataUrl).toBe(png);
  expect(revoke).toHaveBeenCalledWith('blob:captura-local');
 });
});
