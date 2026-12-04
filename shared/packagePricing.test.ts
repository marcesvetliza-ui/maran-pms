import {expect,it} from 'vitest';
import {resolvePackagePrice,packageOccupancyPricesInput,normalizePackageMoney} from './packagePricing';
const pkg={basePrice:'100.00',roomPrices:[{roomTypeId:'premium',price:'180.00',occupancyPrices:{'1':'130.00','2':'200.00','3':'260.00','4':'0.00'}}]};
it.each([[1,'130.00'],[2,'200.00'],[3,'260.00'],[4,'0.00']])('elige el total para %s personas sin multiplicarlo', (guests,price)=>{expect(resolvePackagePrice(pkg,'premium',guests)).toMatchObject({price,source:'occupancy'});});
it('conserva las alternativas anteriores y admite ocupaciones sin tarifa específica',()=>{
 expect(resolvePackagePrice(pkg,'premium',5)).toMatchObject({price:'180.00',source:'room'});
 expect(resolvePackagePrice(pkg,'suite',2)).toMatchObject({price:'100.00',source:'base'});
 expect(resolvePackagePrice({basePrice:'10',roomPrices:[{roomTypeId:'legacy',price:'35.00'}]},'legacy',2).price).toBe('35.00');
 expect(resolvePackagePrice(pkg,'premium',undefined).price).toBe('180.00');
});
it('normaliza ARS, conserva cero explícito y elimina los campos vacíos',()=>{
 expect(packageOccupancyPricesInput.parse({'1':'1.234,56','2':0,'3':'','4':null})).toEqual({'1':'1234.56','2':'0.00'});
 expect(packageOccupancyPricesInput.parse(null)).toEqual({});
 expect(normalizePackageMoney(true)).toBe(null);
 for(const data of [{'0':'100'},{'2':'-1'},{'2':'abc'},{'2':Infinity},{'100':'12'}])expect(packageOccupancyPricesInput.safeParse(data).success).toBe(false);
});
