import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { InventoryButton } from "./inventory-access";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type StockItem = {
  id: string;
  name: string;
  unit: string;
  itemKind: string;
  isActive: string;
  costPrice?: string | null;
};
export function RestaurantDirectStock({
  item,
  inventoryItems,
  linkedItemId,
}: {
  item: { id: string; name: string };
  inventoryItems: StockItem[];
  linkedItemId?: string | null;
}) {
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState(linkedItemId || "");
  const { toast } = useToast(),
    cache = useQueryClient();
  const choices = inventoryItems.filter(
    (i) =>
      i.isActive !== "false" &&
      ["materia_prima", "venta_directa", "semielaborado"].includes(i.itemKind),
  );
  const stock = choices.find((i) => i.id === selected);
  const save = useMutation({
    mutationFn: async () =>
      apiRequest("PUT", `/api/restaurant/menu/items/${item.id}/direct-stock`, {
        inventoryItemId: selected,
      }),
    onSuccess: () => {
      cache.invalidateQueries({ queryKey: ["/api/restaurant/recipes"] });
      cache.invalidateQueries({
        queryKey: ["/api/inventory/pending-consumptions"],
      });
      setOpen(false);
      toast({
        title: "Venta directa vinculada",
        description:
          "Se aplicará a los nuevos consumos. Los pendientes anteriores se revisan en Inventario.",
      });
    },
    onError: (e: Error) =>
      toast({
        title: "No se pudo guardar el vínculo",
        description: e.message,
        variant: "destructive",
      }),
  });
  return (
    <>
      <InventoryButton
        permission="catalog"
        variant="outline"
        size="sm"
        onClick={() => {
          setSelected(linkedItemId || "");
          setSearch("");
          setOpen(true);
        }}
      >
        {linkedItemId ? "Editar vínculo" : "Vincular venta directa"}
      </InventoryButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Venta directa · {item.name}</DialogTitle>
            <DialogDescription>
              Para productos que se venden tal como se compran, por ejemplo una
              botella de agua. Cada venta consume una unidad del producto
              elegido.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor={`stock-search-${item.id}`}>
            Buscar producto de Inventario
          </Label>
          <Input
            id={`stock-search-${item.id}`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Label htmlFor={`stock-select-${item.id}`}>Producto vinculado</Label>
          <select
            className="w-full rounded-md border bg-background p-2"
            id={`stock-select-${item.id}`}
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">Elegir producto…</option>
            {choices
              .filter(
                (i) =>
                  i.id === selected ||
                  i.name
                    .toLocaleLowerCase()
                    .includes(search.toLocaleLowerCase()),
              )
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.unit}
                </option>
              ))}
          </select>
          {stock && (
            <p className="text-sm">
              Cada venta descontará <strong>1 {stock.unit}</strong> de{" "}
              <strong>{stock.name}</strong>. El costo se toma de ese producto.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Para copas, bochas o porciones, usá Receta e indicá la cantidad y
            equivalencia correspondientes. Guardar este vínculo no modifica
            existencias ni reintenta consumos anteriores.
          </p>
          <InventoryButton
            permission="catalog"
            disabled={!stock || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Guardando…" : "Guardar vínculo"}
          </InventoryButton>
        </DialogContent>
      </Dialog>
    </>
  );
}
