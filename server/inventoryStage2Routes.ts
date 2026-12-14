import {refreshPendingRestaurantStock} from "./refreshPendingRestaurantStock";
import {validateInventoryConversions} from "./inventoryConversionValidation";
import {inventoryWritePermission} from "./inventoryAccess";
import {reverseInventorySource} from "./inventorySourceReversal";
import type {Express} from 'express';
import {sql,eq} from 'drizzle-orm';
import {recipes} from '@shared/schema';
import {db,withDatabaseTransaction} from './db';
import {requireAuth,requirePermission} from './auth';
import {processConsumptionJob,unitFactor} from './inventoryStockEngine';
import {storage} from './db-storage';
import {grossQuantityFor,planIngredientsWithActualQuantities} from './recipeStockDeduction';
import {convertInventoryQuantity} from './inventoryUnits';
import {reviewInventoryRecipeCosts} from './recipeCostCascade';
import {inventoryUnitCorrectionWindow} from './inventoryUnitCorrection';
import {INVENTORY_UNITS} from './inventoryUnits';
import {z} from 'zod';
import { recipeLoadingReview } from '@shared/recipeLoadingReview';
import { recipeLoadingIssues, recalculateRecipeLoadingCosts, recipeLoadingCost } from './recipeLoadingReview';

export function registerInventoryStage2Routes(app:Express){
 app.get('/api/inventory/recipe-loading-review',requireAuth,requirePermission('api:inventory:catalog'),requirePermission('api:inventory:cost'),async(_req,res)=>{
  if(!recipeLoadingReview.enabled)return res.status(404).json({error:'La ayuda temporal de carga inicial está deshabilitada'});
  try{res.set('Cache-Control','private, no-store').json(await recipeLoadingIssues());}catch{res.status(500).json({error:'No se pudo revisar la carga de recetas'});}
 });
 app.post('/api/inventory/recipe-loading-review/recalculate',requireAuth,requirePermission('api:inventory:catalog'),requirePermission('api:inventory:cost'),async(req,res)=>{
  if(!recipeLoadingReview.enabled)return res.status(404).json({error:'La ayuda temporal de carga inicial está deshabilitada'});
  try{const issues=await withDatabaseTransaction(async()=>{
   await db.execute(sql`SELECT pg_advisory_xact_lock(173410,4)`);
   await recalculateRecipeLoadingCosts(db);
   const pending=await recipeLoadingIssues(db);
   await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,description,details,timestamp) VALUES(${req.user!.id},'update','inventory','recipe_loading_review','Revisión temporal de costos de recetas',${JSON.stringify({pending:pending.length})},now())`);
   return pending;
  });res.json(issues);}catch(e:any){res.status(e.statusCode||500).json({error:e.message||'No se pudo recalcular la revisión'});}
 });
 app.post('/api/inventory/recipe-stock-preview',requireAuth,inventoryWritePermission,async(req,res)=>{try{
  const multiplier=Number(req.body.multiplier);if(!Number.isFinite(multiplier)||multiplier<=0)throw Object.assign(new Error('Cantidad de porciones inválida'),{statusCode:400});
  const recipe=await storage.getRecipe(String(req.body.recipeId));if(!recipe)throw Object.assign(new Error('Receta no encontrada'),{statusCode:404});
  const planned=await planIngredientsWithActualQuantities(id=>storage.getRecipe(id),recipe.ingredients.map(ingredient=>({ingredient,actualGrossQuantity:grossQuantityFor(ingredient,multiplier)})));
  const totals=new Map<string,number>();for(const line of planned){if(!line.itemId)throw Object.assign(new Error('Hay un insumo sin vincular con Inventario'),{statusCode:409});const item=await storage.getInventoryItem(line.itemId);if(!item || item.isActive!=='true')throw Object.assign(new Error('Artículo inexistente o inactivo'),{statusCode:409});const factor=await unitFactor(db,item.id,line.unit || item.unit,item.unit);totals.set(item.id,(totals.get(item.id)||0)+convertInventoryQuantity(line.quantity,factor));}
  res.json([...totals].map(([itemId,quantity])=>({itemId,quantity:quantity.toFixed(3),notes:''})));
 }catch(e:any){res.status(e.statusCode||500).json({error:e.message});}});

 app.post('/api/inventory/source-stock-reversals',requireAuth,inventoryWritePermission,async(req,res)=>{try{res.json(await reverseInventorySource(String(req.body.sourceType || ''),String(req.body.sourceId || ''),String(req.body.reason || ''),req.user!.id));}catch(e:any){res.status(e.statusCode||500).json({error:e.message});}});
 app.get('/api/inventory/items/:id/unit-conversions',requireAuth,async(req,res)=>{try{const r=await db.execute(sql`SELECT from_unit AS "fromUnit",factor::text FROM inventory_unit_conversions WHERE item_id=${req.params.id} ORDER BY from_unit`);res.json(r.rows);}catch{res.status(500).json({error:'No se pudieron consultar las equivalencias'});}});
 app.put('/api/inventory/items/:id/unit-conversions',requireAuth,inventoryWritePermission,async(req,res)=>{try{
  const lines=req.body.conversions;
  const result=await withDatabaseTransaction(async()=>{await db.execute(sql`SELECT pg_advisory_xact_lock(173410,4)`);const item=await db.execute(sql`SELECT unit FROM inventory_items WHERE id=${req.params.id} FOR UPDATE`);if(!item.rows.length)throw Object.assign(new Error('Artículo no encontrado'),{statusCode:404});
   validateInventoryConversions(lines,String(item.rows[0].unit));
   const before=await db.execute(sql`SELECT from_unit,factor FROM inventory_unit_conversions WHERE item_id=${req.params.id}`);
   await db.execute(sql`DELETE FROM inventory_unit_conversions WHERE item_id=${req.params.id}`);
   for(const l of lines)await db.execute(sql`INSERT INTO inventory_unit_conversions(item_id,from_unit,factor) VALUES(${req.params.id},${l.fromUnit},${String(l.factor)})`);
   const current=await storage.getInventoryItem(req.params.id);const review=await reviewInventoryRecipeCosts(db,req.params.id,Number(current?.costPrice || 0),!!current?.unitCorrectionPending || recipeLoadingReview.enabled);
   await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${req.user!.id},'update','inventory','unit_conversion',${req.params.id},'Equivalencias de unidades actualizadas',${JSON.stringify({before:before.rows,after:lines})},now())`);
   return review;
  });res.json({ok:true,...result});
 }catch(e:any){res.status(e.statusCode||500).json({error:e.message});}});
 app.post('/api/inventory/items/:id/recheck-recipe-costs',requireAuth,inventoryWritePermission,async(req,res)=>{try{
  const result=await withDatabaseTransaction(async()=>{
   await db.execute(sql`SELECT pg_advisory_xact_lock(173410,4)`);
   const item=await db.execute(sql`SELECT id,cost_price,unit_correction_pending FROM inventory_items WHERE id=${req.params.id} FOR UPDATE`);
   const current:any=item.rows[0];if(!current)throw Object.assign(new Error('Artículo no encontrado'),{statusCode:404});
   const review=await reviewInventoryRecipeCosts(db,current.id,Number(current.cost_price || 0),!!current.unit_correction_pending);
   await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${req.user!.id},'update','inventory','recipe_cost_review',${current.id},'Revisión de costos por unidades',${JSON.stringify(review)},now())`);
   return review;
  });res.json(result);
 }catch(e:any){res.status(e.statusCode||500).json({error:e.message});}});
 app.patch('/api/inventory/recipe-ingredients/:id/unit',requireAuth,inventoryWritePermission,async(req,res)=>{try{
  const input=z.object({unit:z.enum(INVENTORY_UNITS),quantity:z.string().regex(/^\d{1,7}(?:\.\d{1,3})?$/).refine(v=>Number(v)>0 && Number(v)<=9999999)}).strict().parse(req.body);
  const result=await withDatabaseTransaction(async()=>{
   await db.execute(sql`SELECT pg_advisory_xact_lock(173410,4)`);
   // Lock the inventory item before the ingredient row, like a cost cascade.
   // The shared recipe mutex prevents a concurrent ingredient relink.
   const existing:any=(await db.execute(sql`SELECT * FROM recipe_ingredients WHERE id=${req.params.id}`)).rows[0];
   if(!existing)throw Object.assign(new Error('Ingrediente no encontrado'),{statusCode:404});
   if(!existing.inventory_item_id && existing.sub_recipe_id && recipeLoadingReview.enabled){
    const [parent]=await db.select().from(recipes).where(eq(recipes.id,existing.recipe_id));
    if(!parent || parent.isActive==='false')throw Object.assign(new Error('Esta receta está inactiva; revisá su estado antes de corregirla'),{statusCode:409});
    const resolved=await recipeLoadingCost(db,{recipeId:existing.recipe_id,subRecipeId:existing.sub_recipe_id,ingredientName:existing.ingredient_name,merma:existing.merma,...input},{allowPendingCost:true});
    const ingredient=await storage.updateRecipeIngredient(req.params.id,{...input,unitCost:resolved.unitCost});
    await recalculateRecipeLoadingCosts(db,existing.sub_recipe_id);
    const issues=await recipeLoadingIssues(db);
    const pending=issues.filter(issue=>issue.ingredientId===existing.id);
    const review={unitCorrectionPending:pending.length>0,unitCorrectionNote:pending.map(issue=>issue.reason).join('; ')||null};
    await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${req.user!.id},'update','inventory','recipe_ingredient_unit',${req.params.id},'Corrección temporal de unidad de elaboración',${JSON.stringify({before:{unit:existing.unit,quantity:existing.quantity},after:input,review})},now())`);
    return {ingredient,...review};
   }
   if(!existing.inventory_item_id || existing.sub_recipe_id)throw Object.assign(new Error('Esta corrección requiere un ingrediente vinculado directamente con Inventario'),{statusCode:409});
   const item:any=(await db.execute(sql`SELECT * FROM inventory_items WHERE id=${existing.inventory_item_id} FOR UPDATE`)).rows[0];
   if(!item)throw Object.assign(new Error('El artículo del ingrediente ya no está disponible'),{statusCode:409});
   if(!inventoryUnitCorrectionWindow.enabled && !item?.unit_correction_pending)throw Object.assign(new Error('La corrección de unidades no está habilitada para este artículo'),{statusCode:409});
   const ingredient=await storage.updateRecipeIngredient(req.params.id,input);
   if(!ingredient)throw Object.assign(new Error('El ingrediente cambió durante la corrección. Actualizá la receta.'),{statusCode:409});
   const review=await reviewInventoryRecipeCosts(db,item.id,Number(item.cost_price || 0),!!item.unit_correction_pending || inventoryUnitCorrectionWindow.enabled);
   await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${req.user!.id},'update','inventory','recipe_ingredient_unit',${req.params.id},'Corrección de cantidad y unidad del ingrediente',${JSON.stringify({before:{unit:existing.unit,quantity:existing.quantity},after:input,review})},now())`);
   return {ingredient,...review};
  });res.json(result);
 }catch(e:any){res.status(e instanceof z.ZodError?400:e.statusCode||500).json({error:e instanceof z.ZodError?'Revisá la unidad y la cantidad (mayor que cero, hasta tres decimales).':e.message});}});
 app.get('/api/inventory/pending-consumptions',requireAuth,async(req,res)=>{try{const area=req.query.area;if(area && !['restaurant','spa'].includes(String(area)))return res.status(400).json({error:'Área inválida'});const filter=area==='restaurant'?sql`source_type='restaurant_order'`:area==='spa'?sql`source_type IN ('spa_account','spa_account_item')`:sql`true`;const r=await db.execute(sql`SELECT * FROM inventory_consumption_jobs WHERE status='pending' AND ${filter} ORDER BY created_at,id LIMIT 500`);const orderIds=r.rows.filter((j:any)=>j.source_type==='restaurant_order').map((j:any)=>String(j.source_id));
 const current=orderIds.length?(await db.execute(sql`SELECT DISTINCT oi.order_id,mi.id AS "menuItemId",mi.name,
 EXISTS(SELECT 1 FROM recipes r JOIN recipe_ingredients ri ON ri.recipe_id=r.id WHERE r.menu_item_id=mi.id AND COALESCE(r.is_base,false)=false AND r.is_active='true') AS "hasRecipe"
 FROM order_items oi JOIN menu_items mi ON mi.id=oi.menu_item_id WHERE oi.order_id IN (${sql.join(orderIds.map(id=>sql`${id}`),sql`,`)}) AND oi.status<>'cancelled' ORDER BY oi.order_id,mi.name`)).rows:[];
 res.json(r.rows.map((job:any)=>({...job,currentMenuItems:job.source_type==='restaurant_order'?current.filter((i:any)=>i.order_id===job.source_id).map(({order_id,...i}:any)=>i):undefined})));}catch{res.status(500).json({error:'No se pudieron consultar los consumos pendientes'});}});
 app.post('/api/inventory/pending-consumptions/:id/retry',requireAuth,inventoryWritePermission,async(req,res)=>{try{
  const result=await withDatabaseTransaction(async()=>{const r=await db.execute(sql`SELECT * FROM inventory_consumption_jobs WHERE id=${req.params.id} FOR UPDATE`);if(!r.rows.length)throw Object.assign(new Error('Consumo no encontrado'),{statusCode:404});const job:any=r.rows[0];
    if(job.status==='pending' && req.body.refreshRecipe===true){
      if(job.source_type!=='restaurant_order')throw Object.assign(new Error('Esta actualización solo corresponde a recetas de Restaurant'),{statusCode:400});
      const orderItems=await storage.getOrderItems(job.source_id);
      const menus=await Promise.all([...new Set(orderItems.map(i=>i.menuItemId))].map(id=>storage.getMenuItem(id)));
      const lines=await refreshPendingRestaurantStock(job.lines,orderItems,menus.filter((m):m is NonNullable<typeof m>=>!!m),items=>storage.planStockFromOrder(items));
      if(!lines.length)throw Object.assign(new Error('El pedido no conserva sus renglones; revisalo antes de consumir'),{statusCode:409});
      await db.execute(sql`UPDATE inventory_consumption_jobs SET lines=${JSON.stringify(lines)} WHERE id=${job.id}`);
      await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${req.user!.id},'update','inventory','pending_consumption',${job.id},'Consumo pendiente recalculado con la receta actual',${JSON.stringify({before:job.lines,after:lines})},now())`);
      job.lines=lines;
    }
    const result=await processConsumptionJob(db,job);
    await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${req.user!.id},'update','inventory','pending_consumption',${job.id},'Reintento de consumo',${JSON.stringify({status:result.status,warnings:result.warnings})},now())`);
    return result;});res.json(result);
 }catch(e:any){res.status(e.statusCode||500).json({error:e.message});}});
}
