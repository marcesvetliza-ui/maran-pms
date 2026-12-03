import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  GROUP_RETENTION_LABELS,
  type GroupRetentionInput,
  type GroupRetentionType,
} from "@shared/groupRetentions";

export function GroupPaymentRetentions({
  value,
  onChange,
  rowIndex,
  netAmount,
}: {
  value: GroupRetentionInput[];
  onChange: (items: GroupRetentionInput[]) => void;
  rowIndex: number;
  netAmount: number;
}) {
  const total = value.reduce((sum, item) => sum + (Number(item.monto) || 0), 0);
  const money = (amount: number) =>
    amount.toLocaleString("es-AR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        {value.length > 0 && (
          <span className="text-xs font-medium">Retenciones</span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 text-xs gap-1"
          disabled={value.length >= 30}
          data-testid={`button-group-add-retencion-${rowIndex}`}
          aria-label={`Agregar retención al medio ${rowIndex + 1}`}
          onClick={() => onChange([...value, { tipo: "iibb", monto: "" }])}
        >
          <Plus className="h-3 w-3" /> Agregar retención
        </Button>
      </div>
      {value.map((item, index) => (
        <div
          key={index}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-center bg-muted/20 rounded p-2"
        >
          <Select
            value={item.tipo}
            onValueChange={(tipo) =>
              onChange(
                value.map((r, i) =>
                  i === index ? { ...r, tipo: tipo as GroupRetentionType } : r,
                ),
              )
            }
          >
            <SelectTrigger
              className="h-8 text-xs"
              aria-label={`Tipo de retención ${index + 1} del medio ${rowIndex + 1}`}
              data-testid={`select-group-retencion-tipo-${rowIndex}${index ? `-${index}` : ""}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(GROUP_RETENTION_LABELS).map(([tipo, label]) => (
                <SelectItem key={tipo} value={tipo}>
                  Retención {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            type="number"
            step="0.01"
            min="0.01"
            placeholder="Monto retenido"
            className="h-8 text-xs"
            value={item.monto}
            aria-label={`Monto de retención ${index + 1} del medio ${rowIndex + 1}`}
            data-testid={`input-group-retencion-monto-${rowIndex}${index ? `-${index}` : ""}`}
            onChange={(event) =>
              onChange(
                value.map((r, i) =>
                  i === index ? { ...r, monto: event.target.value } : r,
                ),
              )
            }
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-destructive/70"
            aria-label={`Quitar retención ${index + 1} del medio ${rowIndex + 1}`}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
      {value.length > 0 && (
        <p className="text-[11px] text-muted-foreground">
          Neto {money(netAmount)} + Retenciones {money(total)} = Cubre{" "}
          {money(netAmount + total)}
        </p>
      )}
    </div>
  );
}
