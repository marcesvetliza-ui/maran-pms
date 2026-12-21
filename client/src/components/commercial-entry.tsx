import { Link } from "wouter";
import { useAuth } from "@/App";
import { XENIA_FOLLOWUP as COMMERCIAL, type CommercialLink } from "@shared/commercialFollowup";
import { Button } from "@/components/ui/button";
import { NotebookPen } from "lucide-react";
import { isXeniaPmsQa, useXeniaInstallation } from './xenia-pms-context';
export function CommercialEntry({
  type,
  id,
  compact = false,
}: {
  type: CommercialLink["type"];
  id: string;
  compact?: boolean;
}) {
  const { hasPermission } = useAuth();
  const { data: installation } = useXeniaInstallation();
  if (!isXeniaPmsQa || !installation?.capabilities?.commercialFollowup) return null;
  if (
    !hasPermission?.(COMMERCIAL.create) &&
    !(hasPermission?.(COMMERCIAL.view) && hasPermission?.(COMMERCIAL.manage))
  )
    return null;
  const root = hasPermission?.(COMMERCIAL.view)
    ? "/xenia/commercial-followup"
    : "/xenia/commercial-followup/new";
  return (
    <Link
      href={`${root}?sourceType=${type}&sourceId=${encodeURIComponent(id)}`}
    >
      <Button
        type="button"
        variant={compact ? "ghost" : "outline"}
        size={compact ? "icon" : "sm"}
        title="Agregar seguimiento comercial"
        aria-label="Agregar seguimiento comercial"
      >
        <NotebookPen className="h-4 w-4" />
        {!compact && <span className="ml-2">Seguimiento comercial</span>}
      </Button>
    </Link>
  );
}
