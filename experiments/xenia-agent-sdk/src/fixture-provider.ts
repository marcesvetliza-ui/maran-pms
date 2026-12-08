import { randomUUID } from "node:crypto";
import { MODEL } from "./metered-client";

/** Deterministic HTTP substitute only. The official SDK and tools still run.
 * This fixture never calls fetch, an API, or a language model. */
export function fixtureProvider() {
  const generations: any[] = [],
    counts: any[] = [];
  const text = (item: any) =>
    typeof item.content === "string"
      ? item.content
      : (item.content || []).map((c: any) => c.text || "").join("\n");
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      ),
      body = JSON.parse(String(init?.body));
    if (url.origin !== "https://api.openai.com")
      throw Error("La fixture no admite otros destinos.");
    const inputTokens = Math.max(
      100,
      Math.ceil(JSON.stringify(body).length / 3),
    );
    if (url.pathname === "/v1/responses/input_tokens") {
      counts.push(body);
      return Response.json({ input_tokens: inputTokens });
    }
    if (url.pathname !== "/v1/responses")
      throw Error("Endpoint de fixture desconocido.");
    generations.push(body);
    const texts = (body.input || [])
        .filter((i: any) => i.role === "user")
        .map(text),
      all = texts.join("\n");
    const schema = body.text?.format?.schema;
    let answer: any;
    if (schema?.properties?.approved) {
      const last = texts.at(-1) || "{}";
      let data: any;
      try {
        data = JSON.parse(last);
      } catch {
        data = JSON.parse(
          last
            .split("\n")
            .find((line: string) => line.startsWith('{"case":')) || "{}",
        );
      }
      answer = {
        approved: true,
        issues: [],
        causalFit: {
          coversReportedBehavior: true,
          checks: [
            {
              reportedFact: (data.case?.actual || data.case?.title || "").slice(
                0,
                240,
              ),
              prediction:
                "La fixture conserva el alcance de la observación aportada.",
              assessment: "compatible",
            },
          ],
        },
      };
    } else if (body.text?.format?.name === "support_conversation") {
      answer = {
        action: /LEER_CODIGO/.test(all) ? "investigate" : "reply",
        reply:
          "Respuesta del proveedor simulado para probar el circuito de soporte.",
        observations: "",
      };
    } else if (schema?.properties?.action) {
      const hasRead = /RESULTADO DE LECTURA/.test(all);
      answer = {
        action: hasRead ? "report" : "read_code",
        path: hasRead ? null : "shared/support-recommendation.ts",
        start: hasRead ? null : 1,
        end: hasRead ? null : 15,
        term: null,
        prefix: null,
        question: null,
        missing: null,
        report: hasRead
          ? {
              summary: "Se leyó el archivo autorizado.",
              certainty: "sustentado_en_codigo",
              cause: "La cita contiene código de esta revisión.",
              proposal: "Revisar el dato operativo sin modificar registros.",
              recommendedAction: "verification",
              proposedTests: [],
              questions: [],
              dataRepair: "",
              limitations: [
                "Proveedor simulado; no demuestra la causa de un incidente.",
              ],
              evidence: [
                {
                  path: "shared/support-recommendation.ts",
                  start: 1,
                  end: 3,
                  explanation: "Código leído por la herramienta.",
                },
              ],
            }
          : null,
      };
    } else if (/ARCHIVO_NO_AUTORIZADO/.test(all)) {
      return Response.json(
        response(
          [
            {
              id: "fc_" + randomUUID(),
              type: "function_call",
              status: "completed",
              call_id: "call_" + randomUUID(),
              name: "read_code",
              arguments: JSON.stringify({
                path: "../../.env",
                start: 1,
                end: 15,
              }),
            },
          ],
          inputTokens,
          40,
        ),
      );
    } else if (
      /LEER_CODIGO/.test(all) &&
      !(body.input || []).some((i: any) => i.type === "function_call_output")
    ) {
      return Response.json(
        response(
          [
            {
              id: "fc_" + randomUUID(),
              type: "function_call",
              status: "completed",
              call_id: "call_" + randomUUID(),
              name: "read_code",
              arguments: JSON.stringify({
                path: "shared/support-recommendation.ts",
                start: 1,
                end: 15,
              }),
            },
          ],
          inputTokens,
          40,
        ),
      );
    } else if (/LEER_CODIGO/.test(all)) {
      answer = {
        kind: "diagnosis",
        text: "Se leyó el archivo autorizado con la herramienta del SDK.",
        certainty: "code",
        cause: "La cita contiene código de esta revisión.",
        nextStep: "Revisar el dato operativo sin modificar registros.",
        evidence: [
          {
            path: "shared/support-recommendation.ts",
            start: 1,
            end: 3,
            explanation: "Código leído por la herramienta.",
          },
        ],
      };
    } else if (/ACLARACION/.test(all) && texts.length === 1) {
      answer = {
        kind: "clarification",
        text: "¿Qué mensaje apareció en pantalla?",
        certainty: null,
        cause: null,
        nextStep: null,
        evidence: [],
      };
    } else {
      answer = {
        kind: "reply",
        text:
          texts.length > 1
            ? "Conservé el dato que aportaste. Esta es una respuesta simulada."
            : "Respuesta del proveedor simulado para probar el circuito de soporte.",
        certainty: null,
        cause: null,
        nextStep: null,
        evidence: [],
      };
    }
    if (/LIMITE_SALIDA/.test(all))
      return Response.json({
        ...response(
          [{ type: "reasoning", id: "rs_" + randomUUID(), summary: [] }],
          inputTokens,
          body.max_output_tokens,
        ),
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
      });
    if (/USO_INCIERTO/.test(all))
      return Response.json({ ...response([], inputTokens, 10), usage: null });
    const value = JSON.stringify(answer);
    return Response.json({
      ...response(
        [
          {
            id: "msg_" + randomUUID(),
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: value, annotations: [] }],
          },
        ],
        inputTokens,
        80,
      ),
      output_text: value,
    });
  };
  return { fetch: fetcher, generations, counts };
}
function response(output: any[], input: number, tokens: number) {
  return {
    id: "resp_" + randomUUID(),
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    model: MODEL,
    service_tier: "default",
    output,
    usage: {
      input_tokens: input,
      output_tokens: tokens,
      total_tokens: input + tokens,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens_details: { reasoning_tokens: 0 },
    },
  };
}
