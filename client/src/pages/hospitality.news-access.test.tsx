import { render, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import { NEWS } from '@shared/internalNews';
import { HOSPITALITY_GIFTS_PERMISSION } from '@shared/hospitalityGifts';
const access=vi.hoisted(()=>new Set<string>());
vi.mock('@/App',()=>({useAuth:()=>({user:{id:'area-user',role:'restaurant'},hasPermission:(key:string)=>access.has(key)})}));
vi.mock('@/components/internal-news',()=>({InternalNews:()=> <div>Novedades de mis áreas</div>}));
vi.mock('@/components/hospitality-gifts',()=>({HospitalityGifts:()=> <div>Presentes autorizados</div>}));
import Hospitality from './hospitality';
beforeEach(()=>{queryClient.clear();access.clear();vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('Restricted landing must not load the hospitality dashboard');}));});
afterEach(()=>vi.unstubAllGlobals());
function mount(){render(<QueryClientProvider client={queryClient}><Hospitality/></QueryClientProvider>);}
it('el acceso a novedades de un sector no abre el resto de Hospitalidad',()=>{access.add(NEWS.view);mount();expect(screen.getByText('Novedades de mis áreas')).toBeInTheDocument();expect(screen.queryByRole('tab',{name:'Dashboard'})).not.toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();});
it('conserva el acceso exclusivo a Presentes sin abrir el dashboard',()=>{access.add(HOSPITALITY_GIFTS_PERMISSION);mount();expect(screen.getByText('Presentes autorizados')).toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();});
it('rechaza el acceso al módulo cuando faltan todos sus permisos',()=>{mount();expect(screen.getByText('No tenés acceso a Hospitalidad.')).toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();});
