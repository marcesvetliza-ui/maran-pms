/** Historical fixture variant: the model and identity remain explicit. */
import { officialRuntime as runtime, type RuntimeOptions } from "../../../services/programming-assistant/agent/runtime";
export { answerSchema } from "../../../services/programming-assistant/agent/runtime";
export function officialRuntime(options: RuntimeOptions) {
  return runtime({ ...options, model: "gpt-5.3-codex", label: `Prueba B · SDK oficial${options.mode === "fixture" ? " · proveedor simulado" : ""}` });
}
