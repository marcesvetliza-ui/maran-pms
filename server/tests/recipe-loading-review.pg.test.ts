import { randomUUID } from 'node:crypto';
import express from 'express';
import http from 'node:http';
import { beforeAll, beforeEach, afterEach, afterAll, describe, it, expect } from 'vitest';
import { recipeLoadingReview } from '@shared/recipeLoadingReview';
import { recipeCostStatus } from '@shared/recipeCostStatus';

const url=process.env.DATABASE_URL;
if(url && (!['127.0.0.1','localhost'].includes(new URL(url).hostname)||!/test/.test(new URL(url).pathname)))throw Error('Solo PostgreSQL local de pruebas');
const suite=url?describe:describe.skip;
let pool:typeof import('../db').pool,db:typeof import('../db').db,storage:typeof import('../db-storage').storage,server:http.Server,base:string;
let milk:string,cream:string,sauce:string,dish:string,role='admin';
const actor='recipe-loading-test';
async function request(method:string,path:string,body?:unknown){const response=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,body:await response.json()};}
suite('Carga inicial temporal de recetas con revisión posterior',()=>{
 beforeAll(async()=>{
  ({db,pool}=await import('../db'));({storage}=await import('../db-storage'));
  await (await import('../permissions')).loadRolePermissionsCache();
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:actor,username:actor,role} as any;req.isAuthenticated=()=>true;next();});
  (await import('../inventoryStage2Routes')).registerInventoryStage2Routes(app);
  server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+(server.address() as any).port;
 });
 beforeEach(async()=>{
  recipeLoadingReview.enabled=true;role='admin';[milk,cream,sauce,dish]=Array.from({length:4},()=>randomUUID());
  await pool.query("INSERT INTO inventory_items(id,name,unit,current_stock,cost_price) VALUES($1,'Leche prueba','litro',12,200),($2,'Crema balde prueba','unidad',5,1200)",[milk,cream]);
  await pool.query("INSERT INTO recipes(id,name,is_base,production_unit,production_yield) VALUES($1,'Salsa panna prueba',true,'L',1),($2,'Ravioles prueba',false,null,null)",[sauce,dish]);
  await pool.query("INSERT INTO recipe_ingredients(id,recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$2,$1,'Leche prueba',1,'L',100)",[milk,sauce]);
  await pool.query("INSERT INTO recipe_ingredients(id,recipe_id,sub_recipe_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$1,$2,'Salsa panna prueba',0.2,'kg',30)",[dish,sauce]);
 });
 afterEach(async()=>{
  recipeLoadingReview.enabled=true;
  await pool.query('DELETE FROM audit_logs WHERE user_id=$1',[actor]);
  await pool.query('DELETE FROM recipe_ingredients WHERE recipe_id=ANY($1::text[]) OR id=$2',[[sauce,dish],cream]);
  await pool.query('DELETE FROM recipes WHERE id=ANY($1::text[])',[[sauce,dish]]);
  await pool.query('DELETE FROM inventory_unit_conversions WHERE item_id=ANY($1::text[])',[[milk,cream]]);
  await pool.query('DELETE FROM inventory_items WHERE id=ANY($1::text[])',[[milk,cream]]);
 });
 afterAll(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));await pool.end();});
 it('guarda cantidad y unidad pendientes sin inventar un costo ni tocar stock; el modo normal sigue estricto',async()=>{
  const input={recipeId:dish,inventoryItemId:cream,ingredientName:'Crema',quantity:'0.250',unit:'kg',unitCost:'99999'};
  await expect(storage.createRecipeIngredient(input)).rejects.toMatchObject({code:'INVENTORY_UNIT_EQUIVALENCE_REQUIRED'});
  const saved=await storage.createRecipeIngredient(input,{allowPendingCost:true});
  expect(saved.unit).toBe('kg');expect(Number(saved.quantity)).toBe(.25);expect(Number(saved.unitCost)).toBe(0);
  expect(recipeCostStatus({ingredients:[saved]}).ready).toBe(false);
  expect(Number((await pool.query('SELECT current_stock FROM inventory_items WHERE id=$1',[cream])).rows[0].current_stock)).toBe(5);
  const {consumeStockLines}=await import('../inventoryStockEngine');
  await expect(db.transaction(tx=>consumeStockLines(tx,[{itemId:cream,quantity:.25,unit:'kg'}],{type:'test',id:dish,notes:'test'}))).rejects.toMatchObject({code:'INVENTORY_UNIT_EQUIVALENCE_REQUIRED'});
  recipeLoadingReview.enabled=false;
  await expect(storage.createRecipeIngredient(input,{allowPendingCost:true})).rejects.toMatchObject({code:'INVENTORY_UNIT_EQUIVALENCE_REQUIRED'});
  await expect(storage.createRecipeIngredient({recipeId:dish,subRecipeId:sauce,ingredientName:'Salsa',quantity:'0.1',unit:'kg',unitCost:'50'},{allowPendingCost:true})).rejects.toMatchObject({code:'INVENTORY_UNIT_EQUIVALENCE_REQUIRED'});
  expect((await request('GET','/api/inventory/recipe-loading-review')).status).toBe(404);
  expect((await request('POST','/api/inventory/recipe-loading-review/recalculate',{})).status).toBe(404);
  expect(Number((await storage.getRecipeIngredients(dish)).find(row=>row.id===saved.id)?.unitCost)).toBe(0);
 });
 it('identifica el conflicto del plato con la salsa aunque las equivalencias de la leche sean válidas',async()=>{
  await pool.query("INSERT INTO inventory_unit_conversions(item_id,from_unit,factor) VALUES($1,'kg',1)",[milk]);
  const review=await request('GET','/api/inventory/recipe-loading-review');
  expect(review.status).toBe(200);
  const issue=review.body.find((row:any)=>row.ingredientId===dish);
  expect(issue).toMatchObject({recipeName:'Ravioles prueba',sourceName:'Salsa panna prueba',sourceType:'elaboracion',fromUnit:'kg',toUnit:'L'});
  expect(issue.guidance).toMatch(/no se corrige cambiando la leche/);
  const corrected=await request('PATCH',`/api/inventory/recipe-ingredients/${dish}/unit`,{quantity:'0.200',unit:'litro'});
  expect(corrected.status,JSON.stringify(corrected.body)).toBe(200);
  expect(corrected.body.unitCorrectionPending).toBe(false);
  const saved=(await pool.query('SELECT unit,quantity,unit_cost FROM recipe_ingredients WHERE id=$1',[dish])).rows[0];
  expect(saved.unit).toBe('litro');expect(Number(saved.quantity)).toBe(.2);expect(Number(saved.unit_cost)).toBe(200);
  expect((await request('GET','/api/inventory/recipe-loading-review')).body.some((row:any)=>row.ingredientId===dish)).toBe(false);
  expect(Number((await pool.query('SELECT current_stock FROM inventory_items WHERE id=$1',[milk])).rows[0].current_stock)).toBe(12);
 });
 it('conserva equivalencias válidas aunque otra receta antigua impida completar la cascada',async()=>{
  const before=(await pool.query('SELECT id,unit_cost FROM recipe_ingredients WHERE recipe_id=ANY($1::text[]) ORDER BY id',[[sauce,dish]])).rows;
  const response=await request('PUT',`/api/inventory/items/${milk}/unit-conversions`,{conversions:[{fromUnit:'unidad',factor:'1'}]});
  expect(response.status,JSON.stringify(response.body)).toBe(200);expect(response.body.unitCorrectionPending).toBe(true);
  expect((await pool.query('SELECT from_unit FROM inventory_unit_conversions WHERE item_id=$1',[milk])).rows).toEqual([{from_unit:'unidad'}]);
  expect((await pool.query('SELECT id,unit_cost FROM recipe_ingredients WHERE recipe_id=ANY($1::text[]) ORDER BY id',[[sauce,dish]])).rows).toEqual(before);
 });
 it('incluye preparaciones inactivas y vínculos inexistentes sin inventar ni reasignar registros',async()=>{
  await pool.query("UPDATE recipes SET name='Carne picada anterior',is_active='false',output_inventory_item_id=$2 WHERE id=$1",[sauce,cream]);
  let report=(await request('GET','/api/inventory/recipe-loading-review')).body;
  expect(report.find((row:any)=>row.ingredientId===dish)).toMatchObject({sourceName:'Carne picada anterior',sourceType:'preparacion'});
  await pool.query('UPDATE recipe_ingredients SET sub_recipe_id=$2 WHERE id=$1',[dish,randomUUID()]);
  report=(await request('GET','/api/inventory/recipe-loading-review')).body;
  expect(report.find((row:any)=>row.ingredientId===dish).reason).toBe('Origen no encontrado');
  await pool.query("INSERT INTO recipe_ingredients(id,recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$2,$1,'Dato antiguo',1,'unidad',100)",[cream,sauce+'-missing']);
  report=(await request('GET','/api/inventory/recipe-loading-review')).body;
  expect(report.find((row:any)=>row.ingredientId===cream)).toMatchObject({recipeActive:false,reason:'Ingrediente de una receta antigua sin registro'});
 });
 it('rechaza cantidades inválidas y no permite el acceso sin permisos de catálogo y costos',async()=>{
  await expect(storage.createRecipeIngredient({recipeId:dish,inventoryItemId:cream,ingredientName:'Crema',quantity:'0',unit:'kg',unitCost:'5'},{allowPendingCost:true})).rejects.toMatchObject({statusCode:400});
  role='reception';
  expect((await request('GET','/api/inventory/recipe-loading-review')).status).toBe(403);
  expect((await request('POST','/api/inventory/recipe-loading-review/recalculate',{})).status).toBe(403);
 });
});
