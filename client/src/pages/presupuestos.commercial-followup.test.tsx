import { render, screen, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import { COMMERCIAL } from '@shared/commercialFollowup';
import PresupuestosPage from './presupuestos';

const access = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@/App', () => ({ useAuth: () => ({ user: { id: 'commercial-test' }, hasPermission: (key: string) => access.permissions.includes(key) }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
const quote = { id: 'quote-test', numero: 'P-PRUEBA', para: 'Consulta de prueba', estado: 'borrador', areaOrigen: 'grupos', fechaEmision: '2026-12-09', total: '1000' };
function mount() { return render(<QueryClientProvider client={queryClient}><PresupuestosPage /></QueryClientProvider>); }
beforeEach(() => {
 queryClient.clear();
 vi.stubGlobal('fetch', vi.fn(async (_url: unknown, options: RequestInit = {}) => {
  if (options.method && options.method !== 'GET') throw Error('Opening commercial access must not write a quote');
  return new Response(JSON.stringify(String(_url).includes('/api/presupuestos') ? [quote] : []), { status: 200 });
 }));
});
afterEach(() => vi.unstubAllGlobals());
describe('Seguimiento comercial desde Presupuestos', () => {
 it('abre la agenda general y conserva el presupuesto como origen al entrar desde una fila', async () => {
  access.permissions = [COMMERCIAL.view, COMMERCIAL.create, COMMERCIAL.manage];mount();
  expect(screen.getByRole('link', { name: 'Seguimiento comercial' })).toHaveAttribute('href', '/presupuestos/seguimiento');
  const row = await screen.findByTestId('row-presupuesto-quote-test');
  expect(within(row).getByRole('link', { name: 'Agregar seguimiento comercial' })).toHaveAttribute('href', '/presupuestos/seguimiento?sourceType=quote&sourceId=quote-test');
 });
 it('permite registrar una consulta sin habilitar la agenda completa a quien solo puede crear', async () => {
  access.permissions = [COMMERCIAL.create];mount();
  expect(screen.getByRole('link', { name: 'Seguimiento comercial' })).toHaveAttribute('href', '/presupuestos/seguimiento/nuevo');
  const row = await screen.findByTestId('row-presupuesto-quote-test');
  expect(within(row).getByRole('link', { name: 'Agregar seguimiento comercial' })).toHaveAttribute('href', '/presupuestos/seguimiento/nuevo?sourceType=quote&sourceId=quote-test');
 });
 it('conserva el listado sin exponer los accesos comerciales cuando falta el permiso', async () => {
  access.permissions = [];mount();await screen.findByTestId('row-presupuesto-quote-test');
  expect(screen.queryByRole('link', { name: 'Seguimiento comercial' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Agregar seguimiento comercial' })).not.toBeInTheDocument();
 });
});
