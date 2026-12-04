import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { apiRequest, handleSessionExpired } from "@/lib/queryClient";
import { assertSessionWriteAllowed } from "@/lib/session-write-guard";
import { formatDisplayDateTime } from "@shared/date-display";
import {
  HR_ATTACHMENT_MAX_BYTES,
  type HrAttachment,
} from "@shared/hr-attachments";

export type AttachmentTarget = {
  id: string;
  kind: "submission" | "note";
  label: string;
  confidential: boolean;
};
type Props = {
  employeeId: string;
  edit: boolean;
  confidential: boolean;
  busy: boolean;
  targets: AttachmentTarget[];
};
const control =
  "min-w-0 w-full rounded-md border border-input bg-background p-2 text-sm";
async function checked(response: Response) {
  if (response.status === 401) handleSessionExpired();
  if (!response.ok) {
    let message = "No se pudo completar la operación del archivo";
    try {
      message = (await response.json()).message || message;
    } catch {}
    throw Error(message);
  }
  return response;
}
export function HrAttachments(props: Props) {
  const { user } = useAuth();
  return (
    <AttachmentPanel
      key={user?.id + ":" + props.employeeId}
      {...props}
      userId={user?.id ?? ""}
    />
  );
}
function AttachmentPanel({
  employeeId,
  edit,
  confidential,
  busy,
  targets,
  userId,
}: Props & { userId: string }) {
  const client = useQueryClient(),
    root = "/api/hr/employees/" + employeeId + "/attachments";
  const [file, setFile] = useState<File | null>(null),
    [target, setTarget] = useState(""),
    [privateFile, setPrivateFile] = useState(true);
  const [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const attempt = useRef<{ key: string; requestId: string } | null>(null),
    picker = useRef<HTMLInputElement>(null),
    abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const query = useQuery<HrAttachment[]>({
    queryKey: ["hr", "attachments", userId, employeeId, confidential],
    enabled: !!userId,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await checked(
          await fetch(root, {
            signal,
            credentials: "include",
            cache: "no-store",
          }),
        )
      ).json(),
  });
  const selected = targets.find((t) => t.kind + ":" + t.id === target);
  const invalidTarget = !!target && !selected;
  const effectivePrivate = privateFile || !!selected?.confidential;
  const disabled = busy || pending || query.isError || query.isPending;
  async function refresh() {
    await client.invalidateQueries({ queryKey: ["hr"] });
  }
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || disabled) return;
    setError("");
    setSuccess("");
    if (!file.size || file.size > HR_ATTACHMENT_MAX_BYTES) {
      setError("Elegí un archivo con contenido de hasta 5 MB");
      return;
    }
    if (invalidTarget) {
      setError(
        "La vinculación cambió. Elegí nuevamente dónde guardar el archivo",
      );
      return;
    }
    if (effectivePrivate && !confidential) {
      setError(
        "Para adjuntar información confidencial necesitás ese permiso. Un documento general será visible a quienes acceden a este legajo",
      );
      return;
    }
    const metadata = {
      name: file.name,
      confidential: effectivePrivate,
      submissionId: selected?.kind === "submission" ? selected.id : null,
      noteId: selected?.kind === "note" ? selected.id : null,
    };
    const key = JSON.stringify({
      ...metadata,
      size: file.size,
      lastModified: file.lastModified,
    });
    if (attempt.current?.key !== key)
      attempt.current = { key, requestId: crypto.randomUUID() };
    const requestId = attempt.current.requestId;
    abort.current = new AbortController();
    setPending(true);
    try {
      assertSessionWriteAllowed("POST");
      await checked(
        await fetch(root, {
          method: "POST",
          credentials: "include",
          signal: abort.current.signal,
          headers: {
            "Content-Type": "application/octet-stream",
            "X-HR-Attachment": encodeURIComponent(
              JSON.stringify({ ...metadata, requestId }),
            ),
          },
          body: file,
        }),
      );
      setFile(null);
      attempt.current = null;
      if (picker.current) picker.current.value = "";
      setSuccess("Archivo guardado en el legajo");
      await refresh();
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function download(row: HrAttachment) {
    if (pending) return;
    setError("");
    setSuccess("");
    setPending(true);
    abort.current = new AbortController();
    try {
      const response = await checked(
        await fetch(root + "/" + row.id + "/download", {
          credentials: "include",
          cache: "no-store",
          signal: abort.current.signal,
        }),
      );
      const url = URL.createObjectURL(await response.blob()),
        link = document.createElement("a");
      link.href = url;
      link.download = row.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function retire(event: FormEvent<HTMLFormElement>, row: HrAttachment) {
    event.preventDefault();
    if (disabled) return;
    const reason = String(
      new FormData(event.currentTarget).get("reason") ?? "",
    );
    setError("");
    setSuccess("");
    setPending(true);
    try {
      await apiRequest("POST", root + "/" + row.id + "/retire", { reason });
      setSuccess("Archivo archivado. Se conserva su historial");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <section
      className="grid min-w-0 gap-3 rounded-md border p-3"
      aria-label="Archivos del legajo"
    >
      <h3 className="font-medium">Archivos del legajo</h3>
      <p className="text-sm text-muted-foreground">
        PDF, JPG o PNG de hasta 5 MB. Los archivos son opcionales; no reemplazan
        el registro de presentación ni cambian su vencimiento. Las descargas
        quedan registradas.
      </p>
      {query.isPending && <p role="status">Consultando archivos…</p>}
      {query.isError && (
        <div role="alert">
          <p>No se pudieron consultar los archivos.</p>
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>
            Reintentar consulta
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="text-sm">
          {success}
        </p>
      )}
      {edit && (
        <form className="grid min-w-0 gap-3" onSubmit={upload}>
          <label className="grid min-w-0 gap-1 text-sm">
            Archivo
            <input
              ref={picker}
              className={control}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              required
              disabled={disabled}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                attempt.current = null;
                setError("");
                setSuccess("");
              }}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            Vinculación (opcional)
            <select
              className={control}
              value={target}
              disabled={disabled}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">Legajo general</option>
              {targets.map((t) => (
                <option key={t.kind + ":" + t.id} value={t.kind + ":" + t.id}>
                  {t.label}
                  {t.confidential ? " · Confidencial" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={effectivePrivate}
              disabled={disabled || !!selected?.confidential}
              onChange={(e) => setPrivateFile(e.target.checked)}
            />
            Confidencial: sólo con acceso a información confidencial y al legajo
          </label>
          {!effectivePrivate && (
            <p className="text-sm text-muted-foreground">
              Documento general: quienes tengan acceso al legajo podrán
              descargarlo. No uses esta opción para información médica o
              personal reservada.
            </p>
          )}
          {effectivePrivate && !confidential && (
            <p className="text-sm">
              Tu rol no permite cargar archivos confidenciales.
            </p>
          )}
          <Button
            type="submit"
            className="justify-self-start"
            disabled={
              disabled ||
              !file ||
              invalidTarget ||
              (effectivePrivate && !confidential)
            }
          >
            {pending ? "Procesando…" : "Adjuntar archivo"}
          </Button>
        </form>
      )}
      {!query.isError && query.data?.length === 0 && (
        <p className="text-sm">Sin archivos visibles en este legajo.</p>
      )}
      {!query.isError &&
        query.data?.map((row) => (
          <article
            key={row.id}
            className="grid min-w-0 gap-2 rounded-md border p-3 text-sm"
          >
            <p className="break-all font-medium">{row.name}</p>
            <p>
              {(row.byteSize / 1024).toLocaleString("es-AR", {
                maximumFractionDigits: 0,
              })}{" "}
              KB · {row.confidential ? "Confidencial" : "General"} ·{" "}
              {formatDisplayDateTime(row.createdAt)} · {row.createdBy}
            </p>
            <p className="break-words">
              {targets.find((t) => t.id === (row.submissionId ?? row.noteId))
                ?.label ??
                (row.submissionId || row.noteId
                  ? "Vinculado a un registro del legajo"
                  : "Legajo general")}
            </p>
            {row.retiredAt ? (
              <p className="break-words">
                Archivado {formatDisplayDateTime(row.retiredAt)} ·{" "}
                {row.retireReason}
              </p>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  disabled={pending}
                  onClick={() => download(row)}
                >
                  Descargar {row.name}
                </Button>
                {edit && (
                  <details>
                    <summary className="cursor-pointer">
                      Archivar archivo
                    </summary>
                    <form
                      className="mt-2 grid gap-2"
                      onSubmit={(e) => retire(e, row)}
                    >
                      <label className="grid gap-1">
                        Motivo de archivo
                        <input
                          className={control}
                          name="reason"
                          minLength={3}
                          maxLength={500}
                          required
                          disabled={disabled}
                        />
                      </label>
                      <Button
                        type="submit"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        className="justify-self-start"
                      >
                        Archivar y conservar historial
                      </Button>
                    </form>
                  </details>
                )}
              </>
            )}
          </article>
        ))}
    </section>
  );
}
