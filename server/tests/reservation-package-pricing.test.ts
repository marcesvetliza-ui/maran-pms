import { expect,it } from 'vitest';
import { packageNightlyProposal,packageNotes } from '../reservationPackagePricing';
const nights=['2090-01-01','2090-01-02','2090-01-03'].map(date=>({date,rateCents:100,discountCents:20}));
const stay={roomTypeId:'premium',checkInDate:'2090-01-01'};
const pkg={id:'p',name:'Fin de semana',status:'active',nights:3,basePrice:'100.00',roomPrices:[{roomTypeId:'premium',price:'100.01'}]};
it('uses the stored category price once and distributes the exact package cents over the existing nights',()=>{
 const result=packageNightlyProposal(stay,pkg,nights);
 expect(result.packageTotalCents).toBe(10001);expect(result.after.map(n=>n.rateCents)).toEqual([3334,3334,3333]);expect(result.after.map(n=>n.date)).toEqual(nights.map(n=>n.date));expect(result.after.every(n=>n.discountCents===0)).toBe(true);
});
it.each([{status:'inactive'},{nights:2},{validFrom:'2090-02-01'},{validUntil:'2090-01-02'},{roomTypeId:'other',roomPrices:[]}])('rejects an inapplicable package: %o',patch=>{
 expect(()=>packageNightlyProposal(stay,{...pkg,...patch},nights)).toThrow();
});
it('requires review of an existing voucher instead of silently changing its accounting',()=>{
 expect(()=>packageNightlyProposal({...stay,voucherAppliedAmount:'10'},pkg,nights)).toThrow(/voucher/);
});
it('keeps other notes and replaces a prior package marker',()=>{
 expect(packageNotes('[Paquete: Anterior] Pedido de cama','Nuevo')).toBe('[Paquete: Nuevo] Pedido de cama');
});
it('quotes an upgrade using the contracted category instead of the occupied room category',()=>{
 const reservation={...stay,isUpgrade:true,originalRoomTypeId:'standard'};
 const catalog={...pkg,roomPrices:[...pkg.roomPrices,{roomTypeId:'standard',price:'80.01'}]};
 const result=packageNightlyProposal(reservation,catalog,nights);
 expect(result.packageTotalCents).toBe(8001);
 expect(result.after.map(n=>n.rateCents)).toEqual([2667,2667,2667]);
 expect(reservation).toEqual({...stay,isUpgrade:true,originalRoomTypeId:'standard'});
 expect(result.after.map(n=>n.date)).toEqual(nights.map(n=>n.date));
});
it('accepts a package restricted to the contracted category of an upgrade',()=>{
 const result=packageNightlyProposal({...stay,isUpgrade:true,originalRoomTypeId:'standard'},
  {...pkg,roomTypeId:'standard',roomPrices:[]},nights);
 expect(result.packageTotalCents).toBe(10000);
});
it('rejects a package available only for the occupied category when the upgrade was contracted in another category',()=>{
 expect(()=>packageNightlyProposal({...stay,isUpgrade:true,originalRoomTypeId:'standard'},
  {...pkg,roomTypeId:'premium',roomPrices:[]},nights)).toThrow(/categoría/);
});
it('uses the occupied category when the reservation is not an upgrade, even with an old original category',()=>{
 expect(packageNightlyProposal({...stay,isUpgrade:false,originalRoomTypeId:'standard'},
  {...pkg,roomPrices:[...pkg.roomPrices,{roomTypeId:'standard',price:'80.01'}]},nights).packageTotalCents).toBe(10001);
});
it('retains the category fallback for old upgrades without an original category',()=>{
 expect(packageNightlyProposal({...stay,isUpgrade:true,originalRoomTypeId:null},pkg,nights).packageTotalCents).toBe(10001);
});
