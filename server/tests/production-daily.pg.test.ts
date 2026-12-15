import express from "express";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const permit = (role:string,key:string)=>role==="admin"||(role==="reader"&&key==="api:inventory:read");
vi.mock("../permissions",()=>({hasPermission:(role:string,key:string)=>permit(role,key)}));
vi.mock("../auth",()=>({requireAuth:(req:any,res:any,next:any)=>{if(!req.get("x-role"))return res.sendStatus(401);req.user={id:"daily-test",username:"daily-test",role:req.get("x-role")};next();},requirePermission:(key:string)=>(req:any,res:any,next:any)=>permit(req.user.role,key)?next():res.sendStatus(403)}));
import { pool } from "../db";
import { ensureDailyProductionSchema, productionRecipeCatalog, recordDailyProduction } from "../productionDaily";
import { registerProductionRoutes } from "../routes/production";
import { storage } from "../db-storage";
import { queueAutomaticConsumption } from "../inventoryStockEngine";
import { safeInventoryTransfer } from "../inventorySafety";
const database=process.env.DATABASE_URL;
if(database&&(!["localhost","127.0.0.1"].includes(new URL(database).hostname)||!/test/.test(new URL(database).pathname)))throw Error("Local test database required");
describe.skipIf(!database)("Existing recipes: daily kitchen counts without duplicate consumption",()=>{
 const ids={base:randomUUID(),dish:randomUUID(),stock:randomUUID(),raw:randomUUID(),output:randomUUID(),menu:randomUUID(),cat:randomUUID(),store:randomUUID(),kitchen:randomUUID(),order:randomUUID()};
 const records:string[]=[];let server:any,baseUrl:string;
 const input=(recipeId=ids.dish,quantity=3)=>({requestId:randomUUID(),recipeId,unit:recipeId===ids.base?"litro":"unidad",date:"2026-12-15",quantity,notes:"Prueba sintética"});
 beforeAll(async()=>{
  await ensureDailyProductionSchema();await ensureDailyProductionSchema();
  await pool.query("INSERT INTO menu_categories(id,name) VALUES($1,'Daily synthetic category')",[ids.cat]);
  await pool.query("INSERT INTO menu_items(id,name,category_id,price) VALUES($1,'Daily synthetic dish',$2,100)",[ids.menu,ids.cat]);
  await pool.query("INSERT INTO inventory_warehouses(id,name) VALUES($1,'Daily test store'),($2,'Daily test kitchen')",[ids.store,ids.kitchen]);
  await pool.query("INSERT INTO inventory_items(id,name,unit,current_stock,cost_price,item_kind) VALUES($1,'Daily synthetic flour','kg',10,100,'materia_prima'),($2,'Daily synthetic output','unidad',0,0,'semielaborado')",[ids.raw,ids.output]);
  await pool.query("INSERT INTO warehouse_stock(item_id,warehouse_id,current_stock) VALUES($1,$2,10)",[ids.raw,ids.store]);
  await safeInventoryTransfer(ids.store,ids.kitchen,[{itemId:ids.raw,quantity:10}],undefined,"daily-test");
  await pool.query("INSERT INTO recipes(id,name,is_base,production_unit,production_yield,output_inventory_item_id,menu_item_id) VALUES($1,'Salsa sintética',true,'litro',2,null,null),($2,null,false,null,null,null,$4),($3,'Preparación sintética',true,'unidad',100,$5,null)",[ids.base,ids.dish,ids.stock,ids.menu,ids.output]);
  for(const recipe of [ids.base,ids.dish,ids.stock])await pool.query("INSERT INTO recipe_ingredients(recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$2,'Harina sintética',0.2,'kg',100)",[recipe,ids.raw]);
  const app=express();app.use(express.json());registerProductionRoutes(app);server=app.listen(0,"127.0.0.1");await new Promise<void>(resolve=>server.once("listening",resolve));baseUrl=`http://127.0.0.1:${server.address().port}`;
 });
 afterAll(async()=>{
  if(server)await new Promise<void>(resolve=>server.close(resolve));
  await pool.query("DELETE FROM production_daily_records WHERE recipe_id=ANY($1::varchar[])",[[ids.base,ids.dish,ids.stock]]);
  await pool.query("DELETE FROM inventory_consumption_jobs WHERE source_id=$1",[ids.order]);
  await pool.query("DELETE FROM audit_logs WHERE entity_id=ANY($1::varchar[]) OR user_id='daily-test'",[records]);
  await pool.query("DELETE FROM recipe_ingredients WHERE recipe_id=ANY($1::varchar[])",[[ids.base,ids.dish,ids.stock]]);
  await pool.query("DELETE FROM recipes WHERE id=ANY($1::varchar[])",[[ids.base,ids.dish,ids.stock]]);
  await pool.query("DELETE FROM stock_movements WHERE item_id=ANY($1::varchar[])",[[ids.raw,ids.output]]);
  await pool.query("DELETE FROM warehouse_stock WHERE item_id=ANY($1::varchar[])",[[ids.raw,ids.output]]);
  await pool.query("DELETE FROM inventory_items WHERE id=ANY($1::varchar[])",[[ids.raw,ids.output]]);
  await pool.query("DELETE FROM inventory_warehouses WHERE id=ANY($1::varchar[])",[[ids.store,ids.kitchen]]);
  await pool.query("DELETE FROM menu_items WHERE id=$1",[ids.menu]);await pool.query("DELETE FROM menu_categories WHERE id=$1",[ids.cat]);await pool.end();
 });
 const request=async(path:string,role="admin",body?:any)=>fetch(baseUrl+path,{method:body?"POST":"GET",headers:{"x-role":role,"content-type":"application/json"},body:body?JSON.stringify(body):undefined});
 it("finds stock preparations, on-demand bases and dishes under their existing identities",async()=>{
  const rows=await productionRecipeCatalog();expect(rows.find(r=>r.recipeId===ids.base)).toMatchObject({kind:"base",unit:"litro",name:"Salsa sintética"});
  expect(rows.find(r=>r.recipeId===ids.dish)).toMatchObject({kind:"dish",unit:"unidad",name:"Daily synthetic dish"});
  expect(rows.find(r=>r.recipeId===ids.stock)?.kind).toBe("stock");
 });
 it("stores a daily count without copying a recipe, modifying its ingredients or moving stock, then sale consumes exactly once",async()=>{
  const before=(await pool.query("SELECT * FROM recipe_ingredients WHERE recipe_id=$1",[ids.dish])).rows;
  const body=input();records.push(body.requestId);expect((await request("/api/production/daily-records","admin",body)).status).toBe(201);
  expect(Number((await pool.query("SELECT current_stock FROM inventory_items WHERE id=$1",[ids.raw])).rows[0].current_stock)).toBe(10);
  expect((await pool.query("SELECT * FROM recipe_ingredients WHERE recipe_id=$1",[ids.dish])).rows).toEqual(before);
  expect((await pool.query("SELECT count(*)::int AS n FROM recipes WHERE menu_item_id=$1",[ids.menu])).rows[0].n).toBe(1);
  const planned=await storage.planStockFromOrder([{menuItemId:ids.menu,quantity:3}]);
  await queueAutomaticConsumption("restaurant_order",ids.order,planned,"daily-test");await queueAutomaticConsumption("restaurant_order",ids.order,planned,"daily-test");
  expect(Number((await pool.query("SELECT current_stock FROM inventory_items WHERE id=$1",[ids.raw])).rows[0].current_stock)).toBeCloseTo(9.4);
 });
 it("makes concurrent retries one journal row and one audit entry; rejects reused IDs with other quantities",async()=>{
  const body=input(ids.base,2.5);records.push(body.requestId);await Promise.all([1,2,3].map(()=>recordDailyProduction(body,"daily-test")));
  expect((await pool.query("SELECT count(*)::int AS n FROM production_daily_records WHERE id=$1",[body.requestId])).rows[0].n).toBe(1);
  expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1",[body.requestId])).rows[0].n).toBe(1);
  await expect(recordDailyProduction({...body,quantity:4},"daily-test")).rejects.toThrow("otra producción");
 });
 it("preserves date, quantity, unit and recipe name in history after a catalog edit",async()=>{
  await pool.query("UPDATE recipes SET name='Nuevo nombre',production_unit='ml' WHERE id=$1",[ids.base]);
  const previous=(await pool.query("SELECT payload FROM production_daily_records WHERE recipe_id=$1 LIMIT 1",[ids.base])).rows[0].payload;
  expect(await recordDailyProduction(previous,"another-operator")).toMatchObject({unit:"litro",registered_by:"daily-test"});
  await expect(recordDailyProduction(input(ids.base),"daily-test")).rejects.toThrow("unidad de la receta cambió");
  const rows=await (await request("/api/production/daily-records")).json();
  expect(rows.find((r:any)=>r.recipeId===ids.base)).toMatchObject({date:"2026-12-15",quantity:2.5,unit:"litro",recipeName:"Salsa sintética"});
 });
 it("enforces permissions and validation and refuses journal entries for stock recipes",async()=>{
  expect((await request("/api/production/recipes","reader")).status).toBe(200);
  expect((await request("/api/production/recipes","denied")).status).toBe(403);
  expect((await request("/api/production/daily-records","reader",input())).status).toBe(403);
  for(const patch of [{unit:"kg"},{quantity:0},{quantity:-1},{quantity:0.00000001},{quantity:1.1234},{date:"2026-02-30"},{recipeId:randomUUID()},{recipeId:ids.stock}])expect((await request("/api/production/daily-records","admin",{...input(),...patch})).status).toBe(400);
  await pool.query("UPDATE recipes SET is_active='false' WHERE id=$1",[ids.dish]);
  expect((await productionRecipeCatalog()).some(r=>r.recipeId===ids.dish)).toBe(false);
  expect((await request("/api/production/daily-records","admin",input())).status).toBe(400);
 });
 it("rolls back the journal if audit fails",async()=>{
  const body={...input(ids.base),unit:"ml"};records.push(body.requestId);
  await pool.query("CREATE FUNCTION daily_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='production_daily_record' THEN RAISE EXCEPTION 'synthetic journal audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER daily_test_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION daily_test_audit_failure()");
  try{await expect(recordDailyProduction(body,"daily-test")).rejects.toThrow("synthetic journal audit failure");expect((await pool.query("SELECT id FROM production_daily_records WHERE id=$1",[body.requestId])).rows).toHaveLength(0);}
  finally{await pool.query("DROP TRIGGER daily_test_audit_failure ON audit_logs; DROP FUNCTION daily_test_audit_failure()");}
 });
});
