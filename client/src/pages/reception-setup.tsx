import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useXeniaInstallation } from '@/components/xenia-pms-context';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

const path = '/api/xenia/preparation/reception-cash';
type CashConfiguration = {areaLabel: string; shiftsPerDay: number};

function ReceptionCashForm({initial}: {initial: CashConfiguration | null}) {
  const [name, setName] = useState(initial?.areaLabel ?? '');
  const [shifts, setShifts] = useState(initial?.shiftsPerDay ?? 1);
  const {toast} = useToast();
  const save = useMutation({
    mutationFn: async () => (await apiRequest('PATCH', path, {areaLabel: name.trim(), shiftsPerDay: shifts})).json(),
    onSuccess: (value: CashConfiguration) => {
      queryClient.setQueryData([path], value);
      toast({title: 'Configuración de Caja guardada'});
    },
    onError: (error: Error) => toast({title: 'No se pudo guardar', description: error.message, variant: 'destructive'}),
  });
  const submit = (event: FormEvent) => {event.preventDefault(); save.mutate();};
  return <form onSubmit={submit} className="space-y-4 max-w-md">
    <div className="space-y-2">
      <Label htmlFor="reception-cash-name">Nombre de la Caja de recepción</Label>
      <Input id="reception-cash-name" required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="Por ejemplo: Recepción principal" />
    </div>
    <div className="space-y-2">
      <Label htmlFor="reception-shifts">Turnos por día</Label>
      <select id="reception-shifts" className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={shifts} onChange={event => setShifts(Number(event.target.value))}>
        {[1,2,3].map(value => <option key={value} value={value}>{value} {value === 1 ? 'turno' : 'turnos'}</option>)}
      </select>
    </div>
    <Button type="submit" disabled={!name.trim() || save.isPending}>{save.isPending ? 'Guardando…' : 'Guardar configuración'}</Button>
  </form>;
}

export default function ReceptionSetupPage() {
  const {data: installation} = useXeniaInstallation();
  const preparationOnly = ['commercial_setup','commercial_validation'].includes(installation?.mode??'');
  const cash = useQuery<CashConfiguration | null>({queryKey: [path], enabled: preparationOnly});
  if (!installation || !preparationOnly) return <p className="p-6">Esta pantalla corresponde a la preparación de un establecimiento.</p>;
  return <main className="p-4 md:p-6 space-y-6 max-w-4xl">
    <div>
      <h1 className="text-2xl font-bold">Preparar recepción</h1>
      <p className="text-muted-foreground mt-2">Definí la Caja y los conceptos de consumo de {installation.name}.</p>
      <p className="text-sm text-muted-foreground mt-1">{installation.mode==='commercial_validation' ? 'Prepará esta instalación de pruebas antes de validar reservas y Caja. Guardar la configuración no abre turnos ni registra movimientos.' : 'Guardar esta configuración no abre turnos ni registra movimientos. La operación del hotel se habilita en una etapa posterior.'}</p>
    </div>
    <Card>
      <CardHeader><CardTitle>Caja de recepción</CardTitle><CardDescription>Nombre y cantidad de turnos previstos para este establecimiento.</CardDescription></CardHeader>
      <CardContent>
        {cash.isLoading ? <p>Cargando configuración…</p> : cash.isError ? <div role="alert" className="space-y-2"><p>No se pudo leer la configuración.</p><Button variant="outline" onClick={() => void cash.refetch()}>Reintentar</Button></div> :
          <ReceptionCashForm key={JSON.stringify(cash.data)} initial={cash.data ?? null} />}
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>Conceptos de consumo</CardTitle><CardDescription>Prepará nombres, precios y categorías para los consumos que ofrecerá el hotel.</CardDescription></CardHeader>
      <CardContent><Button variant="outline" asChild><Link href="/rooms?setup=consumos">Configurar conceptos de consumo</Link></Button></CardContent>
    </Card>
  </main>;
}
