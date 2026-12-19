import { operationInput, type OperationSignal, type OperationSource } from "../../shared/xeniaOperations";

export async function boundedJson(response: Response, limit = 32_768) {
  if (!response.ok || !response.body) { await response.body?.cancel(); throw Error("source_unavailable"); }
  const reader = response.body.getReader(), chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw Error("response_limit");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Two bounded HTTPS requests. No retries, model calls, mail or database access. */
export async function publishOperation(options: {
  source: OperationSource; origin: string; secret: string;
  read: (signal: AbortSignal, now: Date) => Promise<Omit<OperationSignal,"centralRuntimeId"|"observedAt">>;
  fixture?: boolean; fetchImpl?: typeof fetch; now?: () => Date;
}) {
  const origin = new URL(options.origin);
  const allowed = origin.origin === "https://app.xeniapms.com" || origin.origin === "http://xenia-control.railway.internal:4186" ||
    options.fixture && origin.protocol === "http:" && origin.hostname === "127.0.0.1";
  if (!allowed || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
      !/^[a-zA-Z0-9_-]{43,128}$/.test(options.secret)) throw Error("publisher_configuration");
  const fetchImpl = options.fetchImpl ?? fetch, signal = AbortSignal.timeout(25_000);
  const headers = { Authorization: "Bearer " + options.secret, "Content-Type": "application/json" };
  const base = new URL("/api/operations/" + options.source, origin);
  const challenge = await boundedJson(await fetchImpl(base + "/challenge", { headers, signal, redirect: "error", cache: "no-store" }));
  if (!/^[a-f0-9-]{36}$/.test(challenge.centralRuntimeId ?? "")) throw Error("publisher_challenge");
  const now = (options.now ?? (() => new Date()))();
  const observation = await options.read(signal, now);
  const input = operationInput.parse({ ...observation, centralRuntimeId: challenge.centralRuntimeId, observedAt: now.toISOString() });
  const receipt = await boundedJson(await fetchImpl(base, { method: "POST", headers, signal, redirect: "error", cache: "no-store", body: JSON.stringify(input) }));
  if (receipt.accepted !== true) throw Error("publisher_rejected");
  return { status: "operations_signal_accepted", source: options.source, observedAt: input.observedAt,
    health: input.health.status, backup: input.backup.state, usageAvailable: input.usage !== null };
}
