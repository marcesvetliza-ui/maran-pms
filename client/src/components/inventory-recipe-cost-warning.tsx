import {InventoryRecipeReviewButton} from './inventory-recipe-review';
type ReviewItem={id:string;name:string;unitCorrectionPending?:boolean;unitCorrectionNote?:string|null};
export function InventoryRecipeCostWarning({items}:{items:ReviewItem[]}) {
 const affected=items.filter(item=>item.unitCorrectionPending);
 if(!affected.length)return null;
 return <div role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
  <p className="font-semibold">Recetas pendientes de revisar por corrección de unidades</p>
  <p>Se guardó la nueva unidad de {affected.slice(0,5).map(item=>item.name).join(', ')}{affected.length>5?` y ${affected.length-5} artículos más`:''}. Sus recetas conservan los costos anteriores hasta completar la revisión y el recálculo.</p>
  <p>No hace falta borrar la receta. Corregí solo el ingrediente indicado o la equivalencia real de su artículo. Después, revisá y recalculá los costos.</p>
  {affected.slice(0,5).map(item=><div key={item.id} className="mt-2 space-y-1 border-t pt-2"><p className="font-medium">{item.name}</p>{item.unitCorrectionNote && <p>{item.unitCorrectionNote}</p>}<InventoryRecipeReviewButton itemId={item.id}/></div>)}
 </div>;
}
