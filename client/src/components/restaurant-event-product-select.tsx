import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "./ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandItem,
} from "./ui/command";

export type RestaurantEventProduct = {
  id: string;
  name: string;
  isActive?: string;
  isAvailable?: string;
};
const searchable = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim();

export function RestaurantEventProductSelect({
  id,
  items,
  value,
  onChange,
}: {
  id?: string;
  items: RestaurantEventProduct[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const selected = items.find((item) => item.id === value);
  const filtered = items.filter(
    (item) =>
      item.isActive !== "false" &&
      item.isAvailable !== "false" &&
      searchable(item.name).includes(searchable(search)),
  );
  return (
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-label="Producto"
          aria-expanded={open}
          className="h-10 w-full justify-between rounded-xl font-normal"
        >
          <span className="truncate">
            {selected?.name || "Escribir para buscar un plato o bebida…"}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] p-0"
      >
        <Command shouldFilter={false}>
          <CommandInput
            aria-label="Buscar plato o bebida"
            placeholder="Escribí el nombre del plato o bebida…"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList className="max-h-60">
            <CommandEmpty>No hay platos o bebidas que coincidan.</CommandEmpty>
            {filtered.map((item) => (
              <CommandItem
                key={item.id}
                value={item.id}
                onSelect={() => {
                  onChange(item.id);
                  setOpen(false);
                  setSearch("");
                }}
              >
                <Check
                  className={`mr-2 h-4 w-4 shrink-0 ${item.id === value ? "opacity-100" : "opacity-0"}`}
                />
                {item.name}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
