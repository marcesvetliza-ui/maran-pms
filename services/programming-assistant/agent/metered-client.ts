import OpenAI from "openai";
import type { ChatStore } from "../chat-store";
import { SupportPaused } from "../chat-store";
export type Usage = { input: number; output: number; cached: number };
export interface AgentBudget {
 readonly mode: "fixture" | "live";
 reserve(installation: string, candidate: string, caseId: string, attemptId: string, caseLimit: number, input: number, output: number): Promise<string>;
 cancel(id: string): Promise<void>;
 unknown(id: string): Promise<void>;
 settle(id: string, usage: Usage, providerId: string): Promise<void>;
}

export const MODEL = "gpt-6.2-sol";
export const ALLOWED_TOOLS = new Set([
  "search_documentation",
  "find_code",
  "find_files",
  "inspect_symbol",
  "read_code",
  "resolve_screen",
  "trace_endpoint",
]);
export type MeterState = {
  turns: number;
  input: number;
  output: number;
  cached: number;
  models: Set<string>;
  failure?: string;
};
export type MeterContext = {
  budget: AgentBudget;
  model?: "gpt-5.3-codex" | "gpt-6.2-sol";
  store: Pick<ChatStore, "reserve" | "settle" | "uncertain">;
  caseId: string;
  owner: string;
  attemptId: string;
  installationId: string;
  candidate: string;
  caseLimit: number;
  maxOutput: number;
  state: MeterState;
};

/** Captures billable usage before the official SDK validates terminal state. */
export function meteredClient(
  context: MeterContext,
  networkFetch: typeof fetch,
  apiKey: string,
) {
  const modelName = context.model ?? MODEL;
  const client = new OpenAI({
    apiKey,
    logLevel: 'off',
    baseURL: 'https://api.openai.com/v1',
    organization: null,
    project: null,
    maxRetries: 0,
    timeout: 60_000,
    fetch: async (input, init) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      if (
        url.origin !== "https://api.openai.com" ||
        url.pathname !== "/v1/responses" ||
        !!url.search ||
        init?.method !== "POST"
      )
        throw Error("Endpoint del modelo no permitido.");
      const body = JSON.parse(String(init.body));
      if (
        body.model !== modelName ||
        body.store !== false ||
        body.stream === true ||
        body.previous_response_id ||
        body.conversation ||
        body.background ||
        body.service_tier !== "default" ||
        body.max_output_tokens !== context.maxOutput ||
        !Number.isSafeInteger(context.maxOutput) ||
        context.maxOutput < 256 ||
        context.maxOutput > 4200 ||
        context.state.turns >= 16
      )
        throw new SupportPaused(
          "configuration",
          "La solicitud no respeta el perfil acotado del ensayo.",
        );
      if (
        (body.tools || []).some(
          (tool: any) =>
            tool.type !== "function" || !ALLOWED_TOOLS.has(tool.name),
        )
      )
        throw Error("Herramienta del modelo no permitida.");
      const signal = init.signal || AbortSignal.timeout(60_000);
      const countResponse = await networkFetch(
        "https://api.openai.com/v1/responses/input_tokens",
        {
          method: "POST",
          headers: init.headers,
          signal,
          body: JSON.stringify({
            model: body.model,
            input: body.input,
            instructions: body.instructions,
            text: body.text,
            tools: body.tools || [],
            tool_choice: body.tool_choice || "auto",
            reasoning: body.reasoning,
            truncation: "disabled",
          }),
        },
      );
      if (!countResponse.ok)
        throw new SupportPaused(
          "count",
          "No se pudo verificar el tamaño de la solicitud.",
        );
      const count = (await countResponse.json()).input_tokens;
      if (!Number.isSafeInteger(count) || count < 1 || count > 100000)
        throw new SupportPaused(
          "count",
          "La solicitud excede el límite de entrada.",
        );
      if (signal.aborted)
        throw new SupportPaused(
          "timeout",
          "La solicitud venció antes de generar.",
        );
      if (
        context.state.input + context.state.output + count + context.maxOutput >
        100000
      )
        throw new SupportPaused(
          "case_tokens",
          "Se alcanzó el presupuesto de tokens del caso.",
        );
      const labId = await context.budget.reserve(
        context.installationId,
        context.candidate,
        context.caseId,
        context.attemptId,
        context.caseLimit,
        count,
        context.maxOutput,
      );
      let callId: string;
      try {
        callId = await context.store.reserve(
          context.caseId,
          context.owner,
          count,
          context.maxOutput,
          labId,
        );
      } catch (error) {
        await context.budget.cancel(labId);
        throw error;
      }
      context.state.turns++;
      try {
        const response = await networkFetch(input, {
          ...init,
          body: JSON.stringify({
            ...body,
            stream: false,
            truncation: "disabled",
          }),
          headers: {
            ...Object.fromEntries(new Headers(init.headers).entries()),
            "X-Client-Request-Id": callId,
          },
        });
        const result = await response.clone().json(),
          u = result.usage;
        if (
          !response.ok ||
          !result.id ||
          !(
            result.model === modelName ||
            (typeof result.model === "string" &&
              result.model.startsWith(modelName + "-"))
          ) ||
          (result.service_tier && !["default", "standard"].includes(result.service_tier)) ||
          !u ||
          ![
            u.input_tokens,
            u.output_tokens,
            u.input_tokens_details?.cached_tokens,
          ].every((n) => Number.isSafeInteger(n) && n >= 0) ||
          u.input_tokens_details.cached_tokens > u.input_tokens
          || (modelName === MODEL && (u.output_tokens > context.maxOutput || !Number.isSafeInteger(u.total_tokens) || u.total_tokens !== u.input_tokens + u.output_tokens))
        )
          throw new SupportPaused(
            "unreconciled",
            "El proveedor no informó consumo verificable.",
          );
        const usage: Usage = {
          input: u.input_tokens,
          output: u.output_tokens,
          cached: u.input_tokens_details.cached_tokens,
        };
        context.state.input += usage.input;
        context.state.output += usage.output;
        context.state.cached += usage.cached;
        context.state.models.add(result.model);
        if (result.status !== "completed")
          context.state.failure =
            result.incomplete_details?.reason === "max_output_tokens"
              ? "output_limit"
              : "provider_incomplete";
        // Count the entire submitted input conservatively, including cache writes
        // even if the provider omits their breakdown from ordinary input usage.
        const estimatedUsage = modelName === MODEL ? { ...usage, input: Math.max(count, usage.input) } : usage;
        await context.store.settle(
          callId,
          estimatedUsage.input,
          estimatedUsage.output,
          estimatedUsage.cached,
          result.id,
        );
        await context.budget.settle(labId, estimatedUsage, result.id);
        if (context.state.input + context.state.output > 100000)
          throw new SupportPaused(
            "case_tokens",
            "El consumo informado superó el límite del caso.",
          );
        return response;
      } catch (error) {
        context.state.failure ||=
          error instanceof SupportPaused ? error.reason : "unreconciled";
        await context.store.uncertain(callId);
        await context.budget.unknown(labId);
        throw error;
      }
    },
  });
  return client;
}
