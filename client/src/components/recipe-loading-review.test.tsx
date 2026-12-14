import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { recipeLoadingReview } from '@shared/recipeLoadingReview';
const state=vi.hoisted(()=>({allowed:true,api:vi.fn(),invalidate:vi.fn(),set:vi.fn()}));
vi.mock('@/App',()=>({useAuth:()=>({hasPermission:()=>state.allowed})}));
vi.mock('@/lib/queryClient',()=>({apiRequest:state.api,queryClient:{invalidateQueries:state.invalidate,setQueryData:state.set},parseApiErrorPayload:()=>null}));
import {RecipeLoadingReview} from './recipe-loading-review';
const issues=[{recipeId:'ravioles',recipeName:'Ravioles',recipeActive:true,ingredientId:'sauce',ingredientName:'Salsa panna',quantity:'0.2',inventoryItemId:null,subRecipeId:'panna',sourceName:'Salsa panna',sourceType:'elaboracion',fromUnit:'kg',toUnit:'L',reason:'Falta equivalencia: kg → L',guidance:'Corregí el uso de la salsa; no la leche.'},{recipeId:'old',recipeName:'Carne picada',recipeActive:false,ingredientId:'archived',ingredientName:'Carne',quantity:'1',sourceName:'Preparación anterior',sourceType:'preparacion',fromUnit:'kg',toUnit:'kg',reason:'Origen inactivo',guidance:'Buscá en Inactivos.'}];
beforeEach(()=>{state.allowed=true;recipeLoadingReview.enabled=true;state.api.mockResolvedValue({json:async()=>[]});state.invalidate.mockResolvedValue(undefined);});
afterEach(()=>{recipeLoadingReview.enabled=true;});
function mount(){const query=vi.fn(async()=>issues);const client=new QueryClient({defaultOptions:{queries:{retry:false,queryFn:query}}});render(<QueryClientProvider client={client}><RecipeLoadingReview items={[]}/></QueryClientProvider>);return query;}
it('keeps temporary help collapsed and never reads or recalculates until requested',async()=>{
 const query=mount();
 expect(screen.getByTestId('recipe-loading-assistance')).not.toHaveAttribute('open');
 expect(screen.getByRole('button',{name:'Revisar recetas'})).not.toBeVisible();
 expect(query).not.toHaveBeenCalled();expect(state.api).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('Carga inicial · Ayudas temporales'));
 fireEvent.click(screen.getByRole('button',{name:'Revisar recetas'}));
 await screen.findByText('Ravioles · Activa');
 expect(screen.getByText('Carne picada · Inactiva / archivada')).toBeInTheDocument();
 expect(screen.getByText(/Origen: Salsa panna/)).toHaveTextContent('elaboracion · L');
 expect(state.api).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('Buscar receta, ingrediente u origen'),{target:{value:'carne'}});
 expect(screen.queryByText('Ravioles · Activa')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Recalcular costos y revisar'}));
 await waitFor(()=>expect(state.api).toHaveBeenCalledWith('POST','/api/inventory/recipe-loading-review/recalculate',{}));
});
it('hides all new temporary controls when retired or without catalogue access',()=>{
 recipeLoadingReview.enabled=false;mount();expect(screen.queryByTestId('recipe-loading-assistance')).toBeNull();
});
it('does not expose the review to a user without catalogue permissions',()=>{
 state.allowed=false;mount();expect(screen.queryByTestId('recipe-loading-assistance')).toBeNull();
});
