import { commercialAccountSummary } from "../../shared/xeniaCommercial";
import { beforeEach, describe, expect, it, vi } from 'vitest';
const {permission}=vi.hoisted(()=>({permission:vi.fn()}));
vi.mock('../permissions',()=>({hasPermission:permission}));
vi.mock('../db',()=>({db:{}}));
import {commercialRoute,authorizeCommercialRequest,validateCommercialQuote} from '../xenia-pms/commercial-access';
import {propertyDocumentBranding} from '../propertyDocumentBranding';

describe('property commercial surface',()=>{
 beforeEach(()=>permission.mockReturnValue(true));
 it('classifies exact supported document operations without opening provider or central commercial routes',()=>{
  expect(commercialRoute('GET','/api/presupuestos/id/pdf')?.kind).toBe('quote');
  for(const [method,path] of [['POST','/api/presupuestos/id/pdf'],['DELETE','/api/presupuestos'],['POST','/api/billing/emit'],['POST','/api/commercial/leads'],['POST','/api/groups/id/room-invoices']])expect(commercialRoute(method,path)).toBeUndefined();
 });
 it('preserves read-only planning selectors and refuses disabled modules and viewers',async()=>{
  const req:any={method:'GET',path:'/api/companies',user:{role:'xenia_viewer'}};
  expect(await authorizeCommercialRequest(req,{} as any,{} as any)).toBe(false);
  req.path='/api/presupuestos';await expect(authorizeCommercialRequest(req,{} as any,{} as any)).rejects.toMatchObject({status:403});
  await expect(authorizeCommercialRequest(req,{} as any,{commercialModulesEnabled:true} as any)).rejects.toMatchObject({status:403});
 });
 it('checks local permissions before a write or a property-bound receipt lookup',async()=>{
  permission.mockReturnValue(false);const pool:any={query:vi.fn()};
  const req:any={method:'POST',path:'/api/companies',user:{role:'reception'},body:{}};
  await expect(authorizeCommercialRequest(req,pool,{commercialModulesEnabled:true} as any)).rejects.toMatchObject({status:403});
  expect(pool.query).not.toHaveBeenCalled();
 });
 it('validates quote dates, values and status, and removes an old item identity',()=>{
  const data={para:'Cliente',fechaEmision:'2026-12-19',items:[{id:'old',sector:'alojamiento',descripcion:'Noche',cantidad:'1',precioUnitario:'100',subtotal:'100'}]};
  expect(validateCommercialQuote('POST',data).items?.[0]).not.toHaveProperty('id');
  for(const change of [{fechaEmision:'2026-02-30'},{total:'NaN'},{descuentoGlobal:'101'},{estado:'desconocido'},{numero:'OVERRIDE'}])expect(()=>validateCommercialQuote('POST',{...data,...change})).toThrow();
  expect(validateCommercialQuote('PATCH',{estado:'enviado'})).toEqual({estado:'enviado'});
 });
 it('refuses sub-cent collection amounts before a cash or ledger query',async()=>{
  const pool:any={query:vi.fn()},req:any={method:'POST',path:'/api/companies/id/account/payment',user:{role:'admin'},xeniaPmsAccess:{},body:{paymentRequestId:'123e4567-e89b-42d3-a456-426614174000',area:'recepcion',payments:[{method:'efectivo',amount:1.111}]}};
  await expect(authorizeCommercialRequest(req,pool,{commercialModulesEnabled:true} as any)).rejects.toMatchObject({status:400});expect(pool.query).not.toHaveBeenCalled();
 });
 it('limits selector balances to the entity types granted to the local role',()=>{
  const summary={companies:[{id:'company'}],agencies:[{id:'agency'}],guests:[{id:'guest'}]};
  expect(commercialAccountSummary(summary,key=>key==='sidebar:/companies')).toEqual({companies:summary.companies,agencies:[],guests:[]});
  expect(commercialAccountSummary(summary,key=>key==='sidebar:/admin/cuentas')).toEqual(summary);
 });
 it('resolves identity and payment text only from this property',()=>{
  expect(propertyDocumentBranding({},'Xenia')).toEqual({name:'Xenia',address:'',contact:'',legal:'',bank:'',color:'#155e63'});
  const brand=propertyDocumentBranding({hotel_name:'Costa',hotel_bank_details:'Alias propio',hotel_document_color:'javascript:red'},'Xenia');
  expect(brand.name).toBe('Costa');expect(brand.bank).toBe('Alias propio');expect(brand.color).toBe('#155e63');
 });
});
