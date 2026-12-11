import { encryptionKey } from "./config";

type Check = "valid_format" | "missing" | "contains_ellipsis" | "invalid_format" | "must_be_false";
const PREFIX = "XENIA_ASSISTANT_BACKUP_";

/** Local format checks for permanent R2 credentials. No URLs, clients, or secret values leave this function. */
export function checkSecrets(env: NodeJS.ProcessEnv) {
  const checks: Record<string, Check> = {};
  checks[PREFIX + "ENABLED"] = env[PREFIX + "ENABLED"] === "false" ? "valid_format" : "must_be_false";
  const fields = [
    ["ACCESS_KEY_ID", /^[a-f0-9]{32}$/i],
    ["SECRET_ACCESS_KEY", /^[a-f0-9]{64}$/i],
    ["ENCRYPTION_KEY", /^[A-Za-z0-9+/]{43}=$/],
  ] as const;
  for (const [name, pattern] of fields) {
    const variable = PREFIX + name, value = env[variable] || "";
    let check: Check = !value ? "missing" : value.includes("...") || value.includes("…") ? "contains_ellipsis" :
      !/\s/.test(value) && pattern.test(value) ? "valid_format" : "invalid_format";
    if (name === "ENCRYPTION_KEY" && check === "valid_format") {
      try { encryptionKey(env).fill(0); }
      catch { check = "invalid_format"; }
    }
    checks[variable] = check;
  }
  return { status: Object.values(checks).every(v => v === "valid_format") ? "secrets_format_valid" : "secrets_need_attention",
    verification: "format_only", checks } as const;
}
