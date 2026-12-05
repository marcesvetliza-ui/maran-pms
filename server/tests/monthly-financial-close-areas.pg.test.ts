import { beforeAll,afterAll,beforeEach,describe,it,expect,vi } from "vitest";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
const state=vi.hoisted(()=>({db:null as any}));
vi.mock("../db",()=>({db:{execute:(q:any)=>state.db.execute(q)}}));
import { monthlyAreaSections,monthlyExpenseSections } from "../monthlyFinancialCloseAreas";
import { restaurantDishRanking,spaTreatmentRanking,eventTypeRanking } from "../reports/areaRankings";
const url=process.env.DATABASE_URL;
describe.skipIf(!url)("Cierre por áreas · fuentes guardadas y exclusiones reales",()=>{
 let client:Client;
 beforeAll(async()=>{
  const parsed=new URL(url!);if(!["localhost","127.0.0.1"].includes(parsed.hostname)||!parsed.pathname.includes("test"))throw Error("Local test DB required");
  client=new Client({connectionString:url});await client.connect();state.db=drizzle(client);
  await client.query(`
   CREATE TEMP TABLE room_types(id text,name text);
   CREATE TEMP TABLE restaurant_orders(id text,total numeric,status text,closed_at timestamp);
   CREATE TEMP TABLE restaurant_event_services(order_id text,advance_applied numeric);
   CREATE TEMP TABLE order_items(id text,order_id text,menu_item_id text,quantity int,subtotal numeric,status text);
   CREATE TEMP TABLE menu_items(id text,name text);
   CREATE TEMP TABLE recipes(id text,menu_item_id text);
   CREATE TEMP TABLE recipe_ingredients(recipe_id text,quantity numeric,unit_cost numeric);
   CREATE TEMP TABLE spa_appointments(id text,treatment_id text,appointment_date date,status text);
   CREATE TEMP TABLE spa_treatments(id text,name text,price numeric);
   CREATE TEMP TABLE spa_accounts(id text,appointment_id text,status text);
   CREATE TEMP TABLE spa_account_items(id text,account_id text,description text,quantity int,subtotal numeric,item_type text);
   CREATE TEMP TABLE events(event_type text,total_amount numeric,start_date date,status text);
   CREATE TEMP TABLE reservations(id text,hospitality_package_id text,total_room_amount numeric,check_in_date date,status text);
   CREATE TEMP TABLE packages(id text,name text);
  `);
 });
 afterAll(async()=>{await client?.end();});
 beforeEach(async()=>client.query("TRUNCATE room_types,restaurant_orders,restaurant_event_services,order_items,menu_items,recipes,recipe_ingredients,spa_appointments,spa_treatments,spa_accounts,spa_account_items,events,reservations,packages"));
 const from="2026-11-01",to="2026-11-30";
 it("usa todas las filas para ambos rankings, conserva el reporte anterior y excluye líneas canceladas del cierre",async()=>{
  await client.query("INSERT INTO restaurant_orders VALUES('o',200,'closed','2026-11-15'),('bad',999,'cancelled','2026-11-15')");
  for(let i=0;i<26;i++){
   await client.query("INSERT INTO menu_items VALUES($1,$1)",["dish"+i]);
   await client.query("INSERT INTO order_items VALUES($1,'o',$1,$2,$3,'served')",["dish"+i,i===25?1000:1,i===25?1:100+i]);
  }
  await client.query("INSERT INTO order_items VALUES('cancel','o','dish0',9999,9999,'cancelled'),('cancel-order','bad','dish1',9999,9999,'served')");
  const current=(await restaurantDishRanking(from,to,true)).rows as any[],legacy=(await restaurantDishRanking(from,to)).rows as any[];
  expect(current).toHaveLength(26);
  expect(current.sort((a,b)=>Number(b.cantidad_vendida)-Number(a.cantidad_vendida))[0].id).toBe("dish25");
  expect(Number(current.find(r=>r.id==="dish0").cantidad_vendida)).toBe(1);
  expect(Number(legacy.find(r=>r.id==="dish0").cantidad_vendida)).toBe(10000);
 });
 it("distingue tratamientos completados del reporte de solicitudes y no valora con el catálogo actual",async()=>{
  await client.query("INSERT INTO spa_treatments VALUES('t','Masaje',999999)");
  await client.query("INSERT INTO spa_appointments VALUES('done','t','2026-11-15','completed'),('future','t','2026-11-15','confirmed'),('cancel','t','2026-11-15','cancelled')");
  const completed=(await spaTreatmentRanking(from,to,true)).rows as any[],requested=(await spaTreatmentRanking(from,to)).rows as any[];
  expect(Number(completed[0].cantidad)).toBe(1);expect(completed[0].ingresoestimado).toBeNull();
  expect(Number(requested[0].cantidad)).toBe(2);
 });
 it("reúne cantidades, precios guardados y paquetes sin multiplicarlos por noches ni por huéspedes",async()=>{
  await client.query("INSERT INTO packages VALUES('p','Relax');INSERT INTO reservations VALUES('stay','p',300,'2026-11-03','checked_out'),('cancel','p',500,'2026-11-03','cancelled'),('next','p',800,'2026-12-01','confirmed')");
  await client.query("INSERT INTO spa_treatments VALUES('t','Masaje',999999);INSERT INTO spa_appointments VALUES('done','t','2026-11-15','completed');INSERT INTO spa_accounts VALUES('c','done','closed');INSERT INTO spa_account_items VALUES('line','c','Masaje guardado',1,123,'treatment'),('product','c','Crema',1,900,'product')");
  await client.query("INSERT INTO events VALUES('social',100,'2026-11-05','completed'),('social',200,'2026-11-05','invoiced'),('social',900,'2026-11-05','confirmed'),('social',900,'2026-11-05','cancelled')");
  const lodging:any={methodology:"Noches guardadas",nights:[],capacity:[],summary:{roomNights:0,occupancy:0,revenue:0,missingRateNights:0}};
  const sections=await monthlyAreaSections(from,to,lodging,[]);
  expect(sections[0].rankings!.find(r=>r.id==="packages")!.rows).toEqual([{id:"p",label:"Relax",quantity:"1",amount:"300.00"}]);
  const spa=sections.find(s=>s.id==="area-spa")!;
  expect(spa.rankings!.find(r=>r.id==="spa-services")!.rows[0].amount).toBe("123.00");
  const event=sections.find(s=>s.id==="area-events")!.rankings![0].rows[0];
  expect(event).toMatchObject({quantity:"2",amount:"300.00"});
  expect(Number((await eventTypeRanking(from,to)).rows[0].cantidad)).toBe(4);
  await client.query("UPDATE spa_treatments SET price=1");
  expect(await monthlyAreaSections(from,to,lodging,[])).toEqual(sections);
 });
 it("clasifica cada compra una sola vez y conserva NC, IVA y gastos sin asignación",()=>{
  const base={fecha_emision:"2026-11-10",monto_neto:100,monto_total:121,monto_iva21:21,estado:"pagado",tipo_comprobante:"FACT-A",proveedor_nombre:"Proveedor",account_code:"4.2.1.08.27",account_name:"Alimentos"};
  const rows=[{...base,id:1},{...base,id:2,tipo_comprobante:"NC-A",monto_neto:20,monto_total:24.2,monto_iva21:4.2},{...base,id:3,account_code:null},{...base,id:4,estado:"anulado"},{...base,id:5,tipo_comprobante:"RETENCION"}];
  const sections=monthlyExpenseSections(rows,"2026-11-30"),rest=sections.find(s=>s.id==="expense-restaurant")!;
  expect(rest.metrics.find(m=>m.key==="net")!.value).toBe("80.00");
  expect(rest.rankings![0].rows.find(r=>r.id==="2")!.amount).toBe("-20.00");
  expect(sections.flatMap(s=>s.evidence)).toHaveLength(3);
  expect(sections.find(s=>s.id==="expense-shared")!.metrics[0].value).toBe("100.00");
  expect(rows[1].monto_neto).toBe(20);
 });
});
