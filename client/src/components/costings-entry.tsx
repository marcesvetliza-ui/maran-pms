import { Link } from "wouter";
import { Calculator } from "lucide-react";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { COSTINGS } from "@shared/costings";
export function CostingsEntry({ catalog = false }: { catalog?: boolean }) {
  const { hasPermission } = useAuth();
  if (
    !hasPermission?.(COSTINGS.view) ||
    (catalog && !hasPermission?.(COSTINGS.catalog))
  )
    return null;
  return (
    <Button asChild variant="outline" data-testid="button-costings">
      <Link
        href={
          catalog ? "/presupuestos/costeos/catalogo" : "/presupuestos/costeos"
        }
      >
        <Calculator className="h-4 w-4 mr-2" />
        {catalog ? "Catálogo de costeo" : "Costeador"}
      </Link>
    </Button>
  );
}
