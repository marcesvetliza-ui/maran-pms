// Portable logical names. Decimal values travel as strings. Dates are civil, checkout exclusive.
export type Scope = {
  customer:string; property:string; installation:string; dataset:string; generation:string;
  environment:"synthetic";
};
type Span = {from:string; to:string};
type Stay = {
  id:string; unit:string; category:string; status:string; arrival:string; departure:string;
  nights:number; total:string|null; finalRate:string|null; pricing:string; revision:number;
  hasSpecialReason:boolean; channel:string; ota:string|null; plan:string|null;
  assignments:(Span & {roomId:string;roomTypeId:string})[]|null;
  prices:{date:string;rateCents:number;discountCents:number}[]|null;
};
export type HotelInputsV1 = {
  contract:"hotel-input/1"; origin:"observed"; synthetic:true; scope:Scope;
  cut:string; endExclusive:string; zone:string; scheduled:string; observed:string; currencyFallback:string;
  data:{
    units:{id:string;number:string;category:string;active:boolean;virtual:boolean}[];
    categories:{id:string;code:string;name:string}[];
    closures:(Span & {unit:string})[];
    stays:Stay[];
    plans:{id:string;currency:string|null}[];
    membership:{stay:string;group:string}[];
    allocations:(Span & {group:string;category:string;rate:string|null;quantity:number})[];
    charges:{id:string;group:string;date:string;amount:string}[];
  };
};
export type InputAdapter = (cut:string)=>Promise<HotelInputsV1>;
export const algorithm="xenia-revenue/5d217b8565af72ff52d33f1f65b018bcd5e03f34";
