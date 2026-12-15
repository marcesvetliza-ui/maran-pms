import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import type { MaintenanceBlock } from "@shared/schema";
import { formatDisplayDate } from "@shared/date-display";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";

export function useHousekeepingBlocks(date: string, { enabled = true, includeUpcoming = false } = {}) {
  return useQuery<MaintenanceBlock[]>({
    queryKey: ["/api/maintenance/blocks", "housekeeping", date, includeUpcoming],
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/maintenance/blocks?from=${date}${includeUpcoming ? "" : `&to=${date}`}`);
      const blocks = await response.json();
      if (!Array.isArray(blocks)) throw new Error("No se pudieron consultar los bloqueos.");
      return blocks;
    },
    enabled,
    staleTime: 0,
    refetchInterval: 30000,
  });
}

export function HousekeepingBlockNotice({ blocks, roomNumber, date, onEdit }: {
  blocks: MaintenanceBlock[];
  roomNumber: string;
  date?: string;
  onEdit?: (block: MaintenanceBlock) => void;
}) {
  return <>{blocks.map(block => (
    <section key={block.id} aria-label={`Bloqueo de habitación ${roomNumber}`}
      className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 space-y-1">
      <p className="font-semibold flex items-center gap-1.5"><Lock className="h-3.5 w-3.5 shrink-0" />{date && block.blockFrom > date ? "Próximo bloqueo" : "Bloqueo por fechas"}</p>
      <p>{formatDisplayDate(block.blockFrom)} — {formatDisplayDate(block.blockTo)}</p>
      <p className="whitespace-pre-wrap break-words">{block.notes || "Sin motivo registrado"}</p>
      {onEdit && <Button size="sm" variant="outline" className="h-7 text-xs"
        aria-label={`Editar bloqueo de habitación ${roomNumber} del ${formatDisplayDate(block.blockFrom)} al ${formatDisplayDate(block.blockTo)}`}
        onClick={() => onEdit(block)}>Editar bloqueo</Button>}
    </section>
  ))}</>;
}
