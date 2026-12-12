import { z } from "zod";
import { supervisionDay } from "../../shared/xeniaSupervision";
import type { AssistantObservation } from "./supervision";

const configSchema = z.object({
  origin: z.string(), installation: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  revision: z.string().regex(/^[a-f0-9]{40}$/), token: z.string().min(32).max(512).regex(/^[^\r\n]+$/),
  fixture: z.boolean().optional(),
}).strict();
const healthSchema = z.object({
  status: z.literal("ok"), mode: z.literal("pilot"), configured: z.boolean(),
  conversational: z.literal(true), version: z.string().regex(/^[a-f0-9]{40}$/),
  engine: z.enum(["codex", "simulation"]), workflowSimulation: z.boolean(),
  chatRuntime: z.object({ id: z.string().min(1).max(256), dailyCapUsd: z.number().finite().positive().max(10) }),
});
const dollars = z.number().finite().min(0).max(1_000_000);
const usageSchema = z.object({
  day: z.string(), spentUsd: dollars, reservedUsd: dollars, dailyUsd: dollars.positive(),
  reason: z.string().nullable(), chatEnabled: z.literal(true),
  // Conservative provider pricing must not be presented as settled billing.
  consumptionIsEstimate: z.boolean().optional(),
});

async function json(response: Response) {
  if (!response.ok || !response.body) { await response.body?.cancel(); throw Error(); }
  const declared = response.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > 16_384)) {
    await response.body.cancel(); throw Error();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 16_384) throw Error();
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Uses existing read-only service endpoints, never a model or a user's conversation.
 * Live origins are private DNS; loopback is accepted only by an explicit fixture.
 */
export function assistantSupervisionSource(input: z.infer<typeof configSchema>) {
  let config: z.infer<typeof configSchema>, origin: URL;
  try {
    config = configSchema.parse(input);
    origin = new URL(config.origin);
    const privateHost = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.railway\.internal$/i.test(origin.hostname);
    const loopback = config.fixture && ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname);
    if ((!privateHost && !loopback) || !["http:", "https:"].includes(origin.protocol) || origin.username ||
        origin.password || origin.search || origin.hash || origin.pathname !== "/") throw Error();
  } catch { throw Error("Configuración privada de supervisión del asistente inválida."); }
  return {
    installation: config.installation, revision: config.revision,
    async read(signal: AbortSignal, now: Date): Promise<AssistantObservation> {
      const base = { installation: config.installation, revision: config.revision, observedAt: now.toISOString() };
      try {
        const request = { redirect: "error" as const, cache: "no-store" as const,
          signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) };
        const [health, usage] = await Promise.all([
          fetch(new URL("/health", origin), request).then(json).then(value => healthSchema.parse(value)),
          // Installation is checked by the official assistant runtime. No reviewer privileges.
          fetch(new URL("/usage", origin), { ...request, headers: {
            Authorization: "Bearer " + config.token, "X-Support-Installation": config.installation,
            "X-Support-User": "xenia-supervision", "X-Support-Version": config.revision,
          } }).then(json).then(value => usageSchema.parse(value)),
        ]);
        const live = health.engine === "codex" && !health.workflowSimulation;
        const fixture = config.fixture && health.engine === "simulation" && health.workflowSimulation;
        if (health.version !== config.revision || (!live && !fixture)) throw Error();
        return { ...base, assistant: { state: health.configured ? "ready" : "disabled", revision: health.version },
          usage: usage.day === supervisionDay(now) ? {
            day: usage.day, spentUSD: usage.spentUsd, reservedUSD: usage.reservedUsd,
            limitUSD: Math.min(usage.dailyUsd, health.chatRuntime.dailyCapUsd),
            uncertain: usage.reason === "unreconciled" || usage.consumptionIsEstimate === true,
          } : null };
      } catch {
        return { ...base, assistant: { state: "error", revision: null }, usage: null };
      }
    },
  };
}
