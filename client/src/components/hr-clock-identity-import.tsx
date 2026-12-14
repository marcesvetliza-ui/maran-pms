import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";

type Person = { id: string; name: string; fileNumber: string };
type Identity = { code: string; employeeId: string };
type Link = { code: string; person: Person };

export function HrClockIdentityImport({ sourceId, people, disabled, onRunningChange }: {
  sourceId: string;
  people: Person[];
  disabled: boolean;
  onRunningChange: (running: boolean) => void;
}) {
  const query = useQueryClient();
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState<Link[]>([]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [running, setRunning] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const mounted = useRef(true);
  const saving = useRef(false);
  const revision = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; revision.current++; }; }, []);
  const path = `/api/hr/clock-sources/${encodeURIComponent(sourceId)}/identities`;

  async function review(file: File | undefined) {
    const request = ++revision.current;
    setLinks([]); setError(""); setProgress("");
    if (!file) return;
    setReviewing(true);
    try {
      if (!file.name.toLowerCase().endsWith(".csv") || file.size > 512_000) throw Error("Elegí un CSV de hasta 512 KB.");
      const text = await file.text();
      const { read, utils } = await import("xlsx");
      const book = read(text.replace(/^\uFEFF/, ""), { type: "string", raw: true });
      const rows = utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1, raw: true, defval: "", blankrows: false });
      const header = rows.shift()?.map(v => String(v).trim()) || [];
      if (new Set(header).size !== header.length) throw Error("El archivo tiene columnas repetidas.");
      const codeColumn = header.indexOf("codigo_fichador"), legajoColumn = header.indexOf("legajo_pms");
      if (codeColumn < 0 || legajoColumn < 0) throw Error("El CSV debe incluir codigo_fichador y legajo_pms.");
      if (!rows.length || rows.length > 1000) throw Error("Revisá entre 1 y 1000 códigos por archivo.");
      const seen = new Set<string>();
      const result = rows.map((row, index) => {
        if (row.length !== header.length) throw Error(`Fila ${index + 2}: cantidad de columnas incorrecta.`);
        const code = String(row[codeColumn]).trim(), fileNumber = String(row[legajoColumn]).trim().toUpperCase();
        if (!code || code.length > 80 || !fileNumber || fileNumber.length > 40) throw Error(`Fila ${index + 2}: completá código y legajo.`);
        if (seen.has(code)) throw Error(`Fila ${index + 2}: código de fichador repetido.`);
        seen.add(code);
        const matches = people.filter(p => p.fileNumber.toUpperCase() === fileNumber);
        if (matches.length !== 1) throw Error(`Fila ${index + 2}: el legajo no se encuentra de forma única en el padrón disponible.`);
        return { code, person: matches[0] };
      });
      if (mounted.current && request === revision.current) setLinks(result);
    } catch (e) {
      if (mounted.current && request === revision.current) setError(parseApiError(e));
    } finally {
      if (mounted.current && request === revision.current) setReviewing(false);
    }
  }

  async function save() {
    if (!links.length || disabled || saving.current || reviewing) return;
    saving.current = true;
    setRunning(true); onRunningChange(true); setError(""); setProgress("");
    let completed = 0;
    try {
      // Re-read existing identities before the first write. Bulk import never
      // changes a code that is already linked to a different employee.
      const response = await apiRequest("GET", path);
      const identities: Identity[] = await response.json();
      if (!Array.isArray(identities)) throw Error("No se pudieron revisar los vínculos existentes.");
      const existing = new Map(identities.map(i => [i.code, i.employeeId]));
      if (links.some(link => existing.has(link.code) && existing.get(link.code) !== link.person.id)) {
        throw Error("Un código ya está vinculado a otro legajo. Revisá ese vínculo individualmente; no se guardó esta carga.");
      }
      for (const link of links) {
        if (!mounted.current) break;
        if (existing.get(link.code) !== link.person.id) {
          await apiRequest("PUT", path, { code: link.code, employeeId: link.person.id, expectedEmployeeId: null });
        }
        completed++;
        if (mounted.current) setProgress(`${completed} de ${links.length} vínculos confirmados.`);
      }
      if (mounted.current && completed === links.length) setLinks([]);
    } catch (e) {
      if (mounted.current) {
        setProgress(`${completed} de ${links.length} vínculos confirmados. Se conservan los ya guardados; podés reintentar los pendientes.`);
        setError(parseApiError(e));
      }
    } finally {
      saving.current = false;
      void query.invalidateQueries({ queryKey: ["hr", `/clock-sources/${sourceId}/identities`] });
      onRunningChange(false);
      if (mounted.current) setRunning(false);
    }
  }

  return <section className="my-3 rounded-lg border bg-muted/20 p-3 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="text-sm font-medium">Vincular códigos por planilla</p><p className="text-xs text-muted-foreground">Usá código del fichador y número de legajo. Revisá las personas antes de confirmar.</p></div>
      <Button type="button" variant="outline" size="sm" disabled={disabled || running || reviewing} onClick={() => { revision.current++; setOpen(!open); setLinks([]); setError(""); setProgress(""); }}>{open ? "Cerrar carga de códigos" : "Cargar CSV de códigos"}</Button>
    </div>
    {open && <>
      <label className="grid gap-1 text-sm">Planilla de códigos y legajos
        <input type="file" accept=".csv" disabled={disabled || running || reviewing} onChange={e => void review(e.target.files?.[0])} />
      </label>
      <p className="text-xs text-muted-foreground">Columnas requeridas: codigo_fichador y legajo_pms. La carga vincula personas existentes; no crea legajos ni importa fichadas.</p>
      {reviewing && <p role="status" className="text-sm">Revisando planilla…</p>}
      {!!links.length && <>
        <p className="text-sm font-medium">{links.length} vínculos para revisar</p>
        <div className="max-h-64 overflow-auto rounded-md border">
          <table className="w-full text-sm"><thead className="sticky top-0 bg-muted"><tr><th className="p-2 text-left">Código fichador</th><th className="p-2 text-left">Legajo</th><th className="p-2 text-left">Colaborador</th></tr></thead>
            <tbody>{links.map(link => <tr key={link.code} className="border-t"><td className="p-2 font-mono">{link.code}</td><td className="p-2">{link.person.fileNumber}</td><td className="p-2">{link.person.name}</td></tr>)}</tbody></table>
        </div>
        <Button type="button" size="sm" disabled={disabled || running || reviewing} onClick={() => void save()}>{running ? "Guardando vínculos…" : `Confirmar ${links.length} vínculos`}</Button>
      </>}
      {progress && <p role="status" className="text-sm">{progress}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </>}
  </section>;
}
