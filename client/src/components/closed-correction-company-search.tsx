import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { Company } from "@shared/schema";

/** Looks up fiscal data only; it never creates a company or moves a debt. */
export function ClosedCorrectionCompanySearch({
  disabled,
  onSelect,
}: {
  disabled: boolean;
  onSelect: (company: Company) => void;
}) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const trimmed = search.trim();
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(trimmed), 300);
    return () => clearTimeout(timer);
  }, [trimmed]);
  const query = useQuery<Company[]>({
    queryKey: ["/api/companies/search", debouncedSearch],
    enabled: !disabled && debouncedSearch.length >= 2,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `/api/companies/search?q=${encodeURIComponent(debouncedSearch)}`,
        { credentials: "include", signal },
      );
      if (!response.ok) throw new Error("No se pudieron buscar las empresas.");
      const companies = await response.json();
      if (!Array.isArray(companies)) throw new Error("Respuesta de empresas inválida.");
      return companies;
    },
  });
  const showResults = !disabled && trimmed.length >= 2 && trimmed === debouncedSearch;
  return (
    <div className="space-y-2 rounded border p-3 text-sm">
      <label className="grid gap-1">
        Buscar empresa para la nueva factura
        <input
          aria-label="Buscar empresa para la nueva factura"
          className="min-w-0 w-full rounded border p-2 bg-background"
          placeholder="Razón social, nombre comercial o CUIT"
          value={search}
          disabled={disabled}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <p className="text-muted-foreground">
        Completa los datos fiscales. La condición de venta y la cuenta corriente
        se eligen y confirman más abajo.
      </p>
      {showResults && query.isFetching && <p role="status">Buscando empresas…</p>}
      {showResults && query.isError && (
        <p role="alert">No se pudieron buscar las empresas. Podés completar los datos fiscales manualmente.</p>
      )}
      {showResults && !query.isError && !query.isFetching && query.data?.length === 0 && (
        <p>No se encontraron empresas.</p>
      )}
      {showResults && !query.isError && !query.isFetching && !!query.data?.length && (
        <ul className="max-h-48 overflow-y-auto space-y-1" aria-label="Empresas encontradas">
          {query.data.map((company) => (
            <li key={company.id}>
              <Button
                type="button"
                variant="outline"
                className="h-auto w-full whitespace-normal justify-start text-left"
                onClick={() => {
                  onSelect(company);
                  setSearch("");
                }}
              >
                {company.razonSocial || company.nombreFantasia} · CUIT {company.cuilCuit}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
