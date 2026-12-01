export type ArcaRejectionDetail = {
  code: string | null;
  environment: string | null;
  original: string;
  explanation: string;
};

/** Preserve ARCA's actual response; a rejected test document does not prove
 * that the same recipient is invalid in the production register. */
export function explainArcaRejection(
  message: unknown,
  environment?: unknown,
): ArcaRejectionDetail | null {
  if (typeof message !== "string" || !message.trim()) return null;
  const original = message.trim().slice(0, 4000);
  const code = original.match(/\b(10015|10242|10243|10016)\b/)?.[1] ?? null;
  const env = typeof environment === "string" ? environment : null;
  const explanation =
    code === "10015"
      ? env === "homologacion"
        ? "ARCA de homologación no reconoce el documento del receptor en el padrón consultado. Esto no determina su validez en producción y no es una prohibición general de facturar a exentos. Conservá el CUIT y la condición IVA reales."
        : "ARCA no reconoce el documento del receptor en el padrón consultado. Revisá el CUIT y el tipo de documento sin reemplazarlos por datos de otro receptor."
      : code === "10242" || code === "10243"
        ? "Revisá la condición IVA del receptor y el tipo de comprobante indicados por ARCA. Ser exento no convierte los servicios facturados en conceptos sin IVA."
        : "Revisá el motivo informado por ARCA antes de volver a emitir. El pago registrado se conserva.";
  return { code, environment: env, original, explanation };
}
