import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { formatDisplayDateTime } from "@shared/date-display";
import { WEB_CHECKIN_TERMS_LIMIT, type WebCheckinTerms } from "@shared/webCheckin";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const key = ["/api/web-checkin/terms"];

export function WebCheckinTermsSettings() {
  const [draft, setDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const terms = useQuery<WebCheckinTerms>({ queryKey: key });
  const save = useMutation({
    mutationFn: async (text: string): Promise<WebCheckinTerms> =>
      (await apiRequest("POST", key[0], { text })).json(),
    onSuccess: saved => {
      queryClient.setQueryData(key, saved);
      setDraft(null);
    },
  });
  const text = draft ?? terms.data?.text ?? "";
  return <Card>
    <CardHeader>
      <CardTitle>Términos y condiciones del web check-in</CardTitle>
      <CardDescription>El formulario muestra la última versión guardada. Cada ficha conserva la versión aceptada.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {terms.isPending && <p role="status">Cargando términos…</p>}
      {terms.isError && <p role="alert">No se pudieron consultar los términos.</p>}
      {terms.data && <>
        <p className="text-sm text-muted-foreground">
          Versión {terms.data.version} · {formatDisplayDateTime(terms.data.savedAt)} · {terms.data.savedBy || "Texto inicial del sistema"}
        </p>
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); save.mutate(text); }}>
          <Label htmlFor="web-checkin-terms">Texto que verá el huésped</Label>
          <Textarea id="web-checkin-terms" rows={12} maxLength={WEB_CHECKIN_TERMS_LIMIT} value={text}
            disabled={save.isPending} onChange={event => { setDraft(event.currentTarget.value); save.reset(); }} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" aria-expanded={preview} onClick={() => setPreview(!preview)}>
              {preview ? "Ocultar vista previa" : "Vista previa"}
            </Button>
            <Button type="submit" disabled={save.isPending || !text.trim() || text === terms.data.text}>
              {save.isPending ? "Guardando…" : "Guardar nueva versión"}
            </Button>
          </div>
        </form>
        {save.isError && <p role="alert" className="text-destructive">No se pudo guardar la versión. El texto editado sigue disponible.</p>}
        {save.isSuccess && <p role="status">Versión guardada.</p>}
        {preview && <div className="rounded-md border p-4 whitespace-pre-wrap break-words text-sm">{text}</div>}
      </>}
    </CardContent>
  </Card>;
}
