import { render, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import PresupuestosPage from './presupuestos';
vi.mock('@/App', () => ({ useAuth: () => ({ user: { id: 'commercial-retired-test', role:'admin' }, hasPermission: () => true }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
const quote = { id: 'quote-test', numero: 'P-PRUEBA', para: 'Consulta de prueba', estado: 'borrador', areaOrigen: 'grupos', fechaEmision: '2026-12-09', total: '1000' };
beforeEach(() => {
 queryClient.clear();
 vi.stubGlobal('fetch', vi.fn(async (_url: unknown, options: RequestInit = {}) => {
  if (options.method && options.method !== 'GET') throw Error('Consultar presupuestos no debe modificar registros');
  return new Response(JSON.stringify(String(_url).includes('/api/presupuestos') ? [quote] : []), { status: 200 });
 }));
});
afterEach(() => {queryClient.clear();vi.unstubAllGlobals();});
it('conserva el presupuesto y sus acciones sin accesos ni consultas a seguimiento aun con todos los permisos anteriores', async () => {
 render(<QueryClientProvider client={queryClient}><PresupuestosPage /></QueryClientProvider>);
 expect(await screen.findByTestId('row-presupuesto-quote-test')).toHaveTextContent('P-PRUEBA');
 expect(screen.queryByRole('link', { name: /seguimiento comercial/i })).not.toBeInTheDocument();
 expect(vi.mocked(fetch).mock.calls.some(([url])=>String(url).includes('/commercial-followup'))).toBe(false);
});
