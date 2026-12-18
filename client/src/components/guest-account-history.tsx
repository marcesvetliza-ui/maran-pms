import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { AccountMovementReference } from "./account-movement-reference";
import { cleanAccountMovementDescription } from "@/lib/account-movement-display";
import { fmtMoney } from "@/lib/utils";
import { formatDisplayDate } from "@shared/date-display";
import type { AccountMovementWithReservation } from "@shared/account-movement-reference";

export function GuestAccountHistory({ guestId, open }: { guestId: string; open: boolean }) {
  const [visible, setVisible] = useState(false);
  const account = useQuery<{ movements: AccountMovementWithReservation[]; balance: number }>({
    queryKey: ["/api/guests", guestId, "account"],
    enabled: open && visible,
    staleTime: 0,
    queryFn: async () => {
      const response = await fetch(`/api/guests/${encodeURIComponent(guestId)}/account`, { credentials: "include" });
      if (!response.ok) throw new Error("No se pudo consultar la cuenta corriente.");
      const data = await response.json();
      if (!Array.isArray(data.movements) || !Number.isFinite(Number(data.balance))) throw new Error("Cuenta corriente incompleta.");
      return data;
    },
  });
  return <section className="rounded border p-3 space-y-3" aria-label="Historial de cuenta corriente del huésped">
    <Button type="button" size="sm" variant="outline" aria-expanded={visible} onClick={() => setVisible(!visible)}>
      {visible ? "Ocultar movimientos de cuenta corriente" : "Ver movimientos de cuenta corriente"}
    </Button>
    {visible && <>
      <p className="text-xs text-muted-foreground">El historial se conserva aunque el saldo quede en cero. Esta es la cuenta del huésped; los cargos de una empresa se consultan en su propia cuenta.</p>
      {account.isPending && <p role="status">Consultando movimientos…</p>}
      {account.isError && <p role="alert">No se pudo consultar la cuenta corriente.</p>}
      <Button type="button" size="sm" variant="outline" disabled={account.isFetching} onClick={() => void account.refetch()}>Actualizar movimientos</Button>
      {account.isSuccess && <>
        <p className="font-medium">Saldo de cuenta corriente del huésped: ${fmtMoney(account.data.balance)}</p>
        {account.data.movements.length === 0 ? <p>No hay movimientos registrados.</p> : <div className="max-h-64 overflow-y-auto space-y-2">
          {account.data.movements.map(movement => <div key={movement.id} className={`rounded border p-2 text-xs space-y-1${movement.voided ? " opacity-60" : ""}`}>
            <div className="flex flex-wrap justify-between gap-2"><span>{formatDisplayDate(movement.date)}{movement.voided ? " · Anulado" : ""}</span><strong>${fmtMoney(movement.amount)}</strong></div>
            <p>{cleanAccountMovementDescription(movement.description)}</p>
            <AccountMovementReference movement={movement} />
            {movement.invoiceDisplay && <a className="underline" href={`/api/billing/invoices/${movement.invoiceDisplay.id}/pdf`} target="_blank" rel="noreferrer">Ver comprobante vinculado</a>}
          </div>)}
        </div>}
      </>}
    </>}
  </section>;
}
