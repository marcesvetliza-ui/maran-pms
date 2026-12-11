import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "../ui/card";
import { formatDisplayDateTime } from "@shared/date-display";
type Settings = {
  mode: "production";
  configured: boolean;
  collectorId: string | null;
  webhookUrl: string;
  createdAt: string | null;
};
type AccountCheck = {
  collectorId: string;
  siteId: "MLA";
  testUser: false;
  credentialKind: "live";
  checkedAt: string;
};
export function OnlinePaymentsSettings() {
  const [token, setToken] = useState(""),
    [secret, setSecret] = useState(""),
    [message, setMessage] = useState("");
  const qc = useQueryClient();
  const settings = useQuery<Settings>({
    queryKey: ["online-payment-settings"],
    retry: false,
    queryFn: async () =>
      (await apiRequest("GET", "/api/online-payments/settings")).json(),
  });
  const inspect = useMutation<AccountCheck, Error>({
    mutationFn: async () =>
      (
        await apiRequest("POST", "/api/online-payments/settings/inspect")
      ).json(),
  });
  const save = useMutation({
    mutationFn: async () =>
      (
        await apiRequest("PUT", "/api/online-payments/settings", {
          accessToken: token,
          webhookSecret: secret,
        })
      ).json(),
    onSuccess: async () => {
      setToken("");
      setSecret("");
      inspect.reset();
      setMessage(
        "Cuenta verificada y conectada. Recepción ya puede generar enlaces de seña.",
      );
      await settings.refetch();
      void qc.invalidateQueries({ queryKey: ["online-payment-status"] });
    },
    onError: (e) => setMessage(parseApiError(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pagos online · Mercado Pago</CardTitle>
        <CardDescription>
          Señas en pesos argentinos para reservas individuales de Maran. Cada
          pago confirmado se registra como anticipo de la reserva.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {settings.isError ? (
          <p role="alert">
            No se pudo consultar la configuración.{" "}
            <Button variant="outline" onClick={() => void settings.refetch()}>
              Reintentar
            </Button>
          </p>
        ) : (
          settings.data && (
            <>
              <p className="rounded-xl border p-4 text-sm">
                {settings.data.configured
                  ? `Cuenta conectada · Receptor: ${settings.data.collectorId}.`
                  : "Mercado Pago está pendiente de configuración. Todavía no se pueden generar enlaces de seña."}
              </p>
              {settings.data.configured && (
                <div className="space-y-3 rounded-xl border p-4">
                  <Button
                    variant="outline"
                    disabled={save.isPending || inspect.isPending}
                    onClick={() => inspect.mutate()}
                  >
                    {inspect.isPending
                      ? "Consultando cuenta…"
                      : "Revisar cuenta conectada"}
                  </Button>
                  <p className="text-sm text-muted-foreground">
                    Verifica la identidad de la cuenta sin crear enlaces ni
                    cobros.
                  </p>
                  {inspect.isError && (
                    <p role="alert" className="text-sm">
                      {parseApiError(inspect.error)}
                    </p>
                  )}
                  {inspect.isSuccess && (
                    <div role="status" className="space-y-2 text-sm">
                      <p>
                        <strong>Receptor verificado:</strong>{" "}
                        {inspect.data.collectorId} · Cuenta real de Argentina
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Consultado:{" "}
                        {formatDisplayDateTime(inspect.data.checkedAt)}
                      </p>
                    </div>
                  )}
                </div>
              )}
              <div>
                <Label htmlFor="mp-webhook-url">URL de notificaciones</Label>
                <Input
                  id="mp-webhook-url"
                  readOnly
                  value={settings.data.webhookUrl}
                />
                <p className="mt-2 text-sm text-muted-foreground">
                  En Tus integraciones de Mercado Pago, configurá Webhooks para
                  pagos con esta URL. Cargá debajo la clave de firma que entrega
                  Mercado Pago.
                </p>
              </div>
            </>
          )
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <Label htmlFor="mp-token">Access Token de producción</Label>
            <Input
              id="mp-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              disabled={save.isPending}
            />
          </div>
          <div>
            <Label htmlFor="mp-signature">Clave de firma de Webhooks</Label>
            <Input
              id="mp-signature"
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              disabled={save.isPending}
            />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Usá las credenciales de la cuenta de Maran que recibirá el dinero. Las
          pruebas con cuentas virtuales se hacen en Xenia. Las claves se guardan
          cifradas y no vuelven a mostrarse.
        </p>
        <Button
          className="max-w-full whitespace-normal"
          disabled={
            save.isPending ||
            inspect.isPending ||
            token.trim().length < 20 ||
            secret.trim().length < 16
          }
          onClick={() => save.mutate()}
        >
          {save.isPending
            ? "Verificando cuenta…"
            : "Verificar y conectar cuenta"}
        </Button>
        {message && (
          <p role={save.isError ? "alert" : "status"} className="text-sm">
            {message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
