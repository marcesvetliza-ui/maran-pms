import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { SupportChatPanel } from "../../../client/src/components/support-chat-panel";
import type { SupportTicket } from "../../../shared/programming-support";

let candidate =
  new URLSearchParams(window.location.search).get("candidate") === "A"
    ? "A"
    : "B";
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.startsWith("/api/programming-support"))
    return originalFetch(input, {
      ...init,
      headers: {
        ...Object.fromEntries(new Headers(init?.headers).entries()),
        "X-Lab-Candidate": candidate,
      },
    });
  return originalFetch(input, init);
};
const cache = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
function App() {
  const [selected, setSelected] = useState(candidate);
  const { data: cases = [], isError } = useQuery<SupportTicket[]>({
    queryKey: ["/api/programming-support/cases", selected],
    queryFn: async () => {
      const r = await fetch("/api/programming-support/cases");
      if (!r.ok) throw Error("Soporte no disponible");
      return r.json();
    },
    refetchInterval: 300,
  });
  return (
    <div className="mx-auto max-w-7xl p-5">
      <div className="mb-5 rounded border border-amber-300 bg-amber-50 p-4 text-amber-900">
        <strong>
          Laboratorio aislado de Xenia · proveedor simulado · consumo real US$0
        </strong>
        <p>
          El SDK y la lectura de archivos funcionan; las respuestas del
          proveedor son fixtures y no prueban calidad del modelo.
        </p>
      </div>
      <h1 className="mb-3 text-2xl font-semibold">
        Soporte del sistema · comparación A/B
      </h1>
      <label>
        Candidato{" "}
        <select
          className="mb-4 ml-3 rounded border p-2"
          value={selected}
          onChange={(event) => {
            candidate = event.target.value;
            window.location.href =
              "/programming-support?candidate=" + candidate;
          }}
        >
          <option value="A">A · piloto congelado</option>
          <option value="B">B · SDK oficial</option>
        </select>
      </label>
      <p className="mb-4 text-sm text-muted-foreground">
        Consultas de circuito: ACLARACION para seguir una conversación;
        LEER_CODIGO para ejercitar lectura; LIMITE_SALIDA o USO_INCIERTO para
        verificar errores.
      </p>
      <SupportChatPanel
        config={{
          userId: "operador_lab",
          canReview: false,
          canViewAll: false,
          proposalReview: false,
        }}
        cases={cases}
        ready
        casesError={isError}
      />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <App />
  </QueryClientProvider>,
);
