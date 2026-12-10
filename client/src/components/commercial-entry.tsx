import { Link } from "wouter";
import { useAuth } from "@/App";
import { COMMERCIAL, type CommercialLink } from "@shared/commercialFollowup";
import { Button } from "@/components/ui/button";
import { NotebookPen } from "lucide-react";

export function CommercialEntry({ type, id, compact = false }: {
  type: CommercialLink["type"];
  id: string;
  compact?: boolean;
}) {
  const { hasPermission } = useAuth();
  if (!hasPermission?.(COMMERCIAL.create) && !(hasPermission?.(COMMERCIAL.view) && hasPermission?.(COMMERCIAL.manage))) return null;
  const root = hasPermission?.(COMMERCIAL.view) ? "/presupuestos/seguimiento" : "/presupuestos/seguimiento/nuevo";
  return <Button asChild variant={compact ? "ghost" : "outline"} size={compact ? "icon" : "sm"}
    title="Agregar seguimiento comercial" aria-label="Agregar seguimiento comercial">
    <Link href={`${root}?sourceType=${type}&sourceId=${encodeURIComponent(id)}`}>
      <NotebookPen className="h-4 w-4" />
      {!compact && <span className="ml-2">Seguimiento comercial</span>}
    </Link>
  </Button>;
}

export function CommercialWorkspaceEntry() {
  const { hasPermission } = useAuth();
  const canView = hasPermission?.(COMMERCIAL.view);
  if (!canView && !hasPermission?.(COMMERCIAL.create)) return null;
  return <Button asChild variant="outline" data-testid="button-commercial-followup">
    <Link href={canView ? "/presupuestos/seguimiento" : "/presupuestos/seguimiento/nuevo"}>
      <NotebookPen className="h-4 w-4 mr-2" />Seguimiento comercial
    </Link>
  </Button>;
}
