import { pmsInstallationMode, type XeniaPmsConfig } from "./config";

/** No browser cookies, redirects, credentials in URLs, or provider error bodies. */
export async function pmsControlRequest(
  config: XeniaPmsConfig,
  revision: string,
  runtimeId: string | undefined,
  path: string,
  body: unknown,
  signal?: AbortSignal,
) {
  let response: globalThis.Response;
  try {
    response = await fetch(new URL(path, config.controlOrigin), {
      method: "POST",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        "X-Xenia-PMS-Mode": pmsInstallationMode(config),
        "X-Xenia-PMS-Revision": revision,
        ...(runtimeId ? { "X-Xenia-PMS-Instance": runtimeId } : {}),
        Authorization:
          "Basic " +
          Buffer.from(config.clientId + ":" + config.clientSecret).toString(
            "base64",
          ),
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw Error("No se pudo verificar el acceso con Xenia.");
  }
  if (!response.ok)
    throw Error(
      response.status >= 500 || response.status === 429
        ? "Xenia no pudo verificar el acceso en este momento."
        : "Xenia rechazó la identidad, revisión o autorización de esta instancia.",
    );
  return response.json();
}
